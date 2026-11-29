import { SELF, env } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../src/worker/index.js';
import { normalizeEmail, groupUrl, testerPageRedirect, TESTER_PAGE_URL } from '../../src/worker/android-tester.js';
import sw from '../../app/src/sw/worker.ts?raw';
import about from '../../app/static/about.html?raw';
import support from '../../app/static/support.html?raw';
import privacy from '../../app/static/privacy.html?raw';
import wrangler from '../../wrangler.toml?raw';

let ipCounter = 0;
const freshIp = () => `198.51.100.${++ipCounter}`;
const post = (body, ip = freshIp()) => SELF.fetch('https://example.com/api/v1/android-tester', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
  body: JSON.stringify(body),
});
const rows = async () => (await env.TESTERS.prepare('select * from android_testers').all()).results;

describe('Android tester sign-up API', () => {
  beforeEach(async () => { await env.TESTERS.prepare('delete from android_testers').run(); });

  it('reports config from wrangler vars', async () => {
    const res = await SELF.fetch('https://example.com/api/v1/android-tester/config');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      emailEnabled: true,
      groupUrl: 'https://groups.google.com/g/stinkdoku-testers',
      groupEmail: 'stinkdoku-testers@googlegroups.com',
      optInUrl: 'https://play.google.com/apps/testing/com.brewdadlabs.stinkdoku',
      playUrl: 'https://play.google.com/store/apps/details?id=com.brewdadlabs.stinkdoku',
    });
  });

  it('stores only a normalized email and a timestamp', async () => {
    const res = await post({ email: '  Tester@Example.COM ', consent: true, website: '' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const saved = await rows();
    expect(saved).toHaveLength(1);
    expect(Object.keys(saved[0]).sort()).toEqual(['created_at', 'email']);
    expect(saved[0].email).toBe('tester@example.com');
    // A repeat is fine and does not add a row.
    expect((await post({ email: 'tester@example.com', consent: true })).status).toBe(200);
    expect(await rows()).toHaveLength(1);
  });

  it('needs consent and a real-looking email', async () => {
    expect((await post({ email: 'a@example.com' })).status).toBe(400);
    for (const email of ['', 'nope', 'a@b', 'a b@example.com', `${'x'.repeat(250)}@example.com`, 42]) {
      const res = await post({ email, consent: true });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('bad_email');
    }
    expect(await rows()).toHaveLength(0);
  });

  it('honeypot answers ok but stores nothing', async () => {
    const res = await post({ email: 'bot@example.com', consent: true, website: 'http://spam' });
    expect(res.status).toBe(200);
    expect(await rows()).toHaveLength(0);
  });

  it('is off when ANDROID_TESTER_EMAIL_ENABLED is not "true"', async () => {
    const off = { ...env, ANDROID_TESTER_EMAIL_ENABLED: 'false' };
    const req = (path, init) => new Request(`https://example.com${path}`, init);
    const cfg = await worker.fetch(req('/api/v1/android-tester/config'), off, {});
    expect((await cfg.json()).emailEnabled).toBe(false);
    const res = await worker.fetch(req('/api/v1/android-tester', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@example.com', consent: true }),
    }), off, {});
    expect(res.status).toBe(404);
    expect(await rows()).toHaveLength(0);
  });

  it('is rate limited per connection', async () => {
    const ip = '203.0.113.9';
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await post({ email: `r${i}@example.com`, consent: true }, ip)).status);
    expect(codes).toContain(429);
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
  });

  it('rejects oversized bodies', async () => {
    const res = await post({ email: 'a@example.com', consent: true, pad: 'x'.repeat(2000) });
    expect(res.status).toBe(413);
  });
});

