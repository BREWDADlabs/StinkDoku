// Shared helpers for the StinkDoku API Worker.

// CORS origins allowed to call the API.
export const ALLOWED_ORIGINS = [
  'https://stinky-dragons.randy-a03.workers.dev',     // production web (workers.dev address)
  'https://play.stinkdoku.com',                       // the game's own address
  'capacitor://localhost',                            // iOS Capacitor app
  'https://localhost',                                // Android Capacitor app
  'http://localhost:8787',                            // local `wrangler dev`
];

// CORS headers for a request. Only echoes an allowed Origin (never `*`).
export function corsHeaders(request) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  if (origin && ALLOWED_ORIGINS.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

// JSON response with CORS headers attached.
export function json(body, status = 200, request) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...(request ? corsHeaders(request) : {}),
    },
  });
}

// Error response shaped `{"error":"<code>"[,"message":"<text>"]}`.
export function jsonError(code, status = 400, request, message) {
  return json(message ? { error: code, message } : { error: code }, status, request);
}

// CORS preflight.
export function handleOptions(request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

// Current time in milliseconds. Tests may pin the clock by setting `ALLOW_TEST_CLOCK = "true"`
// and then `NOW_OVERRIDE = <ms>`. With the same switch a local server can be moved forward by an
// offset (`setTestClockOffset`, used by the dev route in dev-clock.js), so a browser test can let
// an invitation run out. The switch is set in the vitest config and by the local `wrangler dev`
// that playwright.config.ts starts for app/e2e/challenge*.spec.ts, and NEVER in wrangler.toml
// (test/worker/dev-clock.test.js checks that). Without it there is no pinned clock and no offset.
let testClockOffsetMs = 0;

export function nowMs(env) {
  if (env && env.ALLOW_TEST_CLOCK === 'true') {
    if (env.NOW_OVERRIDE != null) {
      const value = Number(env.NOW_OVERRIDE);
      if (Number.isFinite(value)) return value;
    }
    return Date.now() + testClockOffsetMs;
  }
  return Date.now();
}

// Moves the test clock. Answers the offset now in force, or null when the switch is off
// (then nothing is changed). The offset lives in this module, so it is per isolate: local
// workerd runs the Worker and its Durable Objects in one, which is the only place it is used.
export function setTestClockOffset(env, offsetMs) {
  if (!env || env.ALLOW_TEST_CLOCK !== 'true') return null;
  if (typeof offsetMs !== 'number' || !Number.isFinite(offsetMs) || Math.abs(offsetMs) > 86_400_000) return null;
  testClockOffsetMs = offsetMs;
  return testClockOffsetMs;
}

// Reads a request body up to `limit` bytes. The stream is read chunk by chunk and given up as soon as the limit is
// passed, so a huge or endless chunked body is never pulled in whole. Returns the bytes, or null when over the limit.
async function readLimited(request, limit) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

// Parse a JSON request body. Bodies over `limit` bytes are rejected with 413: by the declared Content-Length first,
// then by counting the bytes as they arrive (a chunked body has no declared length, and reading stops at the limit).
// Returns `{ body }` or `{ error }` (a ready Response).
export async function readJson(request, limit = 8192) {
  const declared = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(declared) && declared > limit) {
    return { error: jsonError('payload_too_large', 413, request) };
  }
  // Counted in bytes, not characters: a body of multi-byte text can be three or four times longer in bytes than in
  // characters, and the limit is about how much the Worker is made to hold and parse.
  const bytes = await readLimited(request, limit);
  if (bytes === null) return { error: jsonError('payload_too_large', 413, request) };
  const text = new TextDecoder().decode(bytes);
  if (!text.trim()) return { body: {} };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: jsonError('bad_json', 400, request) };
  }
}
