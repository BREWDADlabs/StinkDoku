import { env } from 'cloudflare:test';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import worker from '../../src/worker/index.js';
import { captionRequest, captionText, parseCaption } from '../../src/worker/scene-caption.js';
import {
  describeScene, imageInfo, isJunkZipPath, sceneFileFromName, titleFromFilename, unzipImages,
} from '../../src/worker/scene-upload.js';
import manifest from '../../app/static/scenes/manifest.json';

// Test fixtures only. These are not the upload password or the session secret.
const PASSWORD = 'test-scene-upload';
const SESSION_SECRET = 'test-scene-session-secret';
const BASE = 'https://play.stinkdoku.com';

function withSecret(extra = {}) {
  return {
    ...env,
    SCENE_UPLOAD_PASSWORD: PASSWORD,
    SCENE_SESSION_SECRET: SESSION_SECRET,
    SCENE_CAPTION_PROVIDER: '',
    SCENE_CAPTION_API_KEY: '',
    SCENE_CAPTION_MODEL: '',
    ...extra,
  };
}

function png(w, h) {
  const u = new Uint8Array(24);
  u.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  u[16] = (w >>> 24) & 255; u[17] = (w >>> 16) & 255; u[18] = (w >>> 8) & 255; u[19] = w & 255;
  u[20] = (h >>> 24) & 255; u[21] = (h >>> 16) & 255; u[22] = (h >>> 8) & 255; u[23] = h & 255;
  return u;
}

function jpeg(w, h) {
  const u = new Uint8Array(20);
  u.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08], 0);
  u[7] = (h >> 8) & 255; u[8] = h & 255; u[9] = (w >> 8) & 255; u[10] = w & 255;
  u[11] = 0xff; u[12] = 0xd9;
  return u;
}

// Password tries are limited per client address, so each one in this file comes from its own test address.
let testIp = 0;
const fromNewAddress = () => ({ 'cf-connecting-ip': `10.8.0.${(testIp += 1)}` });

async function login() {
  const res = await worker.fetch(new Request(`${BASE}/scene-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...fromNewAddress() },
    body: new URLSearchParams({ password: PASSWORD }),
  }), withSecret());
  const cookie = (res.headers.get('Set-Cookie') || '').split(';')[0];
  return { res, cookie };
}

function upload(bytes, filename, cookie, runtime = withSecret(), extraHeaders = {}) {
  const body = new FormData();
  body.append('files', new File([bytes], filename, { type: 'application/octet-stream' }));
  return worker.fetch(new Request(`${BASE}/scene-upload`, {
    method: 'POST',
    headers: { Accept: 'application/json', Cookie: cookie, ...fromNewAddress(), ...extraHeaders },
    body,
  }), runtime);
}

/** A limiter that lets `limit` requests through per key, like the Workers binding within one period. */
function countingLimiter(limit) {
  const seen = new Map();
  return {
    limit: async ({ key }) => {
      const count = (seen.get(key) || 0) + 1;
      seen.set(key, count);
      return { success: count <= limit };
    },
  };
}

/** A session cookie signed with any key: `version.exp.HMAC-SHA256(key, "version.exp")` in base64url. */
async function forgeCookie(key, exp, version = 'v1') {
  const hmac = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const payload = `${version}.${exp}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(payload)));
  const b64 = btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `stinky_scene_upload=${encodeURIComponent(`${payload}.${b64}`)}`;
}

function getPage(cookie, runtime, headers = {}) {
  return worker.fetch(new Request(`${BASE}/scene-upload`, { headers: { Cookie: cookie, ...headers } }), runtime);
}

