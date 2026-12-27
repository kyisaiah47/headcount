//! Headcount: money for a group trip that sorts itself out.
//!
//! Every family gets its own payment address. They all lead to this one
//! contract, and the number inside the address says which trip and which place
//! the money is for. Nobody types a reference and nobody runs a server:
//! whoever hands in the payment's receipt (see Postmark) gets it counted.
//!
//! The rules are agreed before the first payment. The organiser cannot pay
//! anyone who is not on the list, and cannot approve their own payouts. If the
//! trip is called off, the money goes back to the addresses it came from.
#![no_std]

mod money;
#[cfg(test)]
mod test;
mod types;

pub use types::*;

use postmark_interface::{Payment, PostmarkClient, Receipt};
use soroban_sdk::{contract, contractimpl, Address, Env, String, Vec};

/// Room for a receipt to arrive after the due date before the goal counts as
/// missed. Whether a payment is on time depends on when it was made, not on
/// when its receipt was handed in.
pub const GRACE_SECONDS: u64 = 60 * 60;

/// A place can be paid in this many parts, by different people. Each part must
/// be at least that fraction of the price, or all that is still missing.
///
/// This keeps every refund small enough for one transaction. A plain limit on
/// senders would not do: eight tiny payments from a prankster would use it up
/// and lock the real family out.
pub const MAX_PARTS: u32 = 8;

pub const MAX_FAMILIES: u32 = 1_000;
/// Limit for each of the payee and approver lists.
pub const MAX_LIST: u32 = 10;
pub const MAX_REASON: u32 = 100;

const DAY_IN_LEDGERS: u32 = 17_280;
const KEEP: u32 = 120 * DAY_IN_LEDGERS;
const RENEW_BELOW: u32 = 60 * DAY_IN_LEDGERS;

#[contract]
pub struct Headcount;

#[contractimpl]
impl Headcount {
    pub fn __constructor(env: Env, postmark: Address) {
        env.storage().instance().set(&Key::Postmark, &postmark);
        env.storage().instance().set(&Key::Trips, &0u32);
    }

    pub fn postmark(env: Env) -> Address {
        env.storage().instance().get(&Key::Postmark).unwrap()
    }

    /// Starts a trip and returns its number.
    pub fn start(env: Env, plan: Plan) -> Result<u32, Error> {
        plan.organiser.require_auth();
        check_plan(&env, &plan)?;

        let trip: u32 = env.storage().instance().get(&Key::Trips).unwrap_or(0) + 1;
        env.storage().instance().set(&Key::Trips, &trip);
        env.storage().instance().extend_ttl(RENEW_BELOW, KEEP);

        let organiser = plan.organiser.clone();
        let started = env.ledger().timestamp();
        save(
            &env,
            &Key::Trip(trip),
            &Trip { plan, started, collected: 0, spent: 0, payouts: 0, called_off: false },
        );
        TripStarted { trip, organiser }.publish(&env);
        Ok(trip)
    }

    /// Counts the payments a receipt proves. Anyone can hand one in, and it
    /// does not matter who: the money goes where the payer sent it.
    ///
    /// `token` is the token that was sent, which need not be the trip's.
    /// Money that cannot be counted goes straight back to its sender.
    pub fn hand_in(env: Env, receipt: Receipt, token: Address) -> Vec<Outcome> {
        let me = env.current_contract_address();
        let payments =
            PostmarkClient::new(&env, &Self::postmark(env.clone())).check(&receipt, &token, &me);

        let mut outcomes = Vec::new(&env);
        for payment in payments {
            outcomes.push_back(handle(&env, &payment, &token));
        }
        outcomes
    }

    /// Asks the approvers to pay someone on the agreed list.
    pub fn ask_payout(
        env: Env,
        trip: u32,
        payee: Address,
        amount: i128,
        reason: String,
    ) -> Result<u32, Error> {
        let mut t = load_trip(&env, trip)?;
        t.plan.organiser.require_auth();
        check_spendable(&t, amount)?;
        if !t.plan.payees.contains(&payee) {
            return Err(Error::NotAnAgreedPayee);
        }
        if reason.len() > MAX_REASON {
            return Err(Error::ReasonTooLong);
        }

        t.payouts += 1;
        let payout = t.payouts;
        save(&env, &Key::Trip(trip), &t);
        PayoutAsked { trip, payout, payee: payee.clone(), amount }.publish(&env);
        let approved_by = Vec::new(&env);
        save(
            &env,
            &Key::Payout(trip, payout),
            &Payout { payee, amount, reason, approved_by, done: false },
        );
        Ok(payout)
    }

