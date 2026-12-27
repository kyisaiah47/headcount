//! The money rules, tested with a stand-in for Postmark that vouches for
//! whatever a test tells it to. Postmark has its own tests, and
//! `scripts/rehearse.js` runs both together on testnet.
extern crate std;

use std::{vec, vec::Vec as StdVec};

use postmark_interface::{Payment, Receipt};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, BytesN as _, IssuerFlags, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, String, Vec,
};

use crate::*;

const PRICE: i128 = 100;
const START: u64 = 1_000;
const DUE: u64 = 10_000;
const ENDS: u64 = 100_000;

#[contract]
struct TrustingPostmark;

#[contractimpl]
impl TrustingPostmark {
    pub fn expect(env: Env, payments: Vec<Payment>) {
        env.storage().instance().set(&symbol_short!("next"), &payments);
    }
    pub fn check(env: Env, _receipt: Receipt, _token: Address, _to: Address) -> Vec<Payment> {
        env.storage().instance().get(&symbol_short!("next")).unwrap()
    }
}

struct World<'a> {
    env: Env,
    postmark: TrustingPostmarkClient<'a>,
    contract: HeadcountClient<'a>,
    token: TokenClient<'a>,
    bank: StellarAssetClient<'a>,
    organiser: Address,
    coach: Address,
    approvers: StdVec<Address>,
}

impl World<'_> {
    fn plan(&self) -> Plan {
        Plan {
            organiser: self.organiser.clone(),
            token: self.token.address.clone(),
            price: PRICE,
            families: 3,
            goal: 200,
            due: DUE,
            ends: ENDS,
            payees: Vec::from_array(&self.env, [self.coach.clone()]),
            approvers: Vec::from_iter(&self.env, self.approvers.iter().cloned()),
            approvals_needed: 2,
        }
    }

    fn person(&self) -> Address {
        Address::generate(&self.env)
    }

    fn payment(&self, from: &Address, trip: u32, family: u32, amount: i128) -> Payment {
        Payment {
            tx: BytesN::random(&self.env),
            event: 0,
            from: from.clone(),
            id: Some((u64::from(trip) << 32) | u64::from(family)),
            amount,
            ledger: 1,
            paid_at: self.env.ledger().timestamp(),
        }
    }

    fn receipt(&self) -> Receipt {
        Receipt {
            outcome: Bytes::new(&self.env),
            results: Bytes::new(&self.env),
            index: 0,
            headers: Vec::new(&self.env),
            vouches: Vec::new(&self.env),
        }
    }

    /// Hands in a receipt without moving money.
    fn hand_in(&self, payments: &[Payment]) -> StdVec<Outcome> {
        self.postmark.expect(&Vec::from_slice(&self.env, payments));
        self.contract.hand_in(&self.receipt(), &self.token.address).iter().collect()
    }

    /// Moves the money and hands in its receipt.
    fn settle(&self, payment: &Payment) -> Outcome {
        self.bank.mint(&self.contract.address, &payment.amount);
        self.hand_in(std::slice::from_ref(payment)).remove(0)
    }

    fn pay(&self, from: &Address, trip: u32, family: u32, amount: i128) -> Outcome {
        self.settle(&self.payment(from, trip, family, amount))
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    fn pot(&self) -> i128 {
        self.token.balance(&self.contract.address)
    }

    fn ask(&self, trip: u32, amount: i128) -> u32 {
        self.contract.ask_payout(&trip, &self.coach, &amount, &self.words("Coach"))
    }

    fn words(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }

    /// Asks for a payout and has two people approve it.
    fn spend(&self, trip: u32, amount: i128) {
        let payout = self.ask(trip, amount);
        assert!(!self.contract.approve(&trip, &payout, &self.approvers[0]));
        assert!(self.contract.approve(&trip, &payout, &self.approvers[1]));
    }
}

fn world<'a>() -> World<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(START);
    let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    let postmark = env.register(TrustingPostmark, ());
    let contract = env.register(Headcount, (postmark.clone(),));
    World {
        postmark: TrustingPostmarkClient::new(&env, &postmark),
        contract: HeadcountClient::new(&env, &contract),
        token: TokenClient::new(&env, &asset.address()),
        bank: StellarAssetClient::new(&env, &asset.address()),
        organiser: Address::generate(&env),
        coach: Address::generate(&env),
        approvers: (0..3).map(|_| Address::generate(&env)).collect(),
        env,
    }
}

/// A world with one trip in it, number 1.
fn trip<'a>() -> World<'a> {
    let w = world();
    assert_eq!(w.contract.start(&w.plan()), 1);
    w.at(START + 5);
    w
}