function deleteScene(id, cookie, runtime = withSecret()) {
  return worker.fetch(new Request(`${BASE}/api/v1/scenes/upload/${id}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', Cookie: cookie, ...fromNewAddress() },
  }), runtime);
}

function b64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

function geminiReply(title, description) {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ title, description }) }] } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('scene file names and pictures', () => {
  it('titles and descriptions come from the file name and the measured picture', () => {
    expect(titleFromFilename('moonlit-bike.webp')).toBe('Moonlit bike');
    expect(titleFromFilename('folder/PICNIC_ROCK.PNG')).toBe('Picnic rock');
    const alt = describeScene('Picnic rock', 800, 600);
    expect(alt.length).toBeGreaterThanOrEqual(10);
    expect(alt).toContain('Picnic rock');
    expect(alt).toContain('800 by 600');
  });

  it('reads png, jpeg, and webp sizes and skips zip junk', () => {
    expect(imageInfo(png(640, 480))).toEqual({ type: 'png', w: 640, h: 480 });
    expect(imageInfo(jpeg(320, 200))).toEqual({ type: 'jpeg', w: 320, h: 200 });
    const webp = new Uint8Array(30);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 0);
    webp[24] = 63; webp[27] = 31; // 64 x 32
    expect(imageInfo(webp)).toEqual({ type: 'webp', w: 64, h: 32 });
    expect(isJunkZipPath('__MACOSX/._picnic.png')).toBe(true);
    expect(isJunkZipPath('.DS_Store')).toBe(true);
    expect(isJunkZipPath('folder/../secret.png')).toBe(true);
    expect(sceneFileFromName('Picnic Rock.png')).toEqual({ id: 'picnic-rock', file: 'picnic-rock.png' });
  });

  it('unpacks a zip and drops junk and non-images', () => {
    const zipped = zipSync({
      'picnic-rock.png': png(64, 80),
      '__MACOSX/._picnic-rock.png': new Uint8Array([1, 2, 3]),
      '.DS_Store': new Uint8Array([9]),
      'notes.txt': new Uint8Array([4, 5]),
    });
    const unpacked = unzipImages(zipped);
    expect(unpacked.error).toBeUndefined();
    expect(unpacked.files.map(file => file.name)).toEqual(['picnic-rock.png']);
    expect(unpacked.skipped.map(item => item.name)).toContain('notes.txt');
  });
});

describe('scene upload page', () => {
  it('hides the uploader until the password matches and never replaces a shipped scene', async () => {
    const closed = await worker.fetch(new Request(`${BASE}/scene-upload`), withSecret());
    const closedHtml = await closed.text();
    expect(closed.status).toBe(200);
    expect(closedHtml).toContain('type="password"');
    expect(closedHtml).not.toContain('type="file"');

    const wrong = await worker.fetch(new Request(`${BASE}/scene-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...fromNewAddress() },
      body: new URLSearchParams({ password: 'nope' }),
    }), withSecret());
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('Set-Cookie')).toBeNull();

    const { res, cookie } = await login();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('type="file"');
    expect(cookie.startsWith('stinky_scene_upload=')).toBe(true);

    const denied = await worker.fetch(new Request(`${BASE}/api/v1/scenes/upload`, { method: 'POST' }), withSecret());
    expect(denied.status).toBe(401);

    const saved = await upload(png(64, 96), 'Picnic Rock.png', cookie);
    expect(saved.status).toBe(200);
    const body = await saved.json();
    expect(body.saved).toEqual([{ id: 'picnic-rock', file: 'picnic-rock.png', name: 'Picnic rock' }]);

    const manifestRes = await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), withSecret());
    const live = await manifestRes.json();
    expect(manifestRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(manifestRes.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(live.scenes).toHaveLength(manifest.scenes.length + 1);
    expect(live.scenes.slice(0, manifest.scenes.length).map(scene => scene.id)).toEqual(manifest.scenes.map(scene => scene.id));
    const added = live.scenes.find(scene => scene.id === 'picnic-rock');
    expect(added.alt).toContain('64 by 96');
    expect(added.bytes).toBe(24);

    const image = await worker.fetch(new Request(`${BASE}/scenes/picnic-rock.png`), withSecret());
    expect(image.status).toBe(200);
    expect(image.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(png(64, 96));

    // A shipped picture is still served (as an asset), and the uploaded one above came from R2 after the asset lookup missed.
    const bundled = await worker.fetch(new Request(`${BASE}/scenes/jungle-glade.webp`), withSecret());
    expect(bundled.status).toBe(200);
    expect(new Uint8Array(await bundled.arrayBuffer()).length).toBe(manifest.scenes[0].bytes);

    const shipped = await upload(png(128, 128), 'jungle-glade.webp', cookie);
    const shippedBody = await shipped.json();
    expect(shippedBody.saved).toEqual([]);
    expect(shippedBody.skipped[0].error).toMatch(/ships with the game/);
    const still = await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), withSecret());
    const stillJson = await still.json();
    expect(stillJson.scenes.filter(scene => scene.id === 'jungle-glade')).toHaveLength(1);
    expect(stillJson.scenes.find(scene => scene.id === 'jungle-glade').bytes).toBe(manifest.scenes[0].bytes);
  });

  it('unpacks an uploaded zip and refuses a turned-off upload', async () => {
    const { cookie } = await login();
    const zipped = zipSync({
      'lake-dock.png': png(70, 90),
      '__MACOSX/junk.png': png(70, 90),
      '.DS_Store': new Uint8Array([1]),
    });
    const res = await upload(zipped, 'scenes.zip', cookie);
    const body = await res.json();
    expect(body.saved.map(scene => scene.id)).toEqual(['lake-dock']);
    const image = await worker.fetch(new Request(`${BASE}/scenes/lake-dock.png`), withSecret());
    expect(image.status).toBe(200);

    const off = await worker.fetch(new Request(`${BASE}/scene-upload`), withSecret({ SCENE_UPLOAD_PASSWORD: '' }));
    expect(off.status).toBe(503);
    expect(await off.text()).toContain('not turned on');
  });

  it('uses the filename when no caption key is set', async () => {
    let called = false;
    const runtime = withSecret({
      SCENE_CAPTION_PROVIDER: 'gemini',
      SCENE_CAPTION_API_KEY: '',
      SCENE_CAPTION_FETCH: () => { called = true; throw new Error('caption should stay off'); },
    });
    const { cookie } = await login();
    const res = await upload(png(88, 72), 'fallback-meadow.png', cookie, runtime);
    const body = await res.json();
    expect(body.saved).toEqual([{ id: 'fallback-meadow', file: 'fallback-meadow.png', name: 'Fallback meadow' }]);
    expect(called).toBe(false);
    const live = await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), runtime);
    const added = (await live.json()).scenes.find(scene => scene.id === 'fallback-meadow');
    expect(added.name).toBe('Fallback meadow');
    expect(added.alt).toContain('88 by 72');
    expect(added.alt.length).toBeGreaterThanOrEqual(10);
  });

  it('stores a model title and description on the manifest', async () => {
    const picture = png(120, 80);
    const runtime = withSecret({
      SCENE_CAPTION_PROVIDER: 'gemini',
      SCENE_CAPTION_API_KEY: 'test-caption-key',
      SCENE_CAPTION_FETCH: async (url, init) => {
        expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent');
        expect(url).not.toContain('test-caption-key');
        expect(init.headers['x-goog-api-key']).toBe('test-caption-key');
        const sent = JSON.parse(init.body);
        expect(sent.contents[0].parts.find(part => part.inline_data).inline_data.data).toBe(b64(picture));
        return geminiReply('Sunlit meadow', 'A green meadow sits in warm light under a wide sky.');
      },
    });
    const { cookie } = await login();
    const res = await upload(picture, 'caption-meadow.png', cookie, runtime);
    expect((await res.json()).saved[0].name).toBe('Sunlit meadow');
    const live = await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), runtime);
    const added = (await live.json()).scenes.find(scene => scene.id === 'caption-meadow');
    expect(added.name).toBe('Sunlit meadow');
    expect(added.alt).toBe('A green meadow sits in warm light under a wide sky.');
    const image = await worker.fetch(new Request(`${BASE}/scenes/caption-meadow.png`), runtime);
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(picture);
  });

  it('captions every picture unpacked from a zip', async () => {
    const dock = png(80, 80);
    const canoe = png(96, 64);
    const runtime = withSecret({
      SCENE_CAPTION_PROVIDER: 'groq',
      SCENE_CAPTION_API_KEY: 'test-caption-key',
      SCENE_CAPTION_FETCH: async (url, init) => {
        expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
        expect(init.headers.Authorization).toBe('Bearer test-caption-key');
        const sent = JSON.parse(init.body);
        const dataUrl = sent.messages[0].content.find(part => part.type === 'image_url').image_url.url;
        const caption = dataUrl.endsWith(b64(dock))
          ? { title: 'Quiet dock', description: 'A wooden dock sits over still evening water.' }
          : { title: 'Red canoe', description: 'A red canoe rests on pale sand by the lake.' };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(caption) } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const { cookie } = await login();
    const zipped = zipSync({ 'quiet-dock.png': dock, 'red-canoe.png': canoe, '.DS_Store': new Uint8Array([1]) });
    const res = await upload(zipped, 'two-scenes.zip', cookie, runtime);
    const body = await res.json();
    expect(body.saved.map(scene => scene.name).sort()).toEqual(['Quiet dock', 'Red canoe']);
    const live = await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), runtime);
    const scenes = await live.json();
    expect(scenes.scenes.find(scene => scene.id === 'quiet-dock').alt).toContain('wooden dock');
    expect(scenes.scenes.find(scene => scene.id === 'red-canoe').alt).toContain('red canoe');
  });

  it('keeps the picture when the caption call fails', async () => {
    const runtime = withSecret({
      SCENE_CAPTION_PROVIDER: 'gemini',
      SCENE_CAPTION_API_KEY: 'test-caption-key',
      SCENE_CAPTION_FETCH: async () => new Response('no', { status: 503 }),
    });
    const { cookie } = await login();
    const picture = png(100, 90);
    const res = await upload(picture, 'caption-fail.png', cookie, runtime);
    const body = await res.json();
    expect(body.saved).toEqual([{ id: 'caption-fail', file: 'caption-fail.png', name: 'Caption fail' }]);
    const live = await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), runtime);
    const added = (await live.json()).scenes.find(scene => scene.id === 'caption-fail');
    expect(added.alt).toContain('100 by 90');
    const image = await worker.fetch(new Request(`${BASE}/scenes/caption-fail.png`), runtime);
    expect(image.status).toBe(200);
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(picture);
  });
});