    /// Approves a payout. The last approval needed sends the money.
    pub fn approve(env: Env, trip: u32, payout: u32, approver: Address) -> Result<bool, Error> {
        approver.require_auth();
        let mut t = load_trip(&env, trip)?;
        let mut p = Self::payout(env.clone(), trip, payout)?;
        if !t.plan.approvers.contains(&approver) {
            return Err(Error::NotAnApprover);
        }
        if p.done {
            return Err(Error::AlreadyPaidOut);
        }
        if p.approved_by.contains(&approver) {
            return Err(Error::AlreadyApproved);
        }
        check_spendable(&t, p.amount)?;

        p.approved_by.push_back(approver);
        p.done = p.approved_by.len() >= t.plan.approvals_needed;
        save(&env, &Key::Payout(trip, payout), &p);
        if p.done {
            t.spent += p.amount;
            save(&env, &Key::Trip(trip), &t);
            money::send(&env, &t.plan.token, &p.payee, p.amount);
            PayoutSent { trip, payout, payee: p.payee, amount: p.amount }.publish(&env);
        }
        Ok(p.done)
    }

    /// Calls the trip off, which opens refunds.
    ///
    /// The organiser can do it any time. Anyone else can once the goal was
    /// missed, or once the end date has passed: an organiser who vanishes
    /// cannot trap the money.
    pub fn call_off(env: Env, trip: u32, caller: Address) -> Result<(), Error> {
        caller.require_auth();
        let mut t = load_trip(&env, trip)?;
        if t.called_off {
            return Err(Error::CalledOff);
        }
        let now = env.ledger().timestamp();
        let goal_missed = t.collected < t.plan.goal && now > t.plan.due + GRACE_SECONDS;
        if caller != t.plan.organiser && !goal_missed && now <= t.plan.ends {
            return Err(Error::TooEarly);
        }
        t.called_off = true;
        save(&env, &Key::Trip(trip), &t);
        TripCalledOff { trip, left: t.left() }.publish(&env);
        Ok(())
    }

    /// Sends one family's money back to whoever paid it. Anyone can call this
    /// for anyone. If some was already spent, every family gets the same part
    /// of what it paid. Returns how much went back.
    pub fn refund(env: Env, trip: u32, family: u32) -> Result<i128, Error> {
        let mut t = load_trip(&env, trip)?;
        if !t.called_off {
            return Err(Error::StillOn);
        }
        let mut f = Self::family(env.clone(), trip, family)?;

        let mut total = 0;
        let mut unpaid = Vec::new(&env);
        for share in f.shares.iter() {
            // Dividing what is left by who is left leaves no dust behind.
            let amount = money::portion(&env, share.amount, t.left(), t.collected);
            if !money::try_send(&env, &t.plan.token, &share.from, amount) {
                unpaid.push_back(share); // can be tried again later
                continue;
            }
            t.collected -= share.amount;
            t.spent -= share.amount - amount;
            total += amount;
            Refunded { trip, family, to: share.from, amount }.publish(&env);
        }
        f.shares = unpaid;
        f.refunded += total;
        save(&env, &Key::Family(trip, family), &f);
        save(&env, &Key::Trip(trip), &t);
        Ok(total)
    }

    pub fn trip(env: Env, trip: u32) -> Result<Trip, Error> {
        load_trip(&env, trip)
    }

    pub fn family(env: Env, trip: u32, family: u32) -> Result<Family, Error> {
        let t = load_trip(&env, trip)?;
        if family == 0 || family > t.plan.families {
            return Err(Error::NoSuchFamily);
        }
        Ok(load_family(&env, trip, family))
    }

    pub fn payout(env: Env, trip: u32, payout: u32) -> Result<Payout, Error> {
        env.storage().persistent().get(&Key::Payout(trip, payout)).ok_or(Error::NoSuchPayout)
    }
}

/// Works out what one payment was for, then counts it or sends it back.
fn handle(env: &Env, payment: &Payment, token: &Address) -> Outcome {
    let (trip, family) = place(payment.id.unwrap_or(0));
    let mut outcome =
        Outcome { trip, family, counted: 0, returned: 0, verdict: Verdict::SeenBefore };

    let handled = Key::Handled(payment.tx.clone(), payment.event);
    if env.storage().persistent().has(&handled) {
        return outcome;
    }

    let (verdict, counted) = judge(env, payment, token, trip, family);
    let returned = payment.amount - counted;
    if !money::try_send(env, token, &payment.from, returned) {
        outcome.verdict = Verdict::CouldNotReturn;
        return outcome;
    }
    if counted > 0 {
        count(env, trip, family, &payment.from, counted);
    }
    save(env, &handled, &());

    outcome.verdict = verdict;
    outcome.counted = counted;
    outcome.returned = returned;
    PaymentHandled { trip, family, tx: payment.tx.clone(), counted, returned, verdict }
        .publish(env);
    outcome
}

