import { amount } from '../money.js';
import { verdictLine } from '../story.js';

const STEPS = ['sending', 'signing', 'checking', 'done'];

/** A till receipt that prints line by line as the network does its work. */
export function Receipt({ payment, book, explorer }) {
  const { id, hash, checkHash, step, wrongToken, signers = [], ledgers = 0, headers, cheat, problem } = payment;
  const at = STEPS.indexOf(step);
  const tx = (h) => `${explorer}/tx/${h}`;
  const unit = wrongToken ? 'BEADS' : 'XLM';
  const canCheat = step === 'done' && !cheat && book.state.ours;
  return (
    <article class={`receipt ${step}`}>
      <h3>
        <span>{payment.outside ? 'Paid from outside' : 'Paid'}</span>
        <span>
          {cheat ? <><s>{amount(payment.amount)}</s> <span class="changed">{amount(cheat.amount)}</span></> : amount(payment.amount)} {unit}
        </span>
      </h3>
      <ol>
        <li>{hash ? <a href={tx(hash)} target="_blank" rel="noreferrer">Sent to the family’s address</a> : 'Sending'}</li>
        {(at >= 1 || (step === 'failed' && hash)) && (
          <li>
            {at > 1 && headers
              ? `Signed by ${signers.length} validators over ${headers} ledgers`
              : step === 'done'
                ? 'Signed by the validators'
                : `${ledgers ? `${ledgers} ${ledgers === 1 ? 'ledger' : 'ledgers'} later, ` : ''}${signers.length} of 2 validators signed`}
          </li>
        )}
        {at >= 2 && (
          <li>
            {checkHash ? <a href={tx(checkHash)} target="_blank" rel="noreferrer">Checked by the contract</a> : 'The contract is checking'}
          </li>
        )}
      </ol>
      {step === 'done' && !cheat && <p class="verdict">{verdictLine(payment)}</p>}
      {step === 'failed' && (
        <p class="verdict">
          {problem} {hash && <button class="link" onClick={() => book.collect(payment)}>Check again</button>}
        </p>
      )}
      {cheat && (
        <p class="verdict">
          {cheat.step === 'trying' && 'Handing in the changed receipt…'}
          {cheat.step === 'refused' && <><b class="stamp">Refused</b>{cheat.why} Only the real {amount(payment.amount)} counts.</>}
          {cheat.step === 'failed' && cheat.why}
        </p>
      )}
      {canCheat && (
        <button class="link" onClick={() => book.cheat(id)}>
          Cheat: write {amount(payment.amount * 10n)} on it
        </button>
      )}
    </article>
  );
}