describe('scene upload login', () => {
  const HOUR = 60 * 60 * 1000;

  it('refuses password guesses after the limit: 3,000 tries from one address', async () => {
    const runtime = withSecret({ RL_REGISTER: countingLimiter(5) });
    const statuses = [];
    for (let i = 0; i < 3000; i++) {
      const res = await worker.fetch(new Request(`${BASE}/scene-upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'cf-connecting-ip': '198.51.100.7' },
        body: new URLSearchParams({ password: `guess-${i}` }),
      }), runtime);
      statuses.push(res.status);
    }
    expect(statuses.filter(status => status === 401)).toHaveLength(5);
    expect(statuses.filter(status => status === 429)).toHaveLength(2995);
    const right = await worker.fetch(new Request(`${BASE}/scene-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '198.51.100.7' },
      body: new URLSearchParams({ password: PASSWORD }),
    }), runtime);
    expect(right.status).toBe(429);
    expect(right.headers.get('Set-Cookie')).toBeNull();
  });

  it('refuses cookie guesses after the limit: 3,000 cookies signed with guessed passwords', async () => {
    const runtime = withSecret({ RL_DEVICE: countingLimiter(30), RL_REGISTER: countingLimiter(5) });
    const exp = Date.now() + HOUR;
    const statuses = [];
    let uploaderShown = 0;
    for (let i = 0; i < 3000; i++) {
      const cookie = await forgeCookie(i === 2999 ? PASSWORD : `guess-${i}`, exp);
      const res = await getPage(cookie, runtime, { 'cf-connecting-ip': '198.51.100.8' });
      statuses.push(res.status);
      if ((await res.text()).includes('type="file"')) uploaderShown += 1;
    }
    expect(uploaderShown).toBe(0);
    expect(statuses.filter(status => status === 429)).toHaveLength(2970);
  });

  it('limits every request that carries a session cookie, a real one included', async () => {
    const runtime = withSecret({ RL_DEVICE: countingLimiter(3) });
    const { cookie } = await login();
    const ip = { 'cf-connecting-ip': '198.51.100.9' };
    for (let i = 0; i < 3; i++) expect((await getPage(cookie, runtime, ip)).status).toBe(200);
    const limited = await getPage(cookie, runtime, ip);
    expect(limited.status).toBe(429);
    expect(await limited.text()).not.toContain('type="file"');
    const noAddress = withSecret({ RL_DEVICE: countingLimiter(1) });
    expect((await getPage(cookie, noAddress)).status).toBe(200);
    expect((await getPage(cookie, noAddress)).status).toBe(429); // no client address: one shared key, still limited
  });

  it('refuses a cookie signed with the upload password (the old scheme)', async () => {
    const exp = Date.now() + HOUR;
    for (const version of ['v1', 'v2']) {
      const forged = await forgeCookie(PASSWORD, exp, version);
      const res = await getPage(forged, withSecret(), fromNewAddress());
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain('type="file"');
      const sent = await upload(png(64, 64), 'forged-scene.png', forged);
      expect(sent.status).toBe(401);
    }
  });

  it('accepts a cookie from the session secret only within the expiry cap', async () => {
    const good = await forgeCookie(SESSION_SECRET, Date.now() + HOUR, 'v2');
    expect(await (await getPage(good, withSecret(), fromNewAddress())).text()).toContain('type="file"');
    const tooLong = await forgeCookie(SESSION_SECRET, Date.now() + 30 * 24 * HOUR, 'v2');
    const res = await getPage(tooLong, withSecret(), fromNewAddress());
    expect(await res.text()).not.toContain('type="file"');
    expect((await upload(png(64, 64), 'long-session.png', tooLong)).status).toBe(401);
    const expired = await forgeCookie(SESSION_SECRET, Date.now() - 1000, 'v2');
    expect(await (await getPage(expired, withSecret(), fromNewAddress())).text()).not.toContain('type="file"');
  });

  it('gives a session that lasts no longer than the cap', async () => {
    const { res } = await login();
    const setCookie = res.headers.get('Set-Cookie') || '';
    expect(setCookie).toContain('Max-Age=43200');
    const exp = Number(decodeURIComponent(setCookie.split(';')[0].split('=')[1]).split('.')[1]);
    expect(exp).toBeLessThanOrEqual(Date.now() + 12 * HOUR);
  });

  it('stays closed without the session secret, or when it is the password', async () => {
    for (const secret of ['', undefined, PASSWORD]) {
      const runtime = withSecret({ SCENE_SESSION_SECRET: secret });
      const res = await worker.fetch(new Request(`${BASE}/scene-upload`), runtime);
      expect(res.status).toBe(503);
      expect(await res.text()).toContain('not turned on');
      const tried = await worker.fetch(new Request(`${BASE}/scene-upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...fromNewAddress() },
        body: new URLSearchParams({ password: PASSWORD }),
      }), runtime);
      expect(tried.status).toBe(503);
      expect(tried.headers.get('Set-Cookie')).toBeNull();
    }
  });
});

describe('deleting an uploaded scene', () => {
  it('removes the picture and its manifest entry, and refuses a bundled scene', async () => {
    const { cookie } = await login();
    expect((await upload(png(72, 72), 'delete-me.png', cookie)).status).toBe(200);
    const before = await (await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), withSecret())).json();
    expect(before.scenes.some(scene => scene.id === 'delete-me')).toBe(true);

    expect((await deleteScene('delete-me', '')).status).toBe(401);

    const res = await deleteScene('delete-me', cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, error: null, deleted: { id: 'delete-me', file: 'delete-me.png' } });
    const after = await (await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), withSecret())).json();
    expect(after.scenes.some(scene => scene.id === 'delete-me')).toBe(false);
    expect(after.scenes.map(scene => scene.id).slice(0, manifest.scenes.length)).toEqual(manifest.scenes.map(scene => scene.id));
    expect(await env.SCENES.get('delete-me.png')).toBeNull();
    expect((await deleteScene('delete-me', cookie)).status).toBe(404);

    const bundled = await deleteScene('jungle-glade', cookie);
    expect(bundled.status).toBe(400);
    expect((await bundled.json()).error).toMatch(/ships with the game/);
    const still = await worker.fetch(new Request(`${BASE}/scenes/jungle-glade.webp`), withSecret());
    expect(still.status).toBe(200);
    const list = await (await worker.fetch(new Request(`${BASE}/scenes/manifest.json`), withSecret())).json();
    expect(list.scenes.filter(scene => scene.id === 'jungle-glade')).toHaveLength(1);

    expect((await deleteScene('uploaded-index.json', cookie)).status).toBe(400);
    expect((await deleteScene('..%2Fsecret', cookie)).status).toBe(400);
  });

  it('accepts the password header, and is limited like the upload', async () => {
    const { cookie } = await login();
    expect((await upload(png(80, 64), 'header-delete.png', cookie)).status).toBe(200);
    const res = await worker.fetch(new Request(`${BASE}/api/v1/scenes/upload/header-delete`, {
      method: 'DELETE',
      headers: { 'X-Scene-Password': PASSWORD, ...fromNewAddress() },
    }), withSecret());
    expect(res.status).toBe(200);
    const limited = await worker.fetch(new Request(`${BASE}/api/v1/scenes/upload/header-delete`, {
      method: 'DELETE',
      headers: { Cookie: cookie, ...fromNewAddress() },
    }), withSecret({ RL_DEVICE: countingLimiter(0) }));
    expect(limited.status).toBe(429);
  });
});

describe('scene captions', () => {
  it('reads a title and description from either provider reply', () => {
    expect(parseCaption('```json\n{"title":"Moon path","description":"A pale path crosses the dark water."}\n```'))
      .toEqual({ title: 'Moon path', description: 'A pale path crosses the dark water.' });
    const groq = captionText('groq', { choices: [{ message: { content: '<think>hidden</think>{"title":"Hill","description":"A round hill under a blue sky."}' } }] });
    expect(parseCaption(groq).title).toBe('Hill');
    const request = captionRequest(
      { provider: 'groq', apiKey: 'test-caption-key', model: 'qwen/qwen3.8-27b' },
      { bytes: png(64, 64), mime: 'image/png' },
    );
    expect(request.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(request.url).not.toContain('test-caption-key');
  });
});
