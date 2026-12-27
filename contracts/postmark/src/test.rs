//! Two kinds of evidence. The recorded payment and ledgers are real testnet
//! data (see `scripts/record-fixture.js`). The random ones come from the
//! official `stellar-xdr` crate, so our short decoder is checked against the
//! full one on shapes that a quiet test network rarely produces.
extern crate std;

use std::{string::String as StdString, vec, vec::Vec as StdVec};

use arbitrary::{Arbitrary, Unstructured};
use soroban_sdk::{testutils::Ledger as _, Address, Bytes, BytesN, Env, String, Vec};
use stellar_xdr::{
    AccountId, ContractEvent, Hash, InvokeHostFunctionResult, InvokeHostFunctionSuccessPreImage,
    LedgerHeader, Limits, ManageOfferSuccessResult, ManageOfferSuccessResultOffer,
    ManageSellOfferResult, OfferEntry, OfferEntryExt, OperationResult, OperationResultTr, Price,
    PublicKey, ReadXdr, TransactionResult, TransactionResultExt, TransactionResultPair,
    TransactionResultResult, TransactionResultSet, Uint256, WriteXdr,
};

use crate::{
    events, header, reader::Reader, results, Error, Payment, Postmark, PostmarkClient, Receipt,
    Validators, Vouch,
};

#[derive(serde::Deserialize)]
struct RecordedVouch {
    validator: StdString,
    signature: StdString,
    close_time: u64,
    close_time_ms: u64,
    tx_set: StdString,
}

#[derive(serde::Deserialize)]
struct Recorded {
    network_id: StdString,
    validators: StdVec<StdString>,
    needed: u32,
    token: StdString,
    to: StdString,
    tx: StdString,
    ledger: u32,
    outcome: StdString,
    results: StdString,
    index: u32,
    headers: StdVec<StdString>,
    vouches: StdVec<RecordedVouch>,
}

#[derive(serde::Deserialize)]
struct RecordedLedger {
    header: StdString,
    results: StdString,
}

fn unhex(s: &str) -> StdVec<u8> {
    hex::decode(s).unwrap()
}

fn fixed<const N: usize>(env: &Env, s: &str) -> BytesN<N> {
    BytesN::from_array(env, &unhex(s).try_into().unwrap())
}

fn bytes(env: &Env, s: &str) -> Bytes {
    Bytes::from_slice(env, &unhex(s))
}

struct Case<'a> {
    env: Env,
    client: PostmarkClient<'a>,
    recorded: Recorded,
    receipt: Receipt,
    token: Address,
    to: Address,
}

impl Case<'_> {
    fn error(&self, receipt: &Receipt) -> Error {
        self.client.try_check(receipt, &self.token, &self.to).unwrap_err().unwrap()
    }

    /// The host itself stops on a bad signature, so there is no error code.
    fn signature_refused(&self, receipt: &Receipt) -> bool {
        matches!(self.client.try_check(receipt, &self.token, &self.to), Err(Err(_)))
    }
}

fn case<'a>() -> Case<'a> {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let recorded: Recorded =
        serde_json::from_str(include_str!("../fixtures/payment.json")).unwrap();
    env.ledger().set_network_id(unhex(&recorded.network_id).try_into().unwrap());

    let keys = Vec::from_iter(&env, recorded.validators.iter().map(|k| fixed(&env, k)));
    let id = env.register(Postmark, (Validators { keys, needed: recorded.needed },));
    let receipt = Receipt {
        outcome: bytes(&env, &recorded.outcome),
        results: bytes(&env, &recorded.results),
        index: recorded.index,
        headers: Vec::from_iter(&env, recorded.headers.iter().map(|h| bytes(&env, h))),
        vouches: Vec::from_iter(
            &env,
            recorded.vouches.iter().map(|v| Vouch {
                validator: fixed(&env, &v.validator),
                signature: fixed(&env, &v.signature),
                close_time: v.close_time,
                close_time_ms: v.close_time_ms,
                tx_set: bytes(&env, &v.tx_set),
            }),
        ),
    };
    let address = |s: &str| Address::from_string(&String::from_str(&env, s));
    Case {
        client: PostmarkClient::new(&env, &id),
        token: address(&recorded.token),
        to: address(&recorded.to),
        receipt,
        recorded,
        env,
    }
}

