#![no_std]
//! Expert help paid from a company treasury, for the time or words actually used.
//!
//! The company offers an expert an hourly rate and the expert accepts it, both on chain.
//! Every call and chat is priced from that rate. An agent (the support desk or its AI)
//! opens cases on its own signature within a daily cap: the most a case can cost is
//! locked first, and what is not used goes back to the treasury when it ends.
//!
//! Earnings then wait in this contract. The company reviews the month and approves them
//! in one payment. It can hold a case back, but cannot take the money back alone. If it
//! does nothing for seven days after the month ends, the expert can collect.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Vec,
};

const DAY_SECS: u64 = 86_400;
const SECS_PER_HOUR: i128 = 3_600;
/// Turns an hourly rate into a price per word: 40 typed words a minute.
const WORDS_PER_HOUR: i128 = 2_400;
/// How long the company has to review a month after it ends.
const REVIEW_SECS: u64 = 7 * DAY_SECS;
/// Most cases one approval can cover, so it stays within the network's limits.
const MAX_BATCH: u32 = 20;
/// Longest call or chat an agent can open. Also bounds how long a deposit can sit idle.
const MAX_CALL_SECS: u64 = 3_600;
/// Keep state alive for 60 days, topped up whenever less than 30 remain (~5s ledgers).
const TTL_THRESHOLD: u32 = 518_400;
const TTL_EXTEND: u32 = 1_036_800;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidInput = 3,
    AgentNotAllowed = 4,
    NoAgreedRate = 5,
    RateMismatch = 6,
    DailyCapExceeded = 7,
    CallNotFound = 8,
    NotCallParty = 9,
    CallNotActive = 10,
    NotTimedOut = 11,
    AlreadyDisputed = 12,
    WrongBilling = 13,
    NotAwaitingPay = 14,
    ReviewOver = 15,
    ReviewOpen = 16,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CallStatus {
    Active,
    /// Ended. The earnings wait for the company's approval.
    Pending,
    /// The company questioned it. Only an approval or the expert can release the money.
    Held,
    Paid,
    /// The expert agreed to give the money back.
    Returned,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Billing {
    PerSecond,
    PerWord,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub token: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentLimit {
    pub daily_cap: i128,
    /// UTC day number that `spent` belongs to.
    pub day: u64,
    /// Earnings plus deposits still held by active calls.
    pub spent: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agreement {
    /// The hourly rate both sides signed. 0 means the expert cannot take new cases.
    pub per_hour: i128,
    /// A rate the company offered and the expert has not accepted. 0 means none.
    pub offered: i128,
    /// Earned and not paid out yet, including anything held.
    pub pending: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CallSession {
    pub agent: Address,
    pub expert: Address,
    pub billing: Billing,
    /// The agreed hourly rate when this case started.
    pub per_hour: i128,
    /// Most seconds or words that can be paid for.
    pub max_units: u64,
    pub max_duration_secs: u64,
    pub max_deposit: i128,
    pub start_time: u64,
    pub status: CallStatus,
    /// Seconds or words that were billed.
    pub units: u64,
    pub elapsed_secs: u64,
    pub payout: i128,
    /// After this time the expert can collect without an approval.
    pub review_by: u64,
    pub disputed: bool,
}

#[contracttype]
pub enum DataKey {
    Config,
    NextCallId,
    Agent(Address),
    Expert(Address),
    Call(u64),
}

#[contractevent]
pub struct CallStarted {
    #[topic]
    pub call_id: u64,
    pub agent: Address,
    pub expert: Address,
    pub deposit: i128,
}

#[contractevent]
pub struct CallSettled {
    #[topic]
    pub call_id: u64,
    pub units: u64,
    pub payout: i128,
    pub refund: i128,
}

#[contractevent]
pub struct RateAgreed {
    #[topic]
    pub expert: Address,
    pub per_hour: i128,
}

/// One payment for many cases.
#[contractevent]
pub struct ExpertPaid {
    #[topic]
    pub expert: Address,
    pub cases: u32,
    pub amount: i128,
}

#[contractevent]
pub struct CallDisputed {
    #[topic]
    pub call_id: u64,
    pub agent: Address,
    pub expert: Address,
}

#[contract]
pub struct HumanOnCallContract;

#[contractimpl]
impl HumanOnCallContract {
    /// Set the treasury (which is also the admin) and the payment token. One time only.
    pub fn init(env: Env, admin: Address, token: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage()
            .instance()
            .set(&DataKey::Config, &Config { admin, token });
        extend_instance(&env);
        Ok(())
    }

    /// Give an agent a daily budget. Set the cap to 0 to revoke.
    /// Changing a limit does not reset what the agent already spent today.
    pub fn set_agent_limit(env: Env, agent: Address, daily_cap: i128) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        if daily_cap < 0 {
            return Err(Error::InvalidInput);
        }
        let (day, spent) = match load_agent(&env, &agent) {
            Ok(l) => (l.day, l.spent),
            Err(_) => (today(&env), 0),
        };
        save_agent(
            &env,
            &agent,
            &AgentLimit {
                daily_cap,
                day,
                spent,
            },
        );
        Ok(())
    }

    /// The company offers an hourly rate. It changes nothing until the expert accepts.
    pub fn offer_rate(env: Env, expert: Address, per_hour: i128) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        if per_hour <= 0 {
            return Err(Error::InvalidInput);
        }
        let mut deal = load_deal(&env, &expert);
        deal.offered = per_hour;
        save_deal(&env, &expert, &deal);
        Ok(())
    }

    /// The expert accepts. They sign the amount, so an offer cannot change under them.
    pub fn accept_rate(env: Env, expert: Address, per_hour: i128) -> Result<(), Error> {
        expert.require_auth();
        let mut deal = load_deal(&env, &expert);
        if per_hour <= 0 || deal.offered != per_hour {
            return Err(Error::RateMismatch);
        }
        deal.per_hour = per_hour;
        deal.offered = 0;
        save_deal(&env, &expert, &deal);
        RateAgreed { expert, per_hour }.publish(&env);
        Ok(())
    }

    /// Stop sending cases to an expert. What they already earned stays theirs.
    pub fn end_agreement(env: Env, expert: Address) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        let mut deal = load_deal(&env, &expert);
        deal.per_hour = 0;
        deal.offered = 0;
        save_deal(&env, &expert, &deal);
        Ok(())
    }

    /// Start a call: lock the most it can cost and start the clock. Returns the call id.
    /// `per_hour` must be the agreed rate, so the agent signs the real price.
    pub fn start_call(
        env: Env,
        agent: Address,
        expert: Address,
        per_hour: i128,
        max_duration_secs: u64,
    ) -> Result<u64, Error> {
        agent.require_auth();
        let terms = Terms {
            billing: Billing::PerSecond,
            per_hour,
            max_units: max_duration_secs,
            max_duration_secs,
        };
        open(&env, agent, expert, terms)
    }

    /// Start a chat: lock the price of `max_words`. Returns an id shared with calls.
    pub fn start_chat(
        env: Env,
        agent: Address,
        expert: Address,
        per_hour: i128,
        max_words: u64,
        max_duration_secs: u64,
    ) -> Result<u64, Error> {
        agent.require_auth();
        let terms = Terms {
            billing: Billing::PerWord,
            per_hour,
            max_units: max_words,
            max_duration_secs,
        };
        open(&env, agent, expert, terms)
    }

    /// Hang up: add the exact time to the expert's balance and refund the treasury.
    /// `caller` must be this call's agent or expert, and must sign.
    pub fn end_call(env: Env, caller: Address, call_id: u64) -> Result<(i128, i128), Error> {
        caller.require_auth();
        let call = load_call(&env, call_id)?;
        if caller != call.agent && caller != call.expert {
            return Err(Error::NotCallParty);
        }
        if call.billing != Billing::PerSecond {
            return Err(Error::WrongBilling);
        }
        let seconds = elapsed(&env, &call);
        settle(&env, call_id, call, seconds)
    }

    /// End a chat: add the words the expert wrote to their balance and refund the treasury.
    /// The payer and the expert must both sign the same count, so neither can change it alone.
    pub fn end_chat(env: Env, call_id: u64, words: u64) -> Result<(i128, i128), Error> {
        let call = load_call(&env, call_id)?;
        call.agent.require_auth();
        call.expert.require_auth();
        if call.billing != Billing::PerWord {
            return Err(Error::WrongBilling);
        }
        settle(&env, call_id, call, words)
    }

    /// Settle a call that ran past its limit, e.g. both browsers crashed.
    /// Open to anyone: the result is fixed by the ledger clock, so funds never depend on
    /// one key. An abandoned chat has no agreed word count, so it earns nothing.
    pub fn claim_timeout(env: Env, call_id: u64) -> Result<(i128, i128), Error> {
        let call = load_call(&env, call_id)?;
        if env.ledger().timestamp() <= call.start_time + call.max_duration_secs {
            return Err(Error::NotTimedOut);
        }
        let units = match call.billing {
            Billing::PerSecond => elapsed(&env, &call),
            Billing::PerWord => 0,
        };
        settle(&env, call_id, call, units)
    }

    /// The company approves reviewed cases, held ones included, and pays them in one transfer.
    pub fn approve(env: Env, expert: Address, call_ids: Vec<u64>) -> Result<i128, Error> {
        config(&env)?.admin.require_auth();
        pay_out(&env, expert, call_ids, |call| {
            match call.status {
                CallStatus::Pending | CallStatus::Held => Ok(()),
                _ => Err(Error::NotAwaitingPay),
            }
        })
    }

    /// The review time passed with no answer: pay the expert anyway. Held cases are left out.
    /// Open to anyone, because the money can only go to the expert.
    pub fn collect(env: Env, expert: Address, call_ids: Vec<u64>) -> Result<i128, Error> {
        let now = env.ledger().timestamp();
        pay_out(&env, expert, call_ids, |call| {
            if call.status != CallStatus::Pending {
                return Err(Error::NotAwaitingPay);
            }
            if now <= call.review_by {
                return Err(Error::ReviewOpen);
            }
            Ok(())
        })
    }

    /// The company questions a case. The money stays locked: approve it later, or the
    /// expert gives it back. Only possible while the review is open.
    pub fn hold(env: Env, call_id: u64) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        let mut call = load_call(&env, call_id)?;
        if call.status != CallStatus::Pending {
            return Err(Error::NotAwaitingPay);
        }
        if env.ledger().timestamp() > call.review_by {
            return Err(Error::ReviewOver);
        }
        call.status = CallStatus::Held;
        save_call(&env, call_id, &call);
        Ok(())
    }

    /// The expert agrees a held case should not be paid. The money goes back to the treasury.
    pub fn give_back(env: Env, call_id: u64) -> Result<i128, Error> {
        let mut call = load_call(&env, call_id)?;
        call.expert.require_auth();
        if call.status != CallStatus::Held {
            return Err(Error::NotAwaitingPay);
        }
        call.status = CallStatus::Returned;
        save_call(&env, call_id, &call);
        let mut deal = load_deal(&env, &call.expert);
        deal.pending -= call.payout;
        save_deal(&env, &call.expert, &deal);
        let cfg = config(&env)?;
        let this = env.current_contract_address();
        token::Client::new(&env, &cfg.token).transfer(&this, &cfg.admin, &call.payout);
        Ok(call.payout)
    }

    /// Agent marks a call for quality review. Records it and emits an event;
    /// it does not move or claw back money.
    pub fn flag_dispute(env: Env, call_id: u64) -> Result<(), Error> {
        let mut call = load_call(&env, call_id)?;
        call.agent.require_auth();
        if call.disputed {
            return Err(Error::AlreadyDisputed);
        }
        call.disputed = true;
        save_call(&env, call_id, &call);
        CallDisputed {
            call_id,
            agent: call.agent,
            expert: call.expert,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get_config(env: Env) -> Result<Config, Error> {
        config(&env)
    }

    /// The agent's limit, with `spent` already reset if a new UTC day has begun.
    pub fn get_agent(env: Env, agent: Address) -> Result<AgentLimit, Error> {
        load_agent(&env, &agent)
    }

    /// The agreed rate, any open offer, and what is waiting to be paid.
    pub fn get_expert(env: Env, expert: Address) -> Agreement {
        load_deal(&env, &expert)
    }

    pub fn get_call(env: Env, call_id: u64) -> Result<CallSession, Error> {
        load_call(&env, call_id)
    }
}

struct Terms {
    billing: Billing,
    per_hour: i128,
    max_units: u64,
    max_duration_secs: u64,
}

/// Check the terms against the agent's limits, then pull the deposit.
fn open(env: &Env, agent: Address, expert: Address, terms: Terms) -> Result<u64, Error> {
    let cfg = config(env)?;
    if terms.max_units == 0
        || terms.max_duration_secs == 0
        || terms.max_duration_secs > MAX_CALL_SECS
        || agent == expert
    {
        return Err(Error::InvalidInput);
    }

    let mut limit = load_agent(env, &agent)?;
    let agreed = load_deal(env, &expert).per_hour;
    if agreed == 0 {
        return Err(Error::NoAgreedRate);
    }
    if terms.per_hour != agreed {
        return Err(Error::RateMismatch);
    }
    let max_deposit = price(&terms.billing, agreed, terms.max_units)?;
    if max_deposit == 0 {
        return Err(Error::InvalidInput);
    }
    if max_deposit > limit.daily_cap - limit.spent {
        return Err(Error::DailyCapExceeded);
    }

    // Reserve the whole deposit now, so parallel calls cannot overshoot the cap.
    limit.spent += max_deposit;
    save_agent(env, &agent, &limit);

    let call_id: u64 = env
        .storage()
        .instance()
        .get(&DataKey::NextCallId)
        .unwrap_or(1);
    env.storage()
        .instance()
        .set(&DataKey::NextCallId, &(call_id + 1));
    save_call(
        env,
        call_id,
        &CallSession {
            agent: agent.clone(),
            expert: expert.clone(),
            billing: terms.billing,
            per_hour: terms.per_hour,
            max_units: terms.max_units,
            max_duration_secs: terms.max_duration_secs,
            max_deposit,
            start_time: env.ledger().timestamp(),
            status: CallStatus::Active,
            units: 0,
            elapsed_secs: 0,
            payout: 0,
            review_by: 0,
            disputed: false,
        },
    );
    extend_instance(env);

    // Uses the allowance the treasury gave this contract, so no treasury signature here.
    let this = env.current_contract_address();
    token::Client::new(env, &cfg.token).transfer_from(
        &this,
        &cfg.admin,
        &this,
        &max_deposit,
    );

    CallStarted {
        call_id,
        agent,
        expert,
        deposit: max_deposit,
    }
    .publish(env);
    Ok(call_id)
}

fn price(billing: &Billing, per_hour: i128, units: u64) -> Result<i128, Error> {
    let units_per_hour = match billing {
        Billing::PerSecond => SECS_PER_HOUR,
        Billing::PerWord => WORDS_PER_HOUR,
    };
    let total = per_hour
        .checked_mul(units as i128)
        .ok_or(Error::InvalidInput)?;
    Ok(total / units_per_hour)
}

/// Pay every listed case to the expert in one transfer. `check` decides if a case may be paid.
fn pay_out(
    env: &Env,
    expert: Address,
    call_ids: Vec<u64>,
    check: impl Fn(&CallSession) -> Result<(), Error>,
) -> Result<i128, Error> {
    let cfg = config(env)?;
    if call_ids.is_empty() || call_ids.len() > MAX_BATCH {
        return Err(Error::InvalidInput);
    }
    let mut amount = 0;
    for id in call_ids.iter() {
        let mut call = load_call(env, id)?;
        if call.expert != expert {
            return Err(Error::NotCallParty);
        }
        check(&call)?;
        call.status = CallStatus::Paid; // also stops the same id counting twice
        amount += call.payout;
        save_call(env, id, &call);
    }
    let mut deal = load_deal(env, &expert);
    deal.pending -= amount;
    save_deal(env, &expert, &deal);
    extend_instance(env);
    if amount > 0 {
        token::Client::new(env, &cfg.token).transfer(
            &env.current_contract_address(),
            &expert,
            &amount,
        );
    }
    ExpertPaid {
        expert,
        cases: call_ids.len(),
        amount,
    }
    .publish(env);
    Ok(amount)
}

/// The first second of the next calendar month, in UTC.
fn month_end(timestamp: u64) -> u64 {
    // Counts in years that start in March, so a leap day falls at the end of a year.
    let day = timestamp / DAY_SECS + 719_468; // days since 1 March of year 0
    let day_of_era = day % 146_097;
    let year = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year + year / 4 - year / 100);
    let month = (5 * day_of_year + 2) / 153; // 0 is March
    let next = if month == 11 {
        // February: the next March starts a new year in this count.
        let y = day / 146_097 * 400 + year + 1;
        365 * y + y / 4 - y / 100 + y / 400
    } else {
        day - day_of_year + (153 * (month + 1) + 2) / 5
    };
    (next - 719_468) * DAY_SECS
}

fn elapsed(env: &Env, call: &CallSession) -> u64 {
    (env.ledger().timestamp() - call.start_time).min(call.max_duration_secs)
}

fn settle(
    env: &Env,
    call_id: u64,
    mut call: CallSession,
    units: u64,
) -> Result<(i128, i128), Error> {
    if call.status != CallStatus::Active {
        return Err(Error::CallNotActive);
    }
    let cfg = config(env)?;
    let units = units.min(call.max_units);
    let payout = price(&call.billing, call.per_hour, units)?;
    let refund = call.max_deposit - payout;

    // Give the unused part of the reservation back, but only to the day it came from.
    let mut limit = load_agent(env, &call.agent)?;
    if limit.day == call.start_time / DAY_SECS {
        limit.spent -= refund;
        save_agent(env, &call.agent, &limit);
    }

    // State first, transfers after. The earnings stay here until they are approved.
    call.status = CallStatus::Pending;
    call.units = units;
    call.elapsed_secs = elapsed(env, &call);
    call.payout = payout;
    call.review_by = month_end(env.ledger().timestamp()) + REVIEW_SECS;
    save_call(env, call_id, &call);
    let mut deal = load_deal(env, &call.expert);
    deal.pending += payout;
    save_deal(env, &call.expert, &deal);
    extend_instance(env);

    let token = token::Client::new(env, &cfg.token);
    let this = env.current_contract_address();
    if refund > 0 {
        token.transfer(&this, &cfg.admin, &refund);
    }
    CallSettled {
        call_id,
        units,
        payout,
        refund,
    }
    .publish(env);
    Ok((payout, refund))
}

fn today(env: &Env) -> u64 {
    env.ledger().timestamp() / DAY_SECS
}

fn config(env: &Env) -> Result<Config, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)
}

