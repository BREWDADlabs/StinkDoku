// The Android install section of the README and the store listing text in fastlane/metadata/android/en-US (read by
// IzzyOnDroid and F-Droid): both the stores' routes, the limits of the listing fields, and the words the game never uses.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import readme from '../README.md?raw';
import { findCredit } from './no-credit.mjs';

const DIR = 'fastlane/metadata/android/en-US';
const read = (file) => readFileSync(`${DIR}/${file}`, 'utf8');
const installSection = () => /^## Install on Android\n([\s\S]*?)(?=^## )/m.exec(readme)?.[1] ?? '';
// What a listing or the README never says: the old puzzle's name, a hedge the game does not use, a school's credit.
const BANNED = [/sudoku/i, /\ba statement\b/i, /family[- ]friendly/i, /for kids/i, /\b(claude|anthropic|openai|chatgpt|codex)\b/i];
const clean = (text) => BANNED.every((re) => !re.test(text)) && !findCredit(text, { strict: true });

describe('the README says how to install on Android', () => {
  it('names both routes: Google Play and the APK on the latest GitHub release', () => {
    const section = installSection();
    expect(section).toContain('https://play.google.com/store/apps/details?id=com.brewdadlabs.stinkdoku');
    expect(section).toContain('https://github.com/BREWDADlabs/StinkDoku/releases/latest');
  });
  it('says Obtainium, and other apps that read GitHub releases, can keep the APK updated', () => {
    expect(installSection()).toMatch(/Obtainium/);
    expect(installSection()).toMatch(/GitHub releases/);
  });
  it('says the two versions are signed with different keys, so one cannot be updated into the other', () => {
    expect(installSection()).toMatch(/different keys/);
    expect(installSection()).toMatch(/uninstall/);
  });
  it('uses none of the words the game never uses', () => {
    expect(clean(installSection())).toBe(true);
  });
});

describe('the store listing text for IzzyOnDroid and F-Droid', () => {
  it('has a title, a short and a full description inside the stores\' limits', () => {
    expect(read('title.txt').trim()).toBe('StinkDoku');
    const short = read('short_description.txt').trim();
    expect(short).toBe('A logic puzzle with nine stinky dragons. No ads, nothing for sale, just play.');
    expect(short.length).toBeLessThanOrEqual(80);
    const full = read('full_description.txt');
    expect(full.length).toBeLessThanOrEqual(4000);
    expect(full).toContain('StinkDoku is just a game: no ads, no tracking, nothing for sale, and it never asks who you are.');
  });
  it('says what is left out, and leaves out the Apple-only line', () => {
    const full = read('full_description.txt');
    expect(full).toMatch(/WHAT YOU WON'T FIND/);
    expect(full).not.toMatch(/Game Center/);
  });
  it('has changelogs named by version code, each short enough for the listing (500 bytes)', () => {
    const files = readdirSync(`${DIR}/changelogs`);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(file, file).toMatch(/^\d+\.txt$/);
      expect(Buffer.byteLength(readFileSync(`${DIR}/changelogs/${file}`, 'utf8')), file).toBeLessThanOrEqual(500);
    }
  });
  it('uses none of the words the game never uses, in any listing file', () => {
    for (const file of ['title.txt', 'short_description.txt', 'full_description.txt', ...readdirSync(`${DIR}/changelogs`).map((f) => `changelogs/${f}`)]) {
      expect(clean(read(file)), file).toBe(true);
    }
  });
  it('holds no pictures: the icon and screenshots are art, and the art is not in this repository', () => {
    expect(existsSync(`${DIR}/images`)).toBe(false);
  });
});
