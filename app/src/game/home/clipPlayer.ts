// The Home animation player. Pure logic, no DOM: it decides which clip plays when, and asks a
// host to show a frame. The rules, kept calm on purpose:
//   - Idle has no frames (breathing and sway are CSS on the two hero layers, game/home/homeAnim.css).
//   - When Home opens the green dragon greets once.
//   - Every 20 to 40 seconds while Home is visible the green dragon puffs.
//   - At night the longear dragon falls asleep once and stays on the last frame (asleep); when the night ends the same
//     frames run backwards and its still returns.
//   - One clip at a time: nothing ever overlaps another clip.
//   - Nothing pops: a clip fades in over its still (FADE_MS) before its first frame moves, and fades out over the still
//     after its last frame. Every clip begins on the still's own pose (the greeting and the puff end on it too). Its sheet
//     is loaded and decoded before it starts.
//   - Nothing advances while the app is in the background, the page is hidden, a sheet covers Home or nobody has touched
//     the page for a few seconds (`paused()`); and a clip never waits for a tap or delays one: the player only changes
//     what is drawn.
export type Band = 'morning' | 'day' | 'evening' | 'night';
/** The two hero layers. `purple` is the longear dragon (its layer and picture file carry that name). */
export type Who = 'green' | 'purple';

export interface ClipMeta {
  sheet: string;
  from: number;
  frames: number;
  fps: number;
  who: Who;
  /** Where the 512 px cell sits over the hero picture: left, top, width, height, in percent of the picture. */
  place: [number, number, number, number];
}
export interface SheetMeta {
  file: string;
  cell: number;
  cols: number;
  w: number;
  h: number;
}
export interface HomeMeta {
  hero: { w: number; h: number; green: string; purple: string };
  frames: number;
  sheets: Record<string, SheetMeta>;
  clips: Record<string, ClipMeta>;
}

export interface Timers {
  set: (fn: () => void, ms: number) => number;
  clear: (id: number) => void;
}

/**
 * How a character's clip layer sits over its still: `in` fading in over the still, `on` alone (the still is hidden under
 * it), `out` fading out over the still, `off` gone (the sheet is let go).
 */
export type Fade = 'in' | 'on' | 'out' | 'off';

export interface PlayerHost {
  /** Draws frame `index` of clip `name` on the character's clip layer. */
  frame: (name: string, who: Who, index: number) => void;
  fade: (who: Who, to: Fade) => void;
  /** True while nothing may move (app in the background, page hidden, a sheet over Home, nobody touching the page). */
  paused: () => boolean;
  /** Fetches and decodes a sheet (once); false if it did not arrive, in which case its clips are skipped. */
  loadSheet: (sheet: string) => Promise<boolean>;
}

export const GREET = 'green-greet';
export const PUFF = 'green-puff';
export const SLEEP = 'longear-sleep';
export const PUFF_MIN_MS = 20_000;
export const PUFF_MAX_MS = 40_000;
/** The cross-fade between a still and its clip, at both ends of a clip. homeAnim.css uses the same length. */
export const FADE_MS = 100;
const PAUSED_RETRY_MS = 250;
const BUSY_RETRY_MS = 2_000;

/** `once` plays and gives the still back; `hold` stays on the last frame; `wake` runs a held clip backwards to the still. */
type Mode = 'once' | 'hold' | 'wake';
/** Called when a clip is over; `shown` is false if it was skipped (its sheet did not arrive). */
type Done = (shown: boolean) => void;

export class HeroPlayer {
  private ids = new Set<number>();
  private stopped = false;
  private band: Band = 'day';
  private opened = false;
  private busy = false;
  /** Whether the longear dragon should be asleep, and whether its last sleep frame is on screen. */
  private asleep = false;
  private held = false;

  constructor(
    private meta: HomeMeta,
    private host: PlayerHost,
    private timers: Timers,
    private rng: () => number = Math.random,
  ) {}

  /** Opens Home: the greeting once, then the night sleep if it is night, and the puff timer. */
  start(band: Band): void {
    this.band = band;
    this.run(GREET, 'once', () => {
      this.opened = true;
      this.syncSleep();
    });
    this.schedulePuff();
  }

