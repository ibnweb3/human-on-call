extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
};

const USDC: i128 = 10_000_000; // 7 decimals
const RATE: i128 = 300_000; // $0.03 per second
const WORD_RATE: i128 = 500_000; // $0.05 per word
const MAX_WORDS: u64 = 300; // $15.00 deposit
const MIN_FEE: i128 = 15_000_000; // $1.50
const MAX_SECS: u64 = 300; // $9.00 deposit
const DEPOSIT: i128 = 9 * USDC;
const START: u64 = 1_798_329_600; // 00:00 UTC, so a test day has room to run
const FUNDS: i128 = 1_000 * USDC;

struct Setup {
    env: Env,
    client: HumanOnCallContractClient<'static>,
    token: TokenClient<'static>,
    treasury: Address,
    agent: Address,
    david: Address,
}

impl Setup {
    fn call(&self) -> u64 {
        self.client
            .start_call(&self.agent, &self.david, &RATE, &MIN_FEE, &MAX_SECS)
    }
    fn chat(&self) -> u64 {
        self.client.start_chat(
            &self.agent,
            &self.david,
            &WORD_RATE,
            &MIN_FEE,
            &MAX_WORDS,
            &MAX_SECS,
        )
    }
    fn wait(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
    }
    fn spent(&self) -> i128 {
        self.client.get_agent(&self.agent).spent
    }
    /// No money may be left in the contract, created, or lost.
    fn assert_empty_and_balanced(&self) {
        assert_eq!(self.token.balance(&self.client.address), 0);
        assert_eq!(
            self.token.balance(&self.treasury) + self.token.balance(&self.david),
            FUNDS
        );
    }
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let treasury = Address::generate(&env);
    let agent = Address::generate(&env);
    let david = Address::generate(&env);
    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer).address();
    StellarAssetClient::new(&env, &sac).mint(&treasury, &FUNDS);
    let token = TokenClient::new(&env, &sac);

    let id = env.register(HumanOnCallContract, ());
    let client = HumanOnCallContractClient::new(&env, &id);
    client.init(&treasury, &sac);
    client.set_agent_limit(&agent, &(20 * USDC), &(RATE * 2), &WORD_RATE);
    client.set_expert(&david, &true);
    token.approve(&treasury, &id, &FUNDS, &(env.ledger().sequence() + 10_000));
    Setup {
        env,
        client,
        token,
        treasury,
        agent,
        david,
    }
}

#[test]
fn ninety_second_call_pays_exact_time_and_refunds_rest() {
    let s = setup();
    let id = s.call();
    assert_eq!(s.token.balance(&s.client.address), DEPOSIT);
    assert_eq!(s.spent(), DEPOSIT);

    s.wait(90);
    let (payout, refund) = s.client.end_call(&s.agent, &id);

    assert_eq!(payout, 90 * RATE); // $2.70
    assert_eq!(refund, DEPOSIT - payout);
    assert_eq!(s.token.balance(&s.david), payout);
    assert_eq!(s.spent(), payout);
    let call = s.client.get_call(&id);
    assert_eq!(call.status, CallStatus::Settled);
    assert_eq!((call.elapsed_secs, call.payout), (90, payout));
    s.assert_empty_and_balanced();
}

#[test]
fn short_call_pays_minimum_fee() {
    let s = setup();
    let id = s.call();
    s.wait(10); // $0.30 of time
    assert_eq!(
        s.client.end_call(&s.david, &id),
        (MIN_FEE, DEPOSIT - MIN_FEE)
    );
    s.assert_empty_and_balanced();
}

#[test]
fn minimum_fee_above_time_cost_becomes_the_deposit() {
    let s = setup();
    let id = s
        .client
        .start_call(&s.agent, &s.david, &RATE, &MIN_FEE, &10);
    assert_eq!(s.client.get_call(&id).max_deposit, MIN_FEE);
    assert_eq!(s.client.end_call(&s.agent, &id), (MIN_FEE, 0));
    s.assert_empty_and_balanced();
}

