import { COACH_FIRM, PARENT, TEACHER } from '../cast.js';
import { amount } from '../money.js';
import { openPayout } from '../story.js';

/** The cheque: the organiser asks, two others sign, then the money goes. */
export function PayoutSheet({ book, state }) {
  const { doing, selfPay, trouble } = state;
  const payout = openPayout(state);
  return (
    <>
      <h2>Pay the coach firm</h2>
      <div class="cheque">
        <p>Pay <b>{COACH_FIRM}</b></p>
        <p class="sum">{amount(payout?.amount ?? book.left())} XLM</p>
        {[['teacher', TEACHER, 'Class teacher'], ['parent', PARENT, 'A parent']].map(([who, name, role]) => (
          <div class="line" key={who}>
            {payout?.approvedBy.includes(who) ? (
              <span class="signed">{name}</span>
            ) : payout ? (
              <button class="ticket small" disabled={Boolean(doing)} onClick={() => book.approve(who)}>Sign as {name}</button>
            ) : (
              <span class="blank" />
            )}
            <small>{role}</small>
          </div>
        ))}
      </div>
      {!payout && (
        <div class="ways">
          <button class="ticket small" disabled={Boolean(doing)} onClick={() => book.askPayout()}>Ask both to sign</button>
          {!selfPay && (
            <button class="link" disabled={Boolean(doing)} onClick={() => book.payTheOrganiser()}>
              Cheat: pay the organiser instead
            </button>
          )}
        </div>
      )}
      {selfPay && !payout && <p class="verdict"><b class="stamp">Refused</b>{selfPay}</p>}
      {doing && <p>{doing}…</p>}
      {trouble && <p class="trouble">{trouble}</p>}
    </>
  );
}
