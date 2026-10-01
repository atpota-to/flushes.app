import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The authorization server a sign-in goes to, as its metadata describes it.
public struct AuthorizationServerMetadata: Hashable, Sendable, Codable {
    public var issuer: String
    public var authorizationEndpoint: String
    public var tokenEndpoint: String
    public var pushedAuthorizationRequestEndpoint: String?
    public var revocationEndpoint: String?
    public var requirePushedAuthorizationRequests: Bool
    public var authorizationResponseIssParameterSupported: Bool
    public var dpopSigningAlgValues: [String]
    public var protectedResources: [String]?

    init?(json: JSONValue) {
        guard let issuer = json["issuer"]?.nonEmptyString,
              let authorization = json["authorization_endpoint"]?.nonEmptyString,
              let token = json["token_endpoint"]?.nonEmptyString
        else { return nil }
        self.issuer = issuer
        authorizationEndpoint = authorization
        tokenEndpoint = token
        pushedAuthorizationRequestEndpoint = json["pushed_authorization_request_endpoint"]?.nonEmptyString
        revocationEndpoint = json["revocation_endpoint"]?.nonEmptyString
        requirePushedAuthorizationRequests = json["require_pushed_authorization_requests"]?.boolValue ?? false
        authorizationResponseIssParameterSupported = json["authorization_response_iss_parameter_supported"]?.boolValue ?? false
        dpopSigningAlgValues = (json["dpop_signing_alg_values_supported"]?.arrayValue ?? []).compactMap(\.stringValue)
        protectedResources = json["protected_resources"]?.arrayValue?.compactMap(\.stringValue)
    }
}

public enum OAuthError: Error, LocalizedError, Equatable {
    case resolution(String)
    case server(status: Int, error: String, description: String?)
    case callback(String)
    /// The server sent the person back with an RFC 6749 error code, such as
    /// `access_denied` when they declined.
    case authorization(code: String, description: String?)
    case cancelled
    case issuerMismatch
    case invalidResponse(String)
    case notSignedIn
    case sessionExpired

    public var errorDescription: String? {
        switch self {
        case .resolution(let message): return message
        case .server(_, let error, let description): return description ?? error
        case .callback(let message): return message
        case .authorization(let code, let description): return description ?? code
        case .cancelled: return "Sign-in was cancelled."
        case .issuerMismatch: return "That account's server does not match the server that signed you in."
        case .invalidResponse(let message): return message
        case .notSignedIn: return "You are not signed in."
        case .sessionExpired: return "Your session has ended. Sign in again to keep going."
        }
    }
}

/// A sign-in in progress: what must be kept between sending somebody to their
/// server and their coming back.
public struct PendingAuthorization: Sendable, Codable {
    public let authorizationURL: URL
    public let state: String
    public let issuer: String
    public let pkceVerifier: String
    public let dpopKey: Data
    public let server: AuthorizationServerMetadata
    /// Who the person said they were, if they named an account.
    public let expectedDid: String?
    /// The `DPoP-Nonce` the server handed out during the pushed request, so the
    /// token exchange does not have to be refused once to learn it.
    public let nonces: [String: String]
}

/// A signed-in session: tokens bound to a DPoP key, and the PDS they work on.
public struct OAuthSessionData: Sendable, Codable, Equatable {
    public var did: String
    public var handle: String?
    public var pds: URL
    public var issuer: String
    public var tokenEndpoint: String
    public var revocationEndpoint: String?
    public var accessToken: String
    public var refreshToken: String?
    public var tokenType: String
    public var scope: String
    public var expiresAt: Date?
    public var dpopKey: Data
    /// Most recent `DPoP-Nonce` per origin.
    public var nonces: [String: String]

    public static func == (lhs: OAuthSessionData, rhs: OAuthSessionData) -> Bool {
        lhs.did == rhs.did && lhs.accessToken == rhs.accessToken && lhs.refreshToken == rhs.refreshToken
            && lhs.handle == rhs.handle && lhs.pds == rhs.pds && lhs.scope == rhs.scope
    }
}

/// atproto OAuth for a native, public client: PAR, PKCE (S256), and DPoP-bound
/// tokens, following `@atproto/oauth-client` step for step.
public struct OAuthClient: Sendable {
    public let config: OAuthClientConfig
    let http: HTTPClient
    let identity: IdentityResolver

    public init(config: OAuthClientConfig = .production, http: HTTPClient = HTTPClient()) {
        self.config = config
        self.http = http
        self.identity = IdentityResolver(http: http)
    }

    // MARK: Discovery

