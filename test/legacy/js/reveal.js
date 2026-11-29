// Post-win picture reveal — DOM controller (build 11). Pure maths and the scene library live in scenes.js.
//
// Freezes the finished board (the caller has already stopped the timer and locked the board), lays a
// transparent copy of the grid over it — same rows, same 1 px gaps, so each slot sits exactly on its tile —
// and flips every tile, in a freshly shuffled staggered order, from the board tile (front face, a clone)
// to its slice of ONE image (back face). Slices come from the live tile rectangles, so any grid size and any
// image aspect ratio divide the complete picture with no pre-cut tiles; faces bleed 1 px to cover the grid
// gap while mid-flip, and when the last tile lands a single whole image replaces the tiles, so no seam stays.
import { planReveal, coverLayout, tileBackground, FLIP_MS, staggerDelays, revealDuration } from '../../../src/shared/scenes.js';

export const HOLD_MS = 2800;       // how long the full picture stays before the results sheet opens by itself
export const BLEED = 1;            // px, equals the board's grid gap

/**
 * @param o { frame, board, scene, url, imgW, imgH, reducedMotion, random, onShown, onContinue, barHost }
 * @returns {{skip():void, replay():void, proceed():void, finishNow():void, destroy():void, phase():string}}
 */
export function createReveal(o) {
  const { frame, board, scene, url, reducedMotion = false, random = Math.random } = o;
  const doc = frame.ownerDocument;
  const tiles = [...board.querySelectorAll('.tile')];
  const n = Math.round(Math.sqrt(tiles.length));
  let phase = 'flip';
  let timers = [];
  let plan = null;
  let ro = null;
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
  const el = (tag, cls, parent) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; };

  // ---- build the overlay ----
  const layer = el('div', 'board reveal-layer' + (reducedMotion ? ' rm' : ''));
  layer.setAttribute('aria-hidden', 'true');
  layer.style.gridTemplateColumns = 'minmax(0,1fr)';
  layer.style.gridTemplateRows = `repeat(${n},minmax(0,1fr))`;
  const cards = [], backs = [], slots = [];
  for (let r = 0; r < n; r++) {
    const row = el('div', 'board-row', layer);
    row.style.gridTemplateColumns = `repeat(${n},minmax(0,1fr))`;
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      const slot = el('div', 'rv-slot', row);
      const card = el('div', 'rv-card', slot);
      const front = el('div', 'rv-front', card);
      const clone = tiles[i].cloneNode(true);
      clone.dataset.i = tiles[i].dataset.index || '';   // lets the animator keep this copy's dragon moving (and finish its hop)
      for (const a of ['tabindex', 'role', 'aria-label', 'data-index', 'aria-colindex']) clone.removeAttribute(a);
      clone.disabled = true;
      front.appendChild(clone);
      const back = el('div', 'rv-back', card);
      slots.push(slot); cards.push(card); backs.push(back);
    }
  }
  const whole = el('div', 'rv-whole');
  whole.setAttribute('role', 'img');
  whole.setAttribute('aria-label', scene.alt || scene.name || 'Dragon scene');
  const live = el('div', 'rv-live');
  live.setAttribute('role', 'status');
  const bar = el('div', 'reveal-bar');
  const button = (act, label) => { const b = el('button', 'rv-btn', bar); b.type = 'button'; b.dataset.act = act; b.textContent = label; return b; };
  const skipBtn = button('skip', 'Skip');
  const replayBtn = button('replay', 'Replay');
  const contBtn = button('continue', 'Continue');
  replayBtn.hidden = true; contBtn.hidden = true;
  if (reducedMotion) replayBtn.dataset.rm = '1';
  frame.append(layer, whole, live);
  (o.barHost || frame).appendChild(bar);   // barHost: an element under the board, so the buttons never cover a square
  frame.classList.add('revealing');

  // ---- geometry (re-run when the board is resized) ----
  function measure() {
    const lr = layer.getBoundingClientRect();
    if (!lr.width || !lr.height) return;
    const iw = o.imgW || scene.w, ih = o.imgH || scene.h;
    const lay = coverLayout(lr.width, lr.height, iw, ih);
    slots.forEach((slot, i) => {
      const r = slot.getBoundingClientRect();
      const t = { x: r.left - lr.left, y: r.top - lr.top, w: r.width, h: r.height };
      const bg = tileBackground(lay, t, BLEED);
      const b = backs[i];
      b.style.backgroundImage = `url("${url}")`;
      b.style.backgroundSize = bg.size;
      b.style.backgroundPosition = bg.position;
    });
    whole.style.backgroundImage = `url("${url}")`;
    whole.style.backgroundSize = `${lay.w}px ${lay.h}px`;
    whole.style.backgroundPosition = `${lay.x}px ${lay.y}px`;
  }
  measure();
  if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => measure()); ro.observe(layer); }

  const setTransition = (ms, delays) => cards.forEach((c, i) => {
    c.style.transitionDuration = ms + 'ms';
    c.style.transitionDelay = (delays ? delays[i] : 0) + 'ms';
  });
  const reflow = () => void layer.offsetWidth;

  function startFlip(first) {
    phase = 'flip';
    whole.classList.remove('on');
    skipBtn.hidden = false; replayBtn.hidden = true; contBtn.hidden = true;
    plan = planReveal(n, random);
    if (first != null) { const order = [first, ...plan.order.filter((k) => k !== first)]; plan = { order, delays: staggerDelays(order), duration: revealDuration(order) }; }
    setTransition(0, null); layer.classList.remove('go'); reflow();
    if (reducedMotion) { shown(); return; }
    setTransition(FLIP_MS, plan.delays);
    reflow();
    layer.classList.add('go');
    later(shown, plan.duration + 40);
    const f = skipBtn; if (doc.activeElement !== f && f.focus) f.focus({ preventScroll: true });
  }

  function shown() {
    clear();
    phase = 'shown';
    setTransition(0, null); layer.classList.add('go');
    whole.classList.add('on');
    skipBtn.hidden = true; contBtn.hidden = false; replayBtn.hidden = !!reducedMotion;
    live.textContent = 'Picture revealed: ' + (scene.alt || scene.name || '');
    if (o.onShown) o.onShown();
    if (contBtn.focus) contBtn.focus({ preventScroll: true });
    later(proceed, HOLD_MS);
  }

  function skip() { if (phase === 'wait') { if (o.onSkipWait) o.onSkipWait(); startFlip(); } else if (phase === 'flip') shown(); }
  /** deferFlip mode: start the flip now, with tile `first` going first (the dragon's kick). */
  function begin(first) { if (phase === 'wait') startFlip(first); }
  function replay() { if (phase === 'shown' && !reducedMotion) { clear(); startFlip(); } }
  function teardown() {
    clear();
    if (ro) ro.disconnect();
    doc.removeEventListener('keydown', onKey, true);
    layer.remove(); whole.remove(); live.remove(); bar.remove();
    frame.classList.remove('revealing');
    phase = 'closed';
  }
  function proceed() { if (phase === 'closed') return; teardown(); if (o.onContinue) o.onContinue(); }
  /** Interruption (another sheet opens): end immediately but still hand control back. */
  function finishNow() { proceed(); }
  function destroy() { if (phase !== 'closed') teardown(); }

  bar.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act === 'skip') skip(); else if (b.dataset.act === 'replay') replay(); else proceed();
  });
  function onKey(e) {
    if (e.key === 'Escape' || e.key === 'Enter') {
      if (e.target && e.target.closest && e.target.closest('.reveal-bar')) { if (e.key === 'Escape') { phase === 'flip' || phase === 'wait' ? skip() : proceed(); e.preventDefault(); } return; }
      phase === 'flip' || phase === 'wait' ? skip() : proceed(); e.preventDefault(); e.stopPropagation();
    }
  }
  doc.addEventListener('keydown', onKey, true);

  if (o.deferFlip && !reducedMotion) { phase = 'wait'; skipBtn.hidden = false; replayBtn.hidden = true; contBtn.hidden = true; }
  else startFlip();
  return { skip, replay, proceed, finishNow, destroy, begin, phase: () => phase };
}
