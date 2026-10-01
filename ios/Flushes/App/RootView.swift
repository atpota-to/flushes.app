import FlushesKit
import SwiftUI

/// The shell: five tabs, each with its own navigation stack, the sign-in
/// sheet, the theme, and the water cascade that follows a successful flush.
///
/// The website's navigation bar has Feed, Stats, Shortcut and About, a search
/// button, the account corner and Settings; on a phone those become tabs for
/// the three most used places plus the viewer's own profile, and a More tab
/// for the rest, footer links included.
///
/// Built with the iOS 26 SDK, the tab bar is the system's Liquid Glass bar,
/// floating over the content. The tabs follow Apple's guidance for it: Search
/// is marked as the search tab, so the system sets it apart at the trailing
/// end and its field lives in the tab bar; the bar shrinks out of the way
/// while a list scrolls down; and on iPad the tabs can become a sidebar.
/// Nothing here paints its own bar background, which would cover the glass.
struct RootView: View {
    @Environment(AppModel.self) private var app
    @State private var search = ProfileSearch()

    var body: some View {
        @Bindable var router = app.router

        tabs(selection: $router.tab)
            .tint(Palette.skyText)
            .preferredColorScheme(app.preferences.value.theme == .dark ? .dark : .light)
            .overlay {
                if let started = app.cascadeStartedAt {
                    FlushCascade(startedAt: started) { app.cascadeStartedAt = nil }
                        .ignoresSafeArea()
                        .allowsHitTesting(false)
                }
            }
            .sheet(isPresented: $router.loginPresented) {
                LoginSheet()
            }
    }

    @ViewBuilder
    private func tabs(selection: Binding<AppTab>) -> some View {
        if #available(iOS 18.0, *) {
            TabView(selection: selection) {
                Tab("Feed", systemImage: "drop.fill", value: AppTab.feed) {
                    stack(.feed) { FeedScreen() }
                }
                Tab("Stats", systemImage: "chart.bar.fill", value: AppTab.stats) {
                    stack(.stats) { StatsScreen() }
                }
                Tab("Me", systemImage: "person.crop.circle", value: AppTab.me) {
                    stack(.me) { MeScreen() }
                }
                Tab("More", systemImage: "ellipsis.circle", value: AppTab.more) {
                    stack(.more) { MoreScreen() }
                }
                Tab("Search", systemImage: "magnifyingglass", value: AppTab.search, role: .search) {
                    searchStack
                }
            }
            .tabViewStyle(.sidebarAdaptable)
            .minimizingTabBarOnScroll()
        } else {
            TabView(selection: selection) {
                stack(.feed) { FeedScreen() }
                    .tabItem { Label("Feed", systemImage: "drop.fill") }
                    .tag(AppTab.feed)
                stack(.stats) { StatsScreen() }
                    .tabItem { Label("Stats", systemImage: "chart.bar.fill") }
                    .tag(AppTab.stats)
                stack(.me) { MeScreen() }
                    .tabItem { Label("Me", systemImage: "person.crop.circle") }
                    .tag(AppTab.me)
                stack(.more) { MoreScreen() }
                    .tabItem { Label("More", systemImage: "ellipsis.circle") }
                    .tag(AppTab.more)
                searchStack
                    .tabItem { Label("Search", systemImage: "magnifyingglass") }
                    .tag(AppTab.search)
            }
        }
    }

    private func stack<Content: View>(_ tab: AppTab, @ViewBuilder root: () -> Content) -> some View {
        NavigationStack(path: app.router.path(for: tab)) {
            root()
                .navigationDestination(for: Route.self) { route in
                    RouteView(route: route)
                }
        }
    }

    /// The system search field belongs on the search tab's navigation stack:
    /// that is what puts it in the tab bar on iOS 26.
    private var searchStack: some View {
        stack(.search) { SearchScreen(search: search) }
            .searchable(text: $search.query, isPresented: $search.presented, prompt: "Search handle")
            .onSubmit(of: .search) { search.submit(router: app.router) }
    }
}

private extension View {
    /// The tab bar shrinks while a list scrolls down and comes back when it
    /// scrolls up, which gives a feed more room. iOS 26 only, and only when
    /// built with its SDK.
    @ViewBuilder
    func minimizingTabBarOnScroll() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            tabBarMinimizeBehavior(.onScrollDown)
        } else {
            self
        }
        #else
        self
        #endif
    }
}

/// What each pushed route shows.
struct RouteView: View {
    let route: Route

    var body: some View {
        switch route {
        case .profile(let identifier):
            ProfileScreen(identifier: identifier)
        case .flush(let handle, let rkey):
            FlushPermalinkScreen(handle: handle, rkey: rkey)
        case .feedbackThread(let handle, let rkey):
            FeedbackThreadScreen(handle: handle, rkey: rkey)
        case .feedback:
            FeedbackScreen()
        case .donate:
            DonateScreen()
        case .about:
            AboutScreen()
        case .settings:
            SettingsScreen()
        case .stats:
            StatsScreen()
        case .admin:
            AdminScreen()
        case .shortcuts:
            ShortcutsScreen()
        }
    }
}

/// The account corner of the website's navigation bar, as a tab: the
/// viewer's own profile when signed in, a way in when not.
struct MeScreen: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        if app.auth.isRestoring {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .screenBackground()
        } else if let identifier = app.auth.profileIdentifier {
            ProfileScreen(identifier: identifier)
                .id(identifier)
        } else {
            VStack(spacing: 20) {
                Image("FlushesRoll")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 120)
                    .accessibilityHidden(true)
                Button("Sign in") { app.router.signIn() }
                    .buttonStyle(SkyButtonStyle(fullWidth: false))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .screenBackground()
            .navigationTitle("Me")
        }
    }
}

/// Everything else the website links to from its navigation and footer.
struct MoreScreen: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        List {
            Section {
                row("About", systemImage: "info.circle", route: .about)
                row("Shortcuts & Siri", systemImage: "square.stack.3d.up", route: .shortcuts)
                row("Feedback", systemImage: "bubble.left.and.bubble.right", route: .feedback)
                row("Donate \(Fundraiser.transFlag)", systemImage: "heart", route: .donate)
                row("Settings", systemImage: "gearshape", route: .settings)
                if app.auth.isAdmin {
                    row("Admin", systemImage: "wrench.and.screwdriver", route: .admin)
                }
            }
            Section {
                if app.auth.isSignedIn {
                    Text(app.auth.handle.map { "Signed in as @\($0)" } ?? "Signed in")
                        .font(.flushes(.subheadline, .semibold))
                        .foregroundStyle(Palette.ink2)
                } else {
                    Button("Sign in") { app.router.signIn() }
                        .font(.flushes(.body, .bold))
                }
            }
            Section {
                credit
            }
        }
        .scrollContentBackground(.hidden)
        .screenBackground()
        .navigationTitle("More")
    }

    private func row(_ title: String, systemImage: String, route: Route) -> some View {
        Button {
            app.router.open(route)
        } label: {
            Label(title, systemImage: systemImage)
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink)
        }
    }

    /// The footer's credit line.
    private var credit: some View {
        HStack(spacing: 4) {
            Text("Created by")
            Link("atpota.to", destination: URL(string: "https://atpota.to")!)
            Text("and")
            Link("dame.is", destination: URL(string: "https://dame.is")!)
        }
        .font(.flushes(.footnote, .semibold))
        .foregroundStyle(Palette.ink3)
        .tint(Palette.skyText)
    }
}
