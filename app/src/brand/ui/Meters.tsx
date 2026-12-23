import { useRef } from 'preact/hooks';
import { FLAME_INNER, FLAME_OUTER, MAX_FLAMES, flameCount, flamesLabel } from '../../core/rating';

/** Three flames: earned ones filled, the rest hollow. One labeled image for assistive tech. */
export function Flames({ count, class: extra }: { count: number; class?: string }) {
  const earned = flameCount(count);
  return (
    <span class={['flames', extra].filter(Boolean).join(' ')} role="img" aria-label={flamesLabel(earned)}>
      {Array.from({ length: MAX_FLAMES }, (_, i) => (
        <svg key={i} class={`flame ${i < earned ? 'on' : 'off'}`} viewBox="0 0 24 24" aria-hidden="true">
          <path class="fo" d={FLAME_OUTER} />
          <path class="fi" d={FLAME_INNER} />
        </svg>
      ))}
    </span>
  );
}

const PUFF_PATH = 'M7 19a4.5 4.5 0 0 1-.7-8.95A6 6 0 0 1 17.8 9a5 5 0 0 1-.3 10z';

/** Screen-reader label for the puff count. */
export function puffLabel(n: number): string {
  const left = Math.max(0, n | 0);
  return left === 1 ? '1 puff of puff power remains' : left + ' puffs of puff power remain';
}

/** The class of one cloud: full or empty, and for one draw after a change, bursting (just lost) or inflating (just back). */
export function puffClass(i: number, filled: number, before: number): string {
  if (i < filled) return i >= before ? 'puff inflate' : 'puff';
  return i < before ? 'puff empty burst' : 'puff empty';
}

/** Puff power: `left` filled clouds out of `total`. A lost puff bursts and a restored one inflates (game/motion.css). */
export function Puffs({ left, total = 3 }: { left: number; total?: number }) {
  const filled = Math.max(0, Math.min(total, left | 0));
  // The count before the last change. It is kept until the next change (a redraw for the clock must not cut the
  // 250 ms burst short); the class staying on afterwards does not replay the animation.
  const last = useRef({ filled, before: filled });
  if (last.current.filled !== filled) last.current = { filled, before: last.current.filled };
  const before = last.current.before;
  // Only a change is announced (the count itself is the image's label): a puff lost with no sentence from a dragon is not silent.
  const said = filled < before ? `${before - filled === 1 ? '1 puff lost' : `${before - filled} puffs lost`}. ${puffLabel(filled)}` : '';
  return (
    <>
      <span class="puffs" role="img" aria-label={puffLabel(filled)}>
        {Array.from({ length: total }, (_, i) => {
          const cls = puffClass(i, filled, before);
          return (
            <svg key={i} class={cls} viewBox="0 3 24 18" aria-hidden="true">
              <path d={PUFF_PATH} />
              {cls.endsWith('burst') && <path class="pop" d={PUFF_PATH} />}
              {cls.endsWith('burst') && <image class="pop pop-img" href="/art/ui/marks/puff-full.webp" x="0" y="3" width="24" height="18" />}
            </svg>
          );
        })}
      </span>
      <span class="sr-only" role="status" aria-live="polite">{said}</span>
    </>
  );
}
