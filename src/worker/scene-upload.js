// Password-protected win-scene uploads. New pictures live in R2 and are served
// from /scenes/ next to the shipped files in app/static/scenes. The shipped library
// is never replaced or deleted. Uploaded pictures can be deleted again.
//
// Sign-in: the password gives a session cookie signed with SCENE_SESSION_SECRET (a separate secret, never the
// password). The server caps a session at SESSION_MS and refuses a cookie that claims a later expiry. Password
// tries and every request that carries a session cookie are rate limited per client address.
import { unzipSync } from 'fflate';
import { MAX_BYTES, MAX_SCENES, parseManifest, validScene } from '../shared/scenes.js';
import { publicAllow } from './public-limits.js';
import { captionImages } from './scene-caption.js';
import { nowMs } from './util.js';
import { allow, clientKey } from './ratelimit.js';

export const UPLOAD_PATH = '/scene-upload';
export const INDEX_KEY = 'uploaded-index.json';
export const COOKIE = 'stinky_scene_upload';
// The longest a session lasts. A cookie whose expiry is further away than this is refused.
export const SESSION_MS = 12 * 60 * 60 * 1000;
const SESSION_VERSION = 'v2';
export const MAX_ZIP_BYTES = 32 * 1024 * 1024;
export const MAX_FILES_PER_UPLOAD = 40;
const DELETE_PREFIX = '/api/v1/scenes/upload/';

const FILE_RE = /^[a-z0-9]+(-[a-z0-9]+)*\.(webp|png|jpg|jpeg)$/;
const encoder = new TextEncoder();

const SCENE_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff',
};

// The page stays closed until both secrets are set, and while the session secret is the password itself.
export function uploadConfigured(env) {
  if (!env) return false;
  const password = env.SCENE_UPLOAD_PASSWORD;
  const secret = env.SCENE_SESSION_SECRET;
  if (typeof password !== 'string' || !password) return false;
  if (typeof secret !== 'string' || !secret) return false;
  return secret !== password;
}

export function isJunkZipPath(name) {
  const norm = String(name || '').replace(/\\/g, '/');
  if (!norm || norm.endsWith('/')) return true;
  if (norm.startsWith('/') || norm.split('/').includes('..')) return true;
  return norm.split('/').some(part => !part || part === '__MACOSX' || part === '.DS_Store' || part.startsWith('.'));
}

/** Title from a file name: "moonlit-bike.webp" -> "Moonlit bike". */
export function titleFromFilename(filename) {
  const base = String(filename || '').split(/[/\\]/).pop().replace(/\.[^.]+$/, '');
  const words = base.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  words[0] = words[0].charAt(0).toUpperCase() + words[0].slice(1);
  return words.join(' ').slice(0, 80);
}

/** A short description from the picture's measured size and its file name. */
export function describeScene(title, w, h) {
  const name = title || 'an uploaded picture';
  return `A StinkDoku win scene called ${name}. The picture is ${w} by ${h} pixels.`.slice(0, 300);
}

export function sceneFileFromName(filename) {
  const base = String(filename || '').split(/[/\\]/).pop();
  const match = /^(.+)\.(webp|png|jpe?g)$/i.exec(base || '');
  if (!match) return null;
  const id = match[1].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return null;
  const ext = match[2].toLowerCase() === 'jpg' ? 'jpg' : match[2].toLowerCase();
  const file = `${id}.${ext}`;
  if (!FILE_RE.test(file)) return null;
  return { id, file };
}

export function imageInfo(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (u.length >= 24 && u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47) {
    return { type: 'png', w: u32(u, 16), h: u32(u, 20) };
  }
  if (u.length >= 4 && u[0] === 0xff && u[1] === 0xd8) {
    const size = jpegSize(u);
    if (size) return { type: 'jpeg', ...size };
  }
  if (u.length >= 30 && ascii(u, 0, 4) === 'RIFF' && ascii(u, 8, 4) === 'WEBP') {
    const size = webpSize(u);
    if (size) return { type: 'webp', ...size };
  }
  return null;
}

function contentTypeFor(file, type) {
  if (file.endsWith('.png') || type === 'png') return 'image/png';
  if (file.endsWith('.webp') || type === 'webp') return 'image/webp';
  return 'image/jpeg';
}

