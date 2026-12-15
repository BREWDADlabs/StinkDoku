import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { whenIdle } from '../../brand/ui/artWatch';
import { type Band, type HomeMeta, HeroPlayer, type PlayerHost, type Who } from './clipPlayer';
import { homePaused, motionReduced } from './motion';
import { type HeroTier, heroTier } from './tier';

/** The two hero layers' own size (app/static/art/ui/home/hero-*.webp), so the page does not jump when they load. */
export const HERO_W = 800;
export const HERO_H = 508;
/** Switch for the frame-by-frame Home clips (greeting, puff, night sleep). Off, Home is the still with its CSS breathing. */
const HERO_FRAMES_ON = true;
const BASE = 'art/ui/home/';
/** The same two dragons as one picture, used if the two layers cannot be loaded. */
const ONE_PIECE_STILL = { src: 'art/ui/home-hero.webp', w: 1000, h: 635 };

/** Loads and decodes a picture, so showing it later costs nothing; null on error or after `ms`. The picture is kept so its pixels stay ready. */
function loadImage(url: string, ms = 8000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), ms);
    const done = (ok: boolean): void => (clearTimeout(timer), resolve(ok && img.naturalWidth > 0 ? img : null));
    img.decoding = 'async';
    img.src = url;
    if (typeof img.decode === 'function') return void img.decode().then(() => done(true), () => done(false));
    img.onload = () => done(true);
    img.onerror = () => done(false);
  });
}

/** The sprite style that shows cell `cell` of a sheet. The sheet is only referenced while a clip is on it. */
export function spriteStyle(meta: HomeMeta, sheet: string, cell: number): Record<string, string> {
  const s = meta.sheets[sheet];
  if (!s) return {};
  const rows = Math.round(s.h / s.cell);
  const col = cell % s.cols;
  const row = Math.floor(cell / s.cols);
  return {
    backgroundImage: `url(${BASE}${s.file})`,
    backgroundSize: `${s.cols * 100}% ${rows * 100}%`,
    backgroundPosition: `${s.cols > 1 ? (col / (s.cols - 1)) * 100 : 0}% ${rows > 1 ? (row / (rows - 1)) * 100 : 0}%`,
  };
}

interface Refs {
  clip: Record<Who, HTMLElement | null>;
  char: Record<Who, HTMLElement | null>;
}

/**
 * The player's hands: draw a frame on a character's clip layer and cross-fade that layer with the still (homeAnim.css does
 * the fading from `data-clip`). A sheet is fetched and decoded once, and only when its clip is about to play.
 */
function makeHost(meta: HomeMeta, refs: Refs, loaded: Map<string, Promise<HTMLImageElement | null>>): PlayerHost {
  return {
    frame: (name, who, index) => {
      const el = refs.clip[who];
      const clip = meta.clips[name];
      if (!el || !clip) return;
      const [x, y, w, h] = clip.place;
      Object.assign(el.style, { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`, ...spriteStyle(meta, clip.sheet, clip.from + index) });
    },
    fade: (who, to) => {
      const el = refs.clip[who];
      const char = refs.char[who];
      if (!el || !char) return;
      if (to !== 'off') return void (char.dataset.clip = to);
      delete char.dataset.clip;
      el.style.backgroundImage = 'none'; // let go of the sheet's decoded pixels
    },
    paused: homePaused,
    loadSheet: (sheet) => {
      const s = meta.sheets[sheet];
      if (!s) return Promise.resolve(false);
      const hit = loaded.get(sheet) ?? loadImage(BASE + s.file).then((img) => (img || loaded.delete(sheet), img));
      loaded.set(sheet, hit);
      return hit.then(Boolean);
    },
  };
}

/** Fits the box (the layers' shape) inside the room Home gives it, like object-fit: contain, so the percentages line up. */
function useFit(stage: { current: HTMLDivElement | null }, dep: unknown): void {
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const fit = (): void => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--hw', `${Math.max(0, Math.min(r.width, (r.height * HERO_W) / HERO_H))}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stage, dep]);
}

/** Starts the player once Home has been shown and the page is idle; stops it when Home goes away. */
function usePlayer(on: boolean, refs: { current: Refs }, band: Band): () => void {
  const player = useRef<HeroPlayer | null>(null);
  const bandNow = useRef(band);
  bandNow.current = band;
  useEffect(() => {
    if (!on) return;
    let dead = false;
    whenIdle(() => {
      if (dead) return;
      void fetch(`${BASE}home.json`)
        .then((r) => (r.ok ? (r.json() as Promise<HomeMeta>) : Promise.reject(new Error('home.json'))))
        .then((meta) => {
          if (dead) return;
          const host = makeHost(meta, refs.current, new Map());
          player.current = new HeroPlayer(meta, host, { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) });
          player.current.start(bandNow.current);
        })
        .catch(() => undefined); // no animation: the still stays
    });
    return () => {
      dead = true;
      player.current?.stop();
      player.current = null;
    };
  }, [on, refs]);
  useEffect(() => player.current?.setBand(band), [band]);
  return () => player.current?.poke();
}

/**
 * The Home picture: the green and the longear dragon as two layers that breathe and sway in CSS, with the greeting, the
 * puff and the night sleep played over them from sprite sheets (game/home/clipPlayer.ts), each cross-faded with its
 * still. With Reduce motion, or on a device with little memory, it is the still picture and nothing else loads. If the
 * layers cannot be loaded, the one-piece picture is shown instead. A sheet is fetched only after Home has been shown and
 * the page is idle.
 */
export function HomeHero({ band = 'day' }: { band?: Band }) {
  const [failed, setFailed] = useState(false);
  // Reduce motion is known at once; the memory tier arrives a moment later (game/home/tier.ts), and no sheet loads before it.
  const [tier, setTier] = useState<HeroTier | null>(() => (motionReduced() ? 'still' : null));
  useEffect(() => void heroTier().then(setTier), []);
  const still = tier === 'still';
  const stage = useRef<HTMLDivElement>(null);
  const refs = useRef<Refs>({ clip: { green: null, purple: null }, char: { green: null, purple: null } });
  useFit(stage, failed);
  const poke = usePlayer(HERO_FRAMES_ON && tier !== null && !still && !failed, refs, band);
  if (failed) return <img class="home-hero" src={ONE_PIECE_STILL.src} alt="" width={ONE_PIECE_STILL.w} height={ONE_PIECE_STILL.h} decoding="async" />;
  const char = (who: Who) => (
    <div class={`hero-char hero-${who}`} ref={(el) => void (refs.current.char[who] = el)}>
      <img class="hero-layer" src={`${BASE}hero-${who}.webp`} alt="" width={HERO_W} height={HERO_H} decoding="async" draggable={false} onError={() => setFailed(true)} />
      {HERO_FRAMES_ON && !still && <div class="hero-clip" ref={(el) => void (refs.current.clip[who] = el)} />}
    </div>
  );
  return (
    <div class="home-hero hero-stage" ref={stage} onClick={poke} data-still={still ? '' : undefined} data-tier={tier ?? undefined} data-band={band}>
      <div class="hero-fit">
        {char('green')}
        {char('purple')}
      </div>
    </div>
  );
}
