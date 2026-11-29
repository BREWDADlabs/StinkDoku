import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { ADJECTIVES, DRAGON_WORDS, isPresetNickname } from '../../src/worker/nickname.js';
import countSql from '../../tools/sql/0011-count.sql?raw';

// Players get an assigned name (Adjective DragonWord NN) and nothing else: typed names and Game Center names are
// refused, and migration 0011 replaces every other name stored before.
const BASE = 'https://example.com/api/v1';
const migration = env.TEST_MIGRATIONS.find((m) => m.name === '0011_assigned_names.sql');

let clientIp = 0;
async function register(body = {}) {
  clientIp += 1;
  return SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.11.0.${clientIp}` },
    body: JSON.stringify(body),
  });
}
const auth = (d) => ({ Authorization: `Device ${d.deviceId}.${d.deviceKey}`, 'Content-Type': 'application/json' });
const putName = (d, body) => SELF.fetch(`${BASE}/device/nickname`, { method: 'PUT', headers: auth(d), body: JSON.stringify(body) });
const playerOf = async (deviceId) => (await env.DB.prepare('select player_id from devices where id = ?').bind(deviceId).first()).player_id;
const verifyGameCenter = (playerId) =>
  env.DB.prepare("insert into platform_identities (platform, id_hash, player_id, created_at) values ('ios', ?, ?, 1)").bind(`hash-${playerId}`, playerId).run();
const nicknameOf = async (playerId) => (await env.DB.prepare('select nickname from players where id = ?').bind(playerId).first()).nickname;

describe('typed nicknames are switched off', () => {
  it('the deployed setting is off', () => {
    expect(env.ALLOW_CUSTOM_NICKNAMES).toBe('false');
  });

  it('refuses a typed name when registering and when renaming', async () => {
    expect((await register({ nickname: 'Dragon Fan 99' })).status).toBe(400);
    const device = await (await register()).json();
    const res = await putName(device, { nickname: 'Dragon Fan 99' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_nickname');
    expect(await nicknameOf(await playerOf(device.deviceId))).toBe(device.nickname);
  });

  it('still takes an assigned name', async () => {
    const device = await (await register()).json();
    const res = await putName(device, { nickname: 'Puffy Snortwing 42' });
    expect(res.status).toBe(200);
    expect((await res.json()).nickname).toBe('Puffy Snortwing 42');
  });

  it('the options say typing is off', async () => {
    expect((await (await SELF.fetch(`${BASE}/nicknames/options`)).json()).customAllowed).toBe(false);
  });
});

describe('Game Center names are not taken either', () => {
  it('refuses any text that is not an assigned name, with source "gamecenter", even from a verified Game Center account', async () => {
    const device = await (await register()).json();
    await verifyGameCenter(await playerOf(device.deviceId));
    for (const nickname of ['Dragon Fan 99', 'call 5551234567', 'Real Name']) {
      expect((await putName(device, { nickname, source: 'gamecenter' })).status).toBe(400);
    }
    expect(await nicknameOf(await playerOf(device.deviceId))).toBe(device.nickname);
  });

  it('a verified Game Center player can still pick another assigned name', async () => {
    const device = await (await register()).json();
    await verifyGameCenter(await playerOf(device.deviceId));
    expect((await putName(device, { nickname: 'Puffy Snortwing 42', source: 'gamecenter' })).status).toBe(200);
  });
});

describe('migration 0011: stored typed names', () => {
  // Only the data statements; the test database already ran the whole file once.
  const replaceTyped = async () => {
    for (const q of migration.queries.filter((s) => /^\s*(--[^\n]*\n\s*)*(CREATE TABLE _assigned|INSERT INTO _assigned|UPDATE players|DROP TABLE _assigned)/i.test(s))) await env.DB.prepare(q).run();
  };

  it('keeps the word lists of src/worker/nickname.js', () => {
    const sql = migration.queries.join('\n');
    const listed = (table) => [...sql.matchAll(new RegExp(`\\('${table}', '([A-Za-z]+)'\\)`, 'g'))].map((m) => m[1]);
    expect(listed('adjective')).toEqual(ADJECTIVES);
    expect(listed('dragon')).toEqual(DRAGON_WORDS);
  });

  it('replaces every name that is not assigned, Game Center players included, and keeps the player and assigned names', async () => {
    const typed = await createDevice(env, 'Puffy Snortwing 01');
    const friend = await createDevice(env, 'Sleepy Dozywing 07');
    const gc = await createDevice(env, 'Puffy Snortwing 02');
    await env.DB.batch([
      env.DB.prepare("update players set nickname = 'My Real Name', streak = 5, best_streak = 9 where id = ?").bind(typed.playerId),
      env.DB.prepare("update players set nickname = 'Dragon Fan 99' where id = ?").bind(gc.playerId),
      env.DB.prepare('insert into friends (player_id, friend_id, source, created_at) values (?, ?, ?, 1), (?, ?, ?, 1)')
        .bind(typed.playerId, friend.playerId, 'code', friend.playerId, typed.playerId, 'code'),
    ]);
    await verifyGameCenter(gc.playerId);

    await replaceTyped();

    const row = await env.DB.prepare('select nickname, streak, best_streak from players where id = ?').bind(typed.playerId).first();
    expect(row.nickname).not.toBe('My Real Name');
    expect(isPresetNickname(row.nickname)).toBe(true);
    expect([row.streak, row.best_streak]).toEqual([5, 9]);
    expect((await env.DB.prepare('select count(*) as c from friends where player_id = ? or friend_id = ?').bind(typed.playerId, typed.playerId).first()).c).toBe(2);
    expect(await nicknameOf(friend.playerId)).toBe('Sleepy Dozywing 07');
    expect(isPresetNickname(await nicknameOf(gc.playerId))).toBe(true);
    expect((await env.DB.prepare("select count(*) as c from sqlite_master where name like '\\_assigned%' escape '\\'").first()).c).toBe(0);
  });

  it('the read-only count (tools/sql/0011-count.sql) matches what the migration changes', async () => {
    const assigned = await createDevice(env, 'Bubbly Waffleclaw 55');
    const typed = await createDevice(env, 'Puffy Snortwing 04');
    const gcTyped = await createDevice(env, 'Puffy Snortwing 05');
    const gcAssigned = await createDevice(env, 'Zippy Nibbletail 31');
    await env.DB.prepare("update players set nickname = 'Not A Preset 12' where id = ?").bind(typed.playerId).run();
    await env.DB.prepare("update players set nickname = 'Lowercase puffy snortwing 01' where id = ?").bind(gcTyped.playerId).run();
    await verifyGameCenter(gcTyped.playerId);
    await verifyGameCenter(gcAssigned.playerId);

    expect(countSql).not.toMatch(/\b(insert|update|delete|drop|create|alter)\b/i);
    const counted = Object.fromEntries((await env.DB.prepare(countSql).all()).results.map((r) => [r.outcome, r.players]));
    const before = new Map((await env.DB.prepare('select id, nickname from players').all()).results.map((r) => [r.id, r.nickname]));
    await replaceTyped();
    const after = (await env.DB.prepare('select id, nickname from players').all()).results;
    const replaced = after.filter((r) => before.get(r.id) !== r.nickname).length;
    const gc = new Set((await env.DB.prepare("select player_id from platform_identities where platform = 'ios'").all()).results.map((r) => r.player_id));
    expect(gc.size).toBeGreaterThan(0);

    expect(replaced).toBeGreaterThan(0);
    expect(counted.replaced ?? 0).toBe(replaced);
    expect(counted.kept_game_center).toBeUndefined();
    expect(counted.kept_assigned ?? 0).toBe(after.length - replaced);
    expect(isPresetNickname(await nicknameOf(gcTyped.playerId))).toBe(true);
    expect(await nicknameOf(assigned.playerId)).toBe('Bubbly Waffleclaw 55');
  });

  it('gives each replaced player a name of its own', async () => {
    const ids = [];
    for (let i = 0; i < 12; i += 1) ids.push((await createDevice(env, 'Puffy Snortwing 03')).playerId);
    for (const id of ids) await env.DB.prepare("update players set nickname = 'Typed Name' where id = ?").bind(id).run();
    await replaceTyped();
    const names = await Promise.all(ids.map(nicknameOf));
    for (const n of names) expect(isPresetNickname(n)).toBe(true);
    expect(new Set(names).size).toBeGreaterThan(6);
  });
});
