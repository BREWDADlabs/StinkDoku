// Dragon sprite-sheet animations (assets/art/animations/v1, built to public/art/anim/ by tools/build-animations.py).
//
// One sprite sheet per clip. The real timing is `seq` (frame + hold in ms, holds and repeats included), not the
// frame list in order. Frames are 1:1 squares; the anchor (feet baseline) sits at the bottom of the cell, so every
// slot swaps for every other. Board dragons are stateless <span class="anim"> elements stepped by one shared ticker,
// so render() can rebuild the whole grid at any time without restarting a loop.
//
// Moments: idle (loop) · placed (once, then idle) · sleep (loop, board idle or paused) · stink-puff + cloud layer
// (once, wrong move; gas from under the tail, never from the mouth). Reduced motion: a still idle frame, no hops, no puff.

export const ANIM_BASE = 'art/anim/';
export const SLEEP_AFTER_MS = 120000;   // 2 minutes without board play (30 s was a normal thinking pause)
export const CLOUD_SCALE = 1.35;
const CORE = ['idle', 'placed', 'sleep', 'stink-puff', 'stink-puff-cloud'];
const WIN = ['cheer', 'sit-down', 'fly-in', 'kick-impact-fx'];
export const WIN_SLOT = 2;            // palette slot 0-based = dragon 03, the green main character
export const WIN_SCALE = 1.7;          // win dragon height in board cells (its toe lands at mid-tile)

export const slotKey = (slot) => String((slot | 0) + 1).padStart(2, '0');

/** Frame index to show `t` ms into a clip, or null once a non-looping clip has finished. */
export function frameAt(clip, t) {
  const seq = clip.seq;
  if (!seq || !seq.length) return null;
  const total = clip.ms || seq.reduce((a, s) => a + s[1], 0);
  if (clip.loop) t = ((t % total) + total) % total;
  else if (t >= total) return null;
  else if (t < 0) t = 0;
  let acc = 0;
  for (const [f, ms] of seq) { acc += ms; if (t < acc) return f; }
  return seq[seq.length - 1][0];
}

/** Zero-based index of the first sequence step that shows frame `f` (for markers such as the kick impact). */
export function stepOfFrame(clip, f) {
  let acc = 0;
  for (const [fr, ms] of clip.seq) { if (fr === f) return acc; acc += ms; }
  return -1;
}

/** Win-sequence timeline (ms from the start): cheer, then fly in, land one cell right of the target, kick. */
export function winTimeline(cheer, fly) {
  const flyStart = cheer.ms;
  const land = stepOfFrame(fly, 10);          // first landing frame: horizontal travel ends here
  const impact = stepOfFrame(fly, fly.impactFrame);
  return { flyStart, land, impact: flyStart + impact, flyEnd: flyStart + fly.ms, travel: land < 0 ? fly.ms : land };
}

/** Where the win dragon's box sits (top-left, px) given its size S, the target tile rect and the frame-relative start. */
export function winPlacement(S, impactPoint, cell, tile) {
  const fx = (impactPoint[0] / cell) * S, fy = (impactPoint[1] / cell) * S;
  return { left: tile.right - fx, top: tile.top + tile.height / 2 - fy, impactX: tile.right, impactY: tile.top + tile.height / 2 };
}

/**
 * Where green cheers and which tile it kicks, chosen so the big win dragon does not stand on a board dragon.
 * The cheer covers two rows of the first two columns; the landing covers two rows of the two columns right of the target.
 * @param {number} n board size
 * @param {number[]} dragons cell indexes that hold a dragon
 * @returns {{cheerRow:number, target:number}} cheerRow is the row green stands on; target is the kicked cell
 */
