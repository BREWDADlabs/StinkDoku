import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { createDevice } from '../../src/worker/auth.js';
import { DECLINE_MEMORY_MS } from '../../src/worker/friends.js';

const count = async (table) => (await env.DB.prepare(`select count(*) as c from ${table}`).first()).c;

describe('scheduled cleanup of declines and link codes', () => {
  it('deletes declines past the memory window and expired or used link codes, and keeps the live ones', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const c = await createDevice(env, 'Wobbly Firesneeze 77');
    const now = Date.now();
    const decline = (from, to, at) => env.DB.prepare('insert into friend_declines (from_id, to_id, declined_at) values (?, ?, ?)').bind(from, to, at).run();
    await decline(a.playerId, b.playerId, now - DECLINE_MEMORY_MS - 1000);
    await decline(a.playerId, c.playerId, now - 1000);
    const code = (value, expiresAt, consumedAt) => env.DB.prepare('insert into link_codes (code, player_id, created_by, created_at, expires_at, consumed_at) values (?, ?, ?, ?, ?, ?)')
      .bind(value, a.playerId, a.deviceId, now - 700_000, expiresAt, consumedAt).run();
    await code('EXPIRED1', now - 1000, null);
    await code('USEDCODE', now + 500_000, now - 5000);
    await code('LIVECODE', now + 500_000, null);

    await worker.scheduled({ cron: '*/15 * * * *' }, env, { waitUntil() {} });

    const declines = (await env.DB.prepare('select to_id from friend_declines').all()).results.map((r) => r.to_id);
    expect(declines).toEqual([c.playerId]);
    const codes = (await env.DB.prepare('select code from link_codes').all()).results.map((r) => r.code);
    expect(codes).toEqual(['LIVECODE']);
    expect(await count('friend_declines')).toBe(1);
  });
});
