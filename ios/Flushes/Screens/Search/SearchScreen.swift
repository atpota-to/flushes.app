import FlushesKit
import Observation
import SwiftUI

/// Find someone: `src/components/ProfileSearch.tsx` as `SearchModal.tsx`
/// frames it, given a tab of its own. One field, the directory's matches under
/// it, and a profile one tap away.
///
/// The field is the system search field, owned by the shell and attached to
/// the search tab's navigation stack, which is what puts it in the tab bar on
/// iOS 26 and at the top of the screen before that. This screen shows what
/// the field finds.
///
/// The field takes focus when the tab is opened, as the website's palette
/// does when it opens; landing in the field is the point of the screen.
struct SearchScreen: View {
    let search: ProfileSearch

    @Environment(AppModel.self) private var app
    @State private var focusedOnce = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let error = search.error {
                    Notice(tone: .bad, text: error)
                }
                if search.typeahead.open {
                    TypeaheadPanel(
                        typeahead: search.typeahead,
                        listLabel: "Profile suggestions",
                        emptyText: "No handle matches that yet. You can still type it in full.",
                        avatarSize: 32,
                        onChoose: { search.goToProfile($0, router: app.router) }
                    )
                }
            }
            .padding(16)
            .readableWidth(544)
        }
        .scrollDismissesKeyboard(.interactively)
        .screenBackground()
        .navigationTitle("Find someone")
        .onChange(of: search.query) { _, value in
            search.queryChanged(value, appView: app.appView)
        }
        .onAppear {
            guard !focusedOnce else { return }
            focusedOnce = true
            focusSoon()
        }
        .onChange(of: app.router.tab) { _, tab in
            // Opening the tab is opening the palette; coming back from a
            // profile is not.
            guard tab == .search, app.router.paths[.search]?.isEmpty ?? true else { return }
            focusSoon()
        }
    }

    private func focusSoon() {
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            search.presented = true
        }
    }
}

/// The search field's state, held by the shell so the field can belong to
/// the search tab's navigation stack.
@MainActor
@Observable
final class ProfileSearch {
    var query = ""
    /// Whether the field is active (focused, keyboard up).
    var presented = false
    private(set) var error: String?
    let typeahead = ActorTypeahead()

    @ObservationIgnored private var lastQuery = ""

    /// An edit is the signal that the list is wanted again; see `reopen()`.
    func queryChanged(_ value: String, appView: AppViewClient) {
        guard value != lastQuery else { return }
        lastQuery = value
        error = nil
        typeahead.reopen()
        typeahead.update(value, appView: appView)
    }

    func goToProfile(_ handle: String, router: Router) {
        router.open(.profile(handle))
        typeahead.dismiss()
        query = ""
        lastQuery = ""
        error = nil
        presented = false
    }

    /// What a submitted query means. Prefer a suggestion that is what was
    /// typed (the same destination, spelled the way the directory spells it),
    /// then the top hit on screen: both are handles the directory has
    /// confirmed exist. With nothing to pick from, go only where the profile
    /// screen can resolve; half a handle gets a message here instead.
    func submit(router: Router) {
        let typed = ActorTypeahead.normalize(query)
        guard !typed.isEmpty else { return }

        let onScreen: [ActorProfile] = typeahead.open && !typeahead.loading ? typeahead.visible : []
        let chosen = onScreen.first(where: { $0.handle?.lowercased() == typed.lowercased() }) ?? onScreen.first
        if let handle = chosen?.handle {
            goToProfile(handle, router: router)
            return
        }

        if Self.isResolvable(typed) {
            goToProfile(typed, router: router)
            return
        }

        typeahead.dismiss()
        error = "No profile matches \"\(typed)\". Handles are full domains, like alice.bsky.social."
    }

    /// What the profile screen can resolve: a DID, or a complete handle. A
    /// handle is a domain name, so a complete one always has a dot in it.
    static func isResolvable(_ value: String) -> Bool {
        let did = "^did:[a-z]+:\\S+$"
        let handle = "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$"
        return [did, handle].contains { pattern in
            value.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
        }
    }
}
