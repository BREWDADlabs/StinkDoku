import { useEffect, useRef, useState } from 'preact/hooks';
import { sharedAnimator, type Animator, type DragonState, type FrameView, type Layer, idleOffset } from './anim';
import { dragonArtSlot, dragonSlot, dragonSrc } from './dragons';
import { STAGE_STEP, two } from './artSlots';
import { stageSlot, BLEND_MS } from './animMath';
import { startBlinking } from './animBlink';
import { restingStill } from './breath';

export interface DragonProps {
  /** Palette slot or region index (wraps over the nine dragons). */
  slot: number;
  state?: DragonState;
  /** CSS size of the square box, e.g. '3rem' or 48. */
  size?: string | number;
  /** Cell index, so neighboring dragons do not breathe in step. */
  index?: number;
  animator?: Animator;
  /** Life stage: 2 hatchling, 3 young, 4 teen. Leave out (or 5) for the adult. */
  stage?: number;
}

/** The sheet a state needs before it can show: the clip it plays, or the sleep frame. */
const sheetOf = (state: DragonState): string =>
  state.startsWith('clip:') ? state.slice(5) : state === 'puff' ? 'stink-puff' : state === 'idle' ? '' : state;

const paint = (l: Layer) => ({ backgroundImage: `url("${l.src}")`, backgroundSize: l.size, backgroundPosition: l.pos });

/** A small "z" that drifts up from the sleeping head and fades (dragon.css); two of them, half a breath apart. */
function Zzz({ delay }: { delay: string }) {
  return (
    <span class="zzz" style={{ '--breath-delay': delay }}>
      {[0, 1].map((k) => (
        <svg key={k} class={k ? 'z z2' : 'z'} viewBox="0 0 24 24">
          <path d="M6 6h12L6 18h12" />
          <path d="M6 6h12L6 18h12" />
        </svg>
      ))}
    </span>
  );
}

/**
 * The resting dragon: its idle frame and (once decoded) its sleep frame, one above the other. CSS breathes the pair
 * and cross-fades between them when the dragon falls asleep or wakes (dragon.css); no frame loop runs for it.
 */
function Rest({ idle, sleep, delay, covered }: { idle: Layer | null; sleep: Layer | null; delay: string; covered: boolean }) {
  return (
    <span class="rest" style={{ '--breath-delay': delay, opacity: covered ? 0 : undefined }}>
      {idle && <span class="anim still" style={paint(idle)} />}
      {sleep && <span class="anim snooze" style={paint(sleep)} />}
    </span>
  );
}

/** A frame clip over the resting dragon; `mix` fades it in as it starts and out after its last frame. */
function ClipLayers({ view }: { view: FrameView }) {
  return (
    <>
      <span class="anim clip" style={{ ...paint(view.body), opacity: view.mix }} />
      {view.cloud && <span class="anim cloud" style={{ ...paint(view.cloud), transformOrigin: view.cloud.origin, opacity: 0.85 * view.mix }} />}
    </>
  );
}

/** Everything that makes one frame of a clip look different from the next: the pictures' places and the fade. */
const viewKey = (v: FrameView | null): string => (v ? `${v.clip}|${v.body.pos}|${v.cloud?.pos ?? ''}|${v.cloud?.origin ?? ''}|${v.mix}` : '');

