import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Where a signed-in session is kept between launches. The app keeps it in
/// the Keychain; tests keep it in memory.
public protocol SessionStore: Sendable {
    func load() -> OAuthSessionData?
    func save(_ session: OAuthSessionData)
    func clear()
}

public final class InMemorySessionStore: SessionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var session: OAuthSessionData?

    public init(_ session: OAuthSessionData? = nil) {
        self.session = session
    }

    public func load() -> OAuthSessionData? {
        lock.lock()
        defer { lock.unlock() }
        return session
    }

    public func save(_ session: OAuthSessionData) {
        lock.lock()
        self.session = session
        lock.unlock()
    }

    public func clear() {
        lock.lock()
        session = nil
        lock.unlock()
    }
}

/// An XRPC error as a PDS reports it.
public struct XRPCError: Error, LocalizedError, Equatable, Sendable {
    public let status: Int
    public let error: String?
    public let message: String?

    public var errorDescription: String? { message ?? error ?? "The server refused that (\(status))." }

    /// Does this look like the PDS refusing a write for lack of scope?
    ///
    /// Deliberately loose, as `looksLikeScopeRefusal` in `api-client.ts` is:
    /// any mention of "scope" counts, and softer words count alongside a status
    /// that means "I understood you and said no".
    public var looksLikeScopeRefusal: Bool {
        let text = [error, message].compactMap { $0 }.joined(separator: " ").lowercased()
        if text.contains("scope") { return true }
        guard [400, 401, 403].contains(status) else { return false }
        return text.range(of: "permission|not allowed|forbidden|unauthori[sz]ed|insufficient|invalid.?token", options: .regularExpression) != nil
    }
}

/// Errors the write path raises that the UI knows how to explain.
public enum FlushesError: Error, LocalizedError, Equatable {
    /// The session predates a grant this write needs. Only a fresh
    /// authorization widens a grant, so the remedy is to sign in again.
    case scopeUpgradeRequired
    case invalid(String)

    public static let scopeUpgradeRequiredMessage = "SCOPE_UPGRADE_REQUIRED"

    public var errorDescription: String? {
        switch self {
        case .scopeUpgradeRequired:
            return "Your session predates a permission this needs. Sign in again to grant it."
        case .invalid(let message):
            return message
        }
    }
}

/// A signed-in session that can call XRPC methods on the user's own PDS.
///
/// Every request carries a DPoP proof bound to the access token. A `DPoP-Nonce`
/// challenge is answered once; an expired token is refreshed once, with
/// concurrent refreshes coalesced, because atproto refresh tokens are single
/// use and two refreshes racing would sign the person out.
public actor ATProtoSession {
    public private(set) var data: OAuthSessionData
    let client: OAuthClient
    let store: SessionStore
    let http: HTTPClient
    private var refreshTask: Task<OAuthSessionData, Error>?

    /// The DID this session belongs to. It never changes for the life of a
    /// session, so it can be read without hopping onto the actor.
    public nonisolated let did: String

    public init(data: OAuthSessionData, client: OAuthClient, store: SessionStore, http: HTTPClient = HTTPClient()) {
        self.data = data
        self.did = data.did
        self.client = client
        self.store = store
        self.http = http
    }

    public func updateHandle(_ handle: String?) {
        data.handle = handle
        store.save(data)
    }

    // MARK: Tokens

    func ensureFreshToken() async throws {
        if let expiresAt = data.expiresAt, expiresAt.timeIntervalSinceNow < 60 {
            try await refresh()
        }
    }

    @discardableResult
    public func refresh() async throws -> OAuthSessionData {
        if let refreshTask { return try await refreshTask.value }
        let current = data
        let client = self.client
        let task = Task { try await client.refresh(current) }
        refreshTask = task
        defer { refreshTask = nil }
        do {
            let next = try await task.value
            data = next
            store.save(next)
            return next
        } catch OAuthError.sessionExpired {
            throw OAuthError.sessionExpired
        }
    }

    public func revokeAndForget() async {
        await client.revoke(data)
        store.clear()
    }

    // MARK: XRPC

    public func query(_ nsid: String, _ params: [(String, String)]) async throws -> JSONValue {
        let url = Query.url(data.pds.appendingPathComponent("xrpc/\(nsid)").absoluteString, params)
        return try await send(method: "GET", url: url, body: nil)
    }

    public func procedure(_ nsid: String, _ body: JSONValue) async throws -> JSONValue {
        let url = data.pds.appendingPathComponent("xrpc/\(nsid)")
        return try await send(method: "POST", url: url, body: try body.encoded())
    }

    func send(method: String, url: URL, body: Data?) async throws -> JSONValue {
        try await ensureFreshToken()
        var refreshed = false
        var nonceRetried = false
        while true {
            let key = try DPoPKey(rawRepresentation: data.dpopKey)
            let origin = OAuthClient.origin(url)
            var request = URLRequest(url: url, timeoutInterval: 30)
            request.httpMethod = method
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            request.setValue(http.userAgent, forHTTPHeaderField: "User-Agent")
            request.setValue("DPoP \(data.accessToken)", forHTTPHeaderField: "Authorization")
            request.setValue(
                try key.proof(method: method, url: url, nonce: data.nonces[origin], accessToken: data.accessToken),
                forHTTPHeaderField: "DPoP"
            )
            if let body {
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = body
            }

            let (responseData, response) = try await http.transport.send(request)
            let previousNonce = data.nonces[origin]
            if let nonce = response.value(forHTTPHeaderField: "DPoP-Nonce"), !nonce.isEmpty, nonce != previousNonce {
                data.nonces[origin] = nonce
                store.save(data)
            }

            if (200..<300).contains(response.statusCode) {
                return JSONValue.parse(responseData) ?? .object([:])
            }

            let authenticate = response.value(forHTTPHeaderField: "WWW-Authenticate") ?? ""
            if response.statusCode == 401, authenticate.hasPrefix("DPoP"), authenticate.contains("error=\"use_dpop_nonce\""),
               !nonceRetried, data.nonces[origin] != previousNonce
            {
                nonceRetried = true
                continue
            }

            let json = JSONValue.parse(responseData)
            let error = XRPCError(
                status: response.statusCode,
                error: json?["error"]?.stringValue,
                message: json?["message"]?.stringValue
            )
            let expired = response.statusCode == 401
                && (authenticate.contains("invalid_token") || error.error == "ExpiredToken" || error.error == "InvalidToken"
                    || (error.message ?? "").lowercased().contains("expired"))
            if expired, !refreshed {
                refreshed = true
                try await refresh()
                continue
            }
            throw error
        }
    }
}

