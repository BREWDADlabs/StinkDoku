import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    // UI-test safety sentinel: see didFinishLaunching below.
    static let apiBaseKey = "CapacitorStorage.stinky-api-base"
    static let uiTestDeadAPIBase = "http://127.0.0.1:9/api/v1"

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // UI-test reset hook: when launched with UITEST_RESET_STATE=1, wipe every
        // Capacitor Preferences key so a UI test starts from a fresh, first-run state
        // instead of a previous test's saved progress. Inert in normal use (the
        // environment variable is only set by the XCUITest runner).
        //
        // SAFETY: a test run must NEVER reach the production API (in particular
        // `DELETE /api/v1/device`, "Delete my data"). After the wipe the app's
        // API-base override (`stinky-api-base`, see app/src/platform/config.ts) is
        // therefore pointed at a dead loopback address. With an override set the
        // client uses only that base and never fails over to production, so every
        // API call made during a UI test simply fails locally.
        if ProcessInfo.processInfo.environment["UITEST_RESET_STATE"] == "1" {
            let defaults = UserDefaults.standard
            for key in defaults.dictionaryRepresentation().keys where key.hasPrefix("CapacitorStorage.") {
                defaults.removeObject(forKey: key)
            }
            defaults.set(AppDelegate.uiTestDeadAPIBase, forKey: AppDelegate.apiBaseKey)
            // The app copies the WebView's old localStorage into Preferences when Preferences is
            // empty, so a leftover save there would come straight back. Remove WebKit's files
            // before the web view exists (this runs before any web view is created).
            if let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first {
                try? FileManager.default.removeItem(at: library.appendingPathComponent("WebKit"))
            }
        } else if UserDefaults.standard.string(forKey: AppDelegate.apiBaseKey) == AppDelegate.uiTestDeadAPIBase {
            // A previous UI-test run left the dead-API sentinel behind; remove it so
            // a normal launch talks to the real server again.
            UserDefaults.standard.removeObject(forKey: AppDelegate.apiBaseKey)
        }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
