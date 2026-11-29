import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { testerCode } from '../../src/worker/tester-code.js';
// The frozen copy of the old client rule, whose salt is public.
import { dailyCode as oldPublicCode } from '../../test/legacy/js/gate.js';

const URL_ = 'https://example.com/api/v1/tester/check';
const SECRET = 'test-only-tester-code-secret-for-the-tests';
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const TODAY = '2026-11-28';
const YESTERDAY = '2026-11-27';

let ip = 0;
const permit = { limit: async () => ({ success: true }) };
function check(code, extraEnv = {}, address = `198.51.100.${(ip = (ip % 250) + 1)}`) {
  return worker.fetch(
    new Request(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': address }, body: JSON.stringify({ code }) }),
    { ...env, TESTER_CODE_SECRET: SECRET, NOW_OVERRIDE: String(NOW), RL_REGISTER: permit, ...extraEnv },
    {},
  );
}
const answer = async (res) => ({ status: res.status, body: await res.json() });

describe('POST /api/v1/tester/check', () => {
  it('says yes to today\'s code made from the secret (any case, spaces trimmed)', async () => {
    const code = await testerCode(SECRET, TODAY);
    expect(code).toMatch(/^[a-z]+-[a-z]+-[a-z]+-\d{2}$/);
    expect(await answer(await check(code))).toEqual({ status: 200, body: { ok: true } });
    expect((await answer(await check(`  ${code.toUpperCase()} `))).body).toEqual({ ok: true });
  });

  it('says no to yesterday\'s code, to tomorrow\'s, and to a code made with another secret', async () => {
    for (const code of [await testerCode(SECRET, YESTERDAY), await testerCode(SECRET, '2026-11-29'), await testerCode(`${SECRET}x`, TODAY)]) {
      expect(await answer(await check(code))).toEqual({ status: 200, body: { ok: false } });
    }
  });

  it('says no to the codes the old public salt gives, today and yesterday', async () => {
    for (const day of [TODAY, YESTERDAY]) {
      expect(await answer(await check(oldPublicCode(day)))).toEqual({ status: 200, body: { ok: false } });
    }
  });

  it('says no to an empty, missing, too long or non-text code', async () => {
    const today = await testerCode(SECRET, TODAY);
    for (const code of ['', undefined, null, 42, ['x'], `${today}${'x'.repeat(100)}`]) {
      expect((await answer(await check(code))).body).toEqual({ ok: false });
    }
  });

  it('without TESTER_CODE_SECRET (or with a short one) the answer is always no', async () => {
    for (const secret of [undefined, '', '   ', 'short']) {
      for (const code of [await testerCode(SECRET, TODAY), oldPublicCode(TODAY), await testerCode(secret || '', TODAY).catch(() => 'x')]) {
        const res = await check(code, { TESTER_CODE_SECRET: secret });
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.error).toBe('tester_disabled');
        expect(body.ok).not.toBe(true);
      }
    }
  });

  it('limits tries per client address, keyed by clientKey(request), five a minute', async () => {
    const keys = [];
    let used = 0;
    const limiter = { limit: async ({ key }) => { keys.push(key); used += 1; return { success: used <= 5 }; } };
    const statuses = [];
    for (let i = 0; i < 8; i++) statuses.push((await check(`guess-${i}`, { RL_REGISTER: limiter }, '203.0.113.5')).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429, 429]);
    // The right code is refused too while the address is over its limit.
    const limited = await check(await testerCode(SECRET, TODAY), { RL_REGISTER: limiter }, '203.0.113.5');
    expect(limited.status).toBe(429);
    expect((await limited.json()).ok).not.toBe(true);
    expect(new Set(keys)).toEqual(new Set(['tester-code:203.0.113.5']));
  });

  it('a request without a client address shares one key, so it is still limited', async () => {
    const keys = [];
    const limiter = { limit: async ({ key }) => { keys.push(key); return { success: false }; } };
    const res = await worker.fetch(
      new Request(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"code":"x"}' }),
      { ...env, TESTER_CODE_SECRET: SECRET, RL_REGISTER: limiter },
      {},
    );
    expect(res.status).toBe(429);
    expect(keys).toEqual(['tester-code:unknown']);
  });

  it('never sends the secret or the code back', async () => {
    const res = await check('wrong-code-11');
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(await testerCode(SECRET, TODAY));
  });
});