    func protectedResourceIssuer(_ pds: URL) async throws -> (issuer: String, resource: String) {
        let url = pds.appendingPathComponent(".well-known/oauth-protected-resource")
        let json: JSONValue
        do {
            json = try await http.getJSON(url, timeout: 10)
        } catch {
            throw OAuthError.resolution("Could not reach \(pds.host ?? pds.absoluteString) to ask how to sign in.")
        }
        let servers = (json["authorization_servers"]?.arrayValue ?? []).compactMap(\.stringValue)
        guard servers.count == 1 else {
            throw OAuthError.resolution(
                servers.isEmpty
                    ? "No authorization servers found for \(pds.absoluteString)."
                    : "Unable to determine the authorization server for \(pds.absoluteString)."
            )
        }
        return (servers[0], json["resource"]?.stringValue ?? pds.absoluteString)
    }

    func authorizationServer(_ issuer: String) async throws -> AuthorizationServerMetadata {
        guard IdentityResolver.isSafeHTTPSURL(issuer), let base = URL(string: issuer) else {
            throw OAuthError.resolution("\(issuer) is not an https authorization server.")
        }
        let json: JSONValue
        do {
            json = try await http.getJSON(base.appendingPathComponent(".well-known/oauth-authorization-server"), timeout: 10)
        } catch {
            throw OAuthError.resolution("Could not reach the sign-in server at \(base.host ?? issuer).")
        }
        guard let metadata = AuthorizationServerMetadata(json: json) else {
            throw OAuthError.resolution("The sign-in server at \(base.host ?? issuer) answered with something unreadable.")
        }
        guard Self.sameIssuer(metadata.issuer, issuer) else { throw OAuthError.issuerMismatch }
        return metadata
    }

