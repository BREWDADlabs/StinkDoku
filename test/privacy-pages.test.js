// The public privacy, delete, about and support pages say what the game really does. These are the facts the store
// privacy answers are matched against, so a change in behavior must change the page, and this test, together.
import { describe, expect, it } from 'vitest';
import { findCredit } from '../tools/no-credit.mjs';
import privacy from '../app/static/privacy.html?raw';
import deletePage from '../app/static/delete-data.html?raw';
import about from '../app/static/about.html?raw';
import support from '../app/static/support.html?raw';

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
