import Foundation
import GameKit
import Capacitor
import WebKit

/**
 Optional Game Center sign-in.

 Real GameKit, but entirely optional: every method RESOLVES, never rejects, and reports
 `signedIn: false` with a reason when the player is not signed in to Game Center or the
 capability has not been enabled yet. Nothing about playing, racing or friending depends
 on it, so the app never blocks on sign-in.

 Enablement:
   1. Xcode → App target → Signing & Capabilities → + Capability → Game Center.
   2. App Store Connect → the app → Features → Game Center → enable it (leaderboard ids
      are not required by this plugin).

 GameKit is part of the OS, so the project compiles and runs without either step:
 sign-in simply resolves as `not_signed_in`.

 Friend matching never sends raw player ids: `app/src/platform/friends.ts` hashes them
 (sha256("<platform>:<id>")). The one exception is `getIdentity`: Apple's signature covers the
 team player id, so the server needs it for that single check; it stores only a hash of it.
 */
@objc(GameServicesPlugin)
public class GameServicesPlugin: CAPPlugin, CAPBridgedPlugin, GKGameCenterControllerDelegate {
    public let identifier = "GameServicesPlugin"
    public let jsName = "GameServices"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signOut", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getFriends", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getIdentity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restoreSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "submitScore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showLeaderboards", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deviceMemory", returnType: CAPPluginReturnPromise)
    ]

    /// The device's memory in bytes, so Home can choose how much animation to load.
    @objc func deviceMemory(_ call: CAPPluginCall) {
        call.resolve(["bytes": Double(ProcessInfo.processInfo.physicalMemory)])
    }

    @objc func isAvailable(_ call: CAPPluginCall) {
        let signedIn = GKLocalPlayer.local.isAuthenticated
        call.resolve([
            "available": true,
            "platform": "ios",
            "signedIn": signedIn,
            "reason": signedIn ? "ready" : "not_signed_in"
        ])
    }

    @objc func signIn(_ call: CAPPluginCall) {
        // GameKit calls back on an arbitrary thread, so every resolve goes via main.
        DispatchQueue.main.async {
            let player = GKLocalPlayer.local
            if player.isAuthenticated {
                call.resolve([
                    "signedIn": true,
                    "displayName": player.displayName,
                    "playerId": player.gamePlayerID,
                    "reason": "ok"
                ])
                return
            }
            // The handler can fire more than once (first with the sign-in UI, then with
            // the result), but a call may only be resolved once.
            var done = false
            self.signInInFlight = true
            func finish(_ result: [String: Any]) {
                if done { return }
                done = true
                self.signInInFlight = false
                call.resolve(result)
            }
            // Never leave the player on "Signing in…": without the Game Center
            // capability GameKit may never call back at all.
            // The timer is canceled once Apple's sign-in sheet is on screen: the player may take
            // longer than 20 s to type, and a timeout then would report a failure and ignore the result.
            let timeout = DispatchWorkItem { finish(["signedIn": false, "reason": "timeout"]) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: timeout)
            player.authenticateHandler = { viewController, error in
                DispatchQueue.main.async {
                    // A view controller means the system wants to present its sign-in UI;
                    // the handler is called again once the player finishes or cancels.
                    if let presented = viewController {
                        timeout.cancel()
                        self.bridge?.viewController?.present(presented, animated: true)
                        return
                    }
                    if player.isAuthenticated {
                        finish([
                            "signedIn": true,
                            "displayName": player.displayName,
                            "playerId": player.gamePlayerID,
                            "reason": "ok"
                        ])
                    } else {
                        finish([
                            "signedIn": false,
                            "reason": error == nil ? "cancelled" : "not_signed_in",
                            "detail": error?.localizedDescription ?? ""
                        ])
                    }
                }
            }
        }
    }

    @objc func signOut(_ call: CAPPluginCall) {
        // Game Center sign-out is controlled by the system, not by apps.
        call.resolve(["signedOut": false, "reason": "system_managed"])
    }

    /// Apple's signed proof that this device really is signed in to Game Center (used for
    /// cross-device auto-sync). The server checks Apple's signature, derives a one-way hash from
    /// the team player id and stores only that hash; the id itself is never stored. Resolves
    /// `ok: false` (never rejects) when the player is not signed in or Apple cannot sign.
    @objc func getIdentity(_ call: CAPPluginCall) {
        let player = GKLocalPlayer.local
        guard player.isAuthenticated else {
            call.resolve(["ok": false, "reason": "not_signed_in"])
            return
        }
        player.fetchItems(forIdentityVerificationSignature: { publicKeyURL, signature, salt, timestamp, error in
            DispatchQueue.main.async {
                guard error == nil, let url = publicKeyURL, let signature = signature, let salt = salt else {
                    call.resolve(["ok": false, "reason": "unavailable"])
                    return
                }
                call.resolve([
                    "ok": true,
                    "playerId": player.teamPlayerID,
                    "publicKeyUrl": url.absoluteString,
                    "signature": signature.base64EncodedString(),
                    "salt": salt.base64EncodedString(),
                    "timestamp": NSNumber(value: timestamp)
                ])
            }
        })
    }

    // MARK: - Leaderboards (docs/GAME_CENTER_LEADERBOARDS.md)
    //
    // Same rule as everything above: every method RESOLVES, never rejects. The JS side
    // (`app/src/platform/leaderboards.ts`) owns the offline queue and retries, so these only report
    // `ok` plus a `reason` it can act on (`not_signed_in` = keep it queued, `error` = count a try).

    /// True while `signIn` is showing Game Center's sign-in UI, so a silent restore does not take
    /// over `authenticateHandler` from it.
    private var signInInFlight = false

    /// Re-authenticates WITHOUT ever presenting Game Center's sign-in sheet: the handler's view
    /// controller is ignored, so a player who is not signed in is simply reported as not signed in.
    /// (A signed-in player is only authenticated after a handler has been installed in this process.)
    private func authenticateSilently(_ completion: @escaping (Bool) -> Void) {
        DispatchQueue.main.async {
            let player = GKLocalPlayer.local
            if player.isAuthenticated { completion(true); return }
            if self.signInInFlight { completion(false); return }
            var done = false
            func finish(_ ok: Bool) {
                if done { return }
                done = true
                completion(ok)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) { finish(player.isAuthenticated) }
            player.authenticateHandler = { viewController, _ in
                DispatchQueue.main.async {
                    // A view controller means "not signed in, here is the sign-in UI": do not show it.
                    if viewController != nil { finish(false); return }
                    finish(player.isAuthenticated)
                }
            }
        }
    }

    /// Quiet session restore after a launch. Resolves `{ signedIn }`; never shows UI.
    @objc func restoreSession(_ call: CAPPluginCall) {
        authenticateSilently { signedIn in
            call.resolve(["signedIn": signedIn, "reason": signedIn ? "ok" : "not_signed_in"])
        }
    }

    /// Submits `score` (an integer) to the leaderboard with vendor id `id`.
    @objc func submitScore(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty, let score = call.getInt("score") else {
            call.resolve(["ok": false, "reason": "bad_request"])
            return
        }
        authenticateSilently { signedIn in
            guard signedIn else {
                call.resolve(["ok": false, "reason": "not_signed_in"])
                return
            }
            GKLeaderboard.submitScore(score, context: 0, player: GKLocalPlayer.local, leaderboardIDs: [id]) { error in
                DispatchQueue.main.async {
                    if let error = error {
                        call.resolve(["ok": false, "reason": "error", "detail": error.localizedDescription])
                    } else {
                        call.resolve(["ok": true])
                    }
                }
            }
        }
    }

    /// Opens Apple's Game Center sheet on one board (`id`) or on the list of all boards.
    @objc func showLeaderboards(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        authenticateSilently { signedIn in
            guard signedIn else {
                call.resolve(["ok": false, "reason": "not_signed_in"])
                return
            }
            guard let host = self.bridge?.viewController else {
                call.resolve(["ok": false, "reason": "unavailable"])
                return
            }
            let sheet: GKGameCenterViewController
            if id.isEmpty {
                sheet = GKGameCenterViewController(state: .leaderboards)
            } else {
                // The daily board is recurring (one instance per UTC day); the others show all-time standings.
                sheet = GKGameCenterViewController(leaderboardID: id, playerScope: .global, timeScope: id.hasSuffix(".daily") ? .today : .allTime)
            }
            sheet.gameCenterDelegate = self
            host.present(sheet, animated: true)
            call.resolve(["ok": true])
        }
    }

    public func gameCenterViewControllerDidFinish(_ gameCenterViewController: GKGameCenterViewController) {
        gameCenterViewController.dismiss(animated: true)
    }

    @objc func getFriends(_ call: CAPPluginCall) {
        let player = GKLocalPlayer.local
        guard player.isAuthenticated else {
            call.resolve(["friends": []])
            return
        }
        // `teamPlayerId` is what the server verifies through Game Center (getIdentity), so the app
        // matches friends by its hash; `playerId` stays for apps that read it.
        player.loadFriends { friends, _ in
            let list = (friends ?? []).map { friend -> [String: String] in
                ["playerId": friend.gamePlayerID, "teamPlayerId": friend.teamPlayerID, "displayName": friend.displayName]
            }
            DispatchQueue.main.async {
                call.resolve(["friends": list])
            }
        }
    }
}