function typeMatches(file, type) {
  if (file.endsWith('.png')) return type === 'png';
  if (file.endsWith('.webp')) return type === 'webp';
  return type === 'jpeg';
}

export function unzipImages(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const skipped = [];
  let kept = 0;
  let budget = MAX_FILES_PER_UPLOAD * MAX_BYTES;
  let files;
  try {
    files = unzipSync(data, {
      filter(file) {
        if (isJunkZipPath(file.name)) return false;
        if (file.compression !== 0 && file.compression !== 8) {
          skipped.push({ name: file.name, error: 'unsupported' });
          return false;
        }
        if (!sceneFileFromName(file.name)) {
          skipped.push({ name: file.name, error: 'not_an_image' });
          return false;
        }
        if (file.originalSize <= 0 || file.originalSize > MAX_BYTES || file.originalSize > budget || kept >= MAX_FILES_PER_UPLOAD) {
          skipped.push({ name: file.name, error: file.originalSize > MAX_BYTES ? 'too_big' : 'too_many' });
          return false;
        }
        kept += 1;
        budget -= file.originalSize;
        return true;
      },
    });
  } catch {
    return { error: 'bad_zip', files: [], skipped };
  }
  const out = [];
  for (const [name, body] of Object.entries(files)) {
    if (!body) continue;
    out.push({ name: name.split(/[/\\]/).pop(), bytes: body });
  }
  return { files: out, skipped };
}

export async function passwordMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !expected || !given) return false;
  const a = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(given)));
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(expected)));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function signSession(secret, exp) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const payload = `${SESSION_VERSION}.${exp}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
  return `${payload}.${b64url(sig)}`;
}

export async function sessionValid(secret, token, now) {
  if (!secret || !token) return false;
  const parts = String(token).split('.');
  if (parts.length !== 3 || parts[0] !== SESSION_VERSION) return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < now || exp > now + SESSION_MS) return false;
  const expected = await signSession(secret, exp);
  const provided = String(token);
  if (provided.length !== expected.length) return false;
  // Every character is compared, so the time taken does not reveal where a forged signature goes wrong.
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

function readCookie(request) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) !== COOKIE) continue;
    try {
      return decodeURIComponent(trimmed.slice(eq + 1));
    } catch {
      return ''; // a broken % escape is no session
    }
  }
  return '';
}

function cookieHeader(token, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}`;
}

// Password guesses are limited per client IP (5 a minute, the registration limiter), so the
// upload password cannot be found by trying a list. Requests with no client IP share one key.
async function guessAllowed(request, env) {
  return allow(env.RL_REGISTER, `scene:${clientKey(request)}`);
}

// Every request that carries a session cookie is limited per client IP (30 a minute, the RL_DEVICE limit), so
// cookies cannot be tried one after another either. Requests with no client IP share one key.
async function sessionAllowed(request, env) {
  return allow(env.RL_DEVICE, `scene-session:${clientKey(request)}`);
}

/** 'ok', 'denied', or 'limited' (too many tries from this address). */
async function authorized(request, env) {
  if (!uploadConfigured(env)) return 'denied';
  const header = request.headers.get('X-Scene-Password') || '';
  if (header) {
    if (!(await guessAllowed(request, env))) return 'limited';
    if (await passwordMatches(header, env.SCENE_UPLOAD_PASSWORD)) return 'ok';
  }
  const cookie = readCookie(request);
  if (!cookie) return 'denied';
  if (!(await sessionAllowed(request, env))) return 'limited';
  return (await sessionValid(env.SCENE_SESSION_SECRET, cookie, nowMs(env))) ? 'ok' : 'denied';
}

const TOO_MANY = 'Too many tries. Wait a minute, then try again.';

export async function handleSceneRequest(request, env) {
  const url = new URL(request.url);
  if (url.pathname === UPLOAD_PATH || url.pathname === '/api/v1/scenes/upload') {
    return handleUpload(request, env);
  }
  if (url.pathname.startsWith(DELETE_PREFIX)) return handleDelete(request, env, url.pathname.slice(DELETE_PREFIX.length));
  if (url.pathname.startsWith('/scenes/')) return handleSceneAsset(request, env);
  return null;
}