/** Re-renders the dragon when the sheets it needs have decoded, and on every frame while a frame clip plays. */
function useDragonView(anim: Animator, slot: number, state: DragonState, index: number): FrameView | null {
  const [, setTick] = useState(0);
  const startedAt = useRef<number | null>(null);
  const lastState = useRef<DragonState | null>(null);
  if (lastState.current !== state) {
    lastState.current = state;
    startedAt.current = state === 'placed' || state === 'puff' || state.startsWith('clip:') ? performance.now() : null;
  }
  const ready = anim.canAnimate(slot);
  useEffect(() => {
    // The idle sheet may finish decoding after the first render: check once it is ready. The sleep frame comes next,
    // so it is already in the box (unseen) when the dragon falls asleep and the two can cross-fade.
    const again = (ok: boolean): void => void (ok && setTick((n) => n + 1));
    if (!ready) void anim.want(slot, 'idle').then(again);
    else if (!anim.has(slot, 'sleep')) void anim.want(slot, 'sleep').then(again);
  }, [anim, slot, ready]);
  useEffect(() => {
    const name = sheetOf(state);
    if (!name || anim.has(slot, name)) return;
    // A sheet loads when first asked for; a move starts from the moment it is ready, never before.
    void anim.want(slot, name).then((ok) => {
      if (!ok) return;
      if (startedAt.current !== null) startedAt.current = performance.now();
      setTick((n) => n + 1);
    });
  }, [anim, slot, state]);
  const view = anim.view(slot, state, startedAt.current, idleOffset(index));
  const live = Boolean(view?.live);
  // What is on screen now, so a frame that would look the same as the last one is not drawn again.
  const shown = useRef('');
  shown.current = viewKey(view);
  const latest = useRef({ slot, state, index });
  latest.current = { slot, state, index };
  // Only a frame clip needs the shared ticker; a resting dragon is moved by CSS and asks for no frames. The ticker comes
  // sixty times a second, a clip changes its picture a few times a second: only a change renders the dragon again.
  useEffect(
    () =>
      live
        ? anim.subscribe(() => {
            const at = latest.current;
            if (viewKey(anim.view(at.slot, at.state, startedAt.current, idleOffset(at.index))) !== shown.current) setTick((n) => n + 1);
          })
        : undefined,
    [anim, live],
  );
  return view;
}

/**
 * The state a resting dragon shows: its own, or `clip:blink` for a moment now and then when it has the clip. The blink
 * is scheduled only while the dragon rests (state 'idle'), so it never starts over another clip; it is skipped while
 * the app is in the background or Reduce motion is on (anim.paused()), and while the dragons keep still: no touch for
 * a while, a sheet open or the pause cover up (restingStill()). Dragons without a blink clip never blink.
 */
function useBlinkState(anim: Animator, slot: number, state: DragonState): DragonState {
  const [blinking, setBlinking] = useState(false);
  const can = state === 'idle' && anim.canAnimate(slot) && Boolean(anim.clipOf(slot, 'blink'));
  useEffect(() => {
    if (!can) return undefined;
    return startBlinking({
      prepare: () => void anim.want(slot, 'blink'),
      allowed: () => anim.has(slot, 'blink') && !anim.paused() && !restingStill(),
      durationMs: () => (anim.clipOf(slot, 'blink')?.ms ?? 0) + BLEND_MS + 30,
      set: setBlinking,
    });
  }, [anim, slot, can]);
  return can && blinking ? 'clip:blink' : state;
}

/**
 * A dragon: the still picture, or its animation when the sheets are loaded and motion is allowed. At rest it is one
 * frame that breathes (asleep: a slower breath and a drifting z); a move plays its frames, blended in and out.
 * Decorative: the board cell around it carries the label.
 */
export function Dragon({ slot: baseSlot, state = 'idle', size, index = 0, animator, stage }: DragonProps) {
  const anim = animator ?? sharedAnimator();
  const young = stage !== undefined && stage >= 2 && stage <= 4;
  const adult = dragonSlot(baseSlot);
  const slot = young ? stageSlot(adult, stage) : adult;
  const view = useDragonView(anim, slot, useBlinkState(anim, slot, state), index);
  const px = typeof size === 'number' ? `${size}px` : size;
  const box = px ? { width: px, height: px } : undefined;
  if (!view) {
    return (
      <span class="dragon" data-state={state} style={box}>
        <img src={young ? `art/dragons/stages/dragon-${two(dragonArtSlot(adult))}-s${stage}.webp` : dragonSrc(slot)} alt="" draggable={false} decoding="async" />
      </span>
    );
  }
  const asleep = view.clip === 'sleep';
  const delay = `-${idleOffset(index)}ms`;
  return (
    <span class="dragon" data-state={state} data-clip={view.clip} data-rest={asleep ? 'sleep' : 'idle'} data-young={slot >= STAGE_STEP ? '' : undefined} style={box} aria-hidden="true">
      <Rest idle={anim.rest(slot, 'idle')} sleep={anim.rest(slot, 'sleep')} delay={delay} covered={view.live && view.mix >= 1} />
      {asleep && <Zzz delay={delay} />}
      {view.live && <ClipLayers view={view} />}
    </span>
  );
}
