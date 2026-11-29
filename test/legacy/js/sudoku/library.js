// Daily Sudoku — loads the pack manifest and packs (DOM-free, unit-tested with fakes).
//
// Order: remote manifest (updatable without an app release: same origin on the web,
// the API origin in the native app) → bundled manifest. For the pack the schedule picks:
// remote file → bundled file of the same name. Every pack goes through checkPack();
// anything missing or bad falls back to the bundled copy, and if that fails too the
// caller gets { status: 'none' } and shows a friendly card.

import { checkManifest, checkPack, scheduleFor, puzzlesForDay } from './check.js';

export const BUNDLED_BASE = 'sudoku/';
export const MANIFEST_FILE = 'manifest.json';
export const MAX_PACK_BYTES = 3_000_000;
export const FETCH_TIMEOUT_MS = 6000;

async function fetchJson(fetchImpl, url) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : 0;
  try {
    const res = await fetchImpl(url, { cache: 'no-cache', signal: ctrl ? ctrl.signal : undefined });
    if (!res || !res.ok) return null;
    const text = await res.text();
    if (text.length > MAX_PACK_BYTES) return null;
    return JSON.parse(text);
  } catch { return null; } finally { clearTimeout(timer); }
}

/**
 * @param {{fetchImpl:Function, bundledBase?:string, remoteBase?:string|null}} deps
 *   remoteBase: absolute base URL for updatable packs (null = bundled only).
 */
export function createSudokuLibrary({ fetchImpl, bundledBase = BUNDLED_BASE, remoteBase = null }) {
  const packCache = new Map();
  async function bundledManifest() {
    const m = checkManifest(await fetchJson(fetchImpl, bundledBase + MANIFEST_FILE));
    return m && m.packs.length ? { manifest: m, source: 'bundled' } : null;
  }
  async function loadManifest() {
    if (remoteBase) {
      const m = checkManifest(await fetchJson(fetchImpl, remoteBase + MANIFEST_FILE));
      if (m && m.packs.length) return { manifest: m, source: 'remote' };
    }
    return bundledManifest();
  }
  async function loadPack(file) {
    if (packCache.has(file)) return packCache.get(file);
    const tries = remoteBase ? [remoteBase + file, bundledBase + file] : [bundledBase + file];
    for (const url of tries) {
      const checked = checkPack(await fetchJson(fetchImpl, url));
      if (checked.ok) { const out = { checked, url }; packCache.set(file, out); return out; }
    }
    return null;
  }
  async function fromManifest(m, date) {
    const slot = scheduleFor(m.manifest, date);
    if (!slot) return { status: 'none', reason: 'no pack covers ' + date };
    const p = await loadPack(slot.pack.file);
    if (!p) return { status: 'none', reason: 'pack ' + slot.pack.file + ' missing or invalid' };
    const puzzles = puzzlesForDay(p.checked, slot.dayIndex);
    if (!puzzles.length) return { status: 'none', reason: 'no valid puzzles for day ' + slot.dayIndex };
    return { status: 'ok', date, packId: p.checked.pack.packId, dayIndex: slot.dayIndex, puzzles, dropped: p.checked.dropped.length, manifestSource: m.source };
  }
  /** Today's puzzles for a UTC date string 'YYYY-MM-DD'. A remote schedule that cannot deliver today's
   *  puzzles (its pack is missing or bad) falls back to the bundled schedule before giving up. */
  async function forDate(date) {
    const m = await loadManifest();
    if (!m) return { status: 'none', reason: 'no manifest' };
    const r = await fromManifest(m, date);
    if (r.status === 'ok' || m.source !== 'remote') return r;
    const b = await bundledManifest();
    if (!b) return r;
    const rb = await fromManifest(b, date);
    return rb.status === 'ok' ? { ...rb, remoteFailed: r.reason } : r;
  }
  return { loadManifest, loadPack, forDate };
}
