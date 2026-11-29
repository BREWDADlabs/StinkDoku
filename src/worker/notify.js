// The one place where a Worker route tells a player's live hub that something changed
// (docs/FRIENDS_PROTOCOL.md section 1, "D1 first, then notify").
//
// A route commits its D1 change, answers, and calls `notify`. The delivery runs inside
// `ctx.waitUntil`, so the response never waits for it and never depends on whether the player is
// connected. A push can be lost; clients re-read the truth from D1 on every connect.
//
// `hubSeam.deliver` is the PlayerHub push. Tests replace it to record what the routes send.

export function hubStub(env, playerId) {
  return env.HUB.get(env.HUB.idFromName(playerId));
}

export const hubSeam = {
  async deliver(env, playerId, message) {
    // The hub answers nothing, so a route cannot learn whether the player is connected.
    await hubStub(env, playerId).push(message);
  },
};

// Calls one method of a player's hub (closeAll, dropDevice, reconnect, friendChanged). Best
// effort like a push: a failure is swallowed, and with a `ctx` the call runs after the response.
export function tellHub(env, ctx, playerId, method, ...args) {
  const work = (async () => {
    if (playerId && env.HUB) await hubStub(env, playerId)[method](...args);
  })().catch(() => {
    // Best effort by design.
  });
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
  return work;
}

// `message` is a frame object, or a function (may be async) that returns a frame or null. A function
// is used when the decision to say anything needs a database read (the privacy rule); that read then
// also happens after the response.
export function notify(env, ctx, playerId, message) {
  const work = (async () => {
    const frame = typeof message === 'function' ? await message() : message;
    if (frame && playerId) await hubSeam.deliver(env, playerId, frame);
  })().catch(() => {
    // Best effort by design.
  });
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
  return work;
}
