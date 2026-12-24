// Reconnect grace for a running match: one timer per player.
//
// A drop starts that player's own timer, kept in `state.graceBy` ({ p1, p2 }); only that player coming back clears it.
// `state.deadlines.grace` is always the earliest of them. It is the ONE key the room's alarm code of earlier versions
// understands (it arms the alarm at the smallest number in `deadlines` and consumes only its own keys), so a rollback to
// that Worker with matches running still works: the first player gone loses, as before. Rooms stored by that version hold
// a single `deadlines.grace` and no `graceBy`; they keep working until the timer fires or nobody is disconnected.

const OTHER = { p1: 'p2', p2: 'p1' };
const SLOTS = ['p1', 'p2'];
const isTime = (value) => typeof value === 'number';

// deadlines.grace follows the earliest per-player time (or goes when there is none).
function follow(state) {
  const times = Object.values(state.graceBy || {}).filter(isTime);
  if (times.length) state.deadlines.grace = Math.min(...times);
  else delete state.deadlines.grace;
  if (!times.length) delete state.graceBy;
}

const connectedOf = (state, slot) => Boolean(state.players && state.players[slot] && state.players[slot].connected);
const seated = (state, slot) => Boolean(state.players && state.players[slot]);

export function startGrace(state, slot, endsAt) {
  state.deadlines = state.deadlines || {};
  if (!state.graceBy) {
    state.graceBy = {};
    // A room saved with the single shared timer: it belongs to the player who is already disconnected.
    const earlier = SLOTS.find((s) => s !== slot && seated(state, s) && !connectedOf(state, s));
    if (isTime(state.deadlines.grace) && earlier) state.graceBy[earlier] = state.deadlines.grace;
  }
  state.graceBy[slot] = endsAt;
  follow(state);
  return endsAt;
}

// The player is back: clear their timer (and, in a room saved with the shared timer, that timer once nobody is left disconnected).
export function clearGrace(state, slot) {
  if (!state.deadlines) return;
  if (state.graceBy) {
    delete state.graceBy[slot];
    follow(state);
    return;
  }
  const other = state.players && state.players[OTHER[slot]];
  if (!(other && other.connected === false)) delete state.deadlines.grace;
}

// What the alarm does when a grace timer has run out: null when none has, else { over, winner }. A player is gone when
// THEIR timer ran out and they are still disconnected (a shared legacy timer counts for every disconnected player).
// One gone: the other wins, even if the other is disconnected too but still inside their own grace. Both gone: a draw.
// Nobody gone: the stale timers are dropped and the match goes on.
export function graceVerdict(state, now) {
  const deadlines = state.deadlines || {};
  let due;
  if (state.graceBy) due = SLOTS.filter((slot) => isTime(state.graceBy[slot]) && now >= state.graceBy[slot]);
  else due = isTime(deadlines.grace) && now >= deadlines.grace ? SLOTS.filter((slot) => seated(state, slot)) : [];
  if (due.length === 0) return null;
  if (state.graceBy) {
    for (const slot of due) delete state.graceBy[slot];
    follow(state);
  } else delete deadlines.grace;
  const gone = due.filter((slot) => seated(state, slot) && !connectedOf(state, slot));
  if (gone.length === 0) return { over: false, winner: null };
  return { over: true, winner: gone.length === 2 ? null : OTHER[gone[0]] };
}
