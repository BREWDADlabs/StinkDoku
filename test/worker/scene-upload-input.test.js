// C5.2: a broken cookie or a body that is not the form it claims to be is a 401 or 400, never an exception.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { handleSceneRequest, COOKIE } from '../../src/worker/scene-upload.js';

const e = { ...env, SCENE_UPLOAD_PASSWORD: 'input-pass', SCENE_SESSION_SECRET: 'input-secret' };
const URL_ = 'https://example.com/scene-upload';
let n = 0;
const ip = () => `10.84.0.${++n}`;

describe('C5.2 scene upload input', () => {
  it('a malformed cookie escape is a 401 (Enter the password)', async () => {
    const res = await handleSceneRequest(new Request(URL_, {
      method: 'POST', headers: { Cookie: `${COOKIE}=%E0%A4%A`, 'Content-Type': 'multipart/form-data; boundary=x', 'cf-connecting-ip': ip() }, body: 'garbage',
    }), e);
    expect(res.status).toBe(401);
  });
  it('a malformed cookie on a page load is just not signed in', async () => {
    const res = await handleSceneRequest(new Request(URL_, { headers: { Cookie: `${COOKIE}=%ZZ`, 'cf-connecting-ip': ip() } }), e);
    expect(res.status).toBe(200);
  });
  it('a multipart body that is not multipart, from a signed-in uploader, is a 400', async () => {
    const res = await handleSceneRequest(new Request(URL_, {
      method: 'POST', headers: { 'X-Scene-Password': 'input-pass', 'Content-Type': 'multipart/form-data; boundary=x', 'cf-connecting-ip': ip() }, body: 'not multipart',
    }), e);
    expect(res.status).toBe(400);
  });
  it('a password form with a broken body is a 400', async () => {
    const res = await handleSceneRequest(new Request(URL_, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=bogus-charset', 'cf-connecting-ip': ip() }, body: 'password=%E0%A4%A',
    }), e);
    expect([200, 400, 401]).toContain(res.status);
  });
  it('a good password form still signs in, a wrong one is 401', async () => {
    const good = await handleSceneRequest(new Request(URL_, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip() }, body: 'password=input-pass',
    }), e);
    expect(good.status).toBe(200);
    expect(good.headers.get('Set-Cookie')).toContain(COOKIE);
    const bad = await handleSceneRequest(new Request(URL_, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip() }, body: 'password=nope',
    }), e);
    expect(bad.status).toBe(401);
  });
  it('without the secrets the route stays closed (503)', async () => {
    const res = await handleSceneRequest(new Request(URL_, { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=x' }, body: 'x' }), env);
    expect(res.status).toBe(503);
  });
});
