import { useEffect, useRef } from 'preact/hooks';
import { ANIM_BASE, WIN_FX, WIN_SCALE, WIN_SLOT, frameAt, framePos, pickWinSpots, winPlacement, winTimeline, type Clip } from '../../brand/animMath';
import type { Animator } from '../../brand/anim';
import { dragonSlot } from '../../brand/dragons';

export interface CeremonyProps {
  n: number;
  /** The dragon (0-based palette slot) that does the ceremony; green unless the game picks another. */
  slot?: number;
  /** Cell indexes that hold a dragon, and the area of every cell (to find the board's own green dragon). */
  dragons: number[];
  regions: readonly number[];
  animator: Animator;
  random?: () => number;
  now?: () => number;
  /** Fires at the impact (the landing), with the target square: the picture starts flipping from it. */
  onImpact: (target: number) => void;
}

interface Layout {
  S: number;
  start: { left: number; top: number };
  end: { left: number; top: number; impactX: number; impactY: number };
  target: number;
}

/** The square where the board's own dragon of the performer's color stands (hidden while the ceremony dragon takes its place), or -1. */
export function ceremonyHome(dragons: number[], regions: readonly number[], slot: number = WIN_SLOT): number {
  return dragons.find((k) => dragonSlot(regions[k] ?? 0) === slot) ?? -1;
}

/** Where the performer cheers and which square it lands beside, from the live tile rectangles. */
function layoutOf(frame: Element, n: number, dragons: number[], regions: readonly number[], fly: Clip, random: () => number, slot: number): Layout {
  const tiles = [...frame.querySelectorAll('.board .tile')];
  const spots = pickWinSpots(n, dragons, random);
  const fr = frame.getBoundingClientRect();
  const rect = (i: number): DOMRect => (tiles[i] ?? frame).getBoundingClientRect();
  const tr = rect(spots.target);
  const S = tr.height * WIN_SCALE;
  const impactPoint = fly.impactPoint ?? [fly.cell / 2, fly.cell / 2];
  const end = winPlacement(S, impactPoint, fly.cell, { right: tr.right - fr.left, top: tr.top - fr.top, height: tr.height });
  const home = ceremonyHome(dragons, regions, slot);
  const cr = rect(home >= 0 ? home : spots.cheerRow * n);
  return { S, end, target: spots.target, start: { left: cr.left - fr.left + cr.width * 0.5 - S * 0.42 - S * 0.7, top: cr.bottom - fr.top - S * 1.02 } };
}

const ease = (u: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), 3);

interface Rig {
  cheer: Clip;
  fly: Clip;
  sit: Clip;
  fx: Clip;
  body: HTMLSpanElement;
  kick: HTMLSpanElement;
  lay: Layout;
  t0: number;
  fired: boolean;
  kickAt: number;
  onImpact: (target: number) => void;
}

function draw(el: HTMLElement, clip: Clip, f: number): void {
  const p = framePos(clip, f);
  el.style.backgroundImage = `url("${ANIM_BASE}${clip.img}")`;
  el.style.backgroundSize = p.size;
  el.style.backgroundPosition = p.pos;
}

function moveTo(rig: Rig, x: number, y: number): void {
  rig.body.style.transform = `translate(${x}px,${y}px)`;
}

/** The kick effect: shown at the impact, then played through and hidden. */
function stepKick(rig: Rig, t: number): void {
  const { fx, kick } = rig;
  if (!rig.fired) return;
  const kf = frameAt(fx, t - rig.kickAt);
  if (kf === null) kick.style.display = 'none';
  else draw(kick, fx, kf);
}

function impact(rig: Rig, t: number): void {
  const { fx, fly, kick, lay } = rig;
  // The burst is drawn in a cell of the same size as the dragon's (512 px), so it shows at the dragon's box size:
  // at its widest (about 250 px of 512) it is half the dragon's height wide, about one board square.
  const KS = lay.S * (fx.cell / fly.cell);
  rig.fired = true;
  rig.kickAt = t;
  Object.assign(kick.style, { display: 'block', width: `${KS}px`, height: `${KS}px`, left: `${lay.end.impactX - KS / 2}px`, top: `${lay.end.impactY - KS / 2}px` });
  rig.onImpact(lay.target);
}

/** One frame of the ceremony at time t: cheer, then fly in, the impact (burst and picture) on the first landing frame, then sit and stay seated. */
function step(rig: Rig, t: number): void {
  const { cheer, fly, sit, lay } = rig;
  const tl = winTimeline(cheer, fly);
  const e = t - rig.t0;
  const x0 = lay.start.left + lay.S * 0.7;
  if (e < tl.flyStart) {
    draw(rig.body, cheer, frameAt(cheer, e) ?? 0);
    moveTo(rig, x0, lay.start.top);
    return;
  }
  const fe = e - tl.flyStart;
  const ff = frameAt(fly, fe);
  if (ff === null) {
    if (!rig.fired) impact(rig, t); // a stall stepped over the landing: it still happens, late
    draw(rig.body, sit, frameAt(sit, t - rig.t0 - tl.flyEnd) ?? (sit.seq[sit.seq.length - 1]?.[0] ?? 0));
    moveTo(rig, lay.end.left, lay.end.top);
  } else {
    draw(rig.body, fly, ff);
    const u = ease(fe / tl.travel);
    moveTo(rig, x0 + (lay.end.left - x0) * u, lay.start.top - lay.S * 0.45 * (1 - u) + (lay.end.top - lay.start.top) * u);
    if (!rig.fired && e >= tl.impact) impact(rig, t);
  }
  stepKick(rig, t);
}

/**
 * The milestone ceremony: the dragon cheers on its own square, flies in and lands with its feet on the right edge of a
 * random empty square; the landing (the fly-in's impact frame, which is its first landing frame: the clip has no kick)
 * puts a dust burst at its feet and starts the picture reveal from that square. Then it sits down and stays seated. It
 * is drawn over the board (inside the board frame) and needs the win clips loaded, so check animator.canWin() first.
 */
export function Ceremony({ n, slot = WIN_SLOT, dragons, regions, animator, random = Math.random, now = () => performance.now(), onImpact }: CeremonyProps) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  const kick = useRef<HTMLSpanElement>(null);
  // The ceremony runs once per win: what it reads on the way (the dragons, the clock, the kick's callback) is kept in a
  // ref, so a re-render of the screen with new copies of them does not start it again from the cheer.
  const live = useRef({ dragons, regions, random, now, onImpact });
  live.current = { dragons, regions, random, now, onImpact };
  useEffect(() => {
    const { dragons, regions, random } = live.current;
    const now = (): number => live.current.now();
    const onImpact: CeremonyProps['onImpact'] = (target) => live.current.onImpact(target);
    const frame = box.current?.parentElement;
    const [cheer, fly, sit, fx] = ['cheer', 'fly-in', 'sit-down', WIN_FX].map((c) => animator.winClip(slot, c));
    if (!frame || !body.current || !kick.current || !cheer || !fly || !sit || !fx) return undefined;
    const lay = layoutOf(frame, n, dragons, regions, fly, random, slot);
    const rig: Rig = { cheer, fly, sit, fx, body: body.current, kick: kick.current, lay, t0: now(), fired: false, kickAt: 0, onImpact };
    rig.body.style.width = rig.body.style.height = `${lay.S}px`;
    step(rig, rig.t0);
    return animator.subscribe(() => step(rig, now()));
  }, [animator, n, slot]);
  return (
    <div class="win-fx" ref={box} aria-hidden="true">
      <span class="anim-layer" ref={body} />
      <span class="anim-layer" ref={kick} style="display:none" />
    </div>
  );
}
