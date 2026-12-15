import { useEffect, useState } from 'preact/hooks';

/**
 * Text that types itself out. Screen readers get the whole line at once (the typed part is hidden from them), and the
 * whole line shows straight away when `instant` is true (reduced motion) or when it is the same text as before. A tap on the
 * line finishes it at once.
 */
export function Typewriter({ text, instant = false, msPerChar = 12 }: { text: string; instant?: boolean; msPerChar?: number }) {
  const [n, setN] = useState(instant ? text.length : 0);
  useEffect(() => {
    if (instant) {
      setN(text.length);
      return undefined;
    }
    setN(0);
    const id = setInterval(() => setN((k) => (k >= text.length ? (clearInterval(id), k) : k + 1)), msPerChar);
    return () => clearInterval(id);
  }, [text, instant, msPerChar]);
  return (
    // A tap is a convenience only: the screen reader text is always whole.
    <span class="typewriter" onClick={() => setN(text.length)}>
      <span class="sr-only">{text}</span>
      <span aria-hidden="true">{text.slice(0, n)}</span>
      <span aria-hidden="true" class="typewriter-rest">
        {text.slice(n)}
      </span>
    </span>
  );
}