macro_rules! fails {
    ($call:expr, $error:expr) => {
        assert_eq!($call.err().expect("should fail").expect("a contract error"), $error)
    };
}

// ---- paying ----

#[test]
fn a_full_payment_fills_the_place() {
    let w = trip();
    let mum = w.person();
    let o = w.pay(&mum, 1, 2, PRICE);
    assert_eq!(
        o,
        Outcome { trip: 1, family: 2, counted: PRICE, returned: 0, verdict: Verdict::Counted }
    );
    let f = w.contract.family(&1, &2);
    assert_eq!(f.paid, PRICE);
    assert_eq!(f.shares, Vec::from_array(&w.env, [Share { from: mum, amount: PRICE }]));
    assert_eq!(w.contract.trip(&1).collected, PRICE);
    assert_eq!(w.contract.family(&1, &1).paid, 0);
}

#[test]
fn parts_from_two_people_add_up() {
    let w = trip();
    let (mum, dad) = (w.person(), w.person());
    w.pay(&mum, 1, 1, 30);
    w.pay(&dad, 1, 1, 50);
    w.pay(&mum, 1, 1, 20);
    let f = w.contract.family(&1, &1);
    assert_eq!(f.paid, PRICE);
    assert_eq!(f.shares.len(), 2);
    assert_eq!(f.shares.get(0).unwrap().amount, 50);
}

#[test]
fn too_much_goes_back() {
    let w = trip();
    let mum = w.person();
    let o = w.pay(&mum, 1, 1, 130);
    assert_eq!((o.verdict, o.counted, o.returned), (Verdict::CountedInPart, 100, 30));
    assert_eq!(w.token.balance(&mum), 30);

    let again = w.pay(&mum, 1, 1, 100);
    assert_eq!((again.verdict, again.returned), (Verdict::AlreadyPaid, 100));
    assert_eq!(w.token.balance(&mum), 130);
    assert_eq!(w.pot(), 100);
}

#[test]
fn a_receipt_works_once() {
    let w = trip();
    let payment = w.payment(&w.person(), 1, 1, 40);
    w.settle(&payment);
    let again = w.hand_in(&[payment]).remove(0);
    assert_eq!((again.verdict, again.counted), (Verdict::SeenBefore, 0));
    assert_eq!(w.contract.family(&1, &1).paid, 40);
}

#[test]
fn one_transaction_can_pay_for_several_places() {
    let w = trip();
    let gran = w.person();
    let first = w.payment(&gran, 1, 1, PRICE);
    let second = Payment { event: 1, ..w.payment(&gran, 1, 2, PRICE) };
    let second = Payment { tx: first.tx.clone(), ..second };
    w.bank.mint(&w.contract.address, &200);
    let outcomes = w.hand_in(&[first, second]);
    assert!(outcomes.iter().all(|o| o.verdict == Verdict::Counted));
    assert_eq!(w.contract.trip(&1).collected, 200);
}

#[test]
fn money_for_nobody_goes_back() {
    let w = trip();
    let mum = w.person();
    for (trip, family) in [(1, 0), (1, 4), (2, 1), (0, 1), (u32::MAX, u32::MAX)] {
        assert_eq!(w.pay(&mum, trip, family, 50).verdict, Verdict::UnknownPlace);
    }
    let bare = Payment { id: None, ..w.payment(&mum, 1, 1, 50) };
    assert_eq!(w.settle(&bare).verdict, Verdict::UnknownPlace);
    assert_eq!((w.pot(), w.token.balance(&mum)), (0, 300));
}

#[test]
fn money_sent_before_the_trip_started_goes_back() {
    let w = world();
    let mum = w.person();
    let early = w.payment(&mum, 1, 1, PRICE);
    w.at(START + 5);
    let same_ledger = w.payment(&mum, 1, 1, PRICE);
    w.contract.start(&w.plan());
    w.at(START + 10);
    for payment in [early, same_ledger] {
        assert_eq!(w.settle(&payment).verdict, Verdict::UnknownPlace);
    }
    assert_eq!((w.pot(), w.token.balance(&mum)), (0, 2 * PRICE));
    assert_eq!(w.pay(&mum, 1, 1, PRICE).verdict, Verdict::Counted);
}

#[test]
fn another_token_goes_back() {
    let w = trip();
    let mum = w.person();
    let other = w.env.register_stellar_asset_contract_v2(w.person()).address();
    StellarAssetClient::new(&w.env, &other).mint(&w.contract.address, &PRICE);
    w.postmark.expect(&Vec::from_array(&w.env, [w.payment(&mum, 1, 1, PRICE)]));
    let o = w.contract.hand_in(&w.receipt(), &other).get(0).unwrap();
    assert_eq!(o.verdict, Verdict::WrongToken);
    assert_eq!(TokenClient::new(&w.env, &other).balance(&mum), PRICE);
}

