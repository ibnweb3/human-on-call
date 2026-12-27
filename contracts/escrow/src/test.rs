extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
};

const USDC: i128 = 10_000_000; // 7 decimals
const RATE: i128 = 300_000; // $0.03 per second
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
    client.set_agent_limit(&agent, &(20 * USDC), &(RATE * 2));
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
    s.client.set_agent_limit(&s.agent, &DEPOSIT, &RATE);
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
    s.client.set_agent_limit(&s.agent, &(50 * USDC), &RATE);
    assert_eq!(s.spent(), 100 * RATE);
}

#[test]
fn a_revoked_agent_cannot_start_but_open_calls_still_settle() {
    let s = setup();
    let id = s.call();
    s.client.set_agent_limit(&s.agent, &0, &RATE);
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
        s.client.try_set_agent_limit(&s.agent, &-1, &RATE),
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
    s.client.set_agent_limit(&s.agent, &(20 * USDC), &RATE);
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
        .try_set_agent_limit(&s.agent, &(99 * USDC), &RATE)
        .is_err());
    assert!(s.client.try_set_expert(&s.agent, &true).is_err());
    assert!(s
        .client
        .try_start_call(&s.agent, &s.david, &RATE, &MIN_FEE, &MAX_SECS)
        .is_err());
    assert!(s.client.try_end_call(&s.agent, &id).is_err());
}