// A body that is not the form its Content-Type says makes formData() throw: answer 400 instead.
async function readForm(request) {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

async function handleUpload(request, env) {
  if (!uploadConfigured(env)) return page(request, { error: 'Scene upload is not turned on yet.' }, 503);
  if (!env.SCENES) return page(request, { error: 'Scene storage is not connected yet.' }, 503);
  const type = request.headers.get('Content-Type') || '';
  if (request.method === 'POST' && type.includes('application/x-www-form-urlencoded')) {
    if (!(await guessAllowed(request, env))) return page(request, { error: TOO_MANY }, 429);
    const form = await readForm(request);
    if (!form) return page(request, { error: 'That form could not be read.' }, 400);
    const password = String(form.get('password') || '');
    if (!(await passwordMatches(password, env.SCENE_UPLOAD_PASSWORD))) {
      return page(request, { error: 'That password did not match.' }, 401);
    }
    const token = await signSession(env.SCENE_SESSION_SECRET, nowMs(env) + SESSION_MS);
    return page(request, { authed: true }, 200, token);
  }
  if (request.method === 'POST' && !type.includes('application/x-www-form-urlencoded')) {
    const auth = await authorized(request, env);
    if (auth === 'limited') return page(request, { error: TOO_MANY }, 429);
    if (auth !== 'ok') return page(request, { error: 'Enter the password before uploading.' }, 401);
    if (!type.includes('multipart/form-data')) return page(request, { error: 'Use the upload form.' }, 415);
    const declared = Number(request.headers.get('Content-Length') || '0');
    if (Number.isFinite(declared) && declared > MAX_ZIP_BYTES + 1024 * 1024) {
      return page(request, { authed: true, error: 'That upload is too large.' }, 413);
    }
    const form = await readForm(request);
    if (!form) return page(request, { authed: true, error: 'That upload could not be read.' }, 400);
    const incoming = [...form.getAll('files'), ...form.getAll('file')].filter(item => item && typeof item.arrayBuffer === 'function');
    const result = await storeUploads(request, env, incoming);
    return page(request, { authed: true, result }, result.saved.length ? 200 : 400);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return page(request, { error: 'Use the upload form.' }, 405);
  const auth = await authorized(request, env);
  if (auth === 'limited') return page(request, { error: TOO_MANY }, 429);
  return page(request, { authed: auth === 'ok' }, 200);
}

// DELETE /api/v1/scenes/upload/<id>: removes an uploaded picture from R2 and from the uploaded list. A scene that
// ships with the game is refused; it is never deleted.
async function handleDelete(request, env, rawId) {
  const reply = (status, body) => new Response(JSON.stringify({ ok: status < 400, error: null, ...body }), {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/json; charset=utf-8' },
  });
  if (!uploadConfigured(env)) return reply(503, { error: 'Scene upload is not turned on yet.' });
  if (!env.SCENES) return reply(503, { error: 'Scene storage is not connected yet.' });
  if (request.method !== 'DELETE') return reply(405, { error: 'Use DELETE.' });
  const auth = await authorized(request, env);
  if (auth === 'limited') return reply(429, { error: TOO_MANY });
  if (auth !== 'ok') return reply(401, { error: 'Enter the password before deleting.' });
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(rawId)) return reply(400, { error: 'That is not an uploaded scene.' });
  const shipped = await shippedScenes(env, request);
  if (shipped.some(scene => scene.id === rawId)) {
    return reply(400, { error: 'That scene ships with the game and cannot be deleted.' });
  }
  const index = await readIndex(env.SCENES);
  const scene = index.find(item => item.id === rawId);
  if (!scene) return reply(404, { error: 'No uploaded scene has that id.' });
  await env.SCENES.delete(scene.file);
  const rest = index.filter(item => item.id !== rawId);
  await env.SCENES.put(INDEX_KEY, JSON.stringify({ schema: 1, scenes: rest }), {
    httpMetadata: { contentType: 'application/json' },
  });
  return reply(200, { deleted: { id: scene.id, file: scene.file } });
}

// The uploaded picture files, read from the list at most once a minute per isolate, and only when an address is over its
// scene limit: the refusal of a made-up name then costs no bucket read at all.
const UPLOADED_CACHE_MS = 60_000;
let uploadedCache = { at: 0, files: new Set() };
export function resetUploadedCache() {
  uploadedCache = { at: 0, files: new Set() };
}

async function isUploadedFile(bucket, name) {
  try {
    const now = Date.now();
    if (now - uploadedCache.at > UPLOADED_CACHE_MS) {
      uploadedCache = { at: now, files: new Set((await readIndex(bucket)).map((scene) => scene.file)) };
    }
    return uploadedCache.files.has(name);
  } catch {
    return false;
  }
}

async function handleSceneAsset(request, env) {
  const url = new URL(request.url);
  let name;
  try {
    name = decodeURIComponent(url.pathname.slice('/scenes/'.length));
  } catch {
    return new Response('Not found', { status: 404 }); // a path with a broken % escape
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  if (name === 'manifest.json') return mergedManifest(env, await shippedScenes(env, request));
  if (!FILE_RE.test(name)) return env.ASSETS.fetch(request);
  // A shipped picture is an asset: ask for it first (no need to read and parse the picture list for a plain image).
  const asset = await env.ASSETS.fetch(request);
  if (asset.status !== 404) return asset;
  if (env.SCENES) {
    // Lookups that reach the bucket are counted per client address (600 per 10 s). Over the limit, a picture that is
    // in the uploaded list is still served: only names that are not a real picture get the 429.
    if (!(await publicAllow(env, 'scene-miss', request)) && !(await isUploadedFile(env.SCENES, name))) {
      return new Response('Too many requests', { status: 429, headers: { 'Retry-After': '10', 'Cache-Control': 'no-store' } });
    }
    const obj = await env.SCENES.get(name);
    if (obj) {
      const headers = {
        ...SCENE_CORS,
        'Content-Type': obj.httpMetadata?.contentType || contentTypeFor(name),
        'Cache-Control': 'public, max-age=3600',
      };
      return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers });
    }
  }
  return env.ASSETS.fetch(request);
}

