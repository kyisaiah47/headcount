import { useState } from 'preact/hooks';
import { CHILDREN } from '../cast.js';
import { count, hasLeft, isMoving, openPayout, stillOwed } from '../story.js';

/** The one thing to do next, with quieter choices beside it. */
export function BottomBar({ book, state, open, quiet }) {
  const [sure, setSure] = useState(false);
  // Money can still arrive after the coach has gone. Then there is more to do.
  const over = state.calledOff || (hasLeft(state) && state.left === 0n);
  const busy = Boolean(state.doing) || state.payments.some(isMoving);
  return (
    <footer class="bar">
      {state.trouble && !quiet && <p class="trouble">{state.trouble}</p>}
      {!busy && <Next book={book} state={state} open={open} over={over} />}
      <nav>
        <button class="link" onClick={() => open({ records: true })}>
          {state.ours ? `What happened so far (${state.records.length})` : 'See the contracts'}
        </button>
        {state.ours && !over && !busy && !sure && (
          <button class="link" onClick={() => setSure(true)}>Call the trip off</button>
        )}
        {sure && !over && !busy && (
          <>
            <button class="link strong" onClick={() => { setSure(false); book.callOff(); }}>Yes, send the money home</button>
            <button class="link" onClick={() => setSure(false)}>Keep going</button>
          </>
        )}
      </nav>
    </footer>
  );
}

function Next({ book, state, open, over }) {
  if (state.ours && stillOwed(state).length) {
    return <button class="ticket" onClick={() => book.sendHome()}>Send the rest home</button>;
  }
  if (state.signer && openPayout(state)) {
    return <button class="ticket" onClick={() => open({ payout: true })}>See the cheque</button>;
  }
  if (over || !state.ours) {
    return <a class="ticket" href="./" onClick={() => state.ours && book.forget()}>{over ? 'Plan another trip' : 'Plan your own trip'}</a>;
  }
  if (openPayout(state)) return <button class="ticket" onClick={() => open({ payout: true })}>See who must sign</button>;
  if (count(state).on) {
    const label = hasLeft(state) ? 'Pay the coach firm the rest' : 'Pay the coach firm';
    return <button class="ticket" onClick={() => open({ payout: true })}>{label}</button>;
  }
  if (!state.roundDone) return <button class="ticket" onClick={() => book.everyonePays()}>Let the families pay</button>;
  const others = book.owing().some(({ place }) => place !== CHILDREN.length);
  if (others) return <button class="ticket" onClick={() => book.everyonePays()}>Let the rest pay</button>;
  return <button class="ticket" onClick={() => open({ place: CHILDREN.length })}>Ask {CHILDREN.at(-1).name}’s family</button>;
}