#[test]
fn what_matters_is_when_it_was_paid() {
    let w = trip();
    let mum = w.person();
    w.at(DUE);
    let on_time = w.payment(&mum, 1, 1, PRICE);
    w.at(DUE + 1);
    let late = w.payment(&mum, 1, 2, PRICE);
    w.at(DUE + 5_000);
    assert_eq!(w.settle(&late).verdict, Verdict::Late);
    assert_eq!(w.settle(&on_time).verdict, Verdict::Counted);
}

#[test]
fn tiny_payments_cannot_block_a_place() {
    let w = trip();
    for _ in 0..20 {
        assert_eq!(w.pay(&w.person(), 1, 1, 12).verdict, Verdict::TooSmall);
    }
    for _ in 0..7 {
        assert_eq!(w.pay(&w.person(), 1, 1, 13).verdict, Verdict::Counted);
    }
    // 91 of 100 is in. The last part may be small if it finishes the place.
    assert_eq!(w.pay(&w.person(), 1, 1, 8).verdict, Verdict::TooSmall);
    assert_eq!(w.pay(&w.person(), 1, 1, 9).verdict, Verdict::Counted);
    let f = w.contract.family(&1, &1);
    assert_eq!((f.paid, f.shares.len()), (PRICE, MAX_PARTS));
}

#[test]
fn a_return_that_fails_can_be_tried_again() {
    let w = trip();
    let mum = w.person();
    w.bank.mint(&mum, &1);
    w.bank.set_authorized(&mum, &false);
    let payment = w.payment(&mum, 1, 1, 130);
    let o = w.settle(&payment);
    assert_eq!((o.verdict, o.counted, o.returned), (Verdict::CouldNotReturn, 0, 0));
    assert_eq!(w.contract.family(&1, &1).paid, 0);

    w.bank.set_authorized(&mum, &true);
    assert_eq!(w.hand_in(&[payment]).remove(0).verdict, Verdict::CountedInPart);
    assert_eq!((w.pot(), w.token.balance(&mum)), (100, 31));
}

// ---- spending ----

fn paid_up<'a>() -> (World<'a>, StdVec<Address>) {
    let w = trip();
    let families: StdVec<_> = (0..3).map(|_| w.person()).collect();
    for (i, f) in families.iter().enumerate() {
        w.pay(f, 1, i as u32 + 1, PRICE);
    }
    (w, families)
}

#[test]
fn a_payout_needs_two_approvals() {
    let (w, _) = paid_up();
    let payout = w.ask(1, 120);
    assert!(!w.contract.approve(&1, &payout, &w.approvers[0]));
    assert_eq!(w.token.balance(&w.coach), 0);
    fails!(w.contract.try_approve(&1, &payout, &w.approvers[0]), Error::AlreadyApproved);
    fails!(w.contract.try_approve(&1, &payout, &w.organiser), Error::NotAnApprover);
    assert!(w.contract.approve(&1, &payout, &w.approvers[2]));
    assert_eq!(w.token.balance(&w.coach), 120);
    fails!(w.contract.try_approve(&1, &payout, &w.approvers[1]), Error::AlreadyPaidOut);
    assert_eq!(w.contract.trip(&1).left(), 180);
}

#[test]
fn payouts_have_limits() {
    let w = trip();
    let ask = |payee: &Address, amount: i128, reason: &str| {
        w.contract.try_ask_payout(&1, payee, &amount, &w.words(reason))
    };
    w.pay(&w.person(), 1, 1, PRICE);
    fails!(ask(&w.coach, 10, ""), Error::GoalNotReached);
    w.pay(&w.person(), 1, 2, PRICE);
    fails!(ask(&w.organiser, 10, ""), Error::NotAnAgreedPayee);
    fails!(ask(&w.coach, 0, ""), Error::BadAmount);
    fails!(ask(&w.coach, -5, ""), Error::BadAmount);
    fails!(ask(&w.coach, 201, ""), Error::NotEnoughMoney);
    fails!(ask(&w.coach, 10, &"x".repeat(101)), Error::ReasonTooLong);
    fails!(w.contract.try_approve(&1, &1, &w.approvers[0]), Error::NoSuchPayout);
    fails!(w.contract.try_trip(&2), Error::NoSuchTrip);
    fails!(w.contract.try_family(&1, &4), Error::NoSuchFamily);
}

