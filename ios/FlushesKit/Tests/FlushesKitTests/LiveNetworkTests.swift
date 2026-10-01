import XCTest
@testable import FlushesKit

/// Checks against the real services, skipped unless FLUSHES_LIVE_TESTS=1.
///
/// These are what show the client speaks the same protocol as the servers it
/// will meet, not just as the tests in this target imagine them: the feed and
/// stats parse from flushes.app, identities resolve through the directory, and
/// a pushed authorization request with a DPoP proof is accepted by Bluesky's
/// own authorization server. The last uses the atproto loopback client id,
/// which needs no hosted metadata, so it runs before the iOS client document
/// is deployed.
final class LiveNetworkTests: XCTestCase {
    override func setUpWithError() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["FLUSHES_LIVE_TESTS"] == "1", "Set FLUSHES_LIVE_TESTS=1 to run")
    }

    func testFeedParses() async throws {
        let page = try await FlushesAPI().feed()
        XCTAssertFalse(page.entries.isEmpty)
        XCTAssertNotNil(page.nextCursor)
        let older = try await FlushesAPI().feed(before: page.nextCursor)
        XCTAssertFalse(older.entries.isEmpty)
        XCTAssertTrue(Set(page.entries.map(\.uri)).isDisjoint(with: older.entries.map(\.uri)))
        for entry in page.entries {
            XCTAssertNotNil(AtURI(entry.uri))
            XCTAssertNotNil(ISODate.parse(entry.createdAt), entry.createdAt)
        }
    }

    func testInteractionsOrdinalsAndStats() async throws {
        let api = FlushesAPI()
        let uris = try await api.feed().entries.prefix(5).map(\.uri)
        let counts = try await api.interactions(Array(uris))
        XCTAssertEqual(Set(counts?.keys ?? [:].keys), Set(uris))
        let ordinals = try await api.ordinals(Array(uris))
        XCTAssertFalse(ordinals.isEmpty)
        let stats = try await api.globalStats()
        XCTAssertGreaterThan(stats.totalCount, 0)
        XCTAssertFalse(stats.leaderboard.isEmpty)
        let total = try await api.fundraiserTotal()
        XCTAssertNotNil(total)
        let donors = try await api.donors()
        XCTAssertTrue(donors.available)
    }

    func testProfileStatsAndAchievements() async throws {
        let stats = try await FlushesAPI().profileStats(did: Fundraiser.adminDid)
        XCTAssertEqual(stats.did, Fundraiser.adminDid)
        XCTAssertEqual(Achievements.compute(stats).count, 49)
    }

    func testIdentityResolves() async throws {
        let resolved = try await IdentityResolver().resolve("flushes.app")
        XCTAssertEqual(resolved.did, Fundraiser.adminDid)
        XCTAssertEqual(resolved.handle, "flushes.app")
        let pds = try await IdentityResolver().pdsEndpoint(for: Fundraiser.adminDid)
        XCTAssertEqual(pds.scheme, "https")
    }

    func testPushedAuthorizationRequestIsAcceptedWithDPoP() async throws {
        let redirect = "http://127.0.0.1/oauth/callback"
        let scope = "atproto repo:im.flushing.right.now"
        let clientID = "http://localhost?" + Query.formEncode([("redirect_uri", redirect), ("scope", scope)])
        let client = OAuthClient(config: OAuthClientConfig(clientID: clientID, redirectURI: redirect, scope: scope))
        let pending = try await client.beginAuthorization(input: "flushes.app")
        let query = URLComponents(url: pending.authorizationURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
        XCTAssertNotNil(query.first(where: { $0.name == "request_uri" })?.value)
        XCTAssertEqual(query.first(where: { $0.name == "client_id" })?.value, clientID)
        XCTAssertEqual(pending.expectedDid, Fundraiser.adminDid)
        XCTAssertFalse(pending.nonces.isEmpty, "The server should have issued a DPoP nonce")
    }

    func testTheFullScopeIsAcceptedIncludingThePermissionSet() async throws {
        // The production scope names a permission set the authorization server
        // has to resolve from userinput.app before it will take the request.
        let redirect = "http://127.0.0.1/oauth/callback"
        let clientID = "http://localhost?" + Query.formEncode([("redirect_uri", redirect), ("scope", Scopes.scope)])
        let client = OAuthClient(config: OAuthClientConfig(clientID: clientID, redirectURI: redirect, scope: Scopes.scope))
        let pending = try await client.beginAuthorization(input: "flushes.app")
        XCTAssertTrue(pending.authorizationURL.absoluteString.contains("request_uri="))
    }

    func testCreateAccountServerResolves() async throws {
        let redirect = "http://127.0.0.1/oauth/callback"
        let clientID = "http://localhost?" + Query.formEncode([("redirect_uri", redirect), ("scope", "atproto")])
        let client = OAuthClient(config: OAuthClientConfig(clientID: clientID, redirectURI: redirect, scope: "atproto"))
        let pending = try await client.beginAuthorization(input: "https://bsky.social")
        XCTAssertNil(pending.expectedDid)
        XCTAssertTrue(pending.authorizationURL.absoluteString.contains("request_uri="))
    }

    func testProductionClientMetadataWhenDeployed() async throws {
        // The iOS client document ships with this change; until it is deployed
        // the request 404s and this test says so rather than failing.
        let url = URL(string: OAuthClientConfig.production.clientID)!
        do {
            let json = try await HTTPClient().getJSON(url)
            XCTAssertEqual(json["client_id"]?.stringValue, OAuthClientConfig.production.clientID)
            XCTAssertEqual(json["redirect_uris"]?[0]?.stringValue, OAuthClientConfig.production.redirectURI)
            XCTAssertEqual(json["scope"]?.stringValue, Scopes.scope)
            XCTAssertEqual(json["application_type"]?.stringValue, "native")
        } catch let error as HTTPError where error.status == 404 {
            throw XCTSkip("\(url) is not deployed yet")
        }
    }
}
