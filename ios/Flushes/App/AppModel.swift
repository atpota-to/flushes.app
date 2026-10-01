import FlushesKit
import Observation
import SwiftUI

/// Everything the screens share: the clients, who is signed in, the settings,
/// and the handful of stores the website keeps as module-level singletons
/// (donors, the fundraiser total, the interaction counts).
///
/// One instance, `AppModel.shared`, so the App Intents that Shortcuts and Siri
/// run can reach the same session and stores the screens use.
@MainActor
@Observable
final class AppModel {
    static let shared = AppModel()

    let http: HTTPClient
    let api: FlushesAPI
    let appView: AppViewClient
    let identity: IdentityResolver
    let publicRepo: PublicRepoClient
    let oauth: OAuthClient

    let router = Router()
    let auth: AuthModel
    let preferences: PreferencesModel
    let donors: DonorsStore
    let fundraiser: FundraiserStore
    let interactions: InteractionStore
    let feed: FeedModel

    /// Bumped by a successful post; the root view runs the water cascade.
    var cascadeStartedAt: Date?

    init() {
        let http = HTTPClient(userAgent: "Flushes for iOS (https://flushes.app)")
        self.http = http
        api = FlushesAPI(http: http)
        appView = AppViewClient(http: http)
        identity = IdentityResolver(http: http)
        publicRepo = PublicRepoClient(http: http)
        oauth = OAuthClient(http: http)
        auth = AuthModel(oauth: oauth, api: api, appView: appView, http: http, store: KeychainSessionStore.shared)
        preferences = PreferencesModel()
        donors = DonorsStore(api: api)
        fundraiser = FundraiserStore(api: api)
        interactions = InteractionStore(api: api)
        feed = FeedModel(api: api)

        auth.onSessionChange = { [weak self] in
            guard let self else { return }
            Task { await self.sessionChanged() }
        }
    }

    @ObservationIgnored private var startTask: Task<Void, Never>?

    /// Launch: restore the session, then read what every screen needs once.
    /// Safe to call more than once and from App Intents, which can run before
    /// any window exists; every caller waits for the same restore.
    func start() async {
        if let startTask { return await startTask.value }
        let task = Task {
            SoundPlayer.shared.enabled = preferences.value.sound
            Task { await donors.load() }
            Task { await fundraiser.load() }
            await auth.restore()
        }
        startTask = task
        await task.value
    }

    func sessionChanged() async {
        interactions.viewerChanged(writer: auth.writer)
        await preferences.sessionChanged(writer: auth.writer, grantedScope: auth.grantedScope)
        SoundPlayer.shared.enabled = preferences.value.sound
    }

    func runCascade() {
        guard !UIAccessibility.isReduceMotionEnabled else { return }
        cascadeStartedAt = Date()
    }

    func play(_ sound: SoundName) {
        SoundPlayer.shared.play(sound)
    }
}

/// Where the app is: a tab, and a navigation path inside each tab.
enum Route: Hashable {
    case profile(String)
    case flush(handle: String, rkey: String)
    case feedbackThread(handle: String, rkey: String)
    case feedback
    case donate
    case about
    case settings
    case stats
    case admin
    case shortcuts
}

enum AppTab: Hashable {
    case feed, stats, search, me, more
}

@MainActor
@Observable
final class Router {
    var tab: AppTab = .feed
    var paths: [AppTab: [Route]] = [.feed: [], .stats: [], .search: [], .me: [], .more: []]
    var loginPresented = false
    var composeRequested = false

    func path(for tab: AppTab) -> Binding<[Route]> {
        Binding(
            get: { self.paths[tab] ?? [] },
            set: { self.paths[tab] = $0 }
        )
    }

    /// Push onto the tab that is in front.
    func open(_ route: Route) {
        paths[tab, default: []].append(route)
    }

    func show(_ tab: AppTab, _ route: Route? = nil) {
        self.tab = tab
        paths[tab] = route.map { [$0] } ?? []
    }

    func signIn() {
        loginPresented = true
    }

    /// `flushes://...` links and `https://flushes.app/...` URLs, for NFC tags,
    /// Shortcuts and anything that hands the app a website link.
    func handle(url: URL) {
        var parts: [String]
        if url.scheme == "flushes" {
            parts = [url.host].compactMap { $0 } + url.pathComponents.filter { $0 != "/" }
        } else if url.host?.hasSuffix("flushes.app") == true {
            parts = url.pathComponents.filter { $0 != "/" }
        } else {
            return
        }
        parts = parts.map { $0.removingPercentEncoding ?? $0 }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []

        switch parts.first {
        case nil, "feed":
            show(.feed)
            if query.contains(where: { $0.name == "compose" }) { composeRequested = true }
        case "compose":
            show(.feed)
            composeRequested = true
        case "flush" where parts.count == 1:
            show(.feed)
            composeRequested = true
        case "flush" where parts.count >= 3:
            show(.feed, .flush(handle: parts[1], rkey: parts[2]))
        case "profile" where parts.count >= 2:
            show(.search, .profile(parts[1]))
        case "stats":
            show(.stats)
        case "search":
            show(.search)
        case "me":
            show(.me)
        case "settings":
            show(.more, .settings)
        case "feedback" where parts.count >= 3:
            show(.more, .feedbackThread(handle: parts[1], rkey: parts[2]))
        case "feedback":
            show(.more, .feedback)
        case "donate":
            show(.more, .donate)
        case "about":
            show(.more, .about)
        case "admin":
            show(.more, .admin)
        case "shortcut", "shortcuts":
            show(.more, .shortcuts)
        case "login":
            signIn()
        default:
            show(.feed)
        }
    }
}

/// `/api/donors`, once per launch and shared, shuffled once so a capped strip
/// does not always leave out the same people.
@MainActor
@Observable
final class DonorsStore {
    private let api: FlushesAPI
    private(set) var dids: Set<String> = []
    private(set) var donors: [Donor] = []
    private(set) var loaded = false

    init(api: FlushesAPI) {
        self.api = api
    }

    func load(fresh: Bool = false) async {
        guard fresh || !loaded else { return }
        if let directory = try? await api.donors(fresh: fresh) {
            dids = directory.dids
            donors = Donors.shuffled(directory.donors)
        }
        loaded = true
    }

    func isDonor(_ did: String) -> Bool { dids.contains(did) }
}

/// `/api/fundraiser/total`, once per launch and shared.
@MainActor
@Observable
final class FundraiserStore {
    private let api: FlushesAPI
    private(set) var total: FundraiserTotal?
    private(set) var loaded = false

    init(api: FlushesAPI) {
        self.api = api
    }

    func load(fresh: Bool = false) async {
        guard fresh || !loaded else { return }
        total = (try? await api.fundraiserTotal(fresh: fresh)) ?? total
        loaded = true
    }
}
