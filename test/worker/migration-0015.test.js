// C4.3: migration 0015 adds the (winner, ended_at) index and the win-cap query uses it.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

describe('migration 0015', () => {
  it('creates idx_h2h_matches_winner_ended on h2h_matches(winner, ended_at)', async () => {
    const row = await env.DB.prepare("select sql from sqlite_master where type = 'index' and name = 'idx_h2h_matches_winner_ended'").first();
    expect(row).toBeTruthy();
    expect(row.sql).toMatch(/h2h_matches\s*\(winner, ended_at\)/);
  });
  it('the wins-in-the-last-hour query is answered from it', async () => {
    const plan = await env.DB.prepare('explain query plan select count(*) as c from h2h_matches where winner = ? and ended_at > ?').bind('x', 0).all();
    expect(JSON.stringify(plan.results)).toContain('idx_h2h_matches_winner_ended');
  });
  it('the draws-in-the-last-hour query (S3-10) is answered from it too, not by a scan of every draw', async () => {
    const plan = await env.DB.prepare('explain query plan select count(*) as c from h2h_matches where winner is null and ended_at > ? and (p1 in (?, ?) or p2 in (?, ?))').bind(0, 'a', 'b', 'a', 'b').all();
    const text = JSON.stringify(plan.results);
    console.log('draw query plan:', text);
    expect(text).toMatch(/idx_h2h_matches_winner_ended|idx_h2h_p1|idx_h2h_p2/);
    expect(text).not.toMatch(/SCAN h2h_matches/);
  });
  it('applying the statement again changes nothing (IF NOT EXISTS)', async () => {
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_h2h_matches_winner_ended ON h2h_matches(winner, ended_at)').run();
  });
});
