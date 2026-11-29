import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button } from '../../brand/ui';
import { FLIP_MS, coverLayout, tileBackground, type LibraryScene } from '../../platform/scenes';
import { WIN_DRAGON_DEFAULT, WinFrameLayer } from '../art';
import type { RevealController } from './reveal';

/** The gap between squares; faces bleed this far to cover it while a tile is mid-flip, so no seam shows. */
export const BLEED = 1;

export interface RevealLayerProps {
  controller: RevealController;
  scene: LibraryScene;
  url: string;
  n: number;
  /** The dragon (its 1-based art slot, see winFrameDragon) that peeks over the frame once the picture is up. */
  dragon?: number;
  /** Draws the front face of square `i` (a still copy of the board tile). */
  front: (i: number) => JSX.Element;
}

/**
 * True once the tiles of this run have been drawn face-up. The tiles must be drawn face-up first and only then turned: a
 * CSS transition does not run for an element that appears already in its end state, so the picture would just show up
 * (and a replay would never turn the tiles back first). A new run starts un-armed (tiles snap to face-up, no animation), the effect
 * forces that state to be computed, and the next render turns the tiles with the real timing.
 */
function useArmed(layer: { current: HTMLElement | null }, run: number): boolean {
  const [armedFor, setArmedFor] = useState(-1);
  useEffect(() => {
    void layer.current?.offsetHeight; // flush styles so the face-up state is the transition's starting point
    setArmedFor(run);
  }, [layer, run]);
  return armedFor === run;
}

/**
 * Laid over the board (inside the board frame): the same grid, each slot holding a card whose front is the board tile
 * and whose back is that tile's slice of the picture. Slices come from the measured size, so any grid and any picture
 * aspect ratio divide the complete picture with no pre-cut tiles. When the last tile lands one whole image replaces the tiles,
 * and the carved frame with its peeking dragon fades in over it.
 */
export function RevealLayer({ controller, scene, url, n, front, dragon = WIN_DRAGON_DEFAULT }: RevealLayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = layer.current;
    if (!el) return undefined;
    const measure = (): void => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const phase = controller.phase.value;
  const plan = controller.plan.value;
  const run = controller.run.value;
  const armed = useArmed(layer, run);
  const go = armed && (phase === 'flip' || phase === 'shown');
  const lay = size.w && size.h ? coverLayout(size.w, size.h, scene.w, scene.h) : null;
  const cell = size.w ? (size.w - BLEED * (n - 1)) / n : 0;
  const back = (i: number): string => {
    if (!lay) return '';
    const r = Math.floor(i / n);
    const c = i % n;
    const bg = tileBackground(lay, { x: c * (cell + BLEED), y: r * (cell + BLEED), w: cell, h: cell }, BLEED);
    return `background-image:url("${url}");background-size:${bg.size};background-position:${bg.position}`;
  };
  return (
    <>
      <div class={go ? 'board reveal-layer go' : 'board reveal-layer'} ref={layer} aria-hidden="true" style={{ gridTemplateRows: `repeat(${n}, minmax(0, 1fr))` }}>
        {Array.from({ length: n }, (_, r) => (
          <div key={r} class="board-row" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {Array.from({ length: n }, (_, c) => {
              const i = r * n + c;
              return (
                <div key={i} class="rv-slot">
                  <div class="rv-card" style={`transition-duration:${armed && phase === 'flip' ? FLIP_MS : 0}ms;transition-delay:${armed && phase === 'flip' ? (plan.delays[i] ?? 0) : 0}ms`}>
                    <div class="rv-front">{front(i)}</div>
                    <div class="rv-back" style={back(i)} />
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div
        class={phase === 'shown' ? 'rv-whole on' : 'rv-whole'}
        role="img"
        aria-label={scene.alt || scene.name}
        style={lay ? `background-image:url("${url}");background-size:${lay.w}px ${lay.h}px;background-position:${lay.x}px ${lay.y}px` : ''}
      />
      <WinFrameLayer shown={phase === 'shown'} dragon={dragon} />
      <div class="rv-live" role="status">
        {phase === 'shown' ? t('reveal.shown', { alt: scene.alt || scene.name }) : ''}
      </div>
    </>
  );
}

/** Skip, Replay and Continue. This sits under the board (never over it), so it cannot cover a square. */
export function RevealBar({ controller, reducedMotion }: { controller: RevealController; reducedMotion: boolean }) {
  const phase = controller.phase.value;
  if (phase === 'closed') return null;
  return (
    <div class="reveal-bar">
      {(phase === 'flip' || phase === 'wait') && <Button onClick={() => controller.skip()}>{t('reveal.skip')}</Button>}
      {phase === 'shown' && !reducedMotion && <Button onClick={() => controller.replay()}>{t('reveal.replay')}</Button>}
      {phase === 'shown' && (
        <Button variant="primary" onClick={() => controller.proceed()}>
          {t('reveal.continue')}
        </Button>
      )}
    </div>
  );
}