describe('Android tester helpers', () => {
  it('normalizes emails', () => {
    expect(normalizeEmail(' A.B+c@Sub.Example.org ')).toBe('a.b+c@sub.example.org');
    expect(normalizeEmail('a@-bad.com')).toBe(null);
    expect(normalizeEmail(null)).toBe(null);
  });
  it('only accepts https group links; empty means coming soon', () => {
    expect(groupUrl({ ANDROID_TESTER_GROUP_URL: '' })).toBe('');
    expect(groupUrl({ ANDROID_TESTER_GROUP_URL: 'javascript:alert(1)' })).toBe('');
    expect(groupUrl({ ANDROID_TESTER_GROUP_URL: 'http://groups.google.com/g/x' })).toBe('');
    expect(groupUrl({ ANDROID_TESTER_GROUP_URL: 'https://groups.google.com/g/x' })).toBe('https://groups.google.com/g/x');
  });
});

describe('Old tester page URLs (the page now lives at stinkdoku.com/beta/)', () => {
  const OLD = ['/android-tester', '/android-tester/', '/android-tester.html', '/android-tester/index.html',
    '/tester', '/tester/', '/tester.html', '/tester/index.html', '/tester?email=off'];

  it('301-redirects every old tester path to the beta page on stinkdoku.com', async () => {
    expect(TESTER_PAGE_URL).toBe('https://stinkdoku.com/beta/');
    for (const p of OLD) {
      const res = await SELF.fetch(`https://example.com${p}`, { redirect: 'manual' });
      expect(res.status, p).toBe(301);
      expect(res.headers.get('location'), p).toBe('https://stinkdoku.com/beta/');
      expect(await res.text(), p).toBe('');
    }
    const head = await SELF.fetch('https://example.com/tester', { method: 'HEAD', redirect: 'manual' });
    expect(head.status).toBe(301);
  });

  it('leaves the game, other pages and the API alone', async () => {
    for (const p of ['/', '/privacy', '/about', '/support', '/testers', '/android-testers', '/js/tester.js', '/api/v1/android-tester']) {
      expect(testerPageRedirect(new Request(`https://example.com${p}`)), p).toBeNull();
    }
    expect(testerPageRedirect(new Request('https://example.com/tester', { method: 'POST' }))).toBeNull();
    const cfg = await SELF.fetch('https://example.com/api/v1/android-tester/config');
    expect(cfg.status).toBe(200);
  });

  it('the Worker runs first for the old paths, and the game no longer links to them', () => {
    expect(wrangler).toMatch(/run_worker_first = \[[^\]]*"\/android-tester\*"[^\]]*"\/tester\*"/);
    for (const page of [sw, about, support]) {
      expect(page).not.toMatch(/android-tester\.html|tester\.html|js\/android-tester\.js|href="\.?\/(android-)?tester/);
    }
  });

  it('privacy page covers the optional tester email for both platforms and keeps the no-ads line', () => {
    expect(privacy).toContain('Tester sign-up (optional)');
    expect(privacy).toContain('only that email address and the time it was saved');
    expect(privacy).toContain('iPhone test on TestFlight');
    expect(privacy).toContain('Android test on Google Play');
    expect(privacy).toContain('when testing ends');
    expect(privacy).toContain('No advertising IDs, ads, or analytics SDKs');
    expect(privacy).not.toContain('Android tester sign-up (optional)');
  });
  it('privacy page points testers to stinkdoku.com/beta and says no new tester emails are collected here', () => {
    expect(privacy).toContain('href="https://stinkdoku.com/beta/"');
    expect(privacy).toContain('a separate site');
    expect(privacy).toContain('no new tester emails are collected here');
    expect(privacy).toContain('email <code>support@brewdadlabs.com</code> with the address to remove');
    expect(privacy).toContain('Last updated 2026-11-28.');
    expect(privacy).not.toContain('DRAFT 2026-11-10');
    expect(privacy).not.toContain('It can ask for an email address.');
  });
  it('config has one place for the flag and the group link', () => {
    expect(wrangler).toContain('ANDROID_TESTER_EMAIL_ENABLED = "false"');
    expect(wrangler).toContain('ANDROID_TESTER_GROUP_URL = "https://groups.google.com/g/stinkdoku-testers"');
    expect(wrangler).toContain('ANDROID_TESTER_GROUP_EMAIL = "stinkdoku-testers@googlegroups.com"');
    expect(wrangler.toLowerCase()).not.toContain('placeholder');
  });
});
