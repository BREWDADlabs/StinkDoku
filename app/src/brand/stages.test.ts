import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAnimator } from './anim';
import { slotKey, stageSlot, type AnimData } from './animMath';

const root = process.cwd();
const anim = JSON.parse(readFileSync(resolve(root, 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;

function animator() {
  return createAnimator({ fetchImpl: async () => ({ ok: true, json: async () => anim }), decode: async () => true, now: () => 1000, requestFrame: () => 0, cancelFrame: () => undefined });
}

describe('life stages', () => {
  it('numbers a young dragon as its slot plus ten per stage, and leaves the adult alone', () => {
    expect([stageSlot(2, 2), stageSlot(2, 3), stageSlot(2, 4)]).toEqual([12, 22, 32]);
    expect([stageSlot(2, 5), stageSlot(2, 1), stageSlot(9, 4)]).toEqual([2, 2, 39]);
    expect(slotKey(stageSlot(2, 2))).toBe('13');
  });

  it('ships stages 2 to 4 for the green dragon (03), each with idle, placed, sleep and puff; only the hatchling has hatch; the other dragons have no animated stages yet', () => {
    for (const other of [0, 3, 8]) expect(anim.slots[slotKey(stageSlot(other, 2))]).toBeUndefined();
    for (const dragon of [2]) {
      for (const stage of [2, 3, 4]) {
        const clips = Object.keys(anim.slots[slotKey(stageSlot(dragon, stage))]?.clips ?? {}).sort();
        expect(clips).toEqual(stage === 2 ? ['hatch', 'idle', 'placed', 'sleep', 'stink-puff'] : ['idle', 'placed', 'sleep', 'stink-puff']);
      }
    }
  });

  it('has a still for every young dragon and the egg stills', () => {
    for (const dragon of ['01', '03', '04', '09']) for (const stage of [2, 3, 4]) expect(existsSync(resolve(root, `app/static/art/dragons/stages/dragon-${dragon}-s${stage}.webp`))).toBe(true);
    for (const name of ['egg-design', 'egg-wobble-left-key', 'egg-wobble-right-key', 'egg-crack1-key', 'egg-crack4-key', 'egg-shell-pieces-key', 'egg-peek-key']) expect(existsSync(resolve(root, `app/static/art/egg/${name}.webp`))).toBe(true);
  });

  it('does not load the young dragons at start; they load when first asked for, and a missing one is just not ready', async () => {
    const a = animator();
    await a.load();
    expect(a.has(stageSlot(2, 2), 'idle')).toBe(false);
    expect(await a.want(stageSlot(2, 2), 'idle')).toBe(true);
    expect(a.view(stageSlot(2, 2), 'idle', null, 0)?.clip).toBe('idle');
    expect(await a.want(stageSlot(5, 2), 'idle')).toBe(false); // dragon 06 has no young stage yet
    expect(a.view(stageSlot(5, 2), 'idle', null, 0)).toBeNull();
  });
});
