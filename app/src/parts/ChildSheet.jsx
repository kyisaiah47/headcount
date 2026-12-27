import { useState } from 'preact/hooks';
import { amount } from '../money.js';
import { hasLeft, isMoving, nameOf } from '../story.js';
import { Receipt } from './Receipt.jsx';

/** One family's place: what they owe, their own address, and their receipts. */
export function ChildSheet({ book, state, place, explorer }) {
  const family = state.families[place - 1];
  if (!family) return <p>This trip has no place {place}.</p>;
  const { price } = state.plan;
  const owes = price - family.paid;
  const payments = state.payments.filter((p) => p.by === place).toReversed();
  const closed = state.calledOff || hasLeft(state);
  const busy = payments.some(isMoving);
  const pay = (units, more) => book.pay({ place, amount: units, ...more });

  return (
    <>
      <h2>{nameOf(state, place)}</h2>
      <p class="lead">
        {family.refunded > 0n && `${amount(family.refunded)} XLM went back to the family.`}
        {!family.refunded && owes <= 0n && 'Paid in full.'}
        {!family.refunded && owes > 0n && (family.paid ? `Has paid ${amount(family.paid)} XLM and owes ${amount(owes)}.` : `Owes ${amount(owes)} XLM.`)}
      </p>
      {state.ours && !closed && !busy && (
        <div class="ways">
          {owes > 0n ? (
            <>
              <button class="ticket small" onClick={() => pay(owes)}>Pay {amount(owes)} XLM</button>
              <button class="link" onClick={() => pay(owes / 2n)}>Pay half</button>
              <button class="link" onClick={() => pay(owes * 2n)}>Pay double</button>
            </>
          ) : (
            <button class="link" onClick={() => pay(price)}>Pay a second time</button>
          )}
        </div>
      )}
      {payments.map((p) => (
        <Receipt key={p.id} payment={p} book={book} explorer={explorer} />
      ))}
      {!closed && <Address book={book} state={state} place={place} owes={owes > 0n ? owes : price} />}
    </>
  );
}

function Address({ book, state, place, owes }) {
  const address = book.headcount.address(state.trip, place);
  const command = `stellar contract invoke --network testnet --source YOU --id ${state.plan.token} -- transfer --from YOU --to ${address} --amount ${owes}`;
  const link = `${location.origin}${location.pathname}?trip=${state.trip}&place=${place}`;
  return (
    <section class="address">
      <h3>This family’s own address</h3>
      <code>{address}</code>
      <p>
        <Copy text={address}>Copy address</Copy>
        <Copy text={link}>Copy a link for the family</Copy>
        <Copy text={command}>Copy a terminal command</Copy>
      </p>
      <small>Pay it from any testnet wallet that can send to W addresses. This page will notice.</small>
    </section>
  );
}

function Copy({ text, children }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  };
  return <button class="link" onClick={copy}>{done ? 'Copied' : children}</button>;
}
