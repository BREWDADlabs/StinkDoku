#!/usr/bin/env node
// Makes one dragon clip for the game from its approved frames: a sprite sheet (webp) and its anim.json entry.
//
//   node tools/art-clip.mjs --out <sheet.webp> --cell <px> --ms <ms per frame> [--loop --passes N]
//     [--scale <fraction> --origin <x,y on the canvas> --feet <fraction of the cell>] <frame.png ...>
//
// Each clip carries its own frame count and speed (`frames` and `seq` in anim.json, read by app/src/brand/animMath.ts);
// nothing is assumed from any other clip. Frames are taken in the order given, scaled from their canvas to the cell,
// and laid out six to a row like the shipped sheets. The anchor (the point under the feet) follows the shipped rule for
// a dragon clip: the middle of the cell, 1/32 of a cell above its bottom. No art is kept in this repository.
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const MIN_FPS = 12; // ART_RULES: 12 frames a second or more, for every clip

export function gridFor(frames) {
  const cols = Math.min(6, frames);
  return { cols, rows: Math.ceil(frames / cols) };
}

export function clipEntry({ img, frames, cell, ms, loop, passes = 1 }) {
  if (!Number.isInteger(frames) || frames < 1) throw new Error('a clip needs one or more frames');
  if (!(ms > 0) || 1000 / ms < MIN_FPS) throw new Error(`a clip plays at 12 frames a second or more (asked for ${ms} ms a frame)`);
  const steps = [];
  for (let p = 0; p < (loop ? passes : 1); p++) for (let i = 0; i < frames; i++) steps.push([i, ms]);
  return {
    img,
    ...gridFor(frames),
    frames,
    cell,
    seq: steps,
    loop: Boolean(loop),
    ms: steps.reduce((a, s) => a + s[1], 0),
    anchor: [cell / 2, cell - cell / 32],
  };
}

/**
 * Where a source frame goes in its cell. `scale` is the drawn size as a fraction of the cell per source canvas (1: the
 * whole canvas fills the cell). The source point `origin` (canvas px, the point under the feet) lands on `target` (cell
 * px). The same numbers for every frame of every clip of a dragon keep it one size and on one feet line.
 */
export function placement({ canvas = 512, cell, scale = 1, origin = [canvas / 2, canvas], target = [cell / 2, cell] }) {
  const k = (scale * cell) / canvas;
  const size = Math.round(canvas * k);
  return { size, left: Math.round(target[0] - origin[0] * k), top: Math.round(target[1] - origin[1] * k) };
}

export async function buildSheet(files, { cell, out, lossless = false, scale = 1, origin, target }) {
  const { cols, rows } = gridFor(files.length);
  const tiles = await Promise.all(
    files.map(async (f, i) => {
      const meta = await sharp(f).metadata();
      const at = placement({ canvas: meta.width, cell, scale, origin, target });
      // Draw the frame on a clear cell (anything outside the cell is cut), then place the cell on the sheet.
      const frame = await sharp(f).ensureAlpha().resize(at.size, at.size, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer();
      const cellImg = await sharp({ create: { width: cell, height: cell, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: frame, left: at.left, top: at.top }])
        .png()
        .toBuffer();
      return { input: cellImg, left: (i % cols) * cell, top: Math.floor(i / cols) * cell };
    }),
  );
  const sheet = sharp({ create: { width: cols * cell, height: rows * cell, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(tiles);
  await sheet.webp(lossless ? { lossless: true } : { quality: 82, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(out);
  return { cols, rows };
}

function args(argv) {
  const o = { files: [], loop: false, passes: 1 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') o.out = argv[++i];
    else if (a === '--cell') o.cell = Number(argv[++i]);
    else if (a === '--ms') o.ms = Number(argv[++i]);
    else if (a === '--passes') o.passes = Number(argv[++i]);
    else if (a === '--loop') o.loop = true;
    else if (a === '--scale') o.scale = Number(argv[++i]);
    else if (a === '--origin') o.origin = argv[++i].split(',').map(Number);
    else if (a === '--feet') o.feet = Number(argv[++i]);
    else o.files.push(a);
  }
  return o;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const o = args(process.argv.slice(2));
  if (!o.out || !o.cell || !o.ms || !o.files.length) {
    console.error('usage: node tools/art-clip.mjs --out <sheet.webp> --cell <px> --ms <ms> [--loop --passes N] <frame.png ...>');
    process.exit(2);
  }
  const entry = clipEntry({ img: basename(o.out), frames: o.files.length, cell: o.cell, ms: o.ms, loop: o.loop, passes: o.passes });
  const target = o.feet ? [o.cell / 2, Math.round(o.cell * o.feet)] : undefined;
  await buildSheet(o.files, { cell: o.cell, out: o.out, scale: o.scale ?? 1, origin: o.origin, target });
  writeFileSync(`${o.out}.json`, `${JSON.stringify(entry)}\n`);
  console.log(JSON.stringify(entry));
}
