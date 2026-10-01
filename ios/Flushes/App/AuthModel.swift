import FlushesKit
import Observation
import SwiftUI

/// Who is signed in, mirrored from `src/lib/auth-context.tsx`.
///
/// Signing in is atproto OAuth against the person's own server, through the
/// system's web authentication sheet. The app never sees a password. The
/// session (tokens and the DPoP key) lives in the Keychain.
@MainActor
@Observable
final class AuthModel {
    private let oauth: OAuthClient
    private let api: FlushesAPI
    private let appView: AppViewClient
    private let http: HTTPClient
    private let store: SessionStore

    private(set) var session: ATProtoSession?
    private(set) var did: String?
    /// Verified both ways, or nil while resolving and when it fails to verify.
    private(set) var handle: String?
    private(set) var avatar: URL?
    private(set) var displayName: String?
    private(set) var grantedScope = ""
    private(set) var isRestoring = true
    private(set) var recentAccounts: [RecentAccount] = []
    private(set) var recentAvatars: [String: URL] = [:]

    @ObservationIgnored var onSessionChange: (() -> Void)?

    init(oauth: OAuthClient, api: FlushesAPI, appView: AppViewClient, http: HTTPClient, store: SessionStore) {
        self.oauth = oauth
        self.api = api
        self.appView = appView
        self.http = http
        self.store = store
        recentAccounts = RecentAccounts.decode(UserDefaults.standard.data(forKey: LocalFlags.recentAccounts))
    }

    var isSignedIn: Bool { session != nil }
    var isAdmin: Bool { did == Fundraiser.adminDid }

    var writer: RepoWriter? {
        session.map { RepoWriter(session: $0, http: http) }
    }

    /// `@handle`, or the DID while the handle is unknown.
    var displayHandle: String {
        if let handle { return "@\(handle)" }
        return FlushText.shortenDid(did)
    }

    /// The identifier a profile link for the viewer is built from.
    var profileIdentifier: String? { handle ?? did }

    // MARK: Lifecycle

    func restore() async {
        defer { isRestoring = false }
        guard let stored = store.load() else { return }
        adopt(stored)
        // A session whose refresh token has died says so on the first refresh,
        // so try one now rather than on the person's first post.
        if let expiresAt = stored.expiresAt, expiresAt.timeIntervalSinceNow < 60, let session {
            do {
                try await session.refresh()
            } catch OAuthError.sessionExpired {
                forget()
                return
            } catch {
                // Offline or the server is down: keep the session, it may work later.
            }
        }
        await resolveIdentity()
    }

    private func adopt(_ data: OAuthSessionData) {
        session = ATProtoSession(data: data, client: oauth, store: store, http: http)
        did = data.did
        handle = data.handle
        grantedScope = data.scope
        onSessionChange?()
    }

    private func forget() {
        session = nil
        did = nil
        handle = nil
        avatar = nil
        displayName = nil
        grantedScope = ""
        store.clear()
        onSessionChange?()
    }

    /// The verified handle, through the website's resolver, and the avatar.
    private func resolveIdentity() async {
        guard let did, let session else { return }
        if let verified = try? await api.verifiedHandle(did: did) {
            handle = verified
            await session.updateHandle(verified)
            remember(did: did, handle: verified)
        }
        if let profile = try? await appView.profile(did) {
            avatar = profile.avatar
            displayName = profile.displayName
            if handle == nil, let claimed = profile.handle {
                // Not remembered or stored until the site's resolver agrees.
                handle = claimed
            }
        }
    }

    // MARK: Sign in and out

    /// Sign in with a handle, a DID, or a server's address (for somebody making
    /// an account). Returns once the person is back and signed in.
    func signIn(_ identifier: String) async throws {
        let pending = try await oauth.beginAuthorization(input: identifier)
        let callback = try await WebAuthenticator.shared.authenticate(url: pending.authorizationURL, callbackScheme: oauth.config.callbackScheme)
        let data = try await oauth.completeAuthorization(callback: callback, pending: pending)
        if let previous = session, previous.did != data.did {
            Task { await previous.revokeAndForget() }
        }
        store.save(data)
        adopt(data)
        await resolveIdentity()
    }