#[test]
fn late_hangup_never_costs_more_than_the_deposit() {
    let s = setup();
    let id = s.call();
    s.wait(MAX_SECS * 10);
    assert_eq!(s.client.end_call(&s.agent, &id), (DEPOSIT, 0));
    assert_eq!(s.client.get_call(&id).elapsed_secs, MAX_SECS);
    s.assert_empty_and_balanced();
}

#[test]
fn timeout_only_after_the_limit_and_needs_no_signature() {
    let s = setup();
    let id = s.call();
    s.wait(MAX_SECS);
    assert_eq!(
        s.client.try_claim_timeout(&id),
        Err(Ok(Error::NotTimedOut))
    );
    s.wait(1);
    s.env.set_auths(&[]);
    assert_eq!(s.client.claim_timeout(&id), (DEPOSIT, 0));
    s.assert_empty_and_balanced();
}

#[test]
fn a_call_cannot_be_settled_twice() {
    let s = setup();
    let id = s.call();
    s.wait(60);
    s.client.end_call(&s.agent, &id);
    assert_eq!(
        s.client.try_end_call(&s.david, &id),
        Err(Ok(Error::CallNotActive))
    );
    s.wait(MAX_SECS);
    assert_eq!(
        s.client.try_claim_timeout(&id),
        Err(Ok(Error::CallNotActive))
    );
    s.assert_empty_and_balanced();
}

#[test]
fn only_the_two_people_on_the_call_can_end_it() {
    let s = setup();
    let id = s.call();
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.client.try_end_call(&stranger, &id),
        Err(Ok(Error::NotCallParty))
    );
    assert_eq!(
        s.client.try_end_call(&s.agent, &99),
        Err(Ok(Error::CallNotFound))
    );
}

#[test]
fn daily_cap_blocks_the_call_and_counts_open_deposits() {
    let s = setup();
    let first = s.call();
    s.call(); // $18 of $20 now reserved
    let blocked = s
        .client
        .try_start_call(&s.agent, &s.david, &RATE, &MIN_FEE, &MAX_SECS);
    assert_eq!(blocked, Err(Ok(Error::DailyCapExceeded)));

    // Ending a call frees the unused part of its reservation.
    s.wait(60);
    s.client.end_call(&s.agent, &first);
    s.call();
}

#[test]
fn a_call_that_exactly_fills_the_cap_is_allowed() {
    let s = setup();
    s.client.set_agent_limit(&s.agent, &DEPOSIT, &RATE, &WORD_RATE);
    s.call();
    assert_eq!(s.spent(), DEPOSIT);
}

#[test]
fn cap_resets_on_a_new_day_and_old_refunds_do_not_leak_in() {
    let s = setup();
    s.wait(DAY_SECS - 30);
    let id = s.call();
    s.wait(60); // now 30 seconds into the next day
    assert_eq!(s.spent(), 0);
    s.client.end_call(&s.agent, &id);
    assert_eq!(s.spent(), 0); // not negative
    s.assert_empty_and_balanced();
}

#[test]
fn raising_a_limit_keeps_what_was_spent_today() {
    let s = setup();
    let id = s.call();
    s.wait(100);
    s.client.end_call(&s.agent, &id);
    s.client.set_agent_limit(&s.agent, &(50 * USDC), &RATE, &WORD_RATE);
    assert_eq!(s.spent(), 100 * RATE);
}

#[test]
fn a_revoked_agent_cannot_start_but_open_calls_still_settle() {
    let s = setup();
    let id = s.call();
    s.client.set_agent_limit(&s.agent, &0, &RATE, &WORD_RATE);
    let blocked = s
        .client
        .try_start_call(&s.agent, &s.david, &RATE, &MIN_FEE, &MAX_SECS);
    assert_eq!(blocked, Err(Ok(Error::DailyCapExceeded)));
    s.wait(60);
    s.client.end_call(&s.david, &id);
    s.assert_empty_and_balanced();
}

