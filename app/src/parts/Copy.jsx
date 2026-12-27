import { useState } from 'preact/hooks';

export function Copy({ text, children }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  };
  return <button class="link" onClick={copy}>{done ? 'Copied' : children}</button>;
}
