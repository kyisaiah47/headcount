// Turns the state of a trip into words and into what the picture shows.
import { CHILDREN, COACH_FIRM } from './cast.js';
import { amount } from './money.js';

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];
const word = (n) => WORDS[n] ?? String(n);
const lower = (n) => word(n).toLowerCase();

const MOVING = ['sending', 'signing', 'checking'];
export const isMoving = (payment) => MOVING.includes(payment.step);

export const nameOf = (state, place) =>
  state.ours && CHILDREN[place - 1] ? CHILDREN[place - 1].name : `Place ${place}`;

/** Who has paid in full, who owes, and how much has come in. */
export function count({ families, plan, spent }) {
  const collected = families.reduce((sum, f) => sum + f.paid, 0n);
  const aboard = families.filter((f) => f.paid >= plan.price).length;
  return { collected, aboard, owing: families.length - aboard, on: collected >= plan.goal, left: collected - spent };
}

export const hasLeft = (state) => Boolean(state.plan) && !state.calledOff && state.spent > 0n;

/** Places whose money is still in the pot after the trip was called off. */
export const stillOwed = (state) =>
  state.calledOff ? state.families.flatMap((f, i) => (f.shares?.length ? [i + 1] : [])) : [];

/** A payout that still needs signatures. */
export const openPayout = (state) => (state.payout && !state.payout.done ? state.payout : null);

/** The one big sentence in the sky, and a smaller one under it. */
export function headline(state) {
  if (state.stage === 'slip') {
    return {
      title: 'Who has paid for the trip?',
      line: 'Give each family its own payment address, and the pot works that out by itself.',
    };
  }
  if (state.stage === 'opening' || !state.plan) return { title: 'Getting the coach ready', line: `${state.doing ?? ''}…` };

  const { collected, aboard, owing, on, left: inPot } = count(state);
  const goal = `${amount(collected)} of ${amount(state.plan.goal)} XLM`;
  if (state.calledOff) {
    const owed = stillOwed(state);
    const line = state.doing
      ? `${state.doing}…`
      : owed.length
        ? `Still to be paid back: ${owed.map((place) => nameOf(state, place)).join(', ')}.`
        : 'Each family got its share of the pot back.';
    return { title: 'The trip is off', line };
  }
  if (hasLeft(state)) {
    if (inPot > 0n) return { title: 'Off they go', line: `${amount(inPot)} XLM came in later. It is still in the pot.` };
    const left = state.families.flatMap((f, i) => (f.paid < state.plan.price ? [nameOf(state, i + 1)] : []));
    return { title: 'Off they go', line: left.length ? missing(left) : 'Everyone paid. Everyone is on board.' };
  }
  if (openPayout(state)) {
    return state.payout.approvedBy.length
      ? { title: 'One more yes', line: `${COACH_FIRM} is paid when both have signed.` }
      : { title: 'Two people must say yes', line: 'The organiser cannot move the money alone.' };
  }
  const moving = state.payments.filter(isMoving).length;
  if (moving) {
    return {
      title: `${word(moving)} ${moving === 1 ? 'payment' : 'payments'} at the door`,
      line: 'The driver waits until two validators have signed for each one.',
    };
  }
  if (on) {
    return {
      title: owing ? `${word(aboard)} on board. The trip is on.` : 'Everyone is on board',
      line: `${amount(collected)} XLM in the pot.`,
    };
  }
  if (!collected) {
    return {
      title: 'Nobody has paid yet',
      line: `The coach goes when ${amount(state.plan.goal)} XLM is in the pot.`,
    };
  }
  return { title: `${word(aboard)} on board, ${lower(owing)} still to pay`, line: `${goal} so far.` };
}

const missing = (names) =>
  names.length === 1
    ? `${names[0]}’s place was never paid.`
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} never paid in full.`;

/** What became of one payment, for people. */
export function verdictLine({ verdict, counted, returned }) {
  const back = returned === undefined ? '' : `${amount(returned)}`;
  switch (verdict) {
    case 'counted':
      return `${amount(counted)} XLM counted`;
    case 'counted in part':
      return `${amount(counted)} XLM counted, ${back} XLM sent back`;
    case 'wrong token':
      return 'Sent back: this trip takes XLM';
    case 'unknown place':
      return `${back} XLM sent back: no such place`;
    case 'late':
      return `${back} XLM sent back: too late`;
    case 'trip called off':
      return `${back} XLM sent back: the trip is off`;
    case 'already paid':
      return `${back} XLM sent back: already paid`;
    case 'too small':
      return `${back} XLM sent back: too small a part`;
    default:
      return 'Could not be sent back yet';
  }
}

/** The short note beside a child. Null when there is nothing to say. */
export function tagNote(state, place) {
  const family = state.families[place - 1];
  if (!family || state.calledOff) return family?.refunded ? `${amount(family.refunded)} back` : null;
  const last = state.payments.findLast((p) => p.by === place);
  if (last?.step === 'failed') return 'Try again';
  if (last?.step === 'sending') return 'Paying';
  if (last?.step === 'signing') return `${Math.min(last.signers?.length ?? 0, 2)} of 2 signed`;
  if (last?.step === 'checking') return 'Checking';
  if (family.paid >= state.plan.price) return last?.returned ? `${amount(last.returned)} back` : null;
  if (last?.verdict === 'wrong token') return 'Wrong token';
  if (last?.verdict === 'unknown place') return 'Wrong address';
  if (last?.verdict === 'late') return 'Too late';
  return family.paid ? `Owes ${amount(state.plan.price - family.paid)}` : null;
}

/** What the picture should show. */
export function sceneState(state) {
  const waiting = CHILDREN.map((_, i) => ({ place: i + 1, stage: 'waiting', paid: 0 }));
  if (state.stage !== 'open' || !state.plan) return { phase: 'parked', families: waiting };
  const families = waiting.slice(0, state.families.length).map(({ place }) => {
    const { paid, refunded } = state.families[place - 1];
    const share = Number((paid * 100n) / state.plan.price) / 100;
    return { place, paid: share, stage: stageOf(state, place, share, refunded) };
  });
  const phase = state.calledOff ? 'off' : hasLeft(state) ? 'leaving' : 'open';
  return { phase, families };
}

function stageOf(state, place, share, refunded) {
  if (refunded > 0n) return 'refunded';
  if (share >= 1) return 'seated';
  if (share > 0) return 'part'; // keeps their spot by the door while the rest arrives
  const moving = state.payments.findLast((p) => p.by === place && isMoving(p));
  if (moving) return moving.step === 'sending' ? 'paying' : 'checking';
  return 'waiting';
}
