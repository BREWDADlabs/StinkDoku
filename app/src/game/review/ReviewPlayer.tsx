import type { Clip } from '../../brand/animMath';
import { Sprite } from './Sprite';
import { SPEEDS, factsOf, frameOf, ghostFrame, stillFrame, type Pos } from './reviewMath';
import type { Playback } from './usePlayback';

/** The size a dragon has on a 6x6 board on a phone, and the big view, in CSS px. */
export const BOARD_PX = 56;
const BIG_PX = 256;

export interface Overlays {
  onion: boolean;
  still: boolean;
}

export interface ReviewPlayerProps {
  base: string;
  name: string;
  clip: Clip;
  idle: Clip | undefined;
  play: Playback;
  overlays: Overlays;
  setOverlays(o: Overlays): void;
  /** The area color behind the dragon (0 to 8). */
  tint: number;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;

function Flag({ label, on, set }: { label: string; on: boolean; set(on: boolean): void }) {
  return (
    <button type="button" class="ar-chip" aria-pressed={on} onClick={() => set(!on)}>
      {label}
    </button>
  );
}

function Facts({ clip, pos }: { clip: Clip; pos: Pos }) {
  const f = factsOf(clip);
  const step = Math.min(pos.step, f.steps - 1);
  return (
    <div class="ar-facts">
      <p data-fact="clip">
        <strong>{f.frames} frames</strong> ({f.steps} steps, {clip.cols}×{clip.rows} sheet of {f.cell} px cells) · <strong>{f.fps.toFixed(1)} fps</strong> average · <strong>{seconds(f.ms)}</strong> · {f.loop ? 'loops in the game' : 'plays once in the game'}
        {f.ms !== f.seqMs && <span class="ar-warn"> · data mismatch: ms is {f.ms}, the holds add up to {f.seqMs}</span>}
      </p>
      <p data-fact="pos" aria-live="off">
        Step {step + 1} of {f.steps} · sheet frame {frameOf(clip, pos)} · held {clip.seq[step]?.[1] ?? 0} ms
      </p>
    </div>
  );
}

function Transport({ play }: { play: Playback }) {
  return (
    <div class="ar-row">
      <button type="button" class="btn ar-step" aria-label="Step one frame back" onClick={() => play.step(-1)}>
        <span aria-hidden="true">◀︎|</span>
      </button>
      <button type="button" class="btn btn-primary ar-play" aria-label={play.playing ? 'Pause' : 'Play'} aria-pressed={play.playing} onClick={play.toggle}>
        {play.playing ? 'Pause' : 'Play'}
      </button>
      <button type="button" class="btn ar-step" aria-label="Step one frame forward" onClick={() => play.step(1)}>
        <span aria-hidden="true">|▶︎</span>
      </button>
    </div>
  );
}

function Options({ play, overlays, setOverlays, hasStill }: { play: Playback; overlays: Overlays; setOverlays(o: Overlays): void; hasStill: boolean }) {
  return (
    <>
      <div class="segmented" role="radiogroup" aria-label="Speed">
        {SPEEDS.map((s) => (
          <button key={s} type="button" class="segment" role="radio" aria-checked={play.speed === s} onClick={() => play.setSpeed(s)}>
            {s}x
          </button>
        ))}
      </div>
      <div class="ar-row">
        <Flag label="Loop" on={play.loop} set={play.setLoop} />
        <Flag label="Onion skin" on={overlays.onion} set={(onion) => setOverlays({ ...overlays, onion })} />
        {hasStill && <Flag label="Still under" on={overlays.still} set={(still) => setOverlays({ ...overlays, still })} />}
      </div>
    </>
  );
}

/** The chosen clip: big and at board size, in step, with its controls and facts. */
export function ReviewPlayer({ base, name, clip, idle, play, overlays, setOverlays, tint }: ReviewPlayerProps) {
  const frame = frameOf(clip, play.pos);
  const ghost = overlays.onion ? ghostFrame(clip, play.pos, play.loop) : null;
  const still = overlays.still && idle ? { clip: idle, frame: stillFrame(idle) } : null;
  const bg = { background: `var(--region-${tint})` };
  return (
    <section class="ar-player" aria-label={`Clip ${name}`} data-clip={name}>
      <div class="ar-stage">
        <div class="ar-big" style={{ ...bg, flexBasis: `${BIG_PX}px` }} role="img" aria-label={`${name}, large view`}>
          <Sprite base={base} clip={clip} frame={frame} ghost={ghost} still={still} />
        </div>
        <div class="ar-small">
          <div class="ar-tile-box" style={bg} role="img" aria-label={`${name}, board size`}>
            <Sprite base={base} clip={clip} frame={frame} size={BOARD_PX} ghost={ghost} still={still} />
          </div>
          <small>{BOARD_PX} px</small>
        </div>
      </div>
      <Transport play={play} />
      <Options play={play} overlays={overlays} setOverlays={setOverlays} hasStill={Boolean(idle)} />
      <Facts clip={clip} pos={play.pos} />
    </section>
  );
}
