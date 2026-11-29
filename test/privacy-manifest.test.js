import { describe, it, expect } from 'vitest';
import plist from '../ios/App/App/PrivacyInfo.xcprivacy?raw';
import appDelegate from '../ios/App/App/AppDelegate.swift?raw';
import prefs from '../node_modules/@capacitor/preferences/ios/Sources/PreferencesPlugin/Preferences.swift?raw';

// The manifest declares the required-reason API (UserDefaults, CA92.1) and the collected data
// types that match the published App Privacy label (all linked, none used for tracking, purpose app functionality).
describe('iOS required-reason privacy manifest', () => {
  it('declares UserDefaults CA92.1 for standard defaults in this app', () => {
    expect(appDelegate).toContain('UserDefaults.standard');
    expect(prefs).toContain('UserDefaults.standard');
    expect(prefs).not.toContain('suiteName');
    const accessed = plist.slice(plist.indexOf('NSPrivacyAccessedAPITypes'));
    expect(accessed).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
    expect(accessed).toContain('<string>CA92.1</string>');
  });

  it('keeps the tracking flag false and declares only the collected types of the privacy label', () => {
    expect(plist).toMatch(/NSPrivacyTracking<\/key>\s*<false\/>/);
    const types = [...plist.matchAll(/NSPrivacyCollectedDataType<\/key>\s*<string>([^<]+)<\/string>/g)].map((m) => m[1]).sort();
    expect(types).toEqual([
      'NSPrivacyCollectedDataTypeDeviceID',
      'NSPrivacyCollectedDataTypeOtherUsageData',
      'NSPrivacyCollectedDataTypeOtherUserContent',
      'NSPrivacyCollectedDataTypeProductInteraction',
      'NSPrivacyCollectedDataTypeUserID',
    ]);
    expect(plist).not.toMatch(/NSPrivacyCollectedDataTypeTracking<\/key>\s*<true\/>/);
    expect([...plist.matchAll(/NSPrivacyCollectedDataTypeTracking<\/key>\s*<(true|false)\/>/g)].every((m) => m[1] === 'false')).toBe(true);
  });
});
