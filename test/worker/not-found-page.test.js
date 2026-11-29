import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

// A missing page sends the player to the site's "page not found" page instead of an empty answer with no content type
// (which some browsers saved as a file). A missing file keeps a plain 404, and API paths keep their JSON 404.
const MISSING_PAGE = 'https://stinkdoku.com/404';
const get = (path) => SELF.fetch(`https://example.com${path}`, { redirect: 'manual' });

describe('a missing page', () => {
  it('redirects (302, not stored) to the site’s page-not-found page', async () => {
    for (const path of ['/abc', '/no-such-page', '/some/deeper/path']) {
      const res = await get(path);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(MISSING_PAGE);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('a missing file (with an extension) keeps a plain 404, never a redirect', async () => {
    for (const path of ['/missing.js', '/missing.css', '/art/missing.webp', '/missing.json']) {
      const res = await get(path);
      expect(res.status).toBe(404);
      expect(res.headers.get('location')).toBeNull();
    }
  });

  it('an unknown API path still answers JSON 404', async () => {
    const res = await get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
  });

  it('real pages and the old tester links are unchanged', async () => {
    expect((await get('/')).status).toBe(200);
    expect((await get('/privacy')).status).toBe(200);
    expect((await get('/tester')).status).toBe(301);
    expect((await get('/android-tester')).status).toBe(301);
  });
});
