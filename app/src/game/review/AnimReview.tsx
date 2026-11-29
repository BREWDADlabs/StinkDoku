// The hidden animation review page: every dragon, every clip, at board size and large, with an exact frame stepper.
// Not linked from a normal screen: it opens at #anim-review (main.tsx) or from the tester menu, and is loaded only then.
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ANIM_BASE, slotKey, type AnimData, type Clip } from '../../brand/animMath';
import { STAGE_STEP } from '../../brand/artSlots';
import { hideSplash } from '../../platform/native';
import './animReview.css';
import { BOARD_PX, ReviewPlayer, type Overlays } from './ReviewPlayer';
import { Sprite } from './Sprite';
import { closeAnimReview } from './reviewHash';
import { clipNames, nextClip, nextDragon, progress, slotLabel, slotList, tileFrame, type Target } from './reviewMath';
import { usePlayback } from './usePlayback';

type Fetcher = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface AnimReviewProps {
  base?: string;
  fetchImpl?: Fetcher;
  /** Start playing at once (off in tests, which step by hand). */
  autoplay?: boolean;
  onClose?: () => void;
}

const clipsOf = (data: AnimData, slot: number): Record<string, Clip> => data.slots[slotKey(slot)]?.clips ?? {};

/** Loads anim.json: the data, 'error' when it cannot be read, null while loading. */
function useAnimData(base: string, fetchImpl: Fetcher): AnimData | 'error' | null {
  const [data, setData] = useState<AnimData | 'error' | null>(null);
  useEffect(() => {
    let live = true;
    fetchImpl(base + 'anim.json')
      .then(async (res) => (res.ok ? ((await res.json()) as AnimData) : 'error'))
      .catch(() => 'error' as const)
      .then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [base, fetchImpl]);
  return data;
}

function DragonPicker({ data, slot, pick }: { data: AnimData; slot: number; pick(slot: number): void }) {
  return (
    <div class="ar-dragons" role="group" aria-label="Dragon">
      {slotList(data).map((s) => (
        <button key={s} type="button" class="ar-chip" aria-pressed={s === slot} data-slot={s} onClick={() => pick(s)}>
          {slotLabel(s)}
        </button>
      ))}
    </div>
  );
}

function ClipGrid({ base, data, at, now, pick }: { base: string; data: AnimData; at: Target; now: number; pick(clip: string): void }) {
  const clips = clipsOf(data, at.slot);
  return (
    <div class="ar-grid" role="group" aria-label={`Clips of ${slotLabel(at.slot)}`}>
      {clipNames(data, at.slot).map((name) => {
        const clip = clips[name] as Clip;
        return (
          <button key={name} type="button" class="ar-tile" aria-pressed={name === at.clip} aria-label={`Clip ${name}`} data-clip={name} onClick={() => pick(name)}>
            <span class="ar-tile-box" style={{ background: `var(--region-${at.slot % STAGE_STEP})` }}>
              <Sprite base={base} clip={clip} frame={tileFrame(clip, now)} size={BOARD_PX} />
            </span>
            <span class="ar-tile-name">{name}</span>
          </button>
        );
      })}
    </div>
  );
}

function ThumbBar({ data, at, go }: { data: AnimData; at: Target; go(t: Target): void }) {
  const p = progress(data, at);
  return (
    <nav class="ar-thumb" aria-label="Go through everything">
      <button type="button" class="btn ar-prev" aria-label="Previous clip" onClick={() => go(nextClip(data, at, -1))}>
        <span aria-hidden="true">‹</span>
      </button>
      <button type="button" class="btn btn-go ar-next" aria-label="Next clip" onClick={() => go(nextClip(data, at, 1))}>
        Next clip <small>{p.index}/{p.total}</small>
      </button>
      <button type="button" class="btn" aria-label="Next dragon" onClick={() => go(nextDragon(data, at.slot, 1))}>
        Next dragon
      </button>
    </nav>
  );
}

function Header({ onClose }: { onClose: () => void }) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const flip = (): void => {
    document.documentElement.classList.toggle('dark', !dark);
    setDark(!dark);
  };
  return (
    <header class="ar-head">
      <h1>Animation review</h1>
      <button type="button" class="ar-chip" aria-pressed={dark} onClick={flip}>
        Dark
      </button>
      <button type="button" class="btn btn-text" aria-label="Close the animation review" onClick={onClose}>
        Close
      </button>
    </header>
  );
}

function Review({ base, data, autoplay }: { base: string; data: AnimData; autoplay: boolean }) {
  const [at, setAt] = useState<Target>(() => {
    const slot = slotList(data)[0] ?? 0;
    return { slot, clip: clipNames(data, slot)[0] ?? '' };
  });
  const [overlays, setOverlays] = useState<Overlays>({ onion: false, still: false });
  const clips = clipsOf(data, at.slot);
  const clip = clips[at.clip];
  const play = usePlayback(clip, autoplay);
  const title = useRef<HTMLHeadingElement>(null);
  // A clip picked from further down the grid: bring the player back into view.
  useEffect(() => {
    const el = title.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView?.({ block: 'start' });
  }, [at]);
  return (
    <>
      <DragonPicker data={data} slot={at.slot} pick={(slot) => setAt({ slot, clip: clipNames(data, slot)[0] ?? '' })} />
      <h2 class="ar-title" ref={title}>
        {slotLabel(at.slot)} · {at.clip}
      </h2>
      {clip && <ReviewPlayer base={base} name={at.clip} clip={clip} idle={clips.idle} play={play} overlays={overlays} setOverlays={setOverlays} tint={at.slot % STAGE_STEP} />}
      <ClipGrid base={base} data={data} at={at} now={play.now} pick={(name) => setAt({ slot: at.slot, clip: name })} />
      <ThumbBar data={data} at={at} go={setAt} />
    </>
  );
}

const defaultFetch: Fetcher = (url) => fetch(url);

export function AnimReview({ base = ANIM_BASE, fetchImpl = defaultFetch, autoplay = true, onClose = closeAnimReview }: AnimReviewProps) {
  const data = useAnimData(base, fetchImpl);
  return (
    <main class="screen ar" data-screen="anim-review">
      <Header onClose={() => onClose()} />
      {data === null && <p class="note">Loading the animations…</p>}
      {data === 'error' && <p class="note" role="alert">The animation data (anim.json) could not be loaded.</p>}
      {data !== null && data !== 'error' && <Review base={base} data={data} autoplay={autoplay} />}
    </main>
  );
}

/** Shows the page in place of the game (main.tsx). It follows the device's light or dark setting; the page has its own switch. */
export function mountAnimReview(root: HTMLElement): void {
  const dark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', dark);
  render(<AnimReview />, root);
  (window as unknown as { __sdBooted?: boolean }).__sdBooted = true; // the reload guard in the page head watches for this
  requestAnimationFrame(() => requestAnimationFrame(() => void hideSplash())); // native: the splash stays until something is drawn
}
