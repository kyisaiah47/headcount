//! Walks a ledger's transaction results to one entry.
//!
//! The walk is structural on purpose. It would be shorter to let the caller
//! say "the hash is at byte 1234", but classic results carry 32-byte values a
//! stranger can choose (an offer's account id, for example). A caller could
//! then point at bytes they planted and forge a receipt. So we decode every
//! result before ours and only accept the hash in the one place it can be.

use soroban_sdk::{BytesN, Env};

use crate::{reader::Reader, Error};

const TX_SUCCESS: i32 = 0;
const TX_FEE_BUMP_INNER_SUCCESS: i32 = 1;
const TX_FAILED: i32 = -1;
const TX_FEE_BUMP_INNER_FAILED: i32 = -13;

const OP_INNER: i32 = 0;
const SUCCESS: i32 = 0;
const NO_ISSUER: i32 = -9;

mod op {
    pub const PATH_PAYMENT_STRICT_RECEIVE: u32 = 2;
    pub const MANAGE_SELL_OFFER: u32 = 3;
    pub const CREATE_PASSIVE_SELL_OFFER: u32 = 4;
    pub const ACCOUNT_MERGE: u32 = 8;
    pub const INFLATION: u32 = 9;
    pub const MANAGE_BUY_OFFER: u32 = 12;
    pub const PATH_PAYMENT_STRICT_SEND: u32 = 13;
    pub const CREATE_CLAIMABLE_BALANCE: u32 = 14;
    pub const INVOKE_HOST_FUNCTION: u32 = 24;
    pub const LAST_KNOWN: u32 = 26;
}

const ACCOUNT_ID: u32 = 36;
const HASH: u32 = 32;
const I64: u32 = 8;

/// A contract call that went through, as recorded in the ledger's results.
pub struct Invocation {
    pub tx_hash: BytesN<32>,
    /// sha256 of the call's return value and events.
    pub outcome_hash: BytesN<32>,
}

/// Finds entry `index` and insists it is a successful contract call.
pub fn invocation_at(env: &Env, r: &mut Reader, index: u32) -> Result<Invocation, Error> {
    let count = r.u32()?;
    if index >= count {
        return Err(Error::NoSuchTransaction);
    }
    for _ in 0..index {
        r.skip(HASH)?;
        transaction_result(env, r)?;
    }
    let tx_hash = r.hash(env)?;
    let outcome_hash = transaction_result(env, r)?.ok_or(Error::NotASuccessfulCall)?;
    Ok(Invocation { tx_hash, outcome_hash })
}

/// Reads one TransactionResult. Gives the outcome hash if the transaction
/// succeeded and was a contract call.
fn transaction_result(env: &Env, r: &mut Reader) -> Result<Option<BytesN<32>>, Error> {
    r.skip(I64)?; // fee charged
    let found = match r.i32()? {
        TX_FEE_BUMP_INNER_SUCCESS | TX_FEE_BUMP_INNER_FAILED => {
            r.skip(HASH + I64)?; // inner transaction hash, inner fee
            let code = r.i32()?;
            let found = operations(env, r, code)?;
            zero_ext(r)?;
            found
        }
        code => operations(env, r, code)?,
    };
    zero_ext(r)?;
    Ok(found)
}

fn zero_ext(r: &mut Reader) -> Result<(), Error> {
    if r.u32()? == 0 {
        Ok(())
    } else {
        Err(Error::Malformed)
    }
}

fn operations(env: &Env, r: &mut Reader, code: i32) -> Result<Option<BytesN<32>>, Error> {
    if code != TX_SUCCESS && code != TX_FAILED {
        return Ok(None);
    }
    let mut found = None;
    for _ in 0..r.u32()? {
        if let Some(hash) = operation(env, r)? {
            found = Some(hash);
        }
    }
    Ok(if code == TX_SUCCESS { found } else { None })
}

fn operation(env: &Env, r: &mut Reader) -> Result<Option<BytesN<32>>, Error> {
    if r.i32()? != OP_INNER {
        return Ok(None);
    }
    let kind = r.u32()?;
    if kind > op::LAST_KNOWN {
        return Err(Error::Malformed); // a protocol we do not understand yet
    }
    let code = r.i32()?;
    match (kind, code) {
        (op::INVOKE_HOST_FUNCTION, SUCCESS) => return Ok(Some(r.hash(env)?)),
        (op::PATH_PAYMENT_STRICT_RECEIVE | op::PATH_PAYMENT_STRICT_SEND, SUCCESS) => {
            claimed_offers(r)?;
            r.skip(ACCOUNT_ID)?;
            asset(r)?;
            r.skip(I64)?;
        }
        (op::PATH_PAYMENT_STRICT_RECEIVE | op::PATH_PAYMENT_STRICT_SEND, NO_ISSUER) => asset(r)?,
        (
            op::MANAGE_SELL_OFFER | op::CREATE_PASSIVE_SELL_OFFER | op::MANAGE_BUY_OFFER,
            SUCCESS,
        ) => {
            claimed_offers(r)?;
            match r.u32()? {
                0 | 1 => {
                    r.skip(ACCOUNT_ID + I64)?; // seller, offer id
                    asset(r)?;
                    asset(r)?;
                    r.skip(I64 + 8 + 4)?; // amount, price, flags
                    zero_ext(r)?;
                }
                2 => {}
                _ => return Err(Error::Malformed),
            }
        }
        (op::ACCOUNT_MERGE, SUCCESS) => r.skip(I64)?,
        (op::INFLATION, SUCCESS) => {
            for _ in 0..r.u32()? {
                r.skip(ACCOUNT_ID + I64)?;
            }
        }
        (op::CREATE_CLAIMABLE_BALANCE, SUCCESS) => r.skip(4 + HASH)?,
        _ => {} // every other result is just its code
    }
    Ok(None)
}

fn claimed_offers(r: &mut Reader) -> Result<(), Error> {
    for _ in 0..r.u32()? {
        match r.u32()? {
            0 => r.skip(HASH + I64)?,       // old style: bare key, offer id
            1 => r.skip(ACCOUNT_ID + I64)?, // order book: account, offer id
            2 => r.skip(HASH)?,             // liquidity pool id
            _ => return Err(Error::Malformed),
        }
        asset(r)?;
        r.skip(I64)?;
        asset(r)?;
        r.skip(I64)?;
    }
    Ok(())
}

fn asset(r: &mut Reader) -> Result<(), Error> {
    match r.u32()? {
        0 => Ok(()),
        1 => r.skip(4 + ACCOUNT_ID),
        2 => r.skip(12 + ACCOUNT_ID),
        _ => Err(Error::Malformed),
    }
}
