import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// What a release names must agree everywhere it is written: the version in package.json is the one in the web app's constant,
// the About page and the Xcode project, and the build has its own Play changelog and the App Store notes say plain things.
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

describe(`version ${pkg.version} build ${pkg.build}`, () => {
  it('is the version the web app, the About page and the Xcode project carry', () => {
    expect(readFileSync('app/src/platform/config.ts', 'utf8')).toContain(`export const VERSION = '${pkg.version}';`);
    expect(readFileSync('app/static/about.html', 'utf8')).toContain(`<code id="aboutVersion">${pkg.version}</code>`);
    const marks = [...readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8').matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1]);
    expect(new Set(marks)).toEqual(new Set([pkg.version]));
    const builds = [...readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8').matchAll(/CURRENT_PROJECT_VERSION = ([^;]+);/g)].map((m) => m[1]);
    expect(new Set(builds)).toEqual(new Set([String(pkg.build)]));
  });
  it('has a Play changelog for its build, within Play\'s 500 characters', () => {
    const file = `fastlane/metadata/android/en-US/changelogs/${pkg.build}.txt`;
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8').length).toBeLessThanOrEqual(500);
  });
  it('has App Store notes that match the Play changelog and use plain words', () => {
    const play = readFileSync(`fastlane/metadata/android/en-US/changelogs/${pkg.build}.txt`, 'utf8');
    const store = readFileSync('fastlane/metadata/en-US/release_notes.txt', 'utf8');
    expect(store).toBe(play);
    expect(store.toLowerCase()).not.toMatch(/statement|family-friendly|for kids/);
  });
});
