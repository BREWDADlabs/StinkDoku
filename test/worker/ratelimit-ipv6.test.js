import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { ipKey } from '../../src/worker/ratelimit.js';

const BASE = 'https://example.com/api/v1';

describe('rate limit keys', () => {
  it('keys an IPv6 address on its /64 prefix and leaves IPv4 alone', () => {
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('2001:db8:aaaa:bbbb:1:2:3:4')).toBe('2001:db8:aaaa:bbbb::/64');
    expect(ipKey('2001:db8:aaaa:bbbb:ffff:ffff:ffff:ffff')).toBe(ipKey('2001:db8:aaaa:bbbb:1:2:3:4'));
    expect(ipKey('2001:DB8:aaaa:bbbb::9')).toBe(ipKey('2001:db8:aaaa:bbbb:1::'));
    expect(ipKey('2001:db8:aaaa:cccc:1:2:3:4')).not.toBe(ipKey('2001:db8:aaaa:bbbb:1:2:3:4'));
    expect(ipKey('::1')).toBe('0:0:0:0::/64');
    expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('unknown')).toBe('unknown');
    expect(ipKey(null)).toBe('unknown');
  });

  it('registration and room creation count every address of one /64 as one client', async () => {
    const seen = [];
    const recorder = { limit: async ({ key }) => { seen.push(key); return { success: true }; } };
    const fakeEnv = { ...env, RL_REGISTER_IP: recorder, RL_ROOM_IP: recorder, ALLOW_CUSTOM_NICKNAMES: 'false' };
    const call = (path, ip) => worker.fetch(new Request(`${BASE}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, body: '{}',
    }), fakeEnv);
    await call('/device', '2001:db8:1:2:aaaa::1');
    await call('/device', '2001:db8:1:2:bbbb::2');
    await call('/h2h/rooms', '2001:db8:1:2:cccc::3');
    await call('/h2h/rooms', '2001:db8:1:2:dddd::4');
    expect(seen[0]).toBe(seen[1]);
    expect(seen[2]).toBe(seen[3]);
  });
});