async function mergedManifest(env, shipped) {
  const uploaded = env.SCENES ? await readIndex(env.SCENES) : [];
  const ids = new Set(shipped.map(scene => scene.id));
  const extra = uploaded.filter(scene => !ids.has(scene.id) && validScene(scene));
  const scenes = [...shipped, ...extra].slice(0, MAX_SCENES);
  return new Response(JSON.stringify({ schema: 1, scenes }), {
    status: 200,
    headers: {
      ...SCENE_CORS,
      'Content-Type': 'application/json; charset=utf-8',
      // Five minutes: a launch no longer re-reads the list from R2 on every request, and a new upload shows within minutes.
      'Cache-Control': 'public, max-age=300',
    },
  });
}

async function shippedScenes(env, request) {
  try {
    const origin = new URL(request.url).origin;
    const res = await env.ASSETS.fetch(new Request(`${origin}/scenes/manifest.json`));
    if (!res.ok) return [];
    return parseManifest(await res.json());
  } catch {
    return [];
  }
}

async function readIndex(bucket) {
  const obj = await bucket.get(INDEX_KEY);
  if (!obj) return [];
  try {
    return parseManifest(await obj.json()).filter(validScene);
  } catch {
    return [];
  }
}

async function storeUploads(request, env, incoming) {
  const shipped = await shippedScenes(env, request);
  const shippedIds = new Set(shipped.map(scene => scene.id));
  let index = await readIndex(env.SCENES);
  const saved = [];
  const skipped = [];
  if (!incoming.length) return { saved, skipped: [{ name: '', error: 'Choose at least one image or a zip file.' }] };

  const prepared = [];
  for (const item of incoming) {
    const name = item.name || 'upload';
    if (item.size > MAX_ZIP_BYTES) {
      skipped.push({ name, error: 'That file is too large.' });
      continue;
    }
    const bytes = new Uint8Array(await item.arrayBuffer());
    if (/\.zip$/i.test(name) || isZip(bytes)) {
      if (bytes.length > MAX_ZIP_BYTES) {
        skipped.push({ name, error: 'That zip is too large.' });
        continue;
      }
      const unzipped = unzipImages(bytes);
      if (unzipped.error) {
        skipped.push({ name, error: 'That zip could not be opened.' });
        continue;
      }
      for (const entry of unzipped.skipped) skipped.push({ name: entry.name, error: skipText(entry.error) });
      for (const entry of unzipped.files) prepared.push(entry);
    } else {
      prepared.push({ name, bytes });
    }
  }

  const accepted = [];
  for (const entry of prepared.slice(0, MAX_FILES_PER_UPLOAD)) {
    const named = sceneFileFromName(entry.name);
    if (!named) {
      skipped.push({ name: entry.name, error: 'Use a webp, png, or jpeg file name like picnic-rock.webp.' });
      continue;
    }
    if (entry.bytes.length === 0 || entry.bytes.length > MAX_BYTES) {
      skipped.push({ name: entry.name, error: 'Each picture must be 1.5 MB or smaller.' });
      continue;
    }
    if (shippedIds.has(named.id)) {
      skipped.push({ name: entry.name, error: 'That scene already ships with the game and was left as it is.' });
      continue;
    }
    const info = imageInfo(entry.bytes);
    if (!info || !typeMatches(named.file, info.type) || info.w < 64 || info.h < 64 || info.w > 4096 || info.h > 4096) {
      skipped.push({ name: entry.name, error: 'That file is not a usable picture (at least 64 by 64 pixels).' });
      continue;
    }
    const exists = index.some(scene => scene.id === named.id) || accepted.some(item => item.named.id === named.id);
    if (!exists && shipped.length + index.length + accepted.length >= MAX_SCENES) {
      skipped.push({ name: entry.name, error: 'The scene library is full.' });
      continue;
    }
    const fallbackTitle = titleFromFilename(named.file);
    accepted.push({
      named,
      info,
      bytes: entry.bytes,
      mime: contentTypeFor(named.file, info.type),
      fallbackTitle,
      fallbackAlt: describeScene(fallbackTitle, info.w, info.h),
    });
  }
  const captions = await captionImages(env, accepted);
  for (let i = 0; i < accepted.length; i++) {
    const item = accepted[i];
    const scene = {
      id: item.named.id,
      name: captions[i].title,
      alt: captions[i].description,
      file: item.named.file,
      w: item.info.w,
      h: item.info.h,
      bytes: item.bytes.length,
      sha256: await sha256Hex(item.bytes),
    };
    if (!validScene(scene)) {
      skipped.push({ name: item.named.file, error: 'That picture could not be saved.' });
      continue;
    }
    await env.SCENES.put(scene.file, item.bytes, { httpMetadata: { contentType: item.mime } });
    index = index.filter(existing => existing.id !== scene.id);
    index.push(scene);
    saved.push(scene);
  }
  if (prepared.length > MAX_FILES_PER_UPLOAD) {
    skipped.push({ name: '', error: `Only the first ${MAX_FILES_PER_UPLOAD} pictures in one upload are kept.` });
  }
  if (saved.length) {
    await env.SCENES.put(INDEX_KEY, JSON.stringify({ schema: 1, scenes: index }), {
      httpMetadata: { contentType: 'application/json' },
    });
  }
  return { saved, skipped };
}

