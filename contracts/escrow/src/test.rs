extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
};

const USDC: i128 = 10_000_000; // 7 decimals
const HOURLY: i128 = 108 * USDC;
const RATE: i128 = 300_000; // which is $0.03 a second
const WORD_RATE: i128 = 450_000; // and $0.045 a word
const MAX_WORDS: u64 = 300;
const CHAT_DEPOSIT: i128 = MAX_WORDS as i128 * WORD_RATE; // $13.50
const MAX_SECS: u64 = 300; // $9.00 deposit
const DEPOSIT: i128 = 9 * USDC;
const START: u64 = 1_798_329_600; // 27 Dec 2026, 00:00 UTC, so a test day has room to run
const JANUARY: u64 = 1_798_761_600; // 1 Jan 2027, 00:00 UTC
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
            .start_call(&self.agent, &self.david, &HOURLY, &MAX_SECS)
    }
    fn chat(&self) -> u64 {
        self.client.start_chat(
            &self.agent,
            &self.david,
            &HOURLY,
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
    fn pending(&self) -> i128 {
        self.client.get_expert(&self.david).pending
    }
    fn ids(&self, ids: &[u64]) -> Vec<u64> {
        Vec::from_slice(&self.env, ids)
    }
    fn earn(&self, secs: u64) -> u64 {
        let id = self.call();
        self.wait(secs);
        self.client.end_call(&self.agent, &id);
        id
    }
    /// With no case open, the contract holds exactly what the expert is owed. Nothing is lost.
    fn assert_balanced(&self) {
        let held = self.token.balance(&self.client.address);
        assert_eq!(held, self.pending());
        assert_eq!(
            self.token.balance(&self.treasury) + self.token.balance(&self.david) + held,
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
    client.set_agent_limit(&agent, &(20 * USDC));
    client.offer_rate(&david, &HOURLY);
    client.accept_rate(&david, &HOURLY);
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
fn a_call_adds_the_exact_time_to_the_balance_and_refunds_the_rest() {
    let s = setup();
    let id = s.call();
    assert_eq!(s.token.balance(&s.client.address), DEPOSIT);
    assert_eq!(s.spent(), DEPOSIT);

    s.wait(90);
    let (payout, refund) = s.client.end_call(&s.agent, &id);

    assert_eq!(payout, 90 * RATE); // $2.70
    assert_eq!(refund, DEPOSIT - payout);
    assert_eq!(s.pending(), payout);
    assert_eq!(s.token.balance(&s.david), 0); // nothing is paid before it is approved
    assert_eq!(s.spent(), payout);
    let call = s.client.get_call(&id);
    assert_eq!(call.status, CallStatus::Pending);
    assert_eq!((call.elapsed_secs, call.payout), (90, payout));
    s.assert_balanced();
}

#[test]
fn late_hangup_never_costs_more_than_the_deposit() {
    let s = setup();
    let id = s.call();
    s.wait(MAX_SECS * 10);
    assert_eq!(s.client.end_call(&s.agent, &id), (DEPOSIT, 0));
    assert_eq!(s.client.get_call(&id).elapsed_secs, MAX_SECS);
    s.assert_balanced();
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
    s.assert_balanced();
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
    s.assert_balanced();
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
        .try_start_call(&s.agent, &s.david, &HOURLY, &MAX_SECS);
    assert_eq!(blocked, Err(Ok(Error::DailyCapExceeded)));

    // Ending a call frees the unused part of its reservation.
    s.wait(60);
    s.client.end_call(&s.agent, &first);
    s.call();
}

#[test]
fn a_call_that_exactly_fills_the_cap_is_allowed() {
    let s = setup();
    s.client.set_agent_limit(&s.agent, &DEPOSIT);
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
    s.assert_balanced();
}

#[test]
fn raising_a_limit_keeps_what_was_spent_today() {
    let s = setup();
    let id = s.call();
    s.wait(100);
    s.client.end_call(&s.agent, &id);
    s.client.set_agent_limit(&s.agent, &(50 * USDC));
    assert_eq!(s.spent(), 100 * RATE);
}

#[test]
fn a_revoked_agent_cannot_start_but_open_calls_still_settle() {
    let s = setup();
    let id = s.call();
    s.client.set_agent_limit(&s.agent, &0);
    let blocked = s
        .client
        .try_start_call(&s.agent, &s.david, &HOURLY, &MAX_SECS);
    assert_eq!(blocked, Err(Ok(Error::DailyCapExceeded)));
    s.wait(60);
    s.client.end_call(&s.david, &id);
    s.assert_balanced();
}

#[test]
fn rate_agent_and_expert_are_checked() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let start = |agent: &Address, expert: &Address, per_hour: i128| {
        s.client.try_start_call(agent, expert, &per_hour, &MAX_SECS)
    };
    assert_eq!(start(&s.agent, &s.david, HOURLY + 1), Err(Ok(Error::RateMismatch)));
    assert_eq!(start(&stranger, &s.david, HOURLY), Err(Ok(Error::AgentNotAllowed)));
    assert_eq!(start(&s.agent, &stranger, HOURLY), Err(Ok(Error::NoAgreedRate)));
    let id = s.earn(60);
    s.client.end_agreement(&s.david);
    assert_eq!(start(&s.agent, &s.david, HOURLY), Err(Ok(Error::NoAgreedRate)));
    assert_eq!(s.client.approve(&s.david, &s.ids(&[id])), 60 * RATE); // already earned
}

#[test]
fn bad_input_is_rejected() {
    let s = setup();
    let bad = Err(Ok(Error::InvalidInput));
    let start = |secs: u64| s.client.try_start_call(&s.agent, &s.david, &HOURLY, &secs);
    assert_eq!(start(0), bad);
    assert_eq!(start(MAX_CALL_SECS + 1), bad);
    assert_eq!(s.client.try_offer_rate(&s.david, &0), Err(Ok(Error::InvalidInput)));
    assert_eq!(s.client.try_set_agent_limit(&s.agent, &-1), Err(Ok(Error::InvalidInput)));
    assert_eq!(s.client.try_approve(&s.david, &s.ids(&[])), Err(Ok(Error::InvalidInput)));
    assert_eq!(s.client.try_approve(&s.david, &s.ids(&[1; 21])), Err(Ok(Error::InvalidInput)));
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
        .try_start_call(&s.agent, &s.david, &HOURLY, &MAX_SECS);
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
    let id = s.earn(10);

    // Record who the contract asked to sign for each action.
    let signer = |who: &Address| {
        let auths = s.env.auths();
        assert_eq!(auths.len(), 1);
        assert_eq!(&auths[0].0, who);
    };
    s.client.set_agent_limit(&s.agent, &(20 * USDC));
    signer(&s.treasury);
    s.client.offer_rate(&s.david, &HOURLY);
    signer(&s.treasury);
    s.client.accept_rate(&s.david, &HOURLY);
    signer(&s.david);
    let (first, second) = (s.earn(10), s.earn(10));
    s.client.hold(&first);
    signer(&s.treasury);
    s.client.give_back(&first);
    signer(&s.david);
    s.client.approve(&s.david, &s.ids(&[second]));
    signer(&s.treasury);
    s.client
        .start_call(&s.agent, &s.david, &HOURLY, &MAX_SECS);
    signer(&s.agent);
    s.client.flag_dispute(&id);
    signer(&s.agent);

    // With no signatures at all, everything is refused.
    s.env.set_auths(&[]);
    assert!(s
        .client
        .try_set_agent_limit(&s.agent, &(99 * USDC))
        .is_err());
    assert!(s.client.try_offer_rate(&s.david, &1).is_err());
    assert!(s.client.try_accept_rate(&s.david, &1).is_err());
    assert!(s.client.try_approve(&s.david, &s.ids(&[id])).is_err());
    assert!(s.client.try_hold(&id).is_err());
    assert!(s
        .client
        .try_start_call(&s.agent, &s.david, &HOURLY, &MAX_SECS)
        .is_err());
    assert!(s.client.try_end_call(&s.agent, &id).is_err());
}

#[test]
fn a_chat_pays_by_the_word_however_long_it_takes() {
    let s = setup();
    let id = s.chat();
    assert_eq!(s.token.balance(&s.client.address), CHAT_DEPOSIT);
    s.wait(250);
    let (payout, refund) = s.client.end_chat(&id, &84);
    assert_eq!(payout, 84 * WORD_RATE); // $3.78
    assert_eq!(refund, CHAT_DEPOSIT - payout);
    assert_eq!(s.spent(), payout);
    let chat = s.client.get_call(&id);
    assert_eq!((chat.units, chat.elapsed_secs), (84, 250));
    s.assert_balanced();
}

#[test]
fn a_silent_chat_earns_nothing_and_a_long_one_stops_at_the_limit() {
    let s = setup();
    let id = s.chat();
    assert_eq!(s.client.end_chat(&id, &0), (0, CHAT_DEPOSIT));
    let id = s.chat();
    assert_eq!(s.client.end_chat(&id, &u64::MAX), (CHAT_DEPOSIT, 0));
    assert_eq!(s.client.get_call(&id).units, MAX_WORDS);
    s.assert_balanced();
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
    s.assert_balanced();
}

#[test]
fn an_abandoned_chat_earns_nothing_after_its_time_limit() {
    let s = setup();
    let id = s.chat();
    s.wait(MAX_SECS);
    assert_eq!(
        s.client.try_claim_timeout(&id),
        Err(Ok(Error::NotTimedOut))
    );
    s.wait(1);
    s.env.set_auths(&[]);
    assert_eq!(s.client.claim_timeout(&id).0, 0);
    s.assert_balanced();
}

#[test]
fn a_new_rate_needs_the_expert_and_only_touches_new_cases() {
    let s = setup();
    let old = s.call();
    s.client.offer_rate(&s.david, &(150 * USDC));
    assert_eq!(s.client.get_expert(&s.david).per_hour, HOURLY); // only an offer so far
    assert_eq!(
        s.client.try_accept_rate(&s.david, &(200 * USDC)),
        Err(Ok(Error::RateMismatch))
    );
    s.client.accept_rate(&s.david, &(150 * USDC));
    let deal = s.client.get_expert(&s.david);
    assert_eq!((deal.per_hour, deal.offered), (150 * USDC, 0));
    s.wait(60);
    assert_eq!(s.client.end_call(&s.agent, &old).0, 60 * RATE);
    let new = s.client.start_call(&s.agent, &s.david, &(150 * USDC), &60);
    s.wait(60);
    assert_eq!(s.client.end_call(&s.agent, &new).0, 150 * USDC / 60);
}

#[test]
fn an_approval_pays_many_cases_at_once_and_never_twice() {
    let s = setup();
    let (a, b, c) = (s.earn(60), s.earn(30), s.earn(20));
    assert_eq!(s.pending(), 110 * RATE);
    assert_eq!(s.client.approve(&s.david, &s.ids(&[a, b])), 90 * RATE);
    assert_eq!(s.token.balance(&s.david), 90 * RATE);
    assert_eq!(s.pending(), 20 * RATE);
    let no = Err(Ok(Error::NotAwaitingPay));
    assert_eq!(s.client.try_approve(&s.david, &s.ids(&[a])), no);
    assert_eq!(s.client.try_approve(&s.david, &s.ids(&[c, c])), no);
    assert_eq!(s.pending(), 20 * RATE); // the refused batch changed nothing
    s.assert_balanced();
    let open = s.call();
    assert_eq!(s.client.try_approve(&s.david, &s.ids(&[open])), no);
    assert_eq!(
        s.client.try_approve(&s.agent, &s.ids(&[c])),
        Err(Ok(Error::NotCallParty))
    );
}

#[test]
fn a_held_case_moves_only_with_an_approval_or_the_experts_consent() {
    let s = setup();
    let (a, b) = (s.earn(60), s.earn(60));
    s.client.hold(&a);
    s.client.hold(&b);
    s.env.ledger().set_timestamp(JANUARY + REVIEW_SECS + 1);
    assert_eq!(
        s.client.try_collect(&s.david, &s.ids(&[a])),
        Err(Ok(Error::NotAwaitingPay))
    );
    assert_eq!(s.client.give_back(&a), 60 * RATE);
    assert_eq!(s.client.approve(&s.david, &s.ids(&[b])), 60 * RATE);
    assert_eq!(s.client.get_call(&a).status, CallStatus::Returned);
    assert_eq!(s.pending(), 0);
    s.assert_balanced();
}

#[test]
fn the_expert_can_collect_seven_days_after_the_month_ends() {
    let s = setup();
    let id = s.earn(60);
    assert_eq!(s.client.get_call(&id).review_by, JANUARY + REVIEW_SECS);
    s.env.ledger().set_timestamp(JANUARY + REVIEW_SECS);
    assert_eq!(
        s.client.try_collect(&s.david, &s.ids(&[id])),
        Err(Ok(Error::ReviewOpen))
    );
    s.wait(1);
    assert_eq!(s.client.try_hold(&id), Err(Ok(Error::ReviewOver)));
    s.env.set_auths(&[]);
    assert_eq!(s.client.collect(&s.david, &s.ids(&[id])), 60 * RATE);
    assert_eq!(s.token.balance(&s.david), 60 * RATE);
    s.assert_balanced();
}

#[test]
fn months_end_on_the_right_day() {
    let ends = [
        (START, JANUARY),
        (JANUARY, 1_801_440_000),           // 1 Jan 2027 -> 1 Feb 2027
        (JANUARY - 1, JANUARY),             // the last second of December
        (1_801_440_000, 1_803_859_200),     // February 2027 has 28 days
        (1_835_395_200, 1_835_481_600),     // 29 Feb 2028 -> 1 Mar 2028
        (1_803_859_200, 1_806_537_600),     // March 2027 has 31 days
        (1_806_537_600, 1_809_129_600),     // April 2027 has 30 days
    ];
    for (at, end) in ends {
        assert_eq!(month_end(at), end);
    }
}
