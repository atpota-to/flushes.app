import FlushesKit
import SwiftUI

/// Find someone: `src/components/ProfileSearch.tsx` as `SearchModal.tsx`
/// frames it, given a tab of its own. One field, the directory's matches under
/// it, and a profile one tap away.
///
/// The field takes focus when the tab is opened, as the website's palette
/// does when it opens; landing in the field is the point of the screen.
struct SearchScreen: View {
    @Environment(AppModel.self) private var app

    @State private var query = ""
    @State private var typeahead = ActorTypeahead()
    @State private var error: String?
    @State private var focusedOnce = false
    @FocusState private var fieldFocused: Bool

    private var showSuggestions: Bool { typeahead.open }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                field
                if let error {
                    Notice(tone: .bad, text: error)
                }
                if showSuggestions {
                    TypeaheadPanel(
                        typeahead: typeahead,
                        listLabel: "Profile suggestions",
                        emptyText: "No handle matches that yet. You can still type it in full.",
                        avatarSize: 32,
                        onChoose: { goToProfile($0) }
                    )
                }
            }
            .padding(16)
            .readableWidth(544)
        }
        .scrollDismissesKeyboard(.interactively)
        .screenBackground()
        .navigationTitle("Find someone")
        .onChange(of: query) { _, value in
            typeahead.update(value, appView: app.appView)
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

    /// A recessed pill well holding the field and a round search button.
    private var field: some View {
        HStack(spacing: 6) {
            TextField("Search handle", text: queryBinding)
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .focused($fieldFocused)
                .onSubmit { handleSearch() }
                .accessibilityLabel("Search for a user profile")
                .padding(.leading, 18)

            Button {
                handleSearch()
            } label: {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(Palette.onSky)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(Palette.sky))
                    .overlay(Gloss().clipShape(Circle()))
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Search")
        }
        .padding(4)
        .background(Capsule().fill(Palette.skySofter))
        .overlay(Capsule().stroke(fieldFocused ? Palette.sky : Color.clear, lineWidth: 3))
    }

    /// An edit is the signal that the list is wanted again; see `reopen()`.
    private var queryBinding: Binding<String> {
        Binding(
            get: { query },
            set: { value in
                guard value != query else { return }
                query = value
                error = nil
                typeahead.reopen()
            }
        )
    }

    private func focusSoon() {
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            fieldFocused = true
        }
    }

    private func closeSuggestions() {
        typeahead.dismiss()
    }

    private func goToProfile(_ handle: String) {
        app.router.open(.profile(handle))
        closeSuggestions()
        query = ""
        error = nil
        fieldFocused = false
    }

    /// What a submitted query means. Prefer a suggestion that is what was
    /// typed (the same destination, spelled the way the directory spells it),
    /// then the top hit on screen: both are handles the directory has
    /// confirmed exist. With nothing to pick from, go only where the profile
    /// screen can resolve; half a handle gets a message here instead.
    private func handleSearch() {
        let typed = ActorTypeahead.normalize(query)
        guard !typed.isEmpty else { return }

        let onScreen: [ActorProfile] = showSuggestions && !typeahead.loading ? typeahead.visible : []
        let chosen = onScreen.first(where: { $0.handle?.lowercased() == typed.lowercased() }) ?? onScreen.first
        if let handle = chosen?.handle {
            goToProfile(handle)
            return
        }

        if Self.isResolvable(typed) {
            goToProfile(typed)
            return
        }

        closeSuggestions()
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
