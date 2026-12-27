//! What another contract needs to use Postmark: its types and a client.
//!
//! ```ignore
//! let payments = PostmarkClient::new(&env, &postmark).check(&receipt, &token, &me);
//! ```
//!
//! Postmark keeps no memory of what it has checked. Callers must remember each
//! `(tx, event)` they have counted, or the same receipt works twice.
#![no_std]

use soroban_sdk::{contractclient, contracterror, contracttype, Address, Bytes, BytesN, Env, Vec};

#[contractclient(name = "PostmarkClient")]
pub trait PostmarkInterface {
    /// Every payment of `token` to `to` that this receipt proves.
    fn check(env: Env, receipt: Receipt, token: Address, to: Address)
        -> Result<Vec<Payment>, Error>;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The bytes are not the Stellar data they claim to be.
    Malformed = 1,
    /// The result list has fewer entries than the index asked for.
    NoSuchTransaction = 2,
    /// That transaction failed, or was not a contract call.
    NotASuccessfulCall = 3,
    /// The events do not match the ledger's record of this call.
    WrongOutcome = 4,
    /// The results do not match the ledger header.
    WrongResults = 5,
    /// The headers do not follow one another.
    BrokenChain = 6,
    /// A signature came from a key that is not on the validator list.
    UnknownValidator = 7,
    /// A signed transaction set was not built on any of these ledgers.
    UnrelatedSignature = 8,
    /// Too few different validators vouch for these ledgers.
    NotEnoughValidators = 9,
    /// The validator list or the number required makes no sense.
    BadSetup = 10,
}

/// One validator's word that it had closed a ledger.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Vouch {
    pub validator: BytesN<32>,
    pub signature: BytesN<64>,
    pub close_time: u64,
    pub close_time_ms: u64,
    /// The transaction set it signed. Names the ledger it was built on.
    pub tx_set: Bytes,
}

/// Everything needed to check one payment without trusting whoever sent it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    /// The payment call's return value and events.
    pub outcome: Bytes,
    /// Results of every transaction in the payment's ledger.
    pub results: Bytes,
    /// Which of those results is the payment.
    pub index: u32,
    /// The payment's ledger header, then the ones that follow it.
    pub headers: Vec<Bytes>,
    pub vouches: Vec<Vouch>,
}

/// A transfer that provably happened.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub tx: BytesN<32>,
    /// Position among the call's events. With `tx`, unique for ever.
    pub event: u32,
    pub from: Address,
    /// The number inside the payment address, if one was used.
    pub id: Option<u64>,
    pub amount: i128,
    pub ledger: u32,
    /// When the payment's ledger closed, in unix seconds.
    pub paid_at: u64,
}
