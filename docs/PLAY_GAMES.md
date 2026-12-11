# Google Play Games sign-in (Android, optional)

Sign-in is optional and starts only from the Settings row, where Game Center lives on iOS. Nothing asks on first run,
and the game is unchanged without it.

## Two builds

| Flavor | For | Play Games |
| --- | --- | --- |
| `play` | Google Play | Includes `play-services-games-v2`; active only when a project id is supplied |
| `github` | GitHub / Obtainium APK | No Google services; always `not_configured` |

Both use the application id `com.brewdadlabs.stinkdoku` (the debug build adds `.debug`).

## Gradle tasks

| Task | Output |
| --- | --- |
| `bundlePlayRelease` | Play AAB |
| `assembleGithubRelease` | GitHub APK (signed with the upload key) |
| `assemblePlayDebug`, `assembleGithubDebug` | Debug APKs |
| `copyNamedPlayDebugApk`, `copyNamedPlayReleaseApk`, `copyNamedGithubDebugApk`, `copyNamedGithubReleaseApk` | `build/outputs/named/StinkDoku-<version>-<build>-<flavor>-<type>.apk` (run after the matching `assemble` task) |

Release tasks still fail without the upload key.

## Project id

The Play Games project id is digits only and is never committed. Supply it at build time with the Gradle property
`stinkdokuPlayGamesProjectId` (for example in `~/.gradle/gradle.properties`) or the environment variable
`STINKDOKU_PLAY_GAMES_PROJECT_ID`. Empty (the default) keeps Play Games `not_configured`.

## What has to exist in the Play Console

1. A Play Games Services project for the app, and its numeric project id.
2. OAuth Android clients for the app-signing SHA-1 and for the upload-key SHA-1, under that project.
3. The OAuth consent screen.

The player id is shared with the game only to match friends by hashed id. Verified identity (a server-side claim, as
Game Center has) is not part of this build.
