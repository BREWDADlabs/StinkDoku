import { useEffect, useState } from 'preact/hooks';
import { whenIdle } from '../../brand/ui/artWatch';
import type { Band } from './clipPlayer';
import { motionReduced } from './motion';
import { spriteFiles, spritesFor } from './ambientSet';

/**
 * The ambient sprites for a time of day. They appear once the page is idle (the pictures are small, 64 px, and cached when
 * first shown), none takes a tap, a picture that fails is hidden, and with Reduce motion there are none.
 */
export function Ambient({ band }: { band: Band }) {
  const [ready, setReady] = useState(false);
  const [still] = useState(motionReduced);
  useEffect(() => {
    if (still) return;
    let dead = false;
    whenIdle(() => !dead && setReady(true));
    return () => {
      dead = true;
    };
  }, [still]);
  if (still || !ready) return null;
  return (
    <div class="ambient" aria-hidden="true" data-band={band}>
      {spritesFor(band).map((s, i) => (
        <span key={`${band}-${i}`} class={`amb amb-${s.kind}`} style={{ left: `${s.x}%`, top: `${s.y}%`, '--dur': `${s.dur}s`, '--delay': `${s.delay}s` }}>
          {spriteFiles(s.kind).map((src, k) => (
            <img key={src} class={k === 1 ? 'amb-alt' : undefined} src={src} alt="" width="32" height="32" decoding="async" draggable={false} onError={(e) => void (e.currentTarget.hidden = true)} />
          ))}
        </span>
      ))}
    </div>
  );
}
