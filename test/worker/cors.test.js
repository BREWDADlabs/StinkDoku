import { SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

const BASE = 'https://example.com/api/v1';
const ALLOWED = [
  'https://stinky-dragons.randy-a03.workers.dev',
  'https://play.stinkdoku.com',
  'capacitor://localhost',
  'https://localhost',
  'http://localhost:8787',
];

describe('CORS', () => {
  it('accepts a preflight from every allowed origin', async () => {
    for (const origin of ALLOWED) {
      const res = await SELF.fetch(`${BASE}/device`, {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe(origin);
      expect(res.headers.get('access-control-allow-methods')).toContain('POST');
      expect(res.headers.get('access-control-allow-headers')).toContain('Authorization');
    }
  });

  it('never echoes an unknown origin', async () => {
    const res = await SELF.fetch(`${BASE}/device`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('adds the CORS header to real JSON responses', async () => {
    const res = await SELF.fetch(`${BASE}/daily/today`, { headers: { Origin: 'capacitor://localhost' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
  });
});
