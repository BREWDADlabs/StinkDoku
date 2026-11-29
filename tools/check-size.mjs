#!/usr/bin/env node
// Size budgets for the built app (app/dist): initial JS <= 120 KB gzip, CSS <= 25 KB gzip, eager precache <= 5 MB.
// Run after a build (`npm run size`). Prints one line per budget and exits 1 when any is exceeded.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = resolve('app/dist');
const LIMIT = { initialJs: 120 * 1024, css: 25 * 1024, precache: 5 * 1024 * 1024 };

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

// Initial JS is what index.html itself loads; lazy chunks are not counted. CSS is every stylesheet in the build.
const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1].replace(/^\.\//, ''));
const gz = (path) => gzipSync(readFileSync(join(DIST, path))).length;
const initialJs = refs.filter((r) => r.endsWith('.js')).reduce((sum, r) => sum + gz(r), 0);
const css = walk(DIST).map((p) => p.slice(DIST.length + 1)).filter((p) => p.endsWith('.css'));
const cssGz = css.reduce((sum, p) => sum + gz(p), 0);
// The eager precache is the list the service worker installs (app/dist/precache.json, written by tools/vite-sw.mjs):
// app JS and CSS, the page, icons, the manifest and the ten dragon stills. Animations and scenes are cached on first use.
const list = JSON.parse(readFileSync(join(DIST, 'precache.json'), 'utf8')).precache;
const sizeOf = (entry) => {
  const rel = entry === './' ? 'index.html' : entry.slice(2);
  for (const candidate of [rel, rel + '.html']) {
    try {
      return statSync(join(DIST, candidate)).size;
    } catch {
      /* try the next name */
    }
  }
  return 0;
};
const precache = list.reduce((sum, entry) => sum + sizeOf(entry), 0);

const rows = [
  ['initial JS (gzip)', initialJs, LIMIT.initialJs],
  ['CSS (gzip)', cssGz, LIMIT.css],
  ['eager precache (raw)', precache, LIMIT.precache],
];
let failed = false;
for (const [name, size, limit] of rows) {
  const ok = size <= limit;
  failed ||= !ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${size} / ${limit} bytes`);
}
process.exit(failed ? 1 : 0);
