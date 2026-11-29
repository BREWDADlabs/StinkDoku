import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { spriteStyle, HERO_H, HERO_W } from './HomeHero';
import { FADE_MS, GREET, HeroPlayer, PUFF, PUFF_MAX_MS, PUFF_MIN_MS, SLEEP, type HomeMeta, type PlayerHost } from './clipPlayer';

const DIR = 'app/static/art/ui/home/';
const META = JSON.parse(readFileSync(DIR + 'home.json', 'utf8')) as HomeMeta;
const CSS = readFileSync('app/src/game/home/homeAnim.css', 'utf8');

/** A clock the test moves by hand, and a host that writes down what was drawn: "<ms> <who>:<clip>#<frame>" and "<ms> <who>:fade-<to>". */
function rig(opts: { paused?: () => boolean; sheets?: (s: string) => boolean; rolls?: number[] } = {}) {
  let now = 0;
  let next = 1;
  const queue = new Map<number, { at: number; fn: () => void }>();
  const log: string[] = [];
  const asked: string[] = [];
  const timers = {
    set: (fn: () => void, ms: number) => (queue.set(next, { at: now + ms, fn }), next++),
    clear: (id: number) => void queue.delete(id),
  };
  const host: PlayerHost = {
    frame: (name, who, i) => log.push(`${Math.round(now)} ${who}:${name}#${i}`),
    fade: (who, to) => log.push(`${Math.round(now)} ${who}:fade-${to}`),
    paused: opts.paused ?? (() => false),
    loadSheet: (s) => (asked.push(s), Promise.resolve(opts.sheets ? opts.sheets(s) : true)),
  };
  const rolls = [...(opts.rolls ?? [])];
  const player = new HeroPlayer(META, host, timers, () => rolls.shift() ?? 0.5);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  const advance = async (ms: number): Promise<void> => {
    const end = now + ms;
    for (;;) {
      await settle();
      const due = [...queue.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      queue.delete(due[0]);
      now = Math.max(now, due[1].at);
      due[1].fn();
    }
    now = end;
    await settle();
  };
  return { player, log, asked, advance, pending: () => queue.size };
}

/** What was drawn, without the times. */
const drawn = (log: string[], from = 0): string[] => log.slice(from).map((l) => l.split(' ')[1] as string);
const timeOf = (log: string[], what: string): number => Number((log.find((l) => l.endsWith(' ' + what)) as string).split(' ')[0]);
/** The time spans [first frame, fade-off or last frame] of every clip run, to check that none overlaps another. */
function spans(log: string[]): [number, number][] {
  const out: [number, number][] = [];
  let open = -1;
  for (const l of log) {
    const [t, what] = l.split(' ') as [string, string];
    if (what.endsWith('#0') && open < 0) open = Number(t);
    if ((what.endsWith('fade-off') || what === `purple:${SLEEP}#5`) && open >= 0) {
      out.push([open, Number(t)]);
      open = -1;
    }
  }
  return out;
}

describe('the Home animation files', () => {
  it('fit the limits: cells of 512 px, sheets of 2048 px or less, 1.5 MB in all', () => {
    expect(META.frames).toBe(Object.values(META.clips).reduce((n, c) => n + c.frames, 0));
    let bytes = statSync(DIR + 'home.json').size;
    for (const s of Object.values(META.sheets)) {
      expect(s.cell).toBe(512);
      expect(s.w).toBeLessThanOrEqual(2048);
      expect(s.h).toBeLessThanOrEqual(2048);
      bytes += statSync(DIR + s.file).size;
    }
    for (const f of [META.hero.green, META.hero.purple]) bytes += statSync(DIR + f).size;
    expect(bytes).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });
  it('are the greeting, the puff and the sleep, six frames each, one sheet per clip; no idle frames are shipped', () => {
    expect(Object.fromEntries(Object.entries(META.clips).map(([k, c]) => [k, [c.who, c.frames, c.sheet]]))).toEqual({
      [GREET]: ['green', 6, GREET],
      [PUFF]: ['green', 6, PUFF],
      [SLEEP]: ['purple', 6, SLEEP],
    });
    expect(Object.keys(META.clips).some((k) => k.includes('idle'))).toBe(false);
  });
  it('only the six files of the set are shipped, and no other clip is named: no lantern, wave, hiccup, blink or fan', () => {
    expect(readdirSync(DIR).sort()).toEqual(['green-greet.webp', 'green-puff.webp', 'hero-green.webp', 'hero-purple.webp', 'home.json', 'longear-sleep.webp']);
    expect(JSON.stringify(META)).not.toMatch(/lantern|wave|hiccup|blink|fan|gag|night/);
    expect(CSS).not.toMatch(/lantern/);
  });
  it('every clip points at a real sheet and its cells are inside it; the hero layers have the size the page declares', () => {
    for (const [name, c] of Object.entries(META.clips)) {
      const s = META.sheets[c.sheet];
      expect(s, name).toBeDefined();
      expect(c.from + c.frames, name).toBeLessThanOrEqual(((s?.w ?? 0) / 512) * ((s?.h ?? 0) / 512));
      expect(c.fps, name).toBeGreaterThan(0);
      expect(existsSync(DIR + s?.file)).toBe(true);
    }
    expect(META.hero).toMatchObject({ w: HERO_W, h: HERO_H });
  });
  it('the clips of one dragon sit in the same place over its layer (they are registered to its still)', () => {
    expect(META.clips[GREET]?.place).toEqual(META.clips[PUFF]?.place);
    for (const c of Object.values(META.clips)) expect(c.place[3] / c.place[2]).toBeCloseTo(HERO_W / HERO_H, 2); // a square cell
  });
  it('the sprite style shows the right cell of a sheet', () => {
    expect(spriteStyle(META, GREET, 0)).toMatchObject({ backgroundImage: 'url(art/ui/home/green-greet.webp)', backgroundSize: '300% 200%', backgroundPosition: '0% 0%' });
    expect(spriteStyle(META, GREET, 4)).toMatchObject({ backgroundPosition: '50% 100%' });
    expect(spriteStyle(META, SLEEP, 5)).toMatchObject({ backgroundPosition: '100% 100%' });
  });
  it('the cross-fade in the style sheet is the length the player waits, 80 to 120 ms', () => {
    expect(FADE_MS).toBeGreaterThanOrEqual(80);
    expect(FADE_MS).toBeLessThanOrEqual(120);
    expect(CSS).toContain(`transition: opacity ${FADE_MS}ms`);
  });
});

describe('the greeting when Home opens', () => {
  it('plays once: the sheet is loaded first, the first frame fades in over the still, the frames run, and it fades out over the still', async () => {
    const r = rig();
    r.player.start('day');
    await r.advance(3000);
    expect(r.asked).toEqual([GREET]);
    expect(drawn(r.log)).toEqual([
      `green:${GREET}#0`, 'green:fade-in', 'green:fade-on',
      ...[1, 2, 3, 4, 5].map((i) => `green:${GREET}#${i}`),
      'green:fade-out', 'green:fade-off',
    ]);
    expect(timeOf(r.log, 'green:fade-on') - timeOf(r.log, 'green:fade-in')).toBe(FADE_MS);
    expect(timeOf(r.log, 'green:fade-off') - timeOf(r.log, 'green:fade-out')).toBe(FADE_MS);
    expect(timeOf(r.log, `green:${GREET}#2`) - timeOf(r.log, `green:${GREET}#1`)).toBe(1000 / (META.clips[GREET]?.fps ?? 0));
    r.player.stop();
  });
  it('by day the longear dragon shows its still: nothing is drawn on it and its sheet is not fetched', async () => {
    const r = rig();
    r.player.start('day');
    await r.advance(PUFF_MIN_MS - 1);
    expect(r.log.some((l) => l.includes('purple:'))).toBe(false);
    expect(r.asked).not.toContain(SLEEP);
    r.player.stop();
  });
  it('the idle clips are never played', async () => {
    const r = rig({ rolls: [0, 0, 0] });
    r.player.start('night');
    await r.advance(70_000);
    expect(r.log.some((l) => l.includes('idle'))).toBe(false);
    expect([...new Set(r.asked)].sort()).toEqual([GREET, PUFF, SLEEP].sort());
    r.player.stop();
  });
});

describe('the puff now and then', () => {
  it('comes 20 to 40 seconds after Home opens and again 20 to 40 seconds after it ends', async () => {
    const r = rig({ rolls: [0, 1] });
    r.player.start('day');
    await r.advance(PUFF_MIN_MS - 1);
    expect(r.log.some((l) => l.includes(PUFF))).toBe(false);
    await r.advance(2000);
    expect(r.log.filter((l) => l.includes(`${PUFF}#`)).length).toBe(6);
    const ended = Number((r.log.at(-1) as string).split(' ')[0]);
    expect(r.log.at(-1)).toContain('green:fade-off');
    const before = r.log.length;
    await r.advance(PUFF_MAX_MS - 2001);
    expect(r.log.length).toBe(before);
    await r.advance(2100);
    expect(timeOf(r.log.slice(before), `green:${PUFF}#0`)).toBe(ended + PUFF_MAX_MS);
    expect([PUFF_MIN_MS, PUFF_MAX_MS]).toEqual([20_000, 40_000]);
    r.player.stop();
  });
  it('never overlaps another clip: over five minutes at night every clip ends before the next begins', async () => {
    const r = rig({ rolls: [0, 0.3, 0.9, 0.1, 0.5, 0, 1, 0.2] });
    r.player.start('night');
    await r.advance(300_000);
    const all = spans(r.log);
    expect(all.length).toBeGreaterThan(6);
    for (let i = 1; i < all.length; i++) expect((all[i] as [number, number])[0], `clip ${i}`).toBeGreaterThanOrEqual((all[i - 1] as [number, number])[1]);
    r.player.stop();
  });
  it('waits while another clip is playing', async () => {
    let slow = true;
    const r = rig({ rolls: [0], paused: () => slow });
    r.player.start('day'); // the greeting cannot start while paused, so it is still "playing" when the puff is due
    await r.advance(PUFF_MIN_MS + 5000);
    expect(r.log).toEqual([]);
    slow = false;
    await r.advance(5000);
    const names = drawn(r.log).filter((l) => l.endsWith('#0'));
    expect(names).toEqual([`green:${GREET}#0`, `green:${PUFF}#0`]);
    expect(timeOf(r.log, `green:${PUFF}#0`)).toBeGreaterThanOrEqual(timeOf(r.log, 'green:fade-off'));
    r.player.stop();
  });
});

describe('the night', () => {
  it('at night the longear dragon falls asleep once, after the greeting, and stays on the last frame', async () => {
    const r = rig({ rolls: [1] });
    r.player.start('night');
    await r.advance(PUFF_MAX_MS - 1);
    const purple = drawn(r.log).filter((l) => l.startsWith('purple:'));
    expect(purple).toEqual([`purple:${SLEEP}#0`, 'purple:fade-in', 'purple:fade-on', ...[1, 2, 3, 4, 5].map((i) => `purple:${SLEEP}#${i}`)]);
    expect(timeOf(r.log, `purple:${SLEEP}#0`)).toBeGreaterThanOrEqual(timeOf(r.log, 'green:fade-off'));
    r.player.stop();
  });
  it('when the night ends the same frames run backwards and the still returns with a fade', async () => {
    const r = rig();
    r.player.start('night');
    await r.advance(5000);
    const before = r.log.length;
    r.player.setBand('morning');
    await r.advance(5000);
    expect(drawn(r.log, before)).toEqual([...[5, 4, 3, 2, 1, 0].map((i) => `purple:${SLEEP}#${i}`), 'purple:fade-out', 'purple:fade-off']);
    r.player.stop();
  });
  it('when the night begins while Home is open the longear dragon falls asleep then', async () => {
    const r = rig();
    r.player.start('evening');
    await r.advance(5000);
    expect(r.log.some((l) => l.includes(SLEEP))).toBe(false);
    r.player.setBand('night');
    await r.advance(5000);
    expect(r.log.at(-1)).toContain(`purple:${SLEEP}#5`);
    r.player.stop();
  });
});

describe('pausing, a missing sheet and stopping', () => {
  it('does not move while paused (background, hidden page, a sheet) and picks up when it ends', async () => {
    let paused = true;
    const r = rig({ paused: () => paused });
    r.player.start('day');
    await r.advance(3000);
    expect(r.log).toEqual([]);
    paused = false;
    await r.advance(1500);
    expect(r.log.filter((l) => l.includes(`${GREET}#`)).length).toBe(6);
    r.player.stop();
  });
  it('a sheet that does not arrive skips its clip and the player carries on', async () => {
    const r = rig({ rolls: [0], sheets: (s) => s !== GREET && s !== SLEEP });
    r.player.start('night');
    await r.advance(PUFF_MIN_MS + 2000);
    expect(r.log.some((l) => l.includes(GREET) || l.includes('purple:'))).toBe(false);
    expect(r.log.filter((l) => l.includes(`${PUFF}#`)).length).toBe(6);
    r.player.setBand('day'); // nothing was held, so nothing is drawn to wake up
    const before = r.log.length;
    await r.advance(3000);
    expect(r.log.length).toBe(before);
    r.player.stop();
  });
  it('stop() cancels everything and puts both stills back', async () => {
    const r = rig();
    r.player.start('day');
    await r.advance(300);
    r.player.stop();
    expect(r.pending()).toBe(0);
    expect(drawn(r.log).slice(-2)).toEqual(['green:fade-off', 'purple:fade-off']);
    const before = r.log.length;
    await r.advance(60_000);
    expect(r.log.length).toBe(before);
  });
});
