import FlushesKit
import SwiftUI
import UIKit

@main
struct FlushesApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppModel.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .task {
                    await app.start()
                    #if DEBUG
                    // `-FlushesOpenURL flushes://stats` on the launch command
                    // line opens that link, for the simulator screenshots in CI
                    // (opening a link with simctl asks for confirmation first).
                    if let link = UserDefaults.standard.string(forKey: "FlushesOpenURL"), let url = URL(string: link) {
                        app.router.handle(url: url)
                    }
                    #endif
                }
                .onOpenURL { app.router.handle(url: $0) }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { app.router.handle(url: url) }
                }
        }
    }
}

/// Home-screen quick actions: the two the web manifest offers, "New flush"
/// and "Stats". Each carries a `flushes://` URL in its user info.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        if let item = options.shortcutItem {
            QuickAction.perform(item)
        }
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(
        _ windowScene: UIWindowScene,
        performActionFor shortcutItem: UIApplicationShortcutItem,
        completionHandler: @escaping (Bool) -> Void
    ) {
        completionHandler(QuickAction.perform(shortcutItem))
    }
}

enum QuickAction {
    @discardableResult
    static func perform(_ item: UIApplicationShortcutItem) -> Bool {
        guard let string = item.userInfo?["url"] as? String, let url = URL(string: string) else { return false }
        Task { @MainActor in AppModel.shared.router.handle(url: url) }
        return true
    }
}