export function pickWinSpots(n, dragons = [], random = Math.random) {
  const has = new Set(dragons);
  const at = (r, c) => (r >= 0 && c >= 0 && r < n && c < n && has.has(r * n + c) ? 1 : 0);
  let cheerRow = n - 1, best = Infinity;
  for (let r = n - 1; r >= 1; r--) {            // ties keep the lowest row, as before
    const cost = 2 * (at(r, 0) + at(r - 1, 0)) + at(r, 1) + at(r - 1, 1);
    if (cost < best) { best = cost; cheerRow = r; }
  }
  const maxCol = Math.max(0, n - 3);            // leaves two columns to the right for the landing
  let pool = [], low = Infinity;
  for (let r = Math.min(1, n - 1); r < n; r++) for (let c = 0; c <= maxCol; c++) {
    if (at(r, c)) continue;                     // never kick a tile a dragon sits on
    const cost = at(r, c + 1) + at(r - 1, c + 1) + at(r, c + 2) + at(r - 1, c + 2);
    if (cost < low) { low = cost; pool = []; }
    if (cost === low) pool.push(r * n + c);
  }
  if (!pool.length) pool = [Math.min(1, n - 1) * n];
  return { cheerRow, target: pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] };
}

/** background-size / background-position for frame `f` of a clip's sheet. */
export function framePos(clip, f) {
  const col = f % clip.cols, row = Math.floor(f / clip.cols);
  const x = clip.cols > 1 ? (col / (clip.cols - 1)) * 100 : 0;
  const y = clip.rows > 1 ? (row / (clip.rows - 1)) * 100 : 0;
  return { size: `${clip.cols * 100}% ${clip.rows * 100}%`, pos: `${x}% ${y}%` };
}

// The Image objects are kept so the browser does not throw the decoded sheet away: a sheet that had to be decoded again
// on its first use left the dragon blank for a frame or two (seen on the first placed hop and at the start of the win).
const kept = [];
const decode = (src) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => { kept.push(img); (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => resolve(true)); };
  img.onerror = () => resolve(false);
  img.src = src;
});

/**
 * @param o { fetchImpl, doc, base, reducedMotion(), isSleepy(), now() }
 */