#[test]
fn two_payouts_cannot_spend_the_same_money() {
    let (w, _) = paid_up();
    let (a, b) = (w.ask(1, 200), w.ask(1, 200));
    w.contract.approve(&1, &a, &w.approvers[0]);
    w.contract.approve(&1, &b, &w.approvers[0]);
    w.contract.approve(&1, &a, &w.approvers[1]);
    fails!(w.contract.try_approve(&1, &b, &w.approvers[1]), Error::NotEnoughMoney);
}

#[test]
fn one_trip_cannot_spend_anothers_money() {
    let (w, _) = paid_up();
    assert_eq!(w.contract.start(&Plan { goal: 1, ..w.plan() }), 2);
    w.at(START + 10);
    w.pay(&w.person(), 2, 1, 50);
    let r = w.contract.try_ask_payout(&2, &w.coach, &51, &w.words(""));
    fails!(r, Error::NotEnoughMoney);
}

// ---- calling off ----

#[test]
fn who_can_call_it_off_and_when() {
    let w = trip();
    let mum = w.person();
    fails!(w.contract.try_call_off(&1, &mum), Error::TooEarly);
    w.at(DUE + GRACE_SECONDS);
    fails!(w.contract.try_call_off(&1, &mum), Error::TooEarly);
    w.at(DUE + GRACE_SECONDS + 1);
    w.contract.call_off(&1, &mum);
    fails!(w.contract.try_call_off(&1, &mum), Error::CalledOff);

    let (w, families) = paid_up();
    w.at(ENDS);
    fails!(w.contract.try_call_off(&1, &families[0]), Error::TooEarly);
    w.at(ENDS + 1);
    w.contract.call_off(&1, &families[0]);

    let (w, _) = paid_up();
    w.contract.call_off(&1, &w.organiser);
}

#[test]
fn after_calling_off_only_refunds_go_out() {
    let (w, families) = paid_up();
    fails!(w.contract.try_refund(&1, &1), Error::StillOn);
    let payout = w.ask(1, 100);
    w.contract.approve(&1, &payout, &w.approvers[0]);
    w.contract.call_off(&1, &w.organiser);
    fails!(w.contract.try_approve(&1, &payout, &w.approvers[1]), Error::CalledOff);
    let r = w.contract.try_ask_payout(&1, &w.coach, &1, &w.words(""));
    fails!(r, Error::CalledOff);
    assert_eq!(w.pay(&families[0], 1, 1, 50).verdict, Verdict::TripCalledOff);
}

#[test]
fn everyone_gets_the_same_part_back() {
    let (w, families) = paid_up();
    w.spend(1, 100);
    w.contract.call_off(&1, &w.organiser);
    let back: StdVec<i128> = (1..=3).map(|f| w.contract.refund(&1, &f)).collect();
    assert_eq!(back.iter().sum::<i128>(), 200);
    assert!(back.iter().all(|b| (66..=67).contains(b)), "{back:?}");
    assert_eq!(w.pot(), 0);
    assert_eq!(w.contract.refund(&1, &1), 0, "a second refund gives nothing");
    assert_eq!(w.token.balance(&families[0]), back[0]);
}

#[test]
fn one_closed_account_does_not_hold_up_the_rest() {
    let w = trip();
    let (mum, dad, other) = (w.person(), w.person(), w.person());
    w.pay(&mum, 1, 1, 50);
    w.pay(&dad, 1, 1, 50);
    w.pay(&other, 1, 2, 100);
    w.bank.mint(&mum, &1);
    w.bank.set_authorized(&mum, &false);
    w.contract.call_off(&1, &w.organiser);
    assert_eq!(w.contract.refund(&1, &1), 50);
    assert_eq!(w.contract.refund(&1, &2), 100);
    assert_eq!(w.token.balance(&dad), 50);
    w.bank.set_authorized(&mum, &true);
    assert_eq!(w.contract.refund(&1, &1), 50);
    assert_eq!((w.token.balance(&mum), w.pot()), (51, 0));
}

// ---- who may do what, and what a plan must look like ----

#[test]
fn people_must_sign_for_themselves() {
    let (w, _) = paid_up();
    let payout = w.ask(1, 10);
    assert_eq!(w.env.auths()[0].0, w.organiser);
    w.contract.approve(&1, &payout, &w.approvers[0]);
    assert_eq!(w.env.auths()[0].0, w.approvers[0]);

    w.env.set_auths(&[]);
    assert!(w.contract.try_start(&w.plan()).is_err());
    assert!(w.contract.try_ask_payout(&1, &w.coach, &1, &w.words("")).is_err());
    assert!(w.contract.try_approve(&1, &payout, &w.approvers[1]).is_err());
    assert!(w.contract.try_call_off(&1, &w.organiser).is_err());
}

