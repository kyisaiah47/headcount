use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, String, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoSuchTrip = 1,
    NoSuchFamily = 2,
    NoSuchPayout = 3,
    /// The plan does not add up. See `Plan` for what each field must satisfy.
    BadPlan = 4,
    /// The trip was called off, so no more money goes out except refunds.
    CalledOff = 5,
    /// Refunds start only once the trip is called off.
    StillOn = 6,
    /// Not enough families have paid for the trip to go ahead.
    GoalNotReached = 7,
    /// Payouts can go only to the payees agreed at the start.
    NotAnAgreedPayee = 8,
    NotAnApprover = 9,
    AlreadyApproved = 10,
    AlreadyPaidOut = 11,
    BadAmount = 12,
    /// The pot does not hold that much for this trip.
    NotEnoughMoney = 13,
    /// Only the organiser can call it off now.
    TooEarly = 14,
    /// Keep it under `MAX_REASON` characters.
    ReasonTooLong = 15,
}

/// What everyone agrees to before the first payment. It never changes.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub organiser: Address,
    pub token: Address,
    /// What each family pays.
    pub price: i128,
    /// How many places there are, numbered from 1.
    pub families: u32,
    /// The trip goes ahead once this much has come in.
    pub goal: i128,
    /// Payments count if their ledger closed by this time (unix seconds).
    pub due: u64,
    /// After this, anyone can have what is left sent back to the families.
    pub ends: u64,
    /// The only addresses that can ever be paid: the coach firm, the museum.
    pub payees: Vec<Address>,
    /// People who must agree to each payout. The organiser cannot be one.
    pub approvers: Vec<Address>,
    /// How many of them it takes.
    pub approvals_needed: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Trip {
    pub plan: Plan,
    /// When the ledger that started it closed (unix seconds).
    pub started: u64,
    /// Counted payments that have not been refunded.
    pub collected: i128,
    pub spent: i128,
    pub payouts: u32,
    pub called_off: bool,
}

impl Trip {
    pub fn left(&self) -> i128 {
        self.collected - self.spent
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Share {
    pub from: Address,
    pub amount: i128,
}

/// One family's place. `shares` says who paid what, because refunds go back to
/// whoever sent the money, not to whoever asks.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Family {
    pub paid: i128,
    pub refunded: i128,
    pub shares: Vec<Share>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payout {
    pub payee: Address,
    pub amount: i128,
    pub reason: String,
    pub approved_by: Vec<Address>,
    pub done: bool,
}

/// What became of one payment.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Verdict {
    /// All of it counts towards the family's place.
    Counted = 0,
    /// The place needed less than this. The rest went back to the sender.
    CountedInPart = 1,
    /// It was already handled. Nothing changed.
    SeenBefore = 2,
    /// The address did not belong to a family on a trip, or the trip had not
    /// started yet.
    UnknownPlace = 3,
    /// The trip takes a different token.
    WrongToken = 4,
    /// It was sent after the due date.
    Late = 5,
    /// The trip had been called off.
    TripCalledOff = 6,
    /// The place was already fully paid.
    AlreadyPaid = 7,
    /// Less than the smallest part a place can be paid in. See `MAX_PARTS`.
    TooSmall = 8,
    /// It should go back, but the sender's account would not take it. Nothing
    /// changed, so the same receipt can be handed in again later.
    CouldNotReturn = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Outcome {
    pub trip: u32,
    pub family: u32,
    pub counted: i128,
    pub returned: i128,
    pub verdict: Verdict,
}

#[contracttype]
#[derive(Clone)]
pub enum Key {
    Postmark,
    Trips,
    Trip(u32),
    Family(u32, u32),
    Payout(u32, u32),
    /// A payment already handled: transaction hash and event number.
    Handled(BytesN<32>, u32),
}

#[contractevent]
pub struct TripStarted {
    #[topic]
    pub trip: u32,
    pub organiser: Address,
}

#[contractevent]
pub struct PaymentHandled {
    #[topic]
    pub trip: u32,
    #[topic]
    pub family: u32,
    pub tx: BytesN<32>,
    pub counted: i128,
    pub returned: i128,
    pub verdict: Verdict,
}

#[contractevent]
pub struct PayoutAsked {
    #[topic]
    pub trip: u32,
    pub payout: u32,
    pub payee: Address,
    pub amount: i128,
}

#[contractevent]
pub struct PayoutSent {
    #[topic]
    pub trip: u32,
    pub payout: u32,
    pub payee: Address,
    pub amount: i128,
}

#[contractevent]
pub struct TripCalledOff {
    #[topic]
    pub trip: u32,
    /// What is left to share out among the families.
    pub left: i128,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub trip: u32,
    #[topic]
    pub family: u32,
    pub to: Address,
    pub amount: i128,
}