export function createAnimator(o = {}) {
  const base = o.base || ANIM_BASE;
  const now = o.now || (() => performance.now());
  const reduced = o.reducedMotion || (() => false);
  const isSleepy = o.isSleepy || (() => false);
  let data = null;
  const ready = new Set();           // "slot/clip" whose sheet has decoded
  const loading = new Map();
  const placedAt = new Map();        // tile index -> start time
  let lastAct = now();
  let raf = 0;
  let root = null, scope = null;
  let overlays = [];

  const clipOf = (slot, name) => data && data.slots[slotKey(slot)] && data.slots[slotKey(slot)].clips[name];
  const url = (clip) => base + clip.img;

  function want(slot, name) {
    const clip = clipOf(slot, name), key = slotKey(slot) + '/' + name;
    if (!clip || ready.has(key)) return Promise.resolve(!!clip);
    if (!loading.has(key)) loading.set(key, decode(url(clip)).then((ok) => { if (ok) ready.add(key); loading.delete(key); return ok; }));
    return loading.get(key);
  }
  const has = (slot, name) => ready.has(slotKey(slot) + '/' + name);

  async function load() {
    try {
      const res = await (o.fetchImpl || fetch)(base + 'anim.json');
      if (!res.ok) return false;
      data = await res.json();
    } catch (e) { return false; }
    // Idle first (the board needs it), then the rest of the core set in the background.
    await Promise.all(Object.keys(data.slots).map((k) => want(parseInt(k, 10) - 1, 'idle')));
    setTimeout(() => {
      for (const k of Object.keys(data.slots)) for (const c of CORE) if (c !== 'idle') want(parseInt(k, 10) - 1, c);
      for (const c of WIN) want(WIN_SLOT, c);
    }, 800);
    return true;
  }

  /** True when this palette slot has a ready idle sheet, so the board can use a sprite instead of the still. */
  const canAnimate = (slot) => has(slot, 'idle');

  function paint(el, slot, name, f) {
    const clip = clipOf(slot, name);
    if (!clip) return;
    const { size, pos } = framePos(clip, f);
    if (el.dataset.clip !== name) {
      el.dataset.clip = name;
      el.style.backgroundImage = `url("${url(clip)}")`;
      el.style.backgroundSize = size;
    }
    if (el.dataset.f !== String(f)) { el.dataset.f = String(f); el.style.backgroundPosition = pos; }
  }

  const offsetOf = (index) => Math.floor(((index * 2654435761) >>> 0) % 3280);
  /** Which clip and frame a board dragon shows right now. Same maths for a fresh element and for the ticker. */
  function stateOf(slot, idx, off, t) {
    const sleepy = isSleepy() || t - lastAct > SLEEP_AFTER_MS;
    let name = sleepy && has(slot, 'sleep') ? 'sleep' : 'idle', f = null;
    const start = placedAt.get(idx);
    if (start != null && has(slot, 'placed')) {
      const pf = frameAt(clipOf(slot, 'placed'), t - start);
      if (pf != null) { name = 'placed'; f = pf; } else placedAt.delete(idx);
    }
    if (f == null) f = frameAt(clipOf(slot, name), t + off);
    return { name, f };
  }

  /**
   * HTML for a placed board dragon. render() rebuilds the grid on every tap, so a new element must start on the frame
   * the old one was showing; starting on frame 0 made every dragon twitch whenever any square was marked.
   */
  function dragonHtml(slot, index) {
    const off = offsetOf(index);
    if (!reduced()) wake(); // a sprite is about to exist: make sure the ticker is running
    const st = reduced() ? { name: 'idle', f: 0 } : stateOf(slot, index, off, now());
    const clip = clipOf(slot, st.name);
    const { size, pos } = framePos(clip, st.f);
    return `<span class="anim" data-slot="${slot | 0}" data-off="${off}" data-clip="${st.name}" data-f="${st.f}" aria-hidden="true" style="background-image:url('${url(clip)}');background-size:${size};background-position:${pos}"></span>`;
  }

  function tick() {
    raf = 0;
    if (!root || !root.isConnected && !overlays.length) { return; }
    const t = now();
    const idleNow = reduced() || !!(o.doc && o.doc.hidden);
    // The whole board frame, so the tile copies inside the win reveal keep moving too (they carry data-i).
    const sprites = idleNow ? [] : [...scope.querySelectorAll('.anim')];
    if (!idleNow) {
      for (const el of sprites) {
        const slot = +el.dataset.slot, tile = el.closest('.tile'), idx = tile ? +(tile.dataset.index ?? tile.dataset.i ?? -1) : -1;
        const st = stateOf(slot, idx, +el.dataset.off || 0, t);
        if (st.f != null) paint(el, slot, st.name, st.f);
      }
      overlays = overlays.filter((ov) => ov.step(t));
    }
    // Nothing to move (reduced motion, tab hidden, no sprites and no effects): stop asking for frames.
    // wake() starts the loop again when a sprite is rendered, a dragon is placed, an effect starts, or the tab is shown.
    if (idleNow || (!sprites.length && !overlays.length)) return;
    raf = requestAnimationFrame(tick);
  }
  const wake = () => { if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick); };
  if (o.doc && o.doc.addEventListener) o.doc.addEventListener('visibilitychange', () => { if (!o.doc.hidden) wake(); });

  return {
    load, has, want, canAnimate, dragonHtml, wake,
    attach(boardEl) { root = boardEl; scope = boardEl.closest('.board-frame') || boardEl; wake(); },
    /** Any play on the board keeps the dragons awake. */
    poke() { lastAct = now(); },
    /** The dragon at tile `index` was just placed: hop once, then back to idle. */
    markPlaced(index) { if (!reduced()) { placedAt.set(index, now()); wake(); } },
    clearPlaced() { placedAt.clear(); },
    /**
     * Wrong move: a small hop and a green-cream puff from under the tail, drawn over the tile in `frame` so the cloud
     * can spill past the cell. The cloud-only sheet is drawn again, bigger, above the dragon.
     * Returns false when there is nothing to play (not loaded, reduced motion).
     */
    puff(frame, tile, slot) {
      if (reduced() || !frame || !tile) return false;
      const clip = clipOf(slot, 'stink-puff'), cloud = clipOf(slot, 'stink-puff-cloud');
      if (!clip || !has(slot, 'stink-puff')) return false;
      const doc = frame.ownerDocument, fr = frame.getBoundingClientRect(), tr = tile.getBoundingClientRect();
      const size = Math.min(tr.width, 96);
      const box = doc.createElement('div');
      box.className = 'puff-fx';
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = `left:${tr.left - fr.left + (tr.width - size) / 2}px;top:${tr.top - fr.top + (tr.height - size) / 2}px;width:${size}px;height:${size}px`;
      const body = doc.createElement('span'); body.className = 'anim-layer';
      body.style.backgroundImage = `url("${url(clip)}")`;
      box.appendChild(body);
      let cl = null;
      if (cloud && has(slot, 'stink-puff-cloud')) {
        cl = doc.createElement('span'); cl.className = 'anim-layer cloud';
        cl.style.backgroundImage = `url("${url(cloud)}")`;
        const ox = (cloud.cloudOrigin || clip.cloudOrigin || [160 * clip.cell / 512, 452 * clip.cell / 512]);
        cl.style.transformOrigin = `${(ox[0] / clip.cell) * 100}% ${(ox[1] / clip.cell) * 100}%`;
        cl.style.transform = `scale(${CLOUD_SCALE})`;
        box.appendChild(cl);
      }
      frame.appendChild(box);
      const t0 = now();
      const apply = (el, c, f) => { const p = framePos(c, f); el.style.backgroundSize = p.size; el.style.backgroundPosition = p.pos; };
      const ov = { step(t) {
        const f = frameAt(clip, t - t0);
        if (f == null) { box.remove(); return false; }
        apply(body, clip, f); if (cl) apply(cl, cloud, f);
        return true;
      } };
      ov.step(t0);
      overlays.push(ov);
      wake();
      return true;
    },
    /** True when every win clip has decoded (cheer, fly-in, sit-down, kick fx) and motion is allowed. */
    canWin() { return !reduced() && WIN.every((c) => has(WIN_SLOT, c)); },
    /**
     * Green's win: cheer on the board's own green dragon square (bottom-left if none), fly in, land one cell right of a random target tile and mule-kick it.
     * `onImpact(targetIndex)` fires at the kick (start the tile flip there); the dragon then sits and idles until `cancel()`.
     * @returns {{target:number, cancel():void}}
     */
    winSequence({ frame, board, n, onImpact, dragons = [], regions = [], random = Math.random }) {
      const origin = dragons.find((k) => (((Math.trunc(regions[k]) || 0) % 10) + 10) % 10 === WIN_SLOT) ?? -1;
      const doc = frame.ownerDocument;
      const cheer = clipOf(WIN_SLOT, 'cheer'), fly = clipOf(WIN_SLOT, 'fly-in'), sit = clipOf(WIN_SLOT, 'sit-down'), fx = clipOf(WIN_SLOT, 'kick-impact-fx');
      const tl = winTimeline(cheer, fly);
      const tiles = [...board.querySelectorAll('.tile')];
      const spots = pickWinSpots(n, dragons, random), target = spots.target;
      const fr = frame.getBoundingClientRect(), tr = tiles[target].getBoundingClientRect();
      const tile = { right: tr.right - fr.left, top: tr.top - fr.top, height: tr.height };
      const S = tr.height * WIN_SCALE;
      const end = winPlacement(S, fly.impactPoint, fly.cell, tile);
      // Cheer stands in the first column, on the floor of the row pickWinSpots chose (the emptiest two rows there).
      // When the board's own green dragon is known (`origin`), the win dragon starts on its square and that board dragon
      // is hidden, so it looks like the same dragon flying away; otherwise it keeps the bottom-left spot.
      const home = origin >= 0 && tiles[origin] ? tiles[origin] : null;
      const cr = (home || tiles[spots.cheerRow * n]).getBoundingClientRect();
      // The picture reveal has already cloned the board tiles as the front faces of its cards; hide the clone's dragon too.
      const gone = home ? [home, ...frame.querySelectorAll(`.rv-front > .tile[data-i="${origin}"]`)] : [];
      for (const g of gone) g.classList.add('win-gone');
      const start = { left: cr.left - fr.left + cr.width * 0.5 - S * 0.42 - S * 0.7, top: cr.bottom - fr.top - S * 1.02 };
      const box = doc.createElement('div'); box.className = 'win-fx'; box.setAttribute('aria-hidden', 'true');
      const dr = doc.createElement('span'); dr.className = 'anim-layer'; dr.style.width = dr.style.height = S + 'px';
      const kick = doc.createElement('span'); kick.className = 'anim-layer'; const KS = S * (fx.cell / fly.cell) * 2; kick.style.width = kick.style.height = KS + 'px'; kick.style.display = 'none';
      box.append(dr, kick); frame.appendChild(box);
      const t0 = now();
      let fired = false, done = false, sitAt = null;
      const place = (x, y) => { dr.style.transform = `translate(${x}px,${y}px)`; };
      const ease = (u) => 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), 3);
      const draw = (c, name, f) => { const p = framePos(c, f); if (dr.dataset.clip !== name) { dr.dataset.clip = name; dr.style.backgroundImage = `url("${url(c)}")`; } dr.style.backgroundSize = p.size; dr.style.backgroundPosition = p.pos; };
      const ov = { step(t) {
        if (done) { box.remove(); for (const g of gone) g.classList.remove('win-gone'); return false; }
        const e = t - t0;
        if (e < tl.flyStart) { draw(cheer, 'cheer', frameAt(cheer, e)); place(start.left + S * 0.7, start.top); return true; }
        const fe = e - tl.flyStart;
        const ff = frameAt(fly, fe);
        if (ff != null) {
          draw(fly, 'fly-in', ff);
          const u = ease(fe / tl.travel);
          place(start.left + S * 0.7 + (end.left - (start.left + S * 0.7)) * u, (start.top - S * 0.45 * (1 - u)) + (end.top - start.top) * u - 0 );
          if (!fired && e >= tl.impact) {
            fired = true;
            kick.style.display = 'block'; kick.style.backgroundImage = `url("${url(fx)}")`; kick.dataset.t = String(t);
            kick.style.left = (end.impactX - KS / 2) + 'px'; kick.style.top = (end.impactY - KS / 2) + 'px';
            if (onImpact) onImpact(target);
          }
        } else {
          if (sitAt == null) sitAt = t;
          const sf = frameAt(sit, t - sitAt);
          draw(sit, 'sit-down', sf != null ? sf : sit.seq[sit.seq.length - 1][0]);
          place(end.left, end.top);
        }
        if (fired && kick.style.display !== 'none') {
          const kf = frameAt(fx, t - (+kick.dataset.t));
          if (kf == null) kick.style.display = 'none'; else { const p = framePos(fx, kf); kick.style.backgroundSize = p.size; kick.style.backgroundPosition = p.pos; }
        }
        return true;
      } };
      overlays.push(ov); ov.step(t0); wake();
      return { target, cancel() { done = true; if (!fired && onImpact) { fired = true; } box.remove(); for (const g of gone) g.classList.remove('win-gone'); } };
    },
    stop() { if (raf) cancelAnimationFrame(raf); raf = 0; overlays.forEach((ov) => ov.step(Infinity)); overlays = []; },
    // test hooks
    _state: () => ({ ready: [...ready], placed: [...placedAt.keys()], overlays: overlays.length, ticking: !!raf }),
  };
}
