import { useEffect, useRef, useState } from 'preact/hooks';
import { createScene } from '../scene/scene.js';
import { hasLeft, isMoving, nameOf, sceneState, tagNote } from '../story.js';

const GOES_BACK = ['counted in part', 'wrong token', 'unknown place', 'late', 'already paid', 'too small'];

/** The picture, with a name tag that follows each child around. */
export function Coach({ state, picked, onPick }) {
  const host = useRef();
  const tags = useRef([]);
  const scene = useRef();
  const pick = useRef(onPick);
  const told = useRef(new Set());
  const [ready, setReady] = useState(false);
  pick.current = onPick;

  useEffect(() => {
    let frame;
    let gone = false;
    createScene(host.current, {}).then((made) => {
      if (gone) return made.destroy();
      scene.current = made;
      made.onPick((place) => pick.current(place));
      const follow = () => {
        const shown = tags.current.flatMap((tag, i) => {
          const at = tag?.offsetWidth && made.anchor(i + 1);
          return at ? [{ tag, x: at.x, y: at.top, width: tag.offsetWidth, height: tag.offsetHeight }] : [];
        });
        spread(shown, host.current.clientWidth);
        for (const { tag, x, y } of shown) {
          tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
        }
        frame = requestAnimationFrame(follow);
      };
      follow();
      setReady(true);
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      scene.current?.destroy();
      setReady(false);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    scene.current.update(sceneState(state));
    for (const p of state.payments) {
      if (!p.justNow || told.current.has(p.id)) continue;
      told.current.add(p.id);
      if (GOES_BACK.includes(p.verdict)) scene.current.sendBack(p.by);
    }
  }, [ready, state]);

  const show = ready && state.stage === 'open' && state.plan && !hasLeft(state);
  return (
    <div class="scene" ref={host}>
      {show &&
        state.families.map((family, i) => {
          const place = i + 1;
          const note = tagNote(state, place);
          return (
            <button
              key={place}
              ref={(el) => (tags.current[i] = el)}
              class={`tag ${note ? '' : 'plain'} ${state.payments.some((p) => p.by === place && isMoving(p)) ? 'moving' : ''} ${picked === place ? 'picked' : ''} ${family.paid >= state.plan.price || family.refunded ? 'aboard' : ''}`}
              onClick={() => onPick(place)}
            >
              {nameOf(state, place)}
              {note && <span>{note}</span>}
            </button>
          );
        })}
    </div>
  );
}

/** Lifts name tags that would cover the one to their left, and keeps them on screen. */
function spread(tags, room) {
  tags.sort((a, b) => a.x - b.x);
  tags.forEach((tag, i) => {
    tag.x = Math.min(Math.max(tag.x, tag.width / 2 + 3), room - tag.width / 2 - 3);
    for (const other of tags.slice(0, i)) {
      const beside = Math.abs(tag.x - other.x) >= (tag.width + other.width) / 2 + 3;
      const apart = tag.y - tag.height >= other.y + 2 || other.y - other.height >= tag.y + 2;
      if (!beside && !apart) tag.y = other.y - other.height - 3;
    }
  });
}
