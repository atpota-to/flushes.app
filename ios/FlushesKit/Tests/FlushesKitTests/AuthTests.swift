import XCTest
@testable import FlushesKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A stand-in network: a PDS, its authorization server and the PLC directory,
/// enough to walk a sign-in and a refresh end to end.
final class FakeNetwork: HTTPTransport, @unchecked Sendable {
    let lock = NSLock()
    var requests: [URLRequest] = []
    var issuer = "https://auth.example.com"
    var pds = "https://pds.example.com"
    var did = "did:plc:testaccount"
    var issuedNonces = 0
    var tokenCount = 0
    var demandNonce = true
    var lastDPoP: JSONValue?
    var lastAccessTokenHeader: String?

    func json(_ value: JSONValue, status: Int = 200, headers: [String: String] = [:], url: URL) -> (Data, HTTPURLResponse) {
        var all = headers
        all["Content-Type"] = "application/json"
        return (try! value.encoded(), HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: all)!)
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        lock.withLock { requests.append(request) }
        let url = request.url!
        let path = url.path
        let host = url.host ?? ""

        if host == "public.api.bsky.app", path.hasSuffix("resolveHandle") {
            return json(["did": .string(did)], url: url)
        }
        if host == "plc.directory" {
            return json([
                "id": .string(did),
                "alsoKnownAs": ["at://tester.example.com"],
                "service": [["id": "#atproto_pds", "type": "AtprotoPersonalDataServer", "serviceEndpoint": .string(pds)]],
            ], url: url)
        }
        if url.absoluteString.hasPrefix(pds), path == "/.well-known/oauth-protected-resource" {
            return json(["resource": .string(pds), "authorization_servers": [.string(issuer)]], url: url)
        }
        if url.absoluteString.hasPrefix(issuer), path == "/.well-known/oauth-authorization-server" {
            return json([
                "issuer": .string(issuer),
                "authorization_endpoint": .string("\(issuer)/oauth/authorize"),
                "token_endpoint": .string("\(issuer)/oauth/token"),
                "pushed_authorization_request_endpoint": .string("\(issuer)/oauth/par"),
                "revocation_endpoint": .string("\(issuer)/oauth/revoke"),
                "dpop_signing_alg_values_supported": ["ES256"],
                "authorization_response_iss_parameter_supported": true,
            ], url: url)
        }

        // Anything below needs a DPoP proof.
        guard let proof = request.value(forHTTPHeaderField: "DPoP"), let header = JWT.decodePart(proof, index: 0),
              let jwk = header["jwk"], JWT.verify(proof, jwk: jwk), let payload = JWT.decodePart(proof, index: 1)
        else { return json(["error": "invalid_dpop_proof"], status: 400, url: url) }
        lock.withLock {
            lastDPoP = payload
            lastAccessTokenHeader = request.value(forHTTPHeaderField: "Authorization")
        }

        if demandNonce, payload["nonce"]?.stringValue == nil {
            lock.withLock { issuedNonces += 1 }
            if url.absoluteString.hasPrefix(issuer) {
                return json(["error": "use_dpop_nonce"], status: 400, headers: ["DPoP-Nonce": "nonce-\(issuedNonces)"], url: url)
            }
            return json(["error": "use_dpop_nonce"], status: 401, headers: ["DPoP-Nonce": "nonce-\(issuedNonces)", "WWW-Authenticate": "DPoP error=\"use_dpop_nonce\""], url: url)
        }

        if path == "/oauth/par" { return json(["request_uri": "urn:ietf:params:oauth:request_uri:abc", "expires_in": 60], status: 201, url: url) }
        if path == "/oauth/token" {
            let n = lock.withLock { () -> Int in
                tokenCount += 1
                return tokenCount
            }
            return json([
                "access_token": .string("access-\(n)"),
                "refresh_token": .string("refresh-\(n)"),
                "token_type": "DPoP",
                "scope": .string(Scopes.scope),
                "sub": .string(did),
                "expires_in": 3600,
            ], url: url)
        }
        if path == "/oauth/revoke" { return json([:], url: url) }
        if path == "/xrpc/com.atproto.repo.createRecord" {
            if request.value(forHTTPHeaderField: "Authorization") == "DPoP access-1" {
                return json(["error": "InvalidToken", "message": "Token has expired"], status: 401, headers: ["WWW-Authenticate": "DPoP error=\"invalid_token\""], url: url)
            }
            return json(["uri": .string("at://\(did)/im.flushing.right.now/3abc"), "cid": "bafy"], url: url)
        }
        return json(["error": "NotFound"], status: 404, url: url)
    }
}

