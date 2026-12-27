#![no_std]
//! Escrow for expert help, paid from a company treasury: calls by the second, chats by the word.
//!
//! The treasury approves this contract once on the token (SEP-41 `approve`) and
//! gives each support agent a daily cap. After that an agent can start calls on
//! their own signature: the contract pulls a capped deposit, pays the expert and
//! returns the rest in one transaction. The ledger clock measures calls. A contract
//! cannot read a chat, so the payer and the expert must both sign the word count.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

const DAY_SECS: u64 = 86_400;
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
    ExpertNotVetted = 5,
    RateTooHigh = 6,
    DailyCapExceeded = 7,
    CallNotFound = 8,
    NotCallParty = 9,
    CallNotActive = 10,
    NotTimedOut = 11,
    AlreadyDisputed = 12,
    WrongBilling = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CallStatus {
    Active,
    Settled,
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
    pub max_rate_per_sec: i128,
    pub max_rate_per_word: i128,
    /// UTC day number that `spent` belongs to.
    pub day: u64,
    /// Settled payouts plus deposits still held by active calls.
    pub spent: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CallSession {
    pub agent: Address,
    pub expert: Address,
    pub billing: Billing,
    /// Price of one second or one word.
    pub rate: i128,
    pub min_fee: i128,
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

    /// Give an agent a daily budget and a rate ceiling. Set the cap to 0 to revoke.
    /// Changing a limit does not reset what the agent already spent today.
    pub fn set_agent_limit(
        env: Env,
        agent: Address,
        daily_cap: i128,
        max_rate_per_sec: i128,
        max_rate_per_word: i128,
    ) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        if daily_cap < 0 || max_rate_per_sec < 0 || max_rate_per_word < 0 {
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
                max_rate_per_sec,
                max_rate_per_word,
                day,
                spent,
            },
        );
        Ok(())
    }

    /// Add or remove a vetted expert. Without this list, a stolen agent key could
    /// pay any address up to the daily cap.
    pub fn set_expert(env: Env, expert: Address, vetted: bool) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        let key = DataKey::Expert(expert);
        if vetted {
            env.storage().persistent().set(&key, &true);
            extend(&env, &key);
        } else {
            env.storage().persistent().remove(&key);
        }
        Ok(())
    }

    /// Start a call: lock the most it can cost and start the clock. Returns the call id.
    pub fn start_call(
        env: Env,
        agent: Address,
        expert: Address,
        rate_per_sec: i128,
        min_fee: i128,
        max_duration_secs: u64,
    ) -> Result<u64, Error> {
        agent.require_auth();
        let terms = Terms {
            billing: Billing::PerSecond,
            rate: rate_per_sec,
            min_fee,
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
        rate_per_word: i128,
        min_fee: i128,
        max_words: u64,
        max_duration_secs: u64,
    ) -> Result<u64, Error> {
        agent.require_auth();
        let terms = Terms {
            billing: Billing::PerWord,
            rate: rate_per_word,
            min_fee,
            max_units: max_words,
            max_duration_secs,
        };
        open(&env, agent, expert, terms)
    }

    /// Hang up: pay the expert for the exact time and refund the treasury.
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

    /// End a chat: pay the expert for the words they wrote and refund the treasury.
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
    /// Open to anyone: the result is fixed by the ledger clock and money can only
    /// go to the expert and the treasury, so funds never depend on one key.
    /// An abandoned chat has no agreed word count, so the expert gets the minimum fee.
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

    pub fn is_expert(env: Env, expert: Address) -> bool {
        env.storage().persistent().has(&DataKey::Expert(expert))
    }

    pub fn get_call(env: Env, call_id: u64) -> Result<CallSession, Error> {
        load_call(&env, call_id)
    }
}

struct Terms {
    billing: Billing,
    rate: i128,
    min_fee: i128,
    max_units: u64,
    max_duration_secs: u64,
}

/// Check the terms against the agent's limits, then pull the deposit.
fn open(env: &Env, agent: Address, expert: Address, terms: Terms) -> Result<u64, Error> {
    let cfg = config(env)?;
    if terms.rate <= 0
        || terms.min_fee < 0
        || terms.max_units == 0
        || terms.max_duration_secs == 0
        || terms.max_duration_secs > MAX_CALL_SECS
        || agent == expert
    {
        return Err(Error::InvalidInput);
    }

    let mut limit = load_agent(env, &agent)?;
    let expert_key = DataKey::Expert(expert.clone());
    if !env.storage().persistent().has(&expert_key) {
        return Err(Error::ExpertNotVetted);
    }
    extend(env, &expert_key);

    let max_rate = match terms.billing {
        Billing::PerSecond => limit.max_rate_per_sec,
        Billing::PerWord => limit.max_rate_per_word,
    };
    if terms.rate > max_rate {
        return Err(Error::RateTooHigh);
    }
    let max_deposit = terms.rate
        .checked_mul(terms.max_units as i128)
        .ok_or(Error::InvalidInput)?
        .max(terms.min_fee);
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
            rate: terms.rate,
            min_fee: terms.min_fee,
            max_units: terms.max_units,
            max_duration_secs: terms.max_duration_secs,
            max_deposit,
            start_time: env.ledger().timestamp(),
            status: CallStatus::Active,
            units: 0,
            elapsed_secs: 0,
            payout: 0,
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
    let payout = (units as i128 * call.rate)
        .max(call.min_fee)
        .min(call.max_deposit);
    let refund = call.max_deposit - payout;

    // Give the unused part of the reservation back, but only to the day it came from.
    let mut limit = load_agent(env, &call.agent)?;
    if limit.day == call.start_time / DAY_SECS {
        limit.spent -= refund;
        save_agent(env, &call.agent, &limit);
    }

    // State first, transfers after.
    call.status = CallStatus::Settled;
    call.units = units;
    call.elapsed_secs = elapsed(env, &call);
    call.payout = payout;
    save_call(env, call_id, &call);
    extend_instance(env);

    let token = token::Client::new(env, &cfg.token);
    let this = env.current_contract_address();
    if payout > 0 {
        token.transfer(&this, &call.expert, &payout);
    }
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
