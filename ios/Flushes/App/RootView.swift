import FlushesKit
import SwiftUI

/// The shell: five tabs, each with its own navigation stack, the sign-in
/// sheet, the theme, and the water cascade that follows a successful flush.
///
/// The website's navigation bar has Feed, Stats, Shortcut and About, a search
/// button, the account corner and Settings; on a phone those become tabs for
/// the three most used places plus the viewer's own profile, and a More tab
/// for the rest, footer links included.
struct RootView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        @Bindable var router = app.router

        TabView(selection: $router.tab) {
            tab(.feed, "Feed", systemImage: "drop.fill") { FeedScreen() }
            tab(.stats, "Stats", systemImage: "chart.bar.fill") { StatsScreen() }
            tab(.search, "Search", systemImage: "magnifyingglass") { SearchScreen() }
            tab(.me, "Me", systemImage: "person.crop.circle") { MeScreen() }
            tab(.more, "More", systemImage: "ellipsis.circle") { MoreScreen() }
        }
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

    private func tab<Content: View>(
        _ tab: AppTab,
        _ title: String,
        systemImage: String,
        @ViewBuilder root: () -> Content
    ) -> some View {
        NavigationStack(path: app.router.path(for: tab)) {
            root()
                .navigationDestination(for: Route.self) { route in
                    RouteView(route: route)
                }
        }
        .tabItem { Label(title, systemImage: systemImage) }
        .tag(tab)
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
