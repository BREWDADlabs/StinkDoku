// The public privacy, delete, about and support pages say what the game really does. These are the facts the store
// privacy answers are matched against, so a change in behavior must change the page, and this test, together.
import { describe, expect, it } from 'vitest';
import { findCredit } from '../tools/no-credit.mjs';
import privacy from '../app/static/privacy.html?raw';
import deletePage from '../app/static/delete-data.html?raw';
import about from '../app/static/about.html?raw';
import support from '../app/static/support.html?raw';
import gradle from '../android/app/build.gradle?raw';

const pages = { privacy, deletePage, about, support };
const updated = (html) => html.match(/Last updated (\d{4}-\d\d-\d\d)\./)?.[1];

describe('public pages', () => {
  it('carry one "Last updated" date', () => {
    const dates = Object.values(pages).map(updated);
    expect(dates.every(Boolean)).toBe(true);
    expect(new Set(dates).size).toBe(1);
  });

  it('never use the retired feature names', () => {
    for (const html of Object.values(pages)) {
      expect(html).not.toMatch(/sudoku/i);
      expect(html).not.toMatch(/Dragon Finder/);
    }
  });

  it('the pages say every nickname is an assigned dragon name: no typed or Game Center names', () => {
    expect(privacy).toContain('always an assigned dragon name');
    expect(privacy).toContain('Typed names and Game Center or Play Games names are not used as nicknames');
    expect(privacy).not.toMatch(/agree to use your Game Center display name|Game Center name the player agrees/);
    expect(about).toContain('A nickname is always an assigned dragon name.');
    expect(privacy).not.toMatch(/custom (nick)?name/i);
    expect(about).not.toMatch(/custom name/i);
  });

  it('the privacy page names friend requests, what friends see, online status, challenges, the picture server and the Android backup', () => {
    expect(privacy).toContain('friend requests');
    expect(privacy).toMatch(/your best streak, whether you played today/);
    expect(privacy).toContain('Show friends when I’m online');
    expect(privacy).toContain('Let friends challenge me');
    expect(privacy).toContain('Amazon CloudFront');
    expect(privacy).toMatch(/never includes the secret that identifies this install/);
    expect(privacy).toMatch(/stays until Android’s next backup/);
    expect(deletePage).toMatch(/stays until Android’s next backup/);
  });

  it('the delete page asks for the friend code, and says what really stays', () => {
    expect(deletePage).toMatch(/Include your <strong>friend code<\/strong>/);
    expect(deletePage).not.toContain('The game database itself keeps nothing after deletion.');
    expect(deletePage).toContain('Apart from the head-to-head matches above');
  });

  it('every page carries the one credit line, and nothing names anyone else', () => {
    for (const html of Object.values(pages)) {
      expect(html).toContain('Made by BREWDad Labs.');
      expect(findCredit(html, { strict: true })).toBe(false);
    }
  });
});

describe('wording the review changed', () => {
  it('says what Delete my data leaves on other devices, and when an online id is created', () => {
    expect(privacy).toContain('gets a new random id with no link to the deleted record');
    expect(privacy).toContain('An online id is created the first time you use an online feature');
    expect(privacy).toContain('a room, a friend invitation or a match queue');
  });

  it('names iPhone backups and the database recovery history', () => {
    expect(privacy).toContain('On iPhone, an iCloud or computer backup');
    expect(privacy).toContain('recovery history for a limited time');
  });

  it('discloses the Daily Race timed log and the best time on each level', () => {
    expect(privacy).toContain('timed log');
    expect(privacy).toContain('best time on each level');
  });

  it('gives the real times for presence, link codes, invitations and declined requests', () => {
    expect(privacy).toContain('four minutes, renewed while you stay connected');
    expect(privacy).toContain('A link code expires after 10 minutes');
    expect(privacy).toContain('A declined friend request is remembered for 30 days');
  });

  it('says "for everyone" and not directed at children, on the privacy and about pages', () => {
    expect(privacy).toContain('a puzzle game for everyone');
    expect(privacy).toContain('directed at children under 13');
    expect(about).toContain('The game is for everyone');
    expect(`${privacy}${about}`).not.toMatch(/all[- ]ages/i);
  });

  it('release check: a build that sets a Play Games project id by default must say so on the privacy page', () => {
    const literalDefault = /findProperty\('stinkdokuPlayGamesProjectId'\)\s*\?:[^\n]*\?:\s*['"][^'"\s]+['"]/.test(gradle);
    if (literalDefault) expect(privacy).toMatch(/Play Games sign-in|sign in to Google Play Games/i);
    else expect(privacy).not.toMatch(/uses Google Play Games sign-in/i);
  });
});