fn flip(bytes: &Bytes, at: u32) -> Bytes {
    let mut changed = bytes.clone();
    changed.set(at, bytes.get(at).unwrap() ^ 1);
    changed
}

// ---- the real payment ----

#[test]
fn a_real_testnet_payment_is_proven() {
    let c = case();
    let payments = c.client.check(&c.receipt, &c.token, &c.to);
    assert_eq!(payments.len(), 1);
    let Payment { tx, id, amount, ledger, .. } = payments.get(0).unwrap();
    assert_eq!(tx, fixed(&c.env, &c.recorded.tx));
    assert_eq!(id, Some(1001));
    assert_eq!(amount, 50_000_000);
    assert_eq!(ledger, c.recorded.ledger);
}

#[test]
fn payments_of_other_tokens_or_to_others_are_not_reported() {
    let c = case();
    assert_eq!(c.client.check(&c.receipt, &c.to, &c.to).len(), 0);
    assert_eq!(c.client.check(&c.receipt, &c.token, &c.token).len(), 0);
}

// ---- forgeries ----

#[test]
fn any_change_to_the_events_is_caught() {
    let c = case();
    for at in 0..c.receipt.outcome.len() {
        let mut r = c.receipt.clone();
        r.outcome = flip(&r.outcome, at);
        assert_eq!(c.error(&r), Error::WrongOutcome, "byte {at}");
    }
}

#[test]
fn changed_results_are_caught() {
    let c = case();
    for at in (0..c.receipt.results.len()).step_by(97) {
        let mut r = c.receipt.clone();
        r.results = flip(&r.results, at);
        assert_eq!(c.error(&r), Error::WrongResults, "byte {at}");
    }
}

#[test]
fn a_changed_first_header_is_caught() {
    let c = case();
    for at in (0..c.receipt.headers.get(0).unwrap().len()).step_by(7) {
        let mut r = c.receipt.clone();
        r.headers.set(0, flip(&r.headers.get(0).unwrap(), at));
        assert!(c.client.try_check(&r, &c.token, &c.to).is_err(), "byte {at}");
    }
}

#[test]
fn pointing_at_another_transaction_is_caught() {
    let c = case();
    let count = u32::from_be_bytes(unhex(&c.recorded.results)[..4].try_into().unwrap());
    for index in (0..count).filter(|i| *i != c.receipt.index) {
        let r = Receipt { index, ..c.receipt.clone() };
        let e = c.error(&r);
        assert!(e == Error::WrongOutcome || e == Error::NotASuccessfulCall, "{index}: {e:?}");
    }
    let r = Receipt { index: count, ..c.receipt.clone() };
    assert_eq!(c.error(&r), Error::NoSuchTransaction);
}

#[test]
fn a_gap_in_the_headers_is_caught() {
    let c = case();
    let mut r = c.receipt.clone();
    r.headers.remove(1);
    assert_eq!(c.error(&r), Error::BrokenChain);
    r.headers = Vec::new(&c.env);
    assert_eq!(c.error(&r), Error::BrokenChain);
}

#[test]
fn signatures_must_be_about_these_ledgers() {
    let c = case();
    let mut r = c.receipt.clone();
    r.headers = r.headers.slice(..1);
    assert_eq!(c.error(&r), Error::UnrelatedSignature);
}

#[test]
fn one_validator_is_not_enough_even_twice() {
    let c = case();
    let one = c.receipt.vouches.get(0).unwrap();
    for vouches in [vec![], vec![one.clone()], vec![one.clone(), one]] {
        let mut r = c.receipt.clone();
        r.vouches = Vec::from_iter(&c.env, vouches);
        assert_eq!(c.error(&r), Error::NotEnoughValidators);
    }
}

#[test]
fn a_stranger_cannot_vouch() {
    let c = case();
    let mut r = c.receipt.clone();
    let mut v = r.vouches.get(0).unwrap();
    v.validator = BytesN::from_array(&c.env, &[7; 32]);
    r.vouches.set(0, v);
    assert_eq!(c.error(&r), Error::UnknownValidator);
}