/// Decides how much of a payment counts, and why.
fn judge(
    env: &Env,
    payment: &Payment,
    token: &Address,
    trip: u32,
    family: u32,
) -> (Verdict, i128) {
    let Ok(t) = load_trip(env, trip) else {
        return (Verdict::UnknownPlace, 0);
    };
    // Trip numbers are easy to guess. Money sent to one before it exists must
    // not end up in the hands of whoever starts it next.
    if payment.paid_at <= t.started || family == 0 || family > t.plan.families {
        return (Verdict::UnknownPlace, 0);
    }
    if t.plan.token != *token {
        return (Verdict::WrongToken, 0);
    }
    if t.called_off {
        return (Verdict::TripCalledOff, 0);
    }
    if payment.paid_at > t.plan.due {
        return (Verdict::Late, 0);
    }
    let f = load_family(env, trip, family);
    let missing = t.plan.price - f.paid;
    if missing == 0 {
        return (Verdict::AlreadyPaid, 0);
    }
    if payment.amount < missing.min(smallest_part(t.plan.price)) {
        return (Verdict::TooSmall, 0);
    }
    if payment.amount > missing {
        (Verdict::CountedInPart, missing)
    } else {
        (Verdict::Counted, payment.amount)
    }
}

fn count(env: &Env, trip: u32, family: u32, from: &Address, amount: i128) {
    let mut f = load_family(env, trip, family);
    f.paid += amount;
    match f.shares.iter().position(|s| s.from == *from) {
        Some(i) => {
            let i = i as u32;
            let mut share = f.shares.get_unchecked(i);
            share.amount += amount;
            f.shares.set(i, share);
        }
        None => f.shares.push_back(Share { from: from.clone(), amount }),
    }
    save(env, &Key::Family(trip, family), &f);

    let key = Key::Trip(trip);
    let mut t: Trip = env.storage().persistent().get(&key).unwrap();
    t.collected += amount;
    save(env, &key, &t);
}

fn smallest_part(price: i128) -> i128 {
    let parts = MAX_PARTS as i128;
    price / parts + i128::from(price % parts != 0)
}

/// The number in a payment address: trip in the top half, place in the bottom.
fn place(id: u64) -> (u32, u32) {
    ((id >> 32) as u32, id as u32)
}

fn check_plan(env: &Env, plan: &Plan) -> Result<(), Error> {
    let me = env.current_contract_address();
    let most = plan.price.checked_mul(plan.families.into()).ok_or(Error::BadPlan)?;
    let ok = plan.price > 0
        && (1..=MAX_FAMILIES).contains(&plan.families)
        && (1..=most).contains(&plan.goal)
        && plan.due > env.ledger().timestamp()
        && plan.ends > plan.due.checked_add(GRACE_SECONDS).ok_or(Error::BadPlan)?
        && (1..=MAX_LIST).contains(&plan.payees.len())
        && !plan.payees.contains(&me)
        && !plan.payees.contains(&plan.organiser)
        && plan.approvers.len() <= MAX_LIST
        && (1..=plan.approvers.len()).contains(&plan.approvals_needed)
        && !plan.approvers.contains(&plan.organiser)
        && no_repeats(&plan.approvers);
    if ok {
        Ok(())
    } else {
        Err(Error::BadPlan)
    }
}

fn no_repeats(list: &Vec<Address>) -> bool {
    (1..list.len()).all(|i| !list.slice(..i).contains(list.get_unchecked(i)))
}

fn check_spendable(t: &Trip, amount: i128) -> Result<(), Error> {
    if t.called_off {
        Err(Error::CalledOff)
    } else if t.collected < t.plan.goal {
        Err(Error::GoalNotReached)
    } else if amount <= 0 {
        Err(Error::BadAmount)
    } else if amount > t.left() {
        Err(Error::NotEnoughMoney)
    } else {
        Ok(())
    }
}

fn load_trip(env: &Env, trip: u32) -> Result<Trip, Error> {
    env.storage().persistent().get(&Key::Trip(trip)).ok_or(Error::NoSuchTrip)
}

fn load_family(env: &Env, trip: u32, family: u32) -> Family {
    env.storage()
        .persistent()
        .get(&Key::Family(trip, family))
        .unwrap_or_else(|| Family { paid: 0, refunded: 0, shares: Vec::new(env) })
}

fn save<V>(env: &Env, key: &Key, value: &V)
where
    V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
{
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(key, RENEW_BELOW, KEEP);
}