fn load_agent(env: &Env, agent: &Address) -> Result<AgentLimit, Error> {
    let mut limit: AgentLimit = env
        .storage()
        .persistent()
        .get(&DataKey::Agent(agent.clone()))
        .ok_or(Error::AgentNotAllowed)?;
    let day = today(env);
    if limit.day != day {
        limit.day = day;
        limit.spent = 0;
    }
    Ok(limit)
}

fn save_agent(env: &Env, agent: &Address, limit: &AgentLimit) {
    let key = DataKey::Agent(agent.clone());
    env.storage().persistent().set(&key, limit);
    extend(env, &key);
}

fn load_deal(env: &Env, expert: &Address) -> Agreement {
    env.storage()
        .persistent()
        .get(&DataKey::Expert(expert.clone()))
        .unwrap_or(Agreement {
            per_hour: 0,
            offered: 0,
            pending: 0,
        })
}

fn save_deal(env: &Env, expert: &Address, deal: &Agreement) {
    let key = DataKey::Expert(expert.clone());
    env.storage().persistent().set(&key, deal);
    extend(env, &key);
}

fn load_call(env: &Env, call_id: u64) -> Result<CallSession, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Call(call_id))
        .ok_or(Error::CallNotFound)
}

fn save_call(env: &Env, call_id: u64, call: &CallSession) {
    let key = DataKey::Call(call_id);
    env.storage().persistent().set(&key, call);
    extend(env, &key);
}

fn extend(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

#[cfg(test)]
mod test;