#[test]
fn bad_signatures_are_refused() {
    let c = case();
    let original = c.receipt.vouches.get(0).unwrap();
    let mut wrong_signature = original.clone();
    let mut s = wrong_signature.signature.to_array();
    s[0] ^= 1;
    wrong_signature.signature = BytesN::from_array(&c.env, &s);
    let mut wrong_time = original.clone();
    wrong_time.close_time += 1;
    let mut wrong_ms = original.clone();
    wrong_ms.close_time_ms += 1;
    let mut wrong_set = original.clone();
    wrong_set.tx_set = flip(&original.tx_set, original.tx_set.len() - 1);

    for v in [wrong_signature, wrong_time, wrong_ms, wrong_set] {
        let mut r = c.receipt.clone();
        r.vouches.set(0, v);
        assert!(c.signature_refused(&r));
    }
}

#[test]
fn a_receipt_from_another_network_is_refused() {
    let c = case();
    c.env.ledger().set_network_id([9; 32]);
    assert!(c.signature_refused(&c.receipt));
}

#[test]
fn a_senseless_validator_list_cannot_be_deployed() {
    let env = Env::default();
    let a = BytesN::from_array(&env, &[1; 32]);
    let b = BytesN::from_array(&env, &[2; 32]);
    for (keys, needed) in [
        (vec![a.clone(), b.clone()], 0),
        (vec![a.clone(), b.clone()], 3),
        (vec![a.clone(), b, a], 2),
    ] {
        let keys = Vec::from_iter(&env, keys);
        let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(Postmark, (Validators { keys, needed },))
        }));
        assert!(made.is_err());
    }
}

// ---- our decoder against the official one ----

/// What the full decoder says entry `i` is.
fn expected(pair: &TransactionResultPair) -> Option<[u8; 32]> {
    let from_ops = |ops: &[OperationResult]| {
        ops.iter().rev().find_map(|o| match o {
            OperationResult::OpInner(OperationResultTr::InvokeHostFunction(
                InvokeHostFunctionResult::Success(Hash(h)),
            )) => Some(*h),
            _ => None,
        })
    };
    match &pair.result.result {
        TransactionResultResult::TxSuccess(ops) => from_ops(ops),
        TransactionResultResult::TxFeeBumpInnerSuccess(inner)
        | TransactionResultResult::TxFeeBumpInnerFailed(inner) => match &inner.result.result {
            stellar_xdr::InnerTransactionResultResult::TxSuccess(ops) => from_ops(ops),
            _ => None,
        },
        _ => None,
    }
}

fn assert_same_reading(env: &Env, set: &TransactionResultSet) {
    let raw = Bytes::from_slice(env, &set.to_xdr(Limits::none()).unwrap());
    for (i, pair) in set.results.iter().enumerate() {
        let ours = results::invocation_at(env, &mut Reader::new(&raw), i as u32);
        match (expected(pair), ours) {
            (Some(hash), Ok(found)) => {
                assert_eq!(found.outcome_hash.to_array(), hash);
                assert_eq!(found.tx_hash.to_array(), pair.transaction_hash.0);
            }
            (None, Err(Error::NotASuccessfulCall)) => {}
            (want, got) => panic!("entry {i}: want {want:?}, got {:?}", got.err()),
        }
    }
}

#[test]
fn real_ledgers_read_the_same() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let ledgers: StdVec<RecordedLedger> =
        serde_json::from_str(include_str!("../fixtures/ledgers.json")).unwrap();
    assert_eq!(ledgers.len(), 25);
    for l in ledgers {
        let set = TransactionResultSet::from_xdr(unhex(&l.results), Limits::none()).unwrap();
        assert_same_reading(&env, &set);

        let theirs = LedgerHeader::from_xdr(unhex(&l.header), Limits::none()).unwrap();
        let ours = header::parse(&env, &bytes(&env, &l.header)).unwrap();
        assert_eq!(ours.sequence, theirs.ledger_seq);
        assert_eq!(ours.close_time, theirs.scp_value.close_time.0);
        assert_eq!(ours.previous.to_array(), theirs.previous_ledger_hash.0);
        assert_eq!(ours.results_hash.to_array(), theirs.tx_set_result_hash.0);
        assert_eq!(env.crypto().sha256(&bytes(&env, &l.results)).to_bytes(), ours.results_hash);
    }
}