/**
 The app's bridge view controller.

 `cap sync` regenerates `capacitor.config.json`'s `packageClassList` from the installed
 npm plugins, so an app-local plugin cannot be registered that way. Registering in
 `capacitorDidLoad()` instead happens before the web view loads, which is exactly when
 the JS side needs `window.Capacitor.Plugins.GameServices` to exist.
 */
public class StinkDokuBridgeViewController: CAPBridgeViewController {
    // Every iPhone is held upright: the game has no short-landscape layout. Info.plist still lists landscape for the
    // iPhone family because the folding iPhone's open inner screen turns, like an iPad. A resizable app's scene may
    // ignore `supportedInterfaceOrientations`, so on iOS 26 and later the scene also asks the system to lock its
    // orientation while it is phone-sized (shorter side under 600 points): an iPhone, or the folding iPhone's closed
    // outer screen. The open inner screen is larger, so it is never locked and turns freely. iPad is untouched.
    // iPad on iPadOS before 15.4 asks to stay upright. iPadOS does not consult this for an app that supports
    // multitasking, as this one does, so in practice it has no effect there: what keeps the sideways layout working on
    // those versions, which lack the dvh unit, is the stylesheets' vh fallback (--vh-full in tokens.css). The rule is
    // kept because it is harmless and would apply if the app ever stopped supporting multitasking.
    open override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        let allowed = super.supportedInterfaceOrientations
        switch traitCollection.userInterfaceIdiom {
        case .phone:
            return .portrait
        case .pad:
            if #available(iOS 15.4, *) { return allowed }
            return [.portrait, .portraitUpsideDown]
        default:
            return allowed
        }
    }

    /// Shorter side, in points, below which a phone scene is held upright.
    private static let uprightBelow: CGFloat = 600
    private var lockedUpright = false

    @available(iOS 26.0, *)
    open override var prefersInterfaceOrientationLocked: Bool { lockedUpright }

    open override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size
        let lock = traitCollection.userInterfaceIdiom == .phone && min(size.width, size.height) < Self.uprightBelow
        guard lock != lockedUpright else { return }
        lockedUpright = lock
        if #available(iOS 26.0, *) { setNeedsUpdateOfPrefersInterfaceOrientationLocked() }
    }

    open override func capacitorDidLoad() {
        // `registerPluginType(_:)` is a deliberate no-op while autoRegisterPlugins is
        // true (the default), and `packageClassList` is regenerated by `cap sync` from
        // the installed npm plugins, so an app-local plugin has to go in as an
        // instance. This runs at the end of loadView(), before the web view loads,
        // which is exactly when the JS side needs window.Capacitor.Plugins.GameServices.
        (bridge as? CapacitorBridge)?.registerPluginInstance(GameServicesPlugin())
        lockZoom()
    }

    // The page never zooms, on the game or on the About, Privacy and Support pages. Without this, tapping a
    // text field with small text makes iOS zoom in, and Capacitor's own guard (it switches the pinch recognizer
    // off once a zoom begins) leaves no way to zoom back out. A fixed viewport scale stops every kind of zoom
    // before it starts. The script runs on each page the web view loads; app scripts are not held to the
    // page's content security policy. (The game page also does this itself: app/src/platform/nativeZoom.ts.)
    private func lockZoom() {
        let source = """
        (function () {
          var m = document.querySelector('meta[name="viewport"]');
          if (!m) { m = document.createElement('meta'); m.name = 'viewport'; document.head.appendChild(m); }
          m.setAttribute('content', 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
        })();
        """
        let script = WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        webView?.configuration.userContentController.addUserScript(script)
    }
}
