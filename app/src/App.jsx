import { useEffect, useRef, useState } from 'preact/hooks';
import { BottomBar } from './parts/BottomBar.jsx';
import { ChildSheet } from './parts/ChildSheet.jsx';
import { Coach } from './parts/Coach.jsx';
import { How } from './parts/How.jsx';
import { PayoutSheet } from './parts/PayoutSheet.jsx';
import { Records } from './parts/Records.jsx';
import { Slip } from './parts/Slip.jsx';
import { headline } from './story.js';
import { TripBook } from './trip-book.js';

const asked = new URLSearchParams(location.search);
const askedTrip = Number(asked.get('trip')) || null;
const askedToSign = new URLSearchParams(location.hash.slice(1)).get('sign');
const askedPlace = Number(asked.get('place')) || null;

export function App({ network }) {
  const [state, setState] = useState(null);
  const [open, setOpen] = useState(askedPlace ? { place: askedPlace } : null);
  const ref = useRef();

  useEffect(() => {
    // An approver's link can be opened next to the organiser's page, so it keeps nothing.
    const signing = askedTrip && askedToSign;
    const book = new TripBook(network, { storage: signing ? null : localStorage, onChange: setState });
    ref.current = book;
    setState(book.state);
    const opened = signing
      ? book.visitToSign(askedTrip, askedToSign)
      : book.resume(askedTrip).then((found) => !found && askedTrip && book.visit(askedTrip));
    opened
      .catch(() => book.set({ trouble: 'The Stellar test network did not answer. Reload to try again.' }));
    return () => book.stop();
  }, []);

  const book = ref.current;
  // The payout has its own sheet, and it matters most while it is open.
  useEffect(() => {
    if (state?.payout?.done) setOpen(null);
  }, [state?.payout?.done]);
  useEffect(() => {
    if (state?.signer) setOpen({ payout: true });
  }, [state?.signer]);
  if (!state) return null;

  const { title, line } = headline(state);
  const explorer = network.explorer;
  const close = () => setOpen(null);
  const isOpen = state.stage === 'open' && Boolean(state.plan);

  return (
    <div class={`page ${open ? 'with-sheet' : ''}`}>
      <main class="forecourt">
        <Coach state={state} picked={open?.place} onPick={(place) => isOpen && setOpen({ place })} />
        <header class="sky">
          <div class="top-line">
            <a class="brand" href="./">Headcount</a>
            <button class="link" onClick={() => setOpen({ how: true })}>How does the pot know?</button>
          </div>
          <div aria-live="polite">
            <h1 key={title}>{title}</h1>
            <p>{line}</p>
          </div>
        </header>
        {state.stage === 'slip' && !askedTrip && <Slip trouble={state.trouble} onStart={(plan) => book.start(plan)} />}
        {state.stage === 'slip' && askedTrip && state.trouble && <p class="trouble">{state.trouble}</p>}
        {isOpen && <BottomBar book={book} state={state} open={setOpen} quiet={open?.payout} />}
      </main>
      {open && (
        <aside class="sheet" key={open.place ?? Object.keys(open)[0]}>
          <button class="close" onClick={close}>Close</button>
          {open.place && isOpen && <ChildSheet book={book} state={state} place={open.place} explorer={explorer} />}
          {open.payout && isOpen && <PayoutSheet book={book} state={state} />}
          {open.records && <Records state={state} network={network} />}
          {open.how && <How network={network} />}
        </aside>
      )}
    </div>
  );
}