/// Repeatable random bytes, so a failure can be run again.
fn noise(seed: u64, len: usize) -> StdVec<u8> {
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    (0..len)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x >> 32) as u8
        })
        .collect()
}

#[test]
fn random_results_read_the_same() {
    let mut kinds = std::collections::BTreeSet::new();
    for seed in 1..=1500 {
        let env = Env::default();
        env.cost_estimate().budget().reset_unlimited();
        let data = noise(seed, 6000);
        let mut u = Unstructured::new(&data);
        let mut pairs = StdVec::new();
        for _ in 0..4 {
            let ops: StdVec<OperationResult> =
                (0..3).map(|_| OperationResult::arbitrary(&mut u).unwrap()).collect();
            for op in &ops {
                if let OperationResult::OpInner(tr) = op {
                    kinds.insert(tr.name());
                }
            }
            pairs.push(success(ops));
            pairs.push(TransactionResultPair::arbitrary(&mut u).unwrap());
        }
        assert_same_reading(&env, &TransactionResultSet { results: pairs.try_into().unwrap() });
    }
    assert_eq!(kinds.len(), 27, "every operation type should come up: {kinds:?}");
}

#[test]
fn random_events_are_read_to_the_last_byte() {
    for seed in 1..=1500 {
        let env = Env::default();
        env.cost_estimate().budget().reset_unlimited();
        let data = noise(seed, 4000);
        let mut u = Unstructured::new(&data);
        let image = InvokeHostFunctionSuccessPreImage {
            return_value: stellar_xdr::ScVal::arbitrary(&mut u).unwrap(),
            events: (0..3)
                .map(|_| ContractEvent::arbitrary(&mut u).unwrap())
                .collect::<StdVec<_>>()
                .try_into()
                .unwrap(),
        };
        let raw = Bytes::from_slice(&env, &image.to_xdr(Limits::none()).unwrap());
        let c = Address::from_string(&String::from_str(
            &env,
            "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        ));
        assert_eq!(events::transfers(&env, &raw, &c, &c).map(|t| t.len()), Ok(0), "seed {seed}");
        let cut = raw.slice(..raw.len() - 4);
        assert_eq!(events::transfers(&env, &cut, &c, &c).err(), Some(Error::Malformed));
    }
}

fn success(ops: StdVec<OperationResult>) -> TransactionResultPair {
    TransactionResultPair {
        transaction_hash: Hash([3; 32]),
        result: TransactionResult {
            fee_charged: 100,
            result: TransactionResultResult::TxSuccess(ops.try_into().unwrap()),
            ext: TransactionResultExt::V0,
        },
    }
}

/// An attacker can make an account whose key is any 32 bytes they like and
/// have it show up in an offer's result. It must never pass for a receipt.
#[test]
fn a_hash_planted_in_an_offer_is_not_a_receipt() {
    let env = Env::default();
    let planted = [0xAB; 32];
    let offer = OfferEntry {
        seller_id: AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(planted))),
        offer_id: 1,
        selling: stellar_xdr::Asset::Native,
        buying: stellar_xdr::Asset::Native,
        amount: 1,
        price: Price { n: 1, d: 1 },
        flags: 0,
        ext: OfferEntryExt::V0,
    };
    let sell = OperationResult::OpInner(OperationResultTr::ManageSellOffer(
        ManageSellOfferResult::Success(ManageOfferSuccessResult {
            offers_claimed: vec![].try_into().unwrap(),
            offer: ManageOfferSuccessResultOffer::Created(offer),
        }),
    ));
    let set = TransactionResultSet { results: vec![success(vec![sell])].try_into().unwrap() };
    let raw = Bytes::from_slice(&env, &set.to_xdr(Limits::none()).unwrap());
    let found = results::invocation_at(&env, &mut Reader::new(&raw), 0);
    assert_eq!(found.err(), Some(Error::NotASuccessfulCall));
}
