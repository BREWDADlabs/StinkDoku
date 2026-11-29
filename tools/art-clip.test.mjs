import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { buildSheet, clipEntry, gridFor, placement } from './art-clip.mjs';

// tools/art-clip.mjs turns a clip's approved frames into the game's sprite sheet and its anim.json entry. Each clip keeps
// its own frame count and speed: nothing is assumed from another clip.

describe('the anim.json entry of a clip', () => {
  it('has the clip\'s own frame count and one hold per frame at its own speed', () => {
    const e = clipEntry({ img: 'x.webp', frames: 13, cell: 192, ms: 62, loop: false });
    expect(e).toMatchObject({ img: 'x.webp', cols: 6, rows: 3, frames: 13, cell: 192, loop: false, ms: 13 * 62, anchor: [96, 186] });
    expect(e.seq).toEqual(Array.from({ length: 13 }, (_, i) => [i, 62]));
  });
  it('plays a looping clip the given number of passes in one cycle', () => {
    const e = clipEntry({ img: 'c.webp', frames: 13, cell: 256, ms: 71, loop: true, passes: 2 });
    expect(e.seq.length).toBe(26);
    expect(e.seq[13]).toEqual([0, 71]);
    expect(e.ms).toBe(26 * 71);
    expect(e.anchor).toEqual([128, 248]);
  });
  it('lays frames out six to a row, as the shipped sheets are', () => {
    expect(gridFor(12)).toEqual({ cols: 6, rows: 2 });
    expect(gridFor(13)).toEqual({ cols: 6, rows: 3 });
    expect(gridFor(4)).toEqual({ cols: 4, rows: 1 });
  });
  it('refuses a speed under 12 frames a second, or no frames', () => {
    expect(() => clipEntry({ img: 'x.webp', frames: 12, cell: 192, ms: 84, loop: false })).toThrow(/12 frames a second/);
    expect(() => clipEntry({ img: 'x.webp', frames: 0, cell: 192, ms: 62, loop: false })).toThrow(/frames/);
  });
});

describe('placing a frame in its cell', () => {
  it('by default the whole canvas fills the cell', () => {
    expect(placement({ canvas: 512, cell: 192 })).toEqual({ size: 192, left: 0, top: 0 });
  });
  it('puts the source feet point on the target, at the given scale, the same for every frame', () => {
    // Dragon 01: drawn at 5/6, feet (256, 496) on the 512 canvas to (96, 187) in a 192 cell.
    expect(placement({ canvas: 512, cell: 192, scale: 5 / 6, origin: [256, 496], target: [96, 187] })).toEqual({ size: 160, left: 16, top: 32 });
  });
});

describe('the sprite sheet', () => {
  it('puts frame i in cell i, scaled from the source canvas to the cell', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'art-clip-'));
    const files = [];
    for (let i = 0; i < 7; i++) {
      // A 512 px frame that is clear except one opaque square whose grey level is the frame number.
      const f = join(dir, `f${i}.png`);
      const v = 30 * (i + 1);
      await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: { create: { width: 256, height: 256, channels: 4, background: { r: v, g: v, b: v, alpha: 1 } } }, left: 128, top: 128 }])
        .png().toFile(f);
      files.push(f);
    }
    const out = join(dir, 'sheet.webp');
    await buildSheet(files, { cell: 64, out, lossless: true });
    const { data, info } = await sharp(out).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([6 * 64, 2 * 64]);
    const px = (x, y) => data.slice((y * info.width + x) * 4, (y * info.width + x) * 4 + 4);
    for (let i = 0; i < 7; i++) {
      const cx = (i % 6) * 64 + 32;
      const cy = Math.floor(i / 6) * 64 + 32;
      expect([...px(cx, cy)], `frame ${i} centre`).toEqual([30 * (i + 1), 30 * (i + 1), 30 * (i + 1), 255]);
      expect(px((i % 6) * 64 + 2, Math.floor(i / 6) * 64 + 2)[3], `frame ${i} corner`).toBe(0);
    }
    writeFileSync(join(dir, 'done'), '');
  });
});