#[test]
fn rate_agent_and_expert_are_checked() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let start = |agent: &Address, expert: &Address, rate: i128| {
        s.client
            .try_start_call(agent, expert, &rate, &MIN_FEE, &MAX_SECS)
    };
    assert_eq!(
        start(&s.agent, &s.david, RATE * 2 + 1),
        Err(Ok(Error::RateTooHigh))
    );
    assert_eq!(
        start(&stranger, &s.david, RATE),
        Err(Ok(Error::AgentNotAllowed))
    );
    assert_eq!(
        start(&s.agent, &stranger, RATE),
        Err(Ok(Error::ExpertNotVetted))
    );
    s.client.set_expert(&s.david, &false);
    assert_eq!(
        start(&s.agent, &s.david, RATE),
        Err(Ok(Error::ExpertNotVetted))
    );
}

#[test]
fn bad_input_is_rejected() {
    let s = setup();
    let start = |rate: i128, min: i128, secs: u64| {
        s.client
            .try_start_call(&s.agent, &s.david, &rate, &min, &secs)
    };
    let bad = Err(Ok(Error::InvalidInput));
    assert_eq!(start(0, MIN_FEE, MAX_SECS), bad);
    assert_eq!(start(-1, MIN_FEE, MAX_SECS), bad);
    assert_eq!(start(RATE, -1, MAX_SECS), bad);
    assert_eq!(start(RATE, MIN_FEE, 0), bad);
    assert_eq!(start(RATE, MIN_FEE, MAX_CALL_SECS + 1), bad);
    assert_eq!(
        s.client.try_set_agent_limit(&s.agent, &-1, &RATE, &WORD_RATE),
        Err(Ok(Error::InvalidInput))
    );
    assert_eq!(
        s.client.try_init(&s.agent, &s.token.address),
        Err(Ok(Error::AlreadyInitialized))
    );
}

#[test]
fn a_failed_deposit_changes_nothing() {
    let s = setup();
    s.token.approve(&s.treasury, &s.client.address, &0, &0);
    let r = s
        .client
        .try_start_call(&s.agent, &s.david, &RATE, &MIN_FEE, &MAX_SECS);
    assert!(r.is_err());
    assert_eq!(s.spent(), 0);
    assert_eq!(s.token.balance(&s.treasury), FUNDS);
}

#[test]
fn dispute_is_recorded_once_and_emits_an_event() {
    let s = setup();
    let id = s.call();
    s.wait(60);
    s.client.end_call(&s.agent, &id);
    s.client.flag_dispute(&id);
    assert_eq!(s.env.events().all().events().len(), 1);
    assert!(s.client.get_call(&id).disputed);
    assert_eq!(
        s.client.try_flag_dispute(&id),
        Err(Ok(Error::AlreadyDisputed))
    );
}

#[test]
fn every_privileged_action_needs_the_right_signature() {
    let s = setup();
    let id = s.call();

    // Record who the contract asked to sign for each action.
    let signer = |who: &Address| {
        let auths = s.env.auths();
        assert_eq!(auths.len(), 1);
        assert_eq!(&auths[0].0, who);
    };
    s.client.set_agent_limit(&s.agent, &(20 * USDC), &RATE, &WORD_RATE);
    signer(&s.treasury);
    s.client.set_expert(&s.david, &true);
    signer(&s.treasury);
    s.client
        .start_call(&s.agent, &s.david, &RATE, &MIN_FEE, &MAX_SECS);
    signer(&s.agent);
    s.client.flag_dispute(&id);
    signer(&s.agent);

    // With no signatures at all, everything is refused.
    s.env.set_auths(&[]);
    assert!(s
        .client
        .try_set_agent_limit(&s.agent, &(99 * USDC), &RATE, &WORD_RATE)
        .is_err());
    assert!(s.client.try_set_expert(&s.agent, &true).is_err());
    assert!(s
        .client
        .try_start_call(&s.agent, &s.david, &RATE, &MIN_FEE, &MAX_SECS)
        .is_err());
    assert!(s.client.try_end_call(&s.agent, &id).is_err());
}