#[test]
fn handing_in_and_refunding_need_no_signature() {
    let (w, _) = paid_up();
    let payment = w.payment(&w.person(), 1, 1, 50);
    w.bank.mint(&w.contract.address, &50);
    w.contract.call_off(&1, &w.organiser);
    w.env.set_auths(&[]);
    assert_eq!(w.hand_in(&[payment]).remove(0).verdict, Verdict::TripCalledOff);
    assert_eq!(w.contract.refund(&1, &1), PRICE);
}

#[test]
fn a_plan_must_make_sense() {
    let w = world();
    let good = w.plan();
    let list = |a: &[Address]| Vec::from_slice(&w.env, a);
    let me = w.contract.address.clone();
    let boss = w.organiser.clone();
    let friend = w.approvers[0].clone();
    let crowd: StdVec<Address> = (0..11).map(|_| w.person()).collect();
    let bad = vec![
        Plan { price: 0, ..good.clone() },
        Plan { price: -1, ..good.clone() },
        Plan { price: i128::MAX, ..good.clone() },
        Plan { families: 0, ..good.clone() },
        Plan { families: MAX_FAMILIES + 1, ..good.clone() },
        Plan { goal: 0, ..good.clone() },
        Plan { goal: 301, ..good.clone() },
        Plan { due: START, ..good.clone() },
        Plan { due: u64::MAX, ..good.clone() },
        Plan { ends: DUE + GRACE_SECONDS, ..good.clone() },
        Plan { payees: list(&[]), ..good.clone() },
        Plan { payees: list(&[me]), ..good.clone() },
        Plan { payees: list(&[boss.clone()]), ..good.clone() },
        Plan { payees: list(&crowd), ..good.clone() },
        Plan { approvers: list(&[]), ..good.clone() },
        Plan { approvers: list(&[boss, friend.clone()]), ..good.clone() },
        Plan { approvers: list(&[friend.clone(), friend]), ..good.clone() },
        Plan { approvers: list(&crowd), ..good.clone() },
        Plan { approvals_needed: 0, ..good.clone() },
        Plan { approvals_needed: 4, ..good.clone() },
    ];
    for (i, plan) in bad.iter().enumerate() {
        let r = w.contract.try_start(plan);
        assert!(matches!(r, Err(Ok(Error::BadPlan))), "plan {i}");
    }
    assert_eq!(w.contract.start(&good), 1);
}

// ---- nothing is ever lost ----

/// Two trips share the pot while random things happen to them. After every
/// step the pot must hold exactly what the trips say is left, and at the end
/// every coin must be with a family or the coach.
#[test]
fn no_coin_is_lost_or_made_up() {
    for seed in 1..=60u64 {
        let w = world();
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut roll = |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x >> 16) % n
        };
        for _ in 0..2 {
            let price = 1 + i128::from(roll(1_000));
            w.contract.start(&Plan { price, goal: 1, ..w.plan() });
        }
        w.at(START + 5);
        let people: StdVec<Address> = (0..5).map(|_| w.person()).collect();
        let mut sent = 0;
        for _ in 0..40 {
            let trip = 1 + roll(2) as u32;
            let family = 1 + roll(3) as u32;
            match roll(12) {
                0..=6 => {
                    let amount = 1 + i128::from(roll(600));
                    sent += amount;
                    w.pay(&people[roll(5) as usize], trip, family, amount);
                }
                7..=9 => {
                    let left = w.contract.trip(&trip).left();
                    if left > 0 && !w.contract.trip(&trip).called_off {
                        w.spend(trip, 1 + i128::from(roll(left as u64)));
                    }
                }
                10 => {
                    let _ = w.contract.try_refund(&trip, &family);
                }
                _ => {
                    if roll(3) == 0 {
                        let _ = w.contract.try_call_off(&trip, &w.organiser);
                    }
                }
            }
            let left: i128 = (1..=2).map(|t| w.contract.trip(&t).left()).sum();
            assert_eq!(w.pot(), left, "seed {seed}");
        }
        for trip in 1..=2 {
            let _ = w.contract.try_call_off(&trip, &w.organiser);
            for family in 1..=3 {
                w.contract.refund(&trip, &family);
            }
        }
        let out: i128 = people.iter().chain([&w.coach]).map(|p| w.token.balance(p)).sum();
        assert_eq!((w.pot(), out), (0, sent), "seed {seed}");
    }
}
