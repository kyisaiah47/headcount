import { APPROVER_NAMES, COACH_FIRM } from '../cast.js';
import { amount } from '../money.js';
import { openPayout } from '../story.js';
import { Copy } from './Copy.jsx';

/** The cheque: the organiser asks, two others sign, then the money goes. */
export function PayoutSheet({ book, state }) {
  const { doing, selfPay, signer, trouble } = state;
  const payout = openPayout(state);
  if (signer && !payout) {
    return (
      <>
        <h2>Hello, {APPROVER_NAMES[signer]}</h2>
        <p class="lead">There is nothing to sign right now. When the organiser asks for money, the cheque shows up here.</p>
      </>
    );
  }
  return (
    <>
      <h2>Pay the coach firm</h2>
      <div class="cheque">
        <p>Pay <b>{COACH_FIRM}</b></p>
        <p class="sum">{amount(payout?.amount ?? state.left)} XLM</p>
        <Line who="teacher" role="Class teacher" book={book} state={state} payout={payout} />
        <Line who="parent" role="A parent" book={book} state={state} payout={payout} />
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
      {signer && payout.approvedBy.includes(signer) && <p>Thank you. The money goes when the other one has signed too.</p>}
      {selfPay && !payout && <p class="verdict"><b class="stamp">Refused</b>{selfPay}</p>}
      {doing && <p>{doing}…</p>}
      {trouble && <p class="trouble">{trouble}</p>}
    </>
  );
}

/** One place to sign. On an approver's own page, only their own line works. */
function Line({ who, role, book, state, payout }) {
  const name = APPROVER_NAMES[who];
  const signed = payout?.approvedBy.includes(who);
  const mine = payout && !signed && (state.ours || state.signer === who);
  return (
    <div class="line">
      {signed && <span class="signed">{name}</span>}
      {mine && (
        <span class="to-sign">
          <button class="ticket small" disabled={Boolean(state.doing)} onClick={() => book.approve(who)}>Sign as {name}</button>
          {state.ours && <Copy text={book.signLink(who, location.origin + location.pathname)}>Copy a link to sign on another phone</Copy>}
        </span>
      )}
      {!signed && !mine && <span class="blank" />}
      <small>{state.signer && state.signer !== who ? `${name}, ${role.toLowerCase()}` : role}</small>
    </div>
  );
}
