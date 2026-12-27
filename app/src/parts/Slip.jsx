import { useState } from 'preact/hooks';
import { CHILDREN, COACH_FIRM, PARENT, TEACHER } from '../cast.js';

/** The permission slip: the plan everyone agrees to before anyone pays. */
export function Slip({ trouble, onStart }) {
  const [price, setPrice] = useState(20);
  const [goal, setGoal] = useState(6);
  return (
    <form
      class="slip"
      onSubmit={(e) => {
        e.preventDefault();
        onStart({ price, goal });
      }}
    >
      <div>
      <p>
        The Year 5 trip costs <Dial label="Price in XLM" value={price} min={5} max={100} step={5} onChange={setPrice} /> XLM
        a child. It goes once the pot holds <b>{price * goal} XLM</b>, enough for{' '}
        <Dial label="Places the pot must cover" value={goal} min={1} max={CHILDREN.length} step={1} onChange={setGoal} />{' '}
        of {CHILDREN.length} places.
      </p>
      <p>
        Only <b>{COACH_FIRM}</b> can be paid, and only when <b>{TEACHER}</b> and <b>{PARENT}</b> both say yes.
      </p>
      </div>
      <div>
        <button class="ticket">Sign the slip</button>
        <small>{trouble ?? 'Real transactions with free test money. No wallet needed.'}</small>
      </div>
    </form>
  );
}

function Dial({ label, value, min, max, step, onChange }) {
  return (
    <span class="dial" role="group" aria-label={label}>
      <button type="button" aria-label="Less" disabled={value <= min} onClick={() => onChange(value - step)}>−</button>
      <output>{value}</output>
      <button type="button" aria-label="More" disabled={value >= max} onClick={() => onChange(value + step)}>+</button>
    </span>
  );
}
