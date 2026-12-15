import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Google Play Games sign-in is optional and only in the Play build. The GitHub / Obtainium APK carries no Google services,
// the Games project id is read from configuration (empty until the Play Console project exists, which keeps the game
// "not configured"), and nothing in the repo is a secret. The Java and the Gradle files cannot be compiled by these tests
// (the Android lead builds both flavors), so they pin the shape.
const gradle = readFileSync('android/app/build.gradle', 'utf8');
const read = (p) => readFileSync(p, 'utf8');
const javaDir = 'android/app/src/main/java/com/brewdadlabs/stinkdoku';

describe('two Android flavors', () => {
  it('are called play and github, in one dimension, with the same application id', () => {
    expect(gradle).toMatch(/flavorDimensions\s*(\+=|=)?\s*['"]store['"]/);
    expect(gradle).toMatch(/productFlavors\s*\{[\s\S]*\bplay\s*\{[\s\S]*\bgithub\s*\{/);
    expect(gradle).not.toMatch(/applicationId\s+["']com\.brewdadlabs\.stinkdoku\.(play|github)/);
  });
  it('give only the play flavor the Play Games library', () => {
    expect(gradle).toMatch(/playImplementation\s+["']com\.google\.android\.gms:play-services-games-v2:/);
    expect(gradle).not.toMatch(/^\s*implementation\s+["']com\.google\.android\.gms/m);
    expect(gradle).not.toMatch(/githubImplementation\s+["']com\.google\.android\.gms/);
  });
  it('read the Games project id from configuration and never hold a number in the repo', () => {
    expect(gradle).toMatch(/stinkdokuPlayGamesProjectId|STINKDOKU_PLAY_GAMES_PROJECT_ID/);
    expect(gradle).toMatch(/resValue\s+["']string["']\s*,\s*["']play_games_project_id["']/);
    const everything = [gradle, ...walk('android/app/src').filter((f) => /\.(xml|java)$/.test(f)).map(read)].join('\n');
    expect(everything).not.toMatch(/play_games_project_id["'>]\s*[^<"']*\d{6,}/);
    expect(everything).not.toMatch(/AIza[0-9A-Za-z_-]{20,}|GOCSPX-|client_secret/);
  });
  it('declare the Games APP_ID meta-data only in the play flavor\'s manifest', () => {
    expect(existsSync('android/app/src/play/AndroidManifest.xml')).toBe(true);
    expect(read('android/app/src/play/AndroidManifest.xml')).toContain('com.google.android.gms.games.APP_ID');
    expect(read('android/app/src/main/AndroidManifest.xml')).not.toContain('com.google.android.gms');
    expect(existsSync('android/app/src/github/AndroidManifest.xml') ? read('android/app/src/github/AndroidManifest.xml') : '').not.toContain('com.google.android.gms');
  });
  it('keep the Play Games library from starting by itself at launch: its start-up provider is removed, and the SDK starts only when the player signs in', () => {
    const manifest = read('android/app/src/play/AndroidManifest.xml');
    expect(manifest).toContain('xmlns:tools="http://schemas.android.com/tools"');
    expect(manifest).toMatch(/<provider[^>]*com\.google\.android\.gms\.games\.provider\.PlayGamesInitProvider[^>]*tools:node="remove"/);
    const bridge = read('android/app/src/play/java/com/brewdadlabs/stinkdoku/PlayGamesBridges.java');
    expect(bridge).toContain('PlayGamesSdk.initialize');
    expect(bridge.indexOf('PlayGamesSdk.initialize')).toBeGreaterThan(bridge.indexOf('public void signIn'));
  });
  it('keep the release-signing guard for flavored release tasks', () => {
    expect(gradle).toMatch(/\(bundle\|assemble\|package\)\\w\*Release/);
  });
});

describe('the plugin', () => {
  it('keeps one GameServices plugin that asks a flavor-specific bridge, and imports no Google class in main', () => {
    const plugin = read(join(javaDir, 'GameServicesPlugin.java'));
    expect(plugin).toContain('PlayGamesBridge');
    expect(plugin).not.toContain('com.google.android.gms');
    for (const flavor of ['play', 'github']) expect(existsSync(`android/app/src/${flavor}/java/com/brewdadlabs/stinkdoku/PlayGamesBridges.java`)).toBe(true);
    expect(read('android/app/src/play/java/com/brewdadlabs/stinkdoku/PlayGamesBridges.java')).toContain('PlayGames.getGamesSignInClient');
    expect(read('android/app/src/play/java/com/brewdadlabs/stinkdoku/PlayGamesBridges.java')).toContain('getCurrentPlayer');
    expect(read('android/app/src/github/java/com/brewdadlabs/stinkdoku/PlayGamesBridges.java')).not.toContain('com.google.android.gms');
  });
  it('stays not_configured when there is no project id, and keeps the result shapes the game reads', () => {
    const plugin = read(join(javaDir, 'GameServicesPlugin.java'));
    expect(plugin).toContain('not_configured');
    for (const key of ['available', 'platform', 'reason', 'signedIn', 'displayName', 'playerId']) expect(plugin).toContain(`"${key}"`);
  });
});

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
