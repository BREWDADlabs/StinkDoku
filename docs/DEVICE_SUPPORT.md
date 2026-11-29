# Supported devices

StinkDoku is a universal app: **iPhone, iPad, the folding iPhone (iPhone Duo, inner and outer display), Android phones and tablets, and the web.** The web view chooses its layout from the viewport's width and height only (`layoutMode()` in `app/src/core/layout.ts`), never from a device model, user agent or orientation string, so a foldable needs no special-case layout code. The iOS target is `TARGETED_DEVICE_FAMILY = "1,2"` (iPhone and iPad).

## Orientation

- **Regular iPhones are portrait only**: the game has no short-landscape layout. `Info.plist` lists landscape for the iPhone family because the folding iPhone needs it; the lock is applied in code (`StinkDokuBridgeViewController` in `ios/App/App/GameServicesPlugin.swift`). The folding iPhone's closed outer screen is held upright too, like any iPhone. A resizable scene may ignore `supportedInterfaceOrientations`, so a phone-sized scene (shorter side under 600 points) also sets `prefersInterfaceOrientationLocked` (iOS 26 and later). The open inner screen is larger, is never locked, and turns. Checked on the Duo simulator: closed and turned, the app stays upright; open and turned, it turns.
- **iPad** rotates to all four orientations. On iPadOS before 15.4 the app asks to stay upright, but iPadOS does not consult that for an app that supports multitasking (this one does), so the iPad still turns. What keeps the sideways layout working on those versions, which lack the `dvh` unit, is the stylesheets' `vh` fallback (`--vh-full` in `tokens.css`). Not checked on a real iPadOS 15.0 to 15.3 device.
- **Android**: phones stay in portrait; tablets and foldables, where the shortest side is 600 dp or more, keep every orientation (`MainActivity.java`).

## iPhone Duo

| Posture | CSS viewport | Layout | Notes |
|---|---|---|---|
| Outer display (always upright) | 466 × 678 | `stacked` | The OS reports a large right-hand inset here (`env(safe-area-inset-right)` ≈ 84 px, the camera); the header keeps the title clear of the icons. |
| Inner display, portrait | 669 × 951 | `stacked` (board grows) | Top inset ≈ 82 px (status bar). |
| Inner display, landscape | 951 × 669 | `side` (board and control panel) | |

**How it is checked**

- **Unit tests:** `app/src/core/layout.test.ts`, "iPhone Duo (CSS px viewports)": outer, inner portrait, inner landscape, minimum board size.
- **Hints on the inner screen held upright** (`app/e2e/duo-hints.spec.ts`, all postures, Chromium): under the board a tablet-shaped upright screen has only about 9.5 rem, and a hint laid out in one block makes the page taller than the screen (by 20 px, or 41 px with a three-line chain sentence), which cuts the toolbar off. So the hint panel is laid out in two rows (the sentence, then the dragon with the buttons) and is limited to the room under the board, with scrolling inside the panel as a last resort.
- **Short-screen fit** (`app/e2e/duo-postures.spec.ts`, all three postures, Chromium and WebKit): on the outer screen Home, Tutorial 1 with the coach and the win picture fit without scrolling, with and without the 84 px camera inset. On short upright screens (under 700 px tall) the tools are put away while the win picture shows, and sheets and toasts keep clear of a side inset. The inner landscape insets in that spec (24 / 20 px) are assumed, not measured.
- **On the simulator** (`ios/App/AppUITests/AppUITests.swift`): the on-device UI tests skip their rotation test on a Duo simulator, because the simulator does not turn the interface when a UI test sets the orientation. Rotation on the Duo is checked by hand (turning the simulator's hardware), and the native rule is pinned by `test/native-orientation.test.js`.

**Not verified**

- **A real Duo.** Everything above is the simulator and browser emulation. The web view has no hinge or viewport-segment API and the simulator reports one flat display, so content is kept clear of the camera and hinge only through `env(safe-area-inset-*)`. Re-check fold, unfold and rotation on a device.
- **Partially folded pose:** the simulator reports the same inner display size as fully unfolded, so it has no layout of its own.
- **Safe-area insets in the browser checks** are set by the specs, not reported by an OS.

**Store screenshots.** Apple's Duo program gives the Duo badge to apps whose Duo screenshots or app previews are uploaded in App Store Connect; they must fill the screen in every pose, including partially folded, and respect the camera and hinge regions. Screenshot sizes: outer 1398 × 2034 or 2034 × 1398, inner 2007 × 2853 or 2853 × 2007. Confirm the accepted sizes in the App Store Connect upload screen before producing them.

## iPhone and iPad

- iPhone: stacked layout; store frames are 1320 × 2868.
- iPad: universal build; stacked in portrait, side layout in landscape; store frames are 2064 × 2752 portrait and 2752 × 2064 landscape.

## Oldest iOS, and what the CSS may use

- The iOS project's deployment target is **iOS 15.0**. The build's CSS target (`build.cssTarget` in `app/vite.config.ts`) is set to match: without it the minifier writes media queries as ranges (`(width>=600px)`), which Safari before 16.4 skips, so every size rule would be lost on iOS 15 and early 16.
- Not on iOS 15: container queries (16.0), `color-mix()` (16.2), the `inert` attribute (15.5), `dvh` and `:has()` (both 15.4). Layout must not depend on them: use a media query, or give a fallback line first (`height: 100vh; height: 100dvh`).
- Tablet layouts (Home, Daily, Play a friend, Friends, Levels) start at 600 x 600 CSS px and use media queries only; Home goes to two halves side by side from 900 px wide in landscape. Checked by `app/e2e/layout-sizes.spec.ts`.
