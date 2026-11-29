import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLEND_MS, fadeIn, onceAt, restFrame, type AnimData } from './animMath';

const anim = JSON.parse(readFileSync(resolve(process.cwd(), 'app/static/art/anim/anim.json'), 'utf8')) as AnimData;
const css = readFileSync(resolve(process.cwd(), 'app/src/brand/dragon.css'), 'utf8');
const once = { seq: [[0, 70], [1, 100], [7, 200]] as [number, number][], loop: false, ms: 370 };

describe('restFrame: the one frame a resting dragon shows', () => {
  it('idle rests on the first frame of the clip', () => {
    expect(restFrame('idle', { seq: [[2, 100], [0, 900]] })).toBe(2);
    expect(restFrame('idle', { seq: [] })).toBe(0);
  });

  it('sleep rests on the frame held longest, the first of them on a tie', () => {
    expect(restFrame('sleep', { seq: [[0, 700], [1, 450], [3, 700], [2, 450]] })).toBe(0);
    expect(restFrame('sleep', { seq: [[0, 200], [1, 300], [2, 300], [1, 300]] })).toBe(1);
    expect(restFrame('sleep', { seq: [[0, 450], [1, 450], [2, 450], [3, 450]] })).toBe(0);
  });

  it('every shipped dragon, adult and young, rests on a frame that is in its sheet', () => {
    for (const slot of Object.values(anim.slots)) {
      for (const name of ['idle', 'sleep']) {
        const clip = slot.clips[name];
        if (!clip) continue;
        const f = restFrame(name, clip);
        expect(f).toBeGreaterThanOrEqual(0);
        expect(f).toBeLessThan(clip.cols * clip.rows);
      }
    }
  });
});

describe('onceAt: a one-time clip blended in and out', () => {
  it('blends over 80 to 100 ms', () => {
    expect(BLEND_MS).toBeGreaterThanOrEqual(80);
    expect(BLEND_MS).toBeLessThanOrEqual(100);
    expect([fadeIn(-5), fadeIn(0), fadeIn(BLEND_MS / 2), fadeIn(BLEND_MS), fadeIn(5000)]).toEqual([0, 0, 0.5, 1, 1]);
  });

  it('fades in from the first frame, plays every frame, then holds the last one while it fades out', () => {
    expect(onceAt(once, 0)).toEqual({ f: 0, mix: 0 });
    expect(onceAt(once, 100)).toEqual({ f: 1, mix: 1 });
    expect(onceAt(once, 369)).toEqual({ f: 7, mix: 1 });
    expect(onceAt(once, 370)).toEqual({ f: 7, mix: 1 });
    expect(onceAt(once, 370 + BLEND_MS / 2)).toEqual({ f: 7, mix: 0.5 });
    expect(onceAt(once, 370 + BLEND_MS)).toBeNull();
    expect(onceAt({ seq: [] }, 0)).toBeNull();
  });
});

describe('dragon.css: the resting dragon breathes on the compositor', () => {
  const frames = (name: string): string => new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`).exec(css)?.[1] ?? '';
  const scales = (name: string): number[] => [...frames(name).matchAll(/scale\(([\d.]+), ([\d.]+)\)/g)].flatMap((m) => [Number(m[1]), Number(m[2])]);

  it('breathes from the feet (the clip anchor), 3 to 4 s awake and about 5 s asleep, each dragon from its own delay', () => {
    const anchor = anim.slots['03']?.clips.idle;
    expect(anchor && `${(anchor.anchor[0] / anchor.cell) * 100}% ${(anchor.anchor[1] / anchor.cell) * 100}%`).toBe('50% 96.875%');
    expect(css).toMatch(/\.dragon \.rest \{[^}]*transform-origin: 50% 96\.875%;[^}]*animation: dragon-breathe 3\.6s ease-in-out var\(--breath-delay, 0ms\) infinite;/);
    expect(css).toMatch(/\.dragon\[data-rest='sleep'\] \.rest \{ animation-name: dragon-snore; animation-duration: 5s; \}/);
  });

  it('changes scale by 1 to 3 percent only, and the sleeper breathes deeper', () => {
    for (const name of ['dragon-breathe', 'dragon-snore']) {
      const s = scales(name);
      expect(s.length).toBeGreaterThanOrEqual(4);
      for (const v of s) expect(Math.abs(v - 1)).toBeLessThan(0.0301);
      expect(Math.max(...s.map((v) => Math.abs(v - 1)))).toBeGreaterThanOrEqual(0.01);
    }
    expect(Math.max(...scales('dragon-snore'))).toBeGreaterThan(Math.max(...scales('dragon-breathe')));
  });

  it('animates transform and opacity only', () => {
    for (const block of css.matchAll(/@keyframes [\w-]+ \{([\s\S]*?)\n\}/g)) {
      const props = [...(block[1] ?? '').matchAll(/([a-z-]+):/g)].map((m) => m[1]);
      expect(props.length).toBeGreaterThan(0);
      for (const p of props) expect(['transform', 'opacity']).toContain(p);
    }
    expect([...css.matchAll(/transition: ([a-z-]+)/g)].map((m) => m[1]).every((p) => p === 'opacity' || p === 'none')).toBe(true);
  });

  it('cross-fades the idle and sleep frames in 300 ms', () => {
    expect(css).toMatch(/\.dragon \.still \{ opacity: 1; transition: opacity 300ms/);
    expect(css).toMatch(/\.dragon \.snooze \{ opacity: 0; transition: opacity 300ms/);
    expect(css).toMatch(/\.dragon\[data-rest='sleep'\] \.snooze \{ opacity: 1;/);
  });

  it('stops while the app is away, on a covered board and under reduced motion', () => {
    expect(css).toMatch(/\[data-away\] \.dragon :is\(\.rest, \.z\) \{ animation-play-state: paused; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion='full'\]\) \.dragon :is\(\.rest, \.z\) \{ animation: none; \}/);
    expect(css).toMatch(/\[data-motion='reduce'\] \.dragon :is\(\.rest, \.z\) \{ animation: none; \}/);
    const board = readFileSync(resolve(process.cwd(), 'app/src/game/board/board.css'), 'utf8');
    expect(board).toMatch(/\.board-wrap\[inert\] \.dragon :is\(\.rest, \.z\)[^{]*\{ animation-play-state: paused; \}/);
  });
});