    /// Run sign-in again for the same account, to pick up a grant the current
    /// session predates. Nothing is revoked first.
    func reauthorize() async throws {
        guard let did else { throw OAuthError.notSignedIn }
        try await signIn(did)
    }

    func signOut() async {
        let current = session
        forget()
        await current?.revokeAndForget()
    }

    /// A write said the session is dead (the refresh token was refused).
    func sessionExpired() {
        forget()
    }

    // MARK: Recent accounts

    private func remember(did: String, handle: String) {
        recentAccounts = RecentAccounts.add(recentAccounts, did: did, handle: handle, now: ISODate.now())
        saveRecent()
    }

    func forgetRecent(_ did: String) {
        recentAccounts = RecentAccounts.remove(recentAccounts, did: did)
        saveRecent()
    }

    private func saveRecent() {
        if recentAccounts.isEmpty {
            UserDefaults.standard.removeObject(forKey: LocalFlags.recentAccounts)
        } else {
            UserDefaults.standard.set(RecentAccounts.encode(recentAccounts), forKey: LocalFlags.recentAccounts)
        }
    }

    /// Avatars for the "Continue as" rows, and fresher handles while at it.
    func loadRecentAvatars() async {
        guard !recentAccounts.isEmpty, let profiles = try? await appView.profiles(recentAccounts.map(\.did)) else { return }
        recentAvatars = profiles.compactMapValues(\.avatar)
        let fresh = profiles.compactMapValues(\.handle)
        let updated = RecentAccounts.updateHandles(recentAccounts, fresh: fresh)
        if updated != recentAccounts {
            recentAccounts = updated
            saveRecent()
        }
    }

    // MARK: Messages

    /// What to say when a sign-in did not finish, from `/auth/callback`: a
    /// sentence keyed by the server's error code rather than its own
    /// description, which is written for developers. Nil when the person
    /// closed the sheet themselves.
    static func message(for error: Error) -> String? {
        switch error {
        case OAuthError.cancelled:
            return nil
        case OAuthError.authorization(let code, _):
            return callbackMessages[code] ?? genericFailure
        case OAuthError.server(_, let code, _) where code == "invalid_client" || code == "unauthorized_client":
            // From the PAR endpoint rather than the callback. The website never
            // sees this one, but the cause is the same as unauthorized_client.
            return callbackMessages["unauthorized_client"]
        default:
            return error.displayMessage
        }
    }

    static let genericFailure = "The sign-in did not finish. Nothing was granted, and trying again is safe."

    static let callbackMessages: [String: String] = [
        "access_denied": "You turned down the request at your server, so nothing was granted and nothing changed.",
        "invalid_scope": "Your server would not grant one of the permissions Flushes asked for, so the sign-in stopped there.",
        "invalid_request": "Your server did not recognise the request. This usually means the sign-in was left open long enough to go stale.",
        "unauthorized_client": "Your server will not sign this app in. If you host your own, check that it can reach flushes.app to read the client metadata.",
        "unsupported_response_type": "Your server does not support the kind of sign-in Flushes uses.",
        "server_error": "Your server hit an error of its own partway through. Trying again usually clears it.",
        "temporarily_unavailable": "Your server is busy or down for maintenance. It is worth trying again in a few minutes.",
        "login_required": "Your server needs you to log in there first, then come back.",
        "consent_required": "Your server needs you to approve the request before it can finish.",
    ]
}

extension Error {
    /// The message to show for a failed write, with the scope upgrade kept as
    /// its own case so screens can offer to fix it.
    var isScopeUpgrade: Bool {
        (self as? FlushesError) == .scopeUpgradeRequired
    }

    var isSessionExpired: Bool {
        (self as? OAuthError) == .sessionExpired
    }

    var displayMessage: String {
        if let local = self as? LocalizedError, let description = local.errorDescription { return description }
        return localizedDescription
    }
}
