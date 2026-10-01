import FlushesKit
import SwiftUI

/// Sign in, or get an account, from `src/app/login/page.tsx` (and
/// `login.module.css` for the layout).
///
/// One sheet with two faces, as the website has one card with two faces:
/// signing in and getting an account are the same OAuth sign-in given a
/// different identifier, a handle in one and a server's address in the other.
/// The system's web authentication sheet does the rest, and this one closes
/// once somebody is signed in.
///
/// Sign-in stays the face it opens on, and its field takes focus when there
/// is nobody remembered to tap instead.
struct LoginSheet: View {
    enum Face { case signIn, create }

    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    @State private var face: Face = .signIn
    @State private var handle = ""
    @State private var isLoading = false
    /// The server picked on the create face, so its row can say so while the
    /// sign-in starts.
    @State private var redirectingTo: PDSHost?
    /// The remembered account being signed in to, so its row can say so.
    @State private var continuingAs: RecentAccount?
    @State private var error: String?
    /// Which sign-in is current. Crossing to the other face abandons the one in
    /// flight without cancelling it, as the website does; this keeps its
    /// outcome from writing over the face it left.
    @State private var attempt = 0
    @State private var typeahead = ActorTypeahead()
    @FocusState private var fieldFocused: Bool

    private var creating: Bool { face == .create }
    private var recent: [RecentAccount] { app.auth.recentAccounts }
    private var showSuggestions: Bool { typeahead.open && !isLoading }
    /// The field is the way in only on the sign-in face with nobody to tap.
    private var focusWanted: Bool { face == .signIn && recent.isEmpty }
    private var canSubmit: Bool {
        !isLoading && !handle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                CloseButton { dismiss() }
            }
            .padding(.horizontal, 12)
            .padding(.top, 12)

