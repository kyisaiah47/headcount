//! Picks token transfers out of a contract call's recorded outcome.

use soroban_sdk::{symbol_short, xdr::FromXdr, Address, Bytes, Env, Map, Symbol, Val, Vec};
use soroban_sdk::{TryFromVal, TryIntoVal};

use crate::{reader::Reader, Error};

/// Deeper nesting than this is not something a token emits.
const MAX_DEPTH: u32 = 40;

const CONTRACT_EVENT: u32 = 1;

struct Transfer {
    event: u32,
    pub from: Address,
    /// The number inside the payment address, when the payer used one.
    pub id: Option<u64>,
    pub amount: i128,
}

/// Every transfer of `token` to `to`, in the order it happened.
pub fn transfers(
    env: &Env,
    outcome: &Bytes,
    token: &Address,
    to: &Address,
) -> Result<soroban_sdk::Vec<(u32, Address, Option<u64>, i128)>, Error> {
    let token = contract_id(env, token)?;
    let mut found = Vec::new(env);
    let r = &mut Reader::new(outcome);
    value(r, 0)?; // what the call returned

    for index in 0..r.u32()? {
        if r.u32()? != 0 {
            return Err(Error::Malformed);
        }
        let emitter: Option<[u8; 32]> = match r.u32()? {
            0 => None,
            1 => Some(r.array()?),
            _ => return Err(Error::Malformed),
        };
        let kind = r.u32()?;
        if r.u32()? != 0 {
            return Err(Error::Malformed);
        }
        let topics_at = r.pos();
        for _ in 0..r.u32()? {
            value(r, 0)?;
        }
        let data_at = r.pos();
        value(r, 0)?;

        if kind != CONTRACT_EVENT || emitter != Some(token) {
            continue;
        }
        let topics = outcome.slice(topics_at..data_at);
        let data = outcome.slice(data_at..r.pos());
        if let Some(t) = transfer(env, index, topics, data, to) {
            found.push_back((t.event, t.from, t.id, t.amount));
        }
    }
    if r.at_end() {
        Ok(found)
    } else {
        Err(Error::Malformed)
    }
}

fn transfer(env: &Env, event: u32, topics: Bytes, data: Bytes, to: &Address) -> Option<Transfer> {
    // Topics are a bare list. Adding the "this is a vector" tag lets the host decode it.
    let mut tagged = Bytes::from_array(env, &[0, 0, 0, 16, 0, 0, 0, 1]);
    tagged.append(&topics);
    let topics = Vec::<Val>::from_xdr(env, &tagged).ok()?;

    let name = Symbol::try_from_val(env, &topics.get(0)?).ok()?;
    if name != symbol_short!("transfer") {
        return None;
    }
    let from = Address::try_from_val(env, &topics.get(1)?).ok()?;
    if Address::try_from_val(env, &topics.get(2)?).ok()? != *to {
        return None;
    }

    let data = Val::from_xdr(env, &data).ok()?;
    let (amount, id) = match i128::try_from_val(env, &data) {
        Ok(amount) => (amount, None),
        Err(_) => {
            let map = Map::<Symbol, Val>::try_from_val(env, &data).ok()?;
            let amount = map.get(symbol_short!("amount"))?;
            let id = map.get(Symbol::new(env, "to_muxed_id"))?;
            (amount.try_into_val(env).ok()?, u64::try_from_val(env, &id).ok())
        }
    };
    Some(Transfer { event, from, id, amount })
}

fn contract_id(env: &Env, address: &Address) -> Result<[u8; 32], Error> {
    use soroban_sdk::xdr::ToXdr;
    let raw = address.clone().to_xdr(env);
    let r = &mut Reader::new(&raw);
    // An address value, holding a contract, holding its 32 bytes.
    if r.u32()? != 18 || r.u32()? != 1 {
        return Err(Error::Malformed);
    }
    r.array()
}

/// Moves past one ScVal of any type.
fn value(r: &mut Reader, depth: u32) -> Result<(), Error> {
    if depth > MAX_DEPTH {
        return Err(Error::Malformed);
    }
    match r.u32()? {
        1 | 20 => Ok(()),                  // void, instance key
        0 | 3 | 4 => r.skip(4),            // bool, u32, i32
        2 => r.skip(8),                    // error: type and code
        5..=8 | 21 => r.skip(8),           // 64-bit numbers, times, nonce key
        9 | 10 => r.skip(16),              // 128-bit numbers
        11 | 12 => r.skip(32),             // 256-bit numbers
        13..=15 | 22 => r.skip_var(),      // bytes, string, symbol, tag
        16 => list(r, depth, 1),           // vector
        17 => list(r, depth, 2),           // map: key, value
        18 => address(r),
        19 => {
            match r.u32()? {
                0 => r.skip(32)?,
                1 => {}
                2 => {
                    address(r)?;
                    r.skip_var()?;
                }
                _ => return Err(Error::Malformed),
            }
            list(r, depth, 2)
        }
        _ => Err(Error::Malformed),
    }
}

fn list(r: &mut Reader, depth: u32, values_per_entry: u32) -> Result<(), Error> {
    match r.u32()? {
        0 => return Ok(()),
        1 => {}
        _ => return Err(Error::Malformed),
    }
    for _ in 0..r.u32()? {
        for _ in 0..values_per_entry {
            value(r, depth + 1)?;
        }
    }
    Ok(())
}

fn address(r: &mut Reader) -> Result<(), Error> {
    match r.u32()? {
        0 | 3 => r.skip(4 + 32), // account, claimable balance: inner type tag first
        1 | 4 => r.skip(32),     // contract, liquidity pool
        2 | 5 => r.skip(8 + 32), // numbered account, numbered contract
        _ => Err(Error::Malformed),
    }
}