function skipText(code) {
  if (code === 'too_big') return 'Each picture must be 1.5 MB or smaller.';
  if (code === 'too_many') return 'That zip has more pictures than one upload can take.';
  if (code === 'unsupported') return 'That zip entry uses a compression this page cannot open.';
  return 'Skipped because it is not a webp, png, or jpeg picture.';
}

function page(request, state, status, token) {
  const wantsJson = (request.headers.get('Accept') || '').includes('application/json') || new URL(request.url).pathname.startsWith('/api/');
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (token) headers['Set-Cookie'] = cookieHeader(token, request);
  if (wantsJson) {
    return new Response(JSON.stringify({
      ok: status < 400,
      error: state.error || null,
      saved: (state.result && state.result.saved || []).map(scene => ({ id: scene.id, file: scene.file, name: scene.name })),
      skipped: state.result ? state.result.skipped : [],
    }), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  }
  headers['Content-Type'] = 'text/html; charset=utf-8';
  return new Response(renderPage(state), { status, headers });
}

function renderPage(state) {
  const error = state.error ? `<p class="error">${escapeHtml(state.error)}</p>` : '';
  let body;
  if (!state.authed) {
    body = `${error}<form method="post" action="${UPLOAD_PATH}">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <button type="submit">Continue</button>
    </form>`;
  } else {
    const result = state.result ? renderResult(state.result) : '';
    body = `${error}${result}<form method="post" action="${UPLOAD_PATH}" enctype="multipart/form-data">
      <label for="files">Pictures or a zip</label>
      <input id="files" name="files" type="file" accept="image/webp,image/png,image/jpeg,.webp,.png,.jpg,.jpeg,.zip,application/zip" multiple required>
      <p class="hint">Each new picture gets a short title and description from the picture. If that step is off, the file name is used. Pictures can be up to 1.5 MB. A zip is unpacked. Pictures already in the game stay as they are.</p>
      <button type="submit">Upload</button>
    </form>`;
  }
  return `<!doctype html>
<html lang="en">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StinkDoku scene upload</title>
<style>
  body { margin: 0; font: 18px/1.4 system-ui, sans-serif; background: #173c39; color: #f4f1e4; }
  main { max-width: 28rem; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 1.4rem; margin: 0 0 12px; }
  form { display: grid; gap: 12px; }
  label { font-weight: 700; }
  input, button { font: inherit; min-height: 48px; border-radius: 12px; }
  input { width: 100%; box-sizing: border-box; padding: 10px 12px; }
  button { border: 0; background: #f0c14a; color: #173c39; font-weight: 800; }
  .hint, .error { margin: 0; }
  .error { color: #ffb4a8; }
  ul { padding-left: 1.1rem; }
</style>
<main>
  <h1>Scene upload</h1>
  ${body}
</main>
</html>`;
}

function renderResult(result) {
  const saved = result.saved.map(scene => `<li>${escapeHtml(scene.name)} <span>(${escapeHtml(scene.file)})</span></li>`).join('');
  const skipped = result.skipped.map(item => `<li>${escapeHtml(item.name || 'Upload')}: ${escapeHtml(item.error)}</li>`).join('');
  return `${saved ? `<h2>Saved</h2><ul>${saved}</ul>` : ''}${skipped ? `<h2>Not saved</h2><ul>${skipped}</ul>` : ''}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
}

function b64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function isZip(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}
function u32(u, offset) {
  return ((u[offset] << 24) | (u[offset + 1] << 16) | (u[offset + 2] << 8) | u[offset + 3]) >>> 0;
}
function ascii(u, offset, length) {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(u[offset + i]);
  return out;
}
function jpegSize(u) {
  let i = 2;
  while (i + 8 < u.length) {
    if (u[i] !== 0xff) return null;
    while (u[i] === 0xff) i += 1;
    const marker = u[i];
    i += 1;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    const len = (u[i] << 8) | u[i + 1];
    if (len < 2 || i + len > u.length) return null;
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      return { h: (u[i + 3] << 8) | u[i + 4], w: (u[i + 5] << 8) | u[i + 6] };
    }
    i += len;
  }
  return null;
}
function webpSize(u) {
  const chunk = ascii(u, 12, 4);
  if (chunk === 'VP8X' && u.length >= 30) {
    return { w: 1 + u[24] + (u[25] << 8) + (u[26] << 16), h: 1 + u[27] + (u[28] << 8) + (u[29] << 16) };
  }
  if (chunk === 'VP8L' && u.length >= 25 && u[20] === 0x2f) {
    const w = 1 + (((u[22] & 0x3f) << 8) | u[21]);
    const h = 1 + (((u[24] & 0x0f) << 10) | (u[23] << 2) | ((u[22] & 0xc0) >> 6));
    return { w, h };
  }
  if (chunk === 'VP8 ') {
    for (let i = 20; i + 9 < Math.min(u.length, 64); i++) {
      if (u[i] === 0x9d && u[i + 1] === 0x01 && u[i + 2] === 0x2a) {
        return { w: (u[i + 3] | (u[i + 4] << 8)) & 0x3fff, h: (u[i + 5] | (u[i + 6] << 8)) & 0x3fff };
      }
    }
  }
  return null;
}