            ScrollView {
                VStack(spacing: 0) {
                    header
                    if creating {
                        chooser
                    } else {
                        signInForm
                    }
                    footer
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
                .readableWidth(440)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Palette.panel2.ignoresSafeArea())
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Radius.xl)
        .task { await app.auth.loadRecentAvatars() }
        .task(id: focusWanted) {
            guard focusWanted else { return }
            // Long enough for the sheet to finish arriving.
            try? await Task.sleep(for: .milliseconds(450))
            guard !Task.isCancelled else { return }
            fieldFocused = true
        }
        .onChange(of: handle) { _, value in
            typeahead.update(value, appView: app.appView)
        }
        .onChange(of: fieldFocused) { _, focused in
            // Reaching for anything else puts the list away.
            if !focused { closeSuggestions() }
        }
    }

    // MARK: Header

    private var header: some View {
        VStack(spacing: 8) {
            Text(creating ? "Get an account" : "Atmosphere Login")
                .font(.display)
                .foregroundStyle(Palette.ink)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(creating ? "Pick somewhere to keep it" : "Sign in with your Bluesky account, or any other AT Protocol account")
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
        .padding(.bottom, 28)
    }

    // MARK: Sign in

    private var signInForm: some View {
        VStack(spacing: 0) {
            if !recent.isEmpty {
                accounts
            }

            fieldGroup

            if let error {
                Notice(tone: .bad, text: error)
                    .padding(.top, 16)
            }

            Button {
                handleLogin()
            } label: {
                HStack(spacing: 10) {
                    if isLoading {
                        ProgressView().controlSize(.small)
                        Text("Connecting...")
                    } else {
                        Text("Sign in")
                    }
                }
            }
            .buttonStyle(SkyButtonStyle())
            .disabled(!canSubmit)
            .accessibilityHint(Self.signInNote)
            .padding(.top, 20)

            Text(Self.signInNote)
                .font(.flushes(.footnote, .semibold))
                .foregroundStyle(Palette.ink3)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 12)
                .padding(.top, 12)

            // The way in for somebody with nothing to type above. Never
            // disabled: it is also the way off a sign-in that is hanging.
            HStack(spacing: 10) {
                Text("No account yet?")
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink2)
                Button("Get one") { cross(to: .create) }
                    .buttonStyle(QuietButtonStyle())
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 20)
        }
    }

    static let signInNote = "You’ll be redirected to your host’s account page to approve Flushes access. We never see or store your password."

    /// "Continue as": the accounts that have signed in on this device.
    private var accounts: some View {
        VStack(spacing: 10) {
            Text("Continue as")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)

            ForEach(Array(recent.enumerated()), id: \.element.did) { index, account in
                accountRow(account, index: index)
            }

            if let continuingAs {
                Text("Signing you in as @\(continuingAs.handle)…")
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink2)
                    .multilineTextAlignment(.center)
            }

            // The website says "in this browser"; the list is kept on the device.
            Text("Remembered on this device, never on our servers. Forget one with ✕.")
                .font(.flushes(.caption, .semibold))
                .foregroundStyle(Palette.ink3)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)

            Text("or")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink3)
                .padding(.vertical, 8)
        }
        .padding(.bottom, 12)
    }

    /// Two controls side by side rather than one inside the other, so
    /// forgetting an account is never reachable by aiming at the row.
    private func accountRow(_ account: RecentAccount, index: Int) -> some View {
        let isContinuing = continuingAs?.did == account.did
        return HStack(spacing: 6) {
            Button {
                continueAs(account)
            } label: {
                HStack(spacing: 12) {
                    Avatar(url: app.auth.recentAvatars[account.did], size: 36, tone: index)
                    Text("@\(account.handle)")
                        .font(.flushes(.body, .bold))
                        .foregroundStyle(isLoading ? Palette.ink3 : Palette.skyText)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Group {
                        if isContinuing {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(Palette.ink3)
                        }
                    }
                    .accessibilityHidden(true)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 56)
                .contentShape(Rectangle())
                .card(radius: Radius.lg, padding: 0, lift: 3)
            }
            .buttonStyle(.plain)
            .disabled(isLoading)

            Button {
                forget(account)
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Palette.ink3)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .disabled(isLoading)
            .accessibilityLabel("Forget @\(account.handle)")
        }
    }

    private var fieldGroup: some View {
        VStack(spacing: 8) {
            Text("Username")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink)
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)

            TextField("alice.bsky.social", text: handleBinding)
                .font(.flushes(.body, .semibold))
                .foregroundStyle(isLoading ? Palette.ink3 : Palette.ink)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textContentType(.username)
                .submitLabel(.go)
                .focused($fieldFocused)
                .disabled(isLoading)
                .onSubmit { handleLogin() }
                .accessibilityLabel("Username")
                .padding(.horizontal, 20)
                .frame(minHeight: 52)
                .background(Capsule().fill(Palette.skySofter))
                .overlay(Capsule().stroke(fieldFocused ? Palette.sky : Color.clear, lineWidth: 3))

            if showSuggestions {
                TypeaheadPanel(
                    typeahead: typeahead,
                    listLabel: "Matching accounts",
                    emptyText: "No accounts match that yet. You can still type it in full.",
                    avatarSize: 36,
                    onChoose: { choose($0) }
                )
            }
        }
    }

    /// The field's binding. An edit is the signal that the list is wanted
    /// again; tied to the edit rather than the value, because choosing a
    /// suggestion also changes the value and must not reopen what it closed.
    private var handleBinding: Binding<String> {
        Binding(
            get: { handle },
            set: { value in
                guard value != handle else { return }
                handle = value
                error = nil
                typeahead.reopen()
            }
        )
    }

    // MARK: Get an account

    private var chooser: some View {
        VStack(spacing: 16) {
            Text("Not a Flushes account — an Atmosphere one. The same account signs you in to Bluesky and everywhere else on the network, and your handle and posts live on the server you pick. You can move them somewhere else later.")
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)

            VStack(spacing: 10) {
                ForEach(Array(PDSHost.all.enumerated()), id: \.element.id) { index, host in
                    hostRow(host, index: index)
                }
            }

            if let redirectingTo {
                Text("Taking you to \(redirectingTo.domain)…")
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink2)
                    .multilineTextAlignment(.center)
            }

            if let error {
                Notice(tone: .bad, text: error)
            }

            Text("You’ll finish signing up on the server you picked, then land back here. We never see or store your password.")
                .font(.flushes(.footnote, .semibold))
                .foregroundStyle(Palette.ink3)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 12)

            Text("Already running your own server? Sign in with its address instead of a handle.")
                .font(.flushes(.caption, .semibold))
                .foregroundStyle(Palette.ink3)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 12)
        }
    }

    private func hostRow(_ host: PDSHost, index: Int) -> some View {
        let isRedirecting = redirectingTo?.id == host.id
        return Button {
            chooseHost(host)
        } label: {
            HStack(spacing: 14) {
                Image(systemName: host.symbol)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Palette.onSky)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(Palette.tone(index)))
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text(host.name)
                            .font(.flushes(.headline, .bold))
                            .foregroundStyle(isLoading ? Palette.ink3 : Palette.ink)
                        if host.recommended {
                            Text("recommended")
                                .font(.flushes(.caption2, .bold))
                                .foregroundStyle(Palette.onSky)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 2)
                                .background(Capsule().fill(Palette.sky))
                        }
                    }
                    Text(host.domain)
                        .font(.flushes(.subheadline, .semibold))
                        .foregroundStyle(Palette.skyText)
                    HStack(spacing: 4) {
                        Image(systemName: "mappin")
                            .font(.system(size: 11, weight: .bold))
                            .accessibilityHidden(true)
                        Text(host.region)
                    }
                    .font(.flushes(.caption, .semibold))
                    .foregroundStyle(Palette.ink3)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Group {
                    if isRedirecting {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(Palette.ink3)
                    }
                }
                .accessibilityHidden(true)
            }
            .padding(14)
            .contentShape(Rectangle())
            .card(radius: Radius.lg, padding: 0, lift: 3)
        }
        .buttonStyle(.plain)
        .disabled(isLoading)
    }

    // MARK: Footer

    /// The way back. On the create face it crosses back and is never
    /// disabled, for the reason `cross(to:)` gives.
    private var footer: some View {
        Button(creating ? "← Back to sign in" : "← Back to the feed") {
            if creating {
                cross(to: .signIn)
            } else {
                app.router.show(.feed)
                dismiss()
            }
        }
        .buttonStyle(QuietButtonStyle())
        .frame(maxWidth: .infinity)
        .padding(.top, 28)
    }

    // MARK: Actions

    private func closeSuggestions() {
        typeahead.dismiss()
    }

    /// Picking a suggestion fills the field rather than signing in on the
    /// spot: a mistap would otherwise send somebody to a stranger's server.
    private func choose(_ chosen: String) {
        handle = chosen
        closeSuggestions()
        error = nil
        fieldFocused = true
    }

    private func handleLogin() {
        guard !isLoading else { return }
        // The @ is habit, not part of the identifier.
        let trimmed = ActorTypeahead.normalize(handle)
        guard !trimmed.isEmpty else {
            error = "Enter your handle or DID."
            return
        }
        closeSuggestions()
        isLoading = true
        error = nil
        start(trimmed, fallback: "Could not start that login.")
    }

    /// Sign back in as somebody this device already knows, by DID rather than
    /// by the handle on the row: the DID is the account, and the stored handle
    /// may have moved since.
    private func continueAs(_ account: RecentAccount) {
        closeSuggestions()
        isLoading = true
        continuingAs = account
        error = nil
        start(account.did, fallback: "Could not start a login for @\(account.handle).")
    }

    /// Forgetting removes a shortcut, not an account, so it needs no
    /// confirmation.
    private func forget(_ account: RecentAccount) {
        app.auth.forgetRecent(account.did)
    }

    /// The same sign-in, given a server instead of a person. The server's own
    /// page runs registration and hands the finished account back.
    private func chooseHost(_ host: PDSHost) {
        isLoading = true
        redirectingTo = host
        error = nil
        start(host.host, fallback: "Could not reach \(host.domain). Try another server.")
    }

    /// Run a sign-in. Success closes the sheet; closing the web sheet says
    /// nothing; anything else is shown, unless this attempt has since been
    /// abandoned by crossing faces.
    private func start(_ identifier: String, fallback: String) {
        attempt += 1
        let mine = attempt
        Task {
            do {
                try await app.auth.signIn(identifier)
                dismiss()
            } catch {
                guard mine == attempt else { return }
                let message = AuthModel.message(for: error)
                self.error = message.map { $0.isEmpty ? fallback : $0 }
                isLoading = false
                redirectingTo = nil
                continuingAs = nil
            }
        }
    }

    /// Crossing to the other face drops whatever this one had pending, error
    /// included. Clearing `isLoading` is the important half: starting a
    /// sign-in asks somebody else's server, which can be slow to answer, and
    /// every control that starts one is disabled meanwhile.
    private func cross(to next: Face) {
        closeSuggestions()
        error = nil
        isLoading = false
        redirectingTo = nil
        continuingAs = nil
        attempt += 1
        face = next
    }
}
