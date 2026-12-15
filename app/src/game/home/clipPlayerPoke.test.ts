import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GREET, HeroPlayer, type HomeMeta, type PlayerHost } from './clipPlayer';

const META = JSON.parse(readFileSync('app/static/art/ui/home/home.json', 'utf8')) as HomeMeta;

/** A hand-moved clock and a host that notes which clips began (their frame 0). */
function rig(paused = false) {
  let now = 0;
  let next = 1;
  const queue = new Map<number, { at: number; fn: () => void }>();
  const began: string[] = [];
  const state = { paused };
  const host: PlayerHost = {
    frame: (name, _who, i) => void (i === 0 && began.push(name)),
    fade: () => undefined,
    paused: () => state.paused,
    loadSheet: () => Promise.resolve(true),
  };
  const player = new HeroPlayer(META, host, { set: (fn, ms) => (queue.set(next, { at: now + ms, fn }), next++), clear: (id) => void queue.delete(id) }, () => 0.5);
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
  return { player, began, advance, state };
}

describe('a tap on the Home dragons', () => {
  it('makes the green dragon greet again, once nothing else is playing', async () => {
    const r = rig();
    r.player.start('day');
    await r.advance(5000); // the opening greeting is over
    const before = r.began.filter((n) => n === GREET).length;
    r.player.poke();
    await r.advance(5000);
    expect(r.began.filter((n) => n === GREET).length).toBe(before + 1);
  });
  it('is ignored while a clip is playing, while nothing may move, at night while the longear dragon sleeps, and after stop', async () => {
    const r = rig();
    r.player.start('day');
    await r.advance(50); // the opening greeting has begun
    r.player.poke();
    await r.advance(5000);
    expect(r.began.filter((n) => n === GREET), 'no second greeting on top of the first').toHaveLength(1);
    r.state.paused = true;
    r.player.poke();
    r.state.paused = false;
    await r.advance(5000);
    expect(r.began.filter((n) => n === GREET), 'nothing starts while paused').toHaveLength(1);
    const night = rig();
    night.player.start('night');
    await night.advance(8000);
    const n = night.began.length;
    night.player.poke();
    await night.advance(3000);
    expect(night.began.length, 'the sleeper is left alone').toBe(n);
    r.player.stop();
    r.player.poke();
    await r.advance(5000);
    expect(r.began.filter((x) => x === GREET)).toHaveLength(1);
  });
});
