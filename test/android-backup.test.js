// Android backup rules: the file that holds the server credential (Capacitor's Preferences file) stays out of cloud
// backup and phone-to-phone transfer, and the save copy (StinkDokuBackup.xml) is not excluded, so it is backed up.
import { describe, expect, it } from 'vitest';
import fullBackup from '../android/app/src/main/res/xml/backup_rules.xml?raw';
import extraction from '../android/app/src/main/res/xml/data_extraction_rules.xml?raw';
import plugin from '../android/app/src/main/java/com/brewdadlabs/stinkdoku/GameServicesPlugin.java?raw';

describe('Android backup rules', () => {
  for (const [name, xml] of [['backup_rules.xml', fullBackup], ['data_extraction_rules.xml', extraction]]) {
    it(`${name} keeps the credential out and lets the save copy in`, () => {
      expect(xml).toMatch(/<exclude domain="sharedpref" path="CapacitorStorage\.xml" \/>/);
      expect(xml).not.toMatch(/<exclude[^>]*StinkDokuBackup/);
      expect(xml).not.toMatch(/<include/); // any include would turn the rule into "only these files"
    });
  }

  it('the native plugin writes and reads the save copy in StinkDokuBackup', () => {
    expect(plugin).toMatch(/"StinkDokuBackup"/);
    expect(plugin).toMatch(/public void backupSave\(PluginCall call\)/);
    expect(plugin).toMatch(/public void restoreSave\(PluginCall call\)/);
  });
});
