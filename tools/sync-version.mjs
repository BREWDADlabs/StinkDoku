// Copies the app version from package.json into the Xcode project (`npm run version:sync`): `version` becomes
// MARKETING_VERSION and `build` becomes CURRENT_PROJECT_VERSION, in every build configuration. Android reads
// package.json directly (android/app/build.gradle), so only iOS needs this.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const pbx = join(root, "ios/App/App.xcodeproj/project.pbxproj");
let t = readFileSync(pbx, "utf8");
t = t.replace(
  /MARKETING_VERSION = [^;]+;/g,
  "MARKETING_VERSION = " + pkg.version + ";"
);
t = t.replace(
  /CURRENT_PROJECT_VERSION = [^;]+;/g,
  "CURRENT_PROJECT_VERSION = " + (pkg.build ?? 1) + ";"
);
writeFileSync(pbx, t);
console.log("synced iOS " + pkg.version + " (build " + (pkg.build ?? 1) + ")");
