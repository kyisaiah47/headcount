//! Postmark: lets any contract check that a payment really happened.
//!
//! A Stellar contract is not told when money arrives. It can read its balance,
//! but not who paid or which payment address they used: that is only in the
//! token's event, which contracts cannot read. Most apps fill the gap with a
//! server everyone has to trust. Postmark fills it with a receipt anyone can
//! hand in and nobody can forge.
//!
//! What gets checked, from the payment outwards:
//!
//! 1. the outcome of the payment call (its events) hashes to the value in the
//!    ledger's list of results;
//! 2. that list hashes to the value in the ledger's header;
//! 3. each header names the hash of the one before it, so later headers vouch
//!    for the payment's ledger;
//! 4. enough different validators signed a transaction set built directly on
//!    one of those ledgers. A validator only does that for a ledger it has
//!    itself closed.
#![no_std]

mod events;
mod header;
mod reader;
mod results;
#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractimpl, contracttype, Address, Bytes, BytesN, Env, Vec,
};

use reader::Reader;

pub use postmark_interface::{Error, Payment, Receipt, Vouch};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Validators {
    pub keys: Vec<BytesN<32>>,
    pub needed: u32,
}

#[contracttype]
enum Key {
    Validators,
}

/// `ENVELOPE_TYPE_SCPVALUE`: keeps these signatures apart from all others.
const SIGNED_VALUE: [u8; 4] = [0, 0, 0, 4];
/// A generalized transaction set starts with version 1.
const TX_SET_VERSION: u32 = 1;

const DAY_IN_LEDGERS: u32 = 17_280;

#[contract]
pub struct Postmark;

#[contractimpl]
impl Postmark {
    /// The list is fixed for good. A different list means a new contract, so
    /// nobody, including us, can quietly change who is believed.
    pub fn __constructor(env: Env, validators: Validators) -> Result<(), Error> {
        let count = validators.keys.len();
        if validators.needed == 0 || validators.needed > count {
            return Err(Error::BadSetup);
        }
        for i in 1..count {
            if validators.keys.slice(..i).contains(validators.keys.get_unchecked(i)) {
                return Err(Error::BadSetup);
            }
        }
        env.storage().instance().set(&Key::Validators, &validators);
        Ok(())
    }

    pub fn validators(env: Env) -> Validators {
        env.storage().instance().get(&Key::Validators).unwrap()
    }

    /// Every payment of `token` to `to` that this receipt proves. Changes
    /// nothing, so whoever calls it must remember which ones it has counted.
    pub fn check(
        env: Env,
        receipt: Receipt,
        token: Address,
        to: Address,
    ) -> Result<Vec<Payment>, Error> {
        env.storage().instance().extend_ttl(DAY_IN_LEDGERS, 30 * DAY_IN_LEDGERS);

        let first = receipt.headers.first().ok_or(Error::BrokenChain)?;
        let ledger = header::parse(&env, &first)?;

        let hashes = linked_hashes(&env, &receipt.headers)?;
        require_vouched(&env, &hashes, &receipt.vouches)?;

        if sha256(&env, &receipt.results) != ledger.results_hash {
            return Err(Error::WrongResults);
        }
        let call = results::invocation_at(&env, &mut Reader::new(&receipt.results), receipt.index)?;
        if sha256(&env, &receipt.outcome) != call.outcome_hash {
            return Err(Error::WrongOutcome);
        }

        let mut payments = Vec::new(&env);
        for (event, from, id, amount) in events::transfers(&env, &receipt.outcome, &token, &to)? {
            payments.push_back(Payment {
                tx: call.tx_hash.clone(),
                event,
                from,
                id,
                amount,
                ledger: ledger.sequence,
                paid_at: ledger.close_time,
            });
        }
        Ok(payments)
    }
}

fn sha256(env: &Env, bytes: &Bytes) -> BytesN<32> {
    env.crypto().sha256(bytes).to_bytes()
}

/// Hashes each header, making sure it names the one before it.
fn linked_hashes(env: &Env, headers: &Vec<Bytes>) -> Result<Vec<BytesN<32>>, Error> {
    let mut hashes: Vec<BytesN<32>> = Vec::new(env);
    for raw in headers {
        if let Some(previous) = hashes.last() {
            if header::parse(env, &raw)?.previous != previous {
                return Err(Error::BrokenChain);
            }
        }
        hashes.push_back(sha256(env, &raw));
    }
    Ok(hashes)
}

fn require_vouched(
    env: &Env,
    ledgers: &Vec<BytesN<32>>,
    vouches: &Vec<Vouch>,
) -> Result<(), Error> {
    let validators = Postmark::validators(env.clone());
    let mut seen: Vec<BytesN<32>> = Vec::new(env);

    for vouch in vouches {
        if !validators.keys.contains(&vouch.validator) {
            return Err(Error::UnknownValidator);
        }
        let set = &mut Reader::new(&vouch.tx_set);
        if set.u32()? != TX_SET_VERSION {
            return Err(Error::Malformed);
        }
        if !ledgers.contains(set.hash(env)?) {
            return Err(Error::UnrelatedSignature);
        }

        let mut signed: Bytes = env.ledger().network_id().into();
        signed.extend_from_array(&SIGNED_VALUE);
        signed.append(&sha256(env, &vouch.tx_set).into());
        signed.extend_from_array(&vouch.close_time.to_be_bytes());
        signed.extend_from_array(&vouch.close_time_ms.to_be_bytes());
        env.crypto().ed25519_verify(&vouch.validator, &signed, &vouch.signature);

        if !seen.contains(&vouch.validator) {
            seen.push_back(vouch.validator);
        }
    }
    if seen.len() < validators.needed {
        return Err(Error::NotEnoughValidators);
    }
    Ok(())
}
