//! Reads the few ledger header fields a receipt depends on.

use soroban_sdk::{Bytes, BytesN, Env};

use crate::{reader::Reader, Error};

const VALUE_SIGNED_MS: u32 = 3;
const VALUE_EMPTY_TX_SET_MS: u32 = 4;

const NODE_ID: u32 = 36;

pub struct Header {
    pub previous: BytesN<32>,
    pub close_time: u64,
    pub results_hash: BytesN<32>,
    pub sequence: u32,
}

pub fn parse(env: &Env, raw: &Bytes) -> Result<Header, Error> {
    let r = &mut Reader::new(raw);
    r.skip(4)?; // protocol version
    let previous = r.hash(env)?;

    // What the validators agreed on: transaction set, time, upgrades.
    r.skip(32)?;
    let close_time = r.u64()?;
    for _ in 0..r.u32()? {
        r.skip_var()?;
    }
    match r.u32()? {
        VALUE_SIGNED_MS => r.skip(8)?,
        VALUE_EMPTY_TX_SET_MS => r.skip(8 + 32 + 32 + 4)?,
        _ => return Err(Error::Malformed),
    }
    r.skip(NODE_ID)?;
    r.skip_var()?; // signature

    let results_hash = r.hash(env)?;
    r.skip(32)?; // bucket list hash
    let sequence = r.u32()?;
    Ok(Header { previous, close_time, results_hash, sequence })
}
