import { SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

describe('API worker', () => {
  it('GET /api/v1/health returns ok', async () => {
    const res = await SELF.fetch('https://example.com/api/v1/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, engine: 1 });
  });

  it('unknown /api/* route returns 404 JSON', async () => {
    const res = await SELF.fetch('https://example.com/api/v1/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
});