  /** A tap on the dragons: the green one greets again. Ignored while any clip is playing, while nothing may move, and while the
   * longear dragon sleeps; it adds no timer and no idle work. */
  poke(): void {
    if (this.stopped || this.busy || this.asleep || this.host.paused()) return;
    this.run(GREET, 'once', () => undefined);
  }

  /** The time of day changed: the longear dragon falls asleep at night and wakes when it ends. */
  setBand(band: Band): void {
    this.band = band;
    if (this.opened) this.syncSleep();
  }

  stop(): void {
    this.stopped = true;
    for (const id of this.ids) this.timers.clear(id);
    this.ids.clear();
    this.host.fade('green', 'off');
    this.host.fade('purple', 'off');
  }

  private later(fn: () => void, ms: number): void {
    const id = this.timers.set(() => {
      this.ids.delete(id);
      if (!this.stopped) fn();
    }, ms);
    this.ids.add(id);
  }

  /** Calls `fn` as soon as nothing is paused. */
  private whenAwake(fn: () => void): void {
    if (this.host.paused()) return this.later(() => this.whenAwake(fn), PAUSED_RETRY_MS);
    fn();
  }

  /** Plays one clip with nothing else running. Its sheet is loaded and decoded first; without it the clip is skipped. */
  private run(name: string, mode: Mode, done: Done): void {
    const clip = this.meta.clips[name];
    if (!clip || this.stopped) return done(false);
    this.busy = true;
    const end: Done = (shown) => {
      this.busy = false;
      done(shown);
    };
    void this.host.loadSheet(clip.sheet).then((ok) => {
      if (this.stopped) return;
      if (!ok) return end(false);
      this.whenAwake(() => (mode === 'wake' ? this.frames(name, clip, mode, end) : this.fadeIn(name, clip, mode, end)));
    });
  }

  /** The first frame (the still's pose) fades in over the still; then the still is hidden under it and the frames run. */
  private fadeIn(name: string, clip: ClipMeta, mode: Mode, end: Done): void {
    this.host.frame(name, clip.who, 0);
    this.host.fade(clip.who, 'in');
    this.later(() => {
      this.host.fade(clip.who, 'on');
      this.frames(name, clip, mode, end, 1);
    }, FADE_MS);
  }

  /** Draws the frames from `first` on, each for its time (backwards for `wake`), then holds the last one or fades out. */
  private frames(name: string, clip: ClipMeta, mode: Mode, end: Done, first = 0): void {
    const order = Array.from({ length: clip.frames }, (_, i) => (mode === 'wake' ? clip.frames - 1 - i : i)).slice(first);
    const step = (): void => {
      if (this.host.paused()) return this.later(step, PAUSED_RETRY_MS);
      const index = order.shift();
      if (index === undefined) return mode === 'hold' ? end(true) : this.fadeOut(clip.who, end);
      this.host.frame(name, clip.who, index);
      this.later(step, 1000 / clip.fps);
    };
    step();
  }

  /** The still comes back under the clip's last frame (the same pose), and the clip fades away. */
  private fadeOut(who: Who, end: Done): void {
    this.host.fade(who, 'out');
    this.later(() => {
      this.host.fade(who, 'off');
      end(true);
    }, FADE_MS);
  }

  private schedulePuff(): void {
    this.later(() => this.puff(), PUFF_MIN_MS + this.rng() * (PUFF_MAX_MS - PUFF_MIN_MS));
  }

  private puff(): void {
    if (this.host.paused() || this.busy) return this.later(() => this.puff(), BUSY_RETRY_MS);
    this.run(PUFF, 'once', () => this.schedulePuff());
  }

  /** Brings the longear dragon to what the time of day asks for, once no other clip is playing. */
  private syncSleep(): void {
    const want = this.band === 'night';
    if (want === this.asleep) return;
    if (this.busy) return this.later(() => this.syncSleep(), BUSY_RETRY_MS);
    this.asleep = want;
    if (want) return this.run(SLEEP, 'hold', (shown) => void (this.held = shown));
    if (!this.held) return;
    this.held = false;
    this.run(SLEEP, 'wake', () => this.syncSleep());
  }
}