    static func sameIssuer(_ a: String, _ b: String) -> Bool {
        a.trimmingCharacters(in: CharacterSet(charactersIn: "/")) == b.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    /// The authorization server protecting a PDS.
    func serverForPDS(_ pds: URL) async throws -> AuthorizationServerMetadata {
        let (issuer, resource) = try await protectedResourceIssuer(pds)
        let metadata = try await authorizationServer(issuer)
        if let protected = metadata.protectedResources,
           !protected.contains(where: { Self.sameIssuer($0, resource) })
        {
            throw OAuthError.resolution("\(pds.absoluteString) is not protected by \(issuer).")
        }
        return metadata
    }

    /// A PDS's authorization server, or the URL itself read as an issuer, the
    /// way `resolveFromService` falls back for an entryway.
    func serverForService(_ url: URL) async throws -> AuthorizationServerMetadata {
        do {
            return try await serverForPDS(url)
        } catch {
            return try await authorizationServer(url.absoluteString)
        }
    }

    // MARK: Authorize

    /// Resolve whoever was named (a handle, a DID, or a server's URL for
    /// somebody making an account), push the authorization request, and hand
    /// back the URL to open.
    public func beginAuthorization(input rawInput: String) async throws -> PendingAuthorization {
        let input = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { throw OAuthError.resolution("Enter your handle to sign in.") }

        let server: AuthorizationServerMetadata
        var loginHint: String? = nil
        var expectedDid: String? = nil

        if input.lowercased().hasPrefix("https://") || input.lowercased().hasPrefix("http://") {
            // A server's URL: a PDS, or an entryway that is its own issuer. No
            // account yet, so no login hint; the server shows its own
            // sign-in-or-register page.
            guard let url = URL(string: input) else { throw OAuthError.resolution("That is not a server address.") }
            server = try await serverForService(url)
        } else {
            let resolved: (did: String, handle: String?, document: JSONValue)
            do {
                resolved = try await identity.resolve(input)
            } catch let error as IdentityResolver.ResolutionError {
                throw OAuthError.resolution(error.errorDescription ?? "That handle does not resolve to an account.")
            } catch {
                throw OAuthError.resolution("Could not look up \(input). Check your connection and try again.")
            }
            guard let endpoint = IdentityResolver.pdsEndpoint(fromDocument: resolved.document),
                  IdentityResolver.isSafeHTTPSURL(endpoint), let pds = URL(string: endpoint)
            else { throw OAuthError.resolution("No personal data server found for that account.") }
            server = try await serverForPDS(pds)
            loginHint = resolved.handle ?? resolved.did
            expectedDid = resolved.did
        }

        guard server.dpopSigningAlgValues.isEmpty || server.dpopSigningAlgValues.contains("ES256") else {
            throw OAuthError.resolution("That server does not accept the signing algorithm this app uses.")
        }

        let pkce = PKCE()
        let state = Random.token(16)
        let dpop = DPoPKey()

        var parameters: [(String, String)] = [
            ("client_id", config.clientID),
            ("redirect_uri", config.redirectURI),
            ("code_challenge", pkce.challenge),
            ("code_challenge_method", pkce.method),
            ("state", state),
            ("response_type", "code"),
            ("scope", config.scope),
        ]
        if let loginHint { parameters.append(("login_hint", loginHint)) }

        guard var components = URLComponents(string: server.authorizationEndpoint),
              components.scheme == "https" || components.scheme == "http"
        else { throw OAuthError.resolution("The sign-in server's address is not usable.") }

        var nonces: [String: String] = [:]
        if let parEndpoint = server.pushedAuthorizationRequestEndpoint, let parURL = URL(string: parEndpoint) {
            let json = try await postForm(parURL, parameters, key: dpop, nonces: &nonces)
            guard let requestURI = json["request_uri"]?.nonEmptyString else {
                throw OAuthError.invalidResponse("The sign-in server did not accept the request.")
            }
            components.percentEncodedQuery = Query.formEncode([("client_id", config.clientID), ("request_uri", requestURI)])
        } else if server.requirePushedAuthorizationRequests {
            throw OAuthError.resolution("That server requires pushed authorization requests but does not offer them.")
        } else {
            components.percentEncodedQuery = Query.formEncode(parameters)
        }

        guard let url = components.url else { throw OAuthError.resolution("Could not build the sign-in address.") }
        return PendingAuthorization(
            authorizationURL: url,
            state: state,
            issuer: server.issuer,
            pkceVerifier: pkce.verifier,
            dpopKey: dpop.rawRepresentation,
            server: server,
            expectedDid: expectedDid,
            nonces: nonces
        )
    }

    /// Finish a sign-in from the URL the server redirected to.
    public func completeAuthorization(callback: URL, pending: PendingAuthorization) async throws -> OAuthSessionData {
        let components = URLComponents(url: callback, resolvingAgainstBaseURL: false)
        var params = Query.parse(components?.percentEncodedQuery)
        if params.isEmpty { params = Query.parse(components?.percentEncodedFragment) }

        if params["response"] != nil { throw OAuthError.callback("JARM is not supported.") }
        guard let state = params["state"] else { throw OAuthError.callback("Missing \"state\" parameter.") }
        guard state == pending.state else { throw OAuthError.callback("That sign-in does not match the one this app started.") }
        if let error = params["error"] {
            throw OAuthError.authorization(code: error, description: params["error_description"])
        }
        guard let code = params["code"] else { throw OAuthError.callback("Missing \"code\" parameter.") }
        if let iss = params["iss"] {
            guard Self.sameIssuer(iss, pending.server.issuer) else { throw OAuthError.issuerMismatch }
        } else if pending.server.authorizationResponseIssParameterSupported {
            throw OAuthError.callback("The sign-in server left out its own name.")
        }

        let key = try DPoPKey(rawRepresentation: pending.dpopKey)
        guard let tokenURL = URL(string: pending.server.tokenEndpoint) else {
            throw OAuthError.invalidResponse("The sign-in server's token address is not usable.")
        }
        var nonces = pending.nonces
        let issuedAt = Date()
        let json = try await postForm(
            tokenURL,
            [
                ("grant_type", "authorization_code"),
                ("redirect_uri", config.redirectURI),
                ("code", code),
                ("code_verifier", pending.pkceVerifier),
                ("client_id", config.clientID),
            ],
            key: key,
            nonces: &nonces
        )
        let tokens = try TokenResponse(json: json)

        // The token says who signed in. Check that their own PDS names this
        // issuer, so a server cannot sign somebody in as an account it does not
        // host.
        let pds: URL
        do {
            pds = try await verifyIssuer(did: tokens.sub, issuer: pending.server.issuer)
        } catch {
            await revoke(token: tokens.accessToken, endpoint: pending.server.revocationEndpoint, key: key)
            throw error
        }

        return OAuthSessionData(
            did: tokens.sub,
            handle: nil,
            pds: pds,
            issuer: pending.server.issuer,
            tokenEndpoint: pending.server.tokenEndpoint,
            revocationEndpoint: pending.server.revocationEndpoint,
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            tokenType: tokens.tokenType,
            scope: tokens.scope,
            expiresAt: tokens.expiresIn.map { issuedAt.addingTimeInterval($0) },
            dpopKey: pending.dpopKey,
            nonces: nonces
        )
    }

    func verifyIssuer(did: String, issuer: String) async throws -> URL {
        let pds = try await identity.pdsEndpoint(for: did)
        let server = try await serverForPDS(pds)
        guard Self.sameIssuer(server.issuer, issuer) else { throw OAuthError.issuerMismatch }
        return pds
    }

    // MARK: Refresh and revoke

    public func refresh(_ session: OAuthSessionData) async throws -> OAuthSessionData {
        guard let refreshToken = session.refreshToken else { throw OAuthError.sessionExpired }
        let pds = try await verifyIssuer(did: session.did, issuer: session.issuer)
        let key = try DPoPKey(rawRepresentation: session.dpopKey)
        guard let tokenURL = URL(string: session.tokenEndpoint) else { throw OAuthError.sessionExpired }
        var nonces = session.nonces
        let issuedAt = Date()
        let json: JSONValue
        do {
            json = try await postForm(
                tokenURL,
                [("grant_type", "refresh_token"), ("refresh_token", refreshToken), ("client_id", config.clientID)],
                key: key,
                nonces: &nonces
            )
        } catch OAuthError.server(let status, let error, _) where status == 400 && (error == "invalid_grant" || error == "invalid_request") {
            throw OAuthError.sessionExpired
        }
        let tokens = try TokenResponse(json: json)
        guard tokens.sub == session.did else { throw OAuthError.issuerMismatch }
        var next = session
        next.pds = pds
        next.accessToken = tokens.accessToken
        next.refreshToken = tokens.refreshToken ?? session.refreshToken
        next.tokenType = tokens.tokenType
        next.scope = tokens.scope
        next.expiresAt = tokens.expiresIn.map { issuedAt.addingTimeInterval($0) }
        next.nonces = nonces
        return next
    }

    /// Revoke at the authorization server. Failures are swallowed: signing out
    /// locally must not depend on the server answering.
    public func revoke(_ session: OAuthSessionData) async {
        guard let key = try? DPoPKey(rawRepresentation: session.dpopKey) else { return }
        await revoke(token: session.refreshToken ?? session.accessToken, endpoint: session.revocationEndpoint, key: key)
    }

    func revoke(token: String, endpoint: String?, key: DPoPKey) async {
        guard let endpoint, let url = URL(string: endpoint) else { return }
        var nonces: [String: String] = [:]
        _ = try? await postForm(url, [("token", token), ("client_id", config.clientID)], key: key, nonces: &nonces)
    }

    // MARK: DPoP-signed form posts to the authorization server

    func postForm(_ url: URL, _ parameters: [(String, String)], key: DPoPKey, nonces: inout [String: String]) async throws -> JSONValue {
        let origin = Self.origin(url)
        var attempt = 0
        while true {
            attempt += 1
            var request = URLRequest(url: url, timeoutInterval: 20)
            request.httpMethod = "POST"
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            request.setValue(http.userAgent, forHTTPHeaderField: "User-Agent")
            request.setValue(try key.proof(method: "POST", url: url, nonce: nonces[origin], accessToken: nil), forHTTPHeaderField: "DPoP")
            request.httpBody = Data(Query.formEncode(parameters).utf8)

            let (data, response) = try await http.transport.send(request)
            let previous = nonces[origin]
            if let nonce = response.value(forHTTPHeaderField: "DPoP-Nonce"), !nonce.isEmpty { nonces[origin] = nonce }
            let json = JSONValue.parse(data) ?? .null

            if (200..<300).contains(response.statusCode) { return json }

            let error = json["error"]?.stringValue ?? "server_error"
            if response.statusCode == 400, error == "use_dpop_nonce", attempt == 1, nonces[origin] != previous {
                continue
            }
            throw OAuthError.server(status: response.statusCode, error: error, description: json["error_description"]?.nonEmptyString)
        }
    }

    static func origin(_ url: URL) -> String {
        var origin = "\(url.scheme ?? "https")://\(url.host ?? "")"
        if let port = url.port { origin += ":\(port)" }
        return origin
    }
}

struct TokenResponse {
    let accessToken: String
    let refreshToken: String?
    let tokenType: String
    let scope: String
    let sub: String
    let expiresIn: TimeInterval?

    init(json: JSONValue) throws {
        guard let access = json["access_token"]?.nonEmptyString,
              let type = json["token_type"]?.nonEmptyString,
              let sub = json["sub"]?.nonEmptyString, sub.hasPrefix("did:")
        else { throw OAuthError.invalidResponse("The sign-in server's answer was missing its tokens.") }
        guard type.lowercased() == "dpop" else {
            throw OAuthError.invalidResponse("The sign-in server issued a token that is not bound to this device.")
        }
        let scope = json["scope"]?.stringValue ?? ""
        guard scope.split(separator: " ").contains("atproto") else {
            throw OAuthError.invalidResponse("The sign-in server did not grant the atproto scope.")
        }
        accessToken = access
        refreshToken = json["refresh_token"]?.nonEmptyString
        tokenType = type
        self.scope = scope
        self.sub = sub
        expiresIn = json["expires_in"]?.doubleValue
    }
}