final class AuthTests: XCTestCase {
    func testPKCEMatchesTheRFC7636Example() {
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        XCTAssertEqual(pkce.challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        XCTAssertEqual(pkce.method, "S256")
    }

    func testDPoPProofIsAValidES256JWTWithTheRightClaims() throws {
        let key = DPoPKey()
        let url = URL(string: "https://pds.example.com/xrpc/com.atproto.repo.createRecord?x=1#frag")!
        let proof = try key.proof(method: "POST", url: url, nonce: "n1", accessToken: "token")
        let header = try XCTUnwrap(JWT.decodePart(proof, index: 0))
        let payload = try XCTUnwrap(JWT.decodePart(proof, index: 1))
        XCTAssertEqual(header["typ"]?.stringValue, "dpop+jwt")
        XCTAssertEqual(header["alg"]?.stringValue, "ES256")
        XCTAssertNil(header["jwk"]?["d"], "The private scalar must never be in the proof")
        XCTAssertTrue(JWT.verify(proof, jwk: header["jwk"]!))
        XCTAssertEqual(payload["htm"]?.stringValue, "POST")
        XCTAssertEqual(payload["htu"]?.stringValue, "https://pds.example.com/xrpc/com.atproto.repo.createRecord")
        XCTAssertEqual(payload["nonce"]?.stringValue, "n1")
        XCTAssertEqual(payload["ath"]?.stringValue, Digest.sha256Base64URL("token"))
        XCTAssertNotNil(payload["jti"]?.stringValue)

        let bare = try key.proof(method: "GET", url: url, nonce: nil, accessToken: nil)
        let barePayload = try XCTUnwrap(JWT.decodePart(bare, index: 1))
        XCTAssertNil(barePayload["nonce"], "Absent values are left out, not written as null")
        XCTAssertNil(barePayload["ath"])

        let restored = try DPoPKey(rawRepresentation: key.rawRepresentation)
        XCTAssertEqual(restored.publicJWK, key.publicJWK)
    }

    func testFormEncodingMatchesURLSearchParams() {
        XCTAssertEqual(Query.formEncode([("scope", "atproto repo:im.flushing.right.now"), ("a", "b&c=d")]), "scope=atproto+repo%3Aim.flushing.right.now&a=b%26c%3Dd")
        XCTAssertEqual(Query.parse("code=abc%2B1&state=x+y&iss=https%3A%2F%2Fa.b"), ["code": "abc+1", "state": "x y", "iss": "https://a.b"])
    }

    func testClientConfigUsesTheReverseDomainScheme() {
        let config = OAuthClientConfig.production
        XCTAssertEqual(config.clientID, "https://flushes.app/oauth-client-metadata-ios.json")
        XCTAssertEqual(config.redirectURI, "app.flushes:/oauth/callback")
        XCTAssertEqual(config.callbackScheme, "app.flushes")
        XCTAssertEqual(OAuthClientConfig(origin: URL(string: "https://testing.flushes.app")!).redirectURI, "app.flushes.testing:/oauth/callback")
    }

    func signIn(_ network: FakeNetwork) async throws -> (OAuthClient, OAuthSessionData) {
        let client = OAuthClient(http: HTTPClient(transport: network))
        let pending = try await client.beginAuthorization(input: "@Tester.Example.com")
        let query = Query.parse(URLComponents(url: pending.authorizationURL, resolvingAgainstBaseURL: false)?.percentEncodedQuery)
        XCTAssertEqual(query["client_id"], client.config.clientID)
        XCTAssertEqual(query["request_uri"], "urn:ietf:params:oauth:request_uri:abc")
        XCTAssertEqual(pending.expectedDid, network.did)
        XCTAssertEqual(pending.nonces["https://auth.example.com"], "nonce-1")

        // The PAR body carried everything the server needs.
        let par = try XCTUnwrap(network.requests.last { $0.url?.path == "/oauth/par" })
        let body = Query.parse(String(data: par.httpBody ?? Data(), encoding: .utf8))
        XCTAssertEqual(body["scope"], Scopes.scope)
        XCTAssertEqual(body["redirect_uri"], "app.flushes:/oauth/callback")
        XCTAssertEqual(body["code_challenge_method"], "S256")
        XCTAssertEqual(body["login_hint"], "tester.example.com")
        XCTAssertEqual(body["response_type"], "code")

        let callback = URL(string: "app.flushes:/oauth/callback?state=\(pending.state)&iss=\(encodeURIComponent(network.issuer))&code=the-code")!
        let session = try await client.completeAuthorization(callback: callback, pending: pending)
        return (client, session)
    }

    func testSignInRunsPARPKCEAndDPoPEndToEnd() async throws {
        let network = FakeNetwork()
        let (_, session) = try await signIn(network)
        XCTAssertEqual(session.did, network.did)
        XCTAssertEqual(session.pds.absoluteString, network.pds)
        XCTAssertEqual(session.accessToken, "access-1")
        XCTAssertEqual(session.refreshToken, "refresh-1")
        XCTAssertNotNil(session.expiresAt)

        let token = try XCTUnwrap(network.requests.last { $0.url?.path == "/oauth/token" })
        let body = Query.parse(String(data: token.httpBody ?? Data(), encoding: .utf8))
        XCTAssertEqual(body["grant_type"], "authorization_code")
        XCTAssertEqual(body["code"], "the-code")
        XCTAssertNotNil(body["code_verifier"])
        // The nonce learned during PAR was reused, so the exchange was not refused first.
        XCTAssertEqual(network.issuedNonces, 1)
    }

    func testACallbackForADifferentSignInIsRefused() async throws {
        let network = FakeNetwork()
        let client = OAuthClient(http: HTTPClient(transport: network))
        let pending = try await client.beginAuthorization(input: "tester.example.com")
        do {
            _ = try await client.completeAuthorization(callback: URL(string: "app.flushes:/oauth/callback?state=other&code=x")!, pending: pending)
            XCTFail("Expected a refusal")
        } catch let error as OAuthError {
            guard case .callback = error else { return XCTFail("Unexpected \(error)") }
        }
        do {
            _ = try await client.completeAuthorization(
                callback: URL(string: "app.flushes:/oauth/callback?state=\(pending.state)&iss=https%3A%2F%2Fevil.example&code=x")!,
                pending: pending
            )
            XCTFail("Expected an issuer mismatch")
        } catch let error as OAuthError {
            XCTAssertEqual(error, .issuerMismatch)
        }
        do {
            _ = try await client.completeAuthorization(callback: URL(string: "app.flushes:/oauth/callback?state=\(pending.state)&error=access_denied")!, pending: pending)
            XCTFail("Expected the declined authorization to be reported")
        } catch let error as OAuthError {
            XCTAssertEqual(error, .authorization(code: "access_denied", description: nil))
        }
    }

    func testATokenForAnAccountTheIssuerDoesNotHostIsRejected() async throws {
        let network = FakeNetwork()
        let client = OAuthClient(http: HTTPClient(transport: network))
        let pending = try await client.beginAuthorization(input: "tester.example.com")
        // Between authorizing and exchanging, the account's PDS names a different issuer.
        network.issuer = "https://other-auth.example.com"
        let callback = URL(string: "app.flushes:/oauth/callback?state=\(pending.state)&code=x")!
        do {
            _ = try await client.completeAuthorization(callback: callback, pending: pending)
            XCTFail("Expected the issuer check to fail")
        } catch {
            // Either the metadata fetch or the issuer comparison refuses it.
        }
    }

    func testWritesRefreshAnExpiredTokenAndAnswerNonceChallenges() async throws {
        let network = FakeNetwork()
        let (client, data) = try await signIn(network)
        let store = InMemorySessionStore(data)
        let session = ATProtoSession(data: data, client: client, store: store, http: HTTPClient(transport: network))
        let writer = RepoWriter(session: session, http: HTTPClient(transport: network))

        // access-1 is refused as expired; the session refreshes to access-2,
        // answers the PDS's nonce challenge, and the write goes through.
        let ref = try await writer.createFlush(text: "is testing", emoji: "🧪")
        XCTAssertEqual(ref.uri, "at://\(network.did)/im.flushing.right.now/3abc")
        XCTAssertEqual(network.lastAccessTokenHeader, "DPoP access-2")
        XCTAssertEqual(network.lastDPoP?["ath"]?.stringValue, Digest.sha256Base64URL("access-2"))
        XCTAssertEqual(store.load()?.accessToken, "access-2")
        XCTAssertEqual(store.load()?.refreshToken, "refresh-2")

        // The emoji was narrowed to the palette on the way out.
        let create = try XCTUnwrap(network.requests.last { $0.url?.path == "/xrpc/com.atproto.repo.createRecord" })
        let record = JSONValue.parse(create.httpBody ?? Data())?["record"]
        XCTAssertEqual(record?["emoji"]?.stringValue, "🚽")
        XCTAssertEqual(record?["$type"]?.stringValue, NSID.flush)
    }

    func testScopeRefusalsAreRecognised() {
        XCTAssertTrue(XRPCError(status: 403, error: "Forbidden", message: "missing scope repo:im.flushing.reaction").looksLikeScopeRefusal)
        XCTAssertTrue(XRPCError(status: 401, error: "InvalidToken", message: "Bad token").looksLikeScopeRefusal)
        XCTAssertFalse(XRPCError(status: 500, error: "InternalServerError", message: "oops").looksLikeScopeRefusal)
        XCTAssertFalse(XRPCError(status: 400, error: "InvalidRequest", message: "Record too large").looksLikeScopeRefusal)
    }

    func testISODateAcceptsWhatRecordsCarry() {
        XCTAssertNotNil(ISODate.parse("2026-09-30T23:25:23.846034+00:00"))
        XCTAssertNotNil(ISODate.parse("2026-10-01T06:41:39Z"))
        XCTAssertNotNil(ISODate.parse("2026-04-21"))
        XCTAssertNil(ISODate.parse("2026-02-30"))
        XCTAssertNil(ISODate.parse("yesterday"))
        XCTAssertEqual(ISODate.string(from: ISODate.parse("2026-09-30T23:25:23.846034+02:00")!), "2026-09-30T21:25:23.846Z")
    }
}