#[test]
fn a_chat_pays_by_the_word_however_long_it_takes() {
    let s = setup();
    let id = s.chat();
    assert_eq!(s.token.balance(&s.client.address), 15 * USDC);
    s.wait(250);
    let (payout, refund) = s.client.end_chat(&id, &84);
    assert_eq!(payout, 84 * WORD_RATE); // $4.20
    assert_eq!(refund, 15 * USDC - payout);
    assert_eq!(s.spent(), payout);
    let chat = s.client.get_call(&id);
    assert_eq!((chat.units, chat.elapsed_secs), (84, 250));
    s.assert_empty_and_balanced();
}

#[test]
fn a_chat_pays_at_least_the_minimum_and_at_most_the_deposit() {
    let s = setup();
    let id = s.chat();
    assert_eq!(s.client.end_chat(&id, &3).0, MIN_FEE);
    let id = s.chat();
    assert_eq!(s.client.end_chat(&id, &u64::MAX), (15 * USDC, 0));
    assert_eq!(s.client.get_call(&id).units, MAX_WORDS);
    s.assert_empty_and_balanced();
}

#[test]
fn both_sides_must_sign_the_word_count() {
    let s = setup();
    let id = s.chat();
    s.client.end_chat(&id, &50);
    let signed: std::vec::Vec<Address> = s.env.auths().into_iter().map(|a| a.0).collect();
    assert_eq!(signed.len(), 2);
    assert!(signed.contains(&s.agent) && signed.contains(&s.david));

    let id = s.call(); // any id will do for the refusals below
    s.client.end_call(&s.agent, &id);
    assert_eq!(
        s.client.try_end_chat(&id, &50),
        Err(Ok(Error::WrongBilling))
    );
}

#[test]
fn one_signature_is_not_enough_to_end_a_chat() {
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    let s = setup();
    let id = s.chat();
    for who in [&s.agent, &s.david] {
        s.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &s.client.address,
                fn_name: "end_chat",
                args: (id, 300u64).into_val(&s.env),
                sub_invokes: &[],
            },
        }]);
        assert!(s.client.try_end_chat(&id, &300).is_err());
    }
    assert_eq!(s.client.get_call(&id).status, CallStatus::Active);
}

#[test]
fn a_chat_cannot_be_ended_as_a_call_and_settles_only_once() {
    let s = setup();
    let id = s.chat();
    assert_eq!(
        s.client.try_end_call(&s.david, &id),
        Err(Ok(Error::WrongBilling))
    );
    s.client.end_chat(&id, &40);
    assert_eq!(
        s.client.try_end_chat(&id, &40),
        Err(Ok(Error::CallNotActive))
    );
    s.assert_empty_and_balanced();
}

#[test]
fn an_abandoned_chat_pays_the_minimum_after_its_time_limit() {
    let s = setup();
    let id = s.chat();
    s.wait(MAX_SECS);
    assert_eq!(
        s.client.try_claim_timeout(&id),
        Err(Ok(Error::NotTimedOut))
    );
    s.wait(1);
    s.env.set_auths(&[]);
    assert_eq!(s.client.claim_timeout(&id).0, MIN_FEE);
    s.assert_empty_and_balanced();
}

#[test]
fn the_word_rate_has_its_own_ceiling() {
    let s = setup();
    let start = |rate: i128, words: u64| {
        s.client
            .try_start_chat(&s.agent, &s.david, &rate, &MIN_FEE, &words, &MAX_SECS)
    };
    assert_eq!(start(WORD_RATE + 1, 100), Err(Ok(Error::RateTooHigh)));
    assert_eq!(start(WORD_RATE, 0), Err(Ok(Error::InvalidInput)));
    assert_eq!(start(WORD_RATE, 401), Err(Ok(Error::DailyCapExceeded)));
}
