// S3-5 and S3-6: a malformed deviceId is refused and never falls through to the nickname; a ban finishes its work.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { adminNicknameResetRoute } from '../../src/worker/admin.js';
import { mkDevice } from './break-room-kit.js';

let n = 0;
const admin = (body, e = {}) => adminNicknameResetRoute(new Request('https://example.com/api/v1/admin/nicknames/reset', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-token': 't', 'cf-connecting-ip': `10.86.${Math.floor(++n / 250)}.${n % 250}` }, body: JSON.stringify(body),
}), { ...env, ADMIN_TOKEN: 't', ...e });

describe('S3-5 admin body', () => {
  it('a malformed deviceId together with a nickname is a 400 and touches nobody', async () => {
    const d = await mkDevice('Zippy');
    await env.DB.prepare('update players set nickname = ? where id = ?').bind('Zippy Admin Test', d.playerId).run();
    for (const deviceId of ['not-a-uuid', '', ['x'], 5, true]) {
      const res = await admin({ deviceId, nickname: 'Zippy Admin Test', ban: true });
      expect(res.status, JSON.stringify(deviceId)).toBe(400);
    }
    const row = await env.DB.prepare('select nickname, banned from players where id = ?').bind(d.playerId).first();
    expect(row).toEqual({ nickname: 'Zippy Admin Test', banned: 0 });
  });
  it('a nickname alone and a good deviceId alone still work', async () => {
    const d = await mkDevice('Zippy2');
    await env.DB.prepare('update players set nickname = ? where id = ?').bind('Zippy Two Admin Test', d.playerId).run();
    expect((await (await admin({ nickname: 'Zippy Two Admin Test' })).json()).reset).toBe(1);
    expect((await (await admin({ deviceId: d.deviceId })).json()).reset).toBe(1);
  });
});

describe('S3-6 a ban finishes its work', () => {
  it('a failing room lookup does not fail the call after the ban was saved', async () => {
    const d = await mkDevice('Ban Fail');
    const DB = { prepare: (sql) => { if (/from active_rooms/.test(sql)) throw new Error('D1 down'); return env.DB.prepare(sql); }, batch: (s) => env.DB.batch(s) };
    const res = await admin({ deviceId: d.deviceId, ban: true }, { DB });
    expect(res.status).toBe(200);
    expect((await env.DB.prepare('select banned from players where id = ?').bind(d.playerId).first()).banned).toBe(1);
  });
  it('the invite_gone pushes have been delivered when the call returns', async () => {
    const { pair, challenge } = await import('./invite-kit.js');
    const { hubSeam } = await import('../../src/worker/notify.js');
    const { challenger, recipient } = await pair();
    await challenge(challenger, recipient);
    const delivered = [];
    const original = hubSeam.deliver;
    hubSeam.deliver = async (_e, playerId, message) => { await new Promise((r) => setTimeout(r, 60)); delivered.push({ to: playerId, ...message }); };
    try {
      await admin({ deviceId: challenger.deviceId, ban: true });
      expect(delivered).toContainEqual(expect.objectContaining({ to: recipient.playerId, type: 'invite_gone' }));
    } finally {
      hubSeam.deliver = original;
    }
  });
  it('a banned player waiting in the quick-match queue is taken out and never paired', async () => {
    const { SELF } = await import('cloudflare:test');
    const queue = async (device, ip) => {
      const res = await SELF.fetch('https://example.com/api/v1/h2h/quickmatch/ws', { headers: { Upgrade: 'websocket', 'cf-connecting-ip': ip } });
      const ws = res.webSocket; const frames = []; let close = null;
      ws.addEventListener('message', (e) => frames.push(JSON.parse(e.data)));
      ws.addEventListener('close', (e) => { close = e.code; });
      ws.accept();
      ws.send(JSON.stringify({ type: 'hello', deviceId: device.deviceId, deviceKey: device.deviceKey }));
      return { frames, closed: () => close };
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const bad = await mkDevice('Queue Ban'); const good = await mkDevice('Queue Good');
    const qb = await queue(bad, '10.87.0.1');
    await wait(150);
    expect(qb.frames.map((f) => f.type)).toEqual(['queued']);
    await admin({ deviceId: bad.deviceId, ban: true });
    await wait(100);
    expect(qb.closed()).toBe(4001);
    const qg = await queue(good, '10.87.0.2');
    await wait(200);
    expect(qg.frames.map((f) => f.type)).toEqual(['queued']); // not matched with the banned player
  });
});
