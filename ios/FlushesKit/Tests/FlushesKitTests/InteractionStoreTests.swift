import XCTest
@testable import FlushesKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The flushes.app routes and a PDS's repo methods, for the interaction store.
final class FakeServices: HTTPTransport, @unchecked Sendable {
    let lock = NSLock()
    var counts: [String: JSONValue] = [:]
    var reactionList: JSONValue = ["reactions": [], "byEmoji": [], "total": 0, "indexAvailable": true]
    var myReactions: [JSONValue] = []
    var failCreate = false
    var createDelayNs: UInt64 = 0
    var created = 0
    var deleted: [String] = []

    func json(_ value: JSONValue, status: Int = 200, url: URL) -> (Data, HTTPURLResponse) {
        (try! value.encoded(), HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!)
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let url = request.url!
        switch url.path {
        case "/api/flush/interactions":
            return json(["indexAvailable": true, "interactions": .object(lock.withLock { counts })], url: url)
        case "/api/flushes/ordinals":
            return json(["ordinals": [:]], url: url)
        case "/api/flush/reactions":
            return json(lock.withLock { reactionList }, url: url)
        case "/api/flush/replies":
            return json(["replies": [], "total": 0, "indexAvailable": .bool(lock.withLock { reactionList["indexAvailable"]?.boolValue ?? true })], url: url)
        case "/xrpc/com.atproto.repo.listRecords":
            return json(["records": .array(lock.withLock { myReactions })], url: url)
        case "/xrpc/com.atproto.repo.createRecord":
            let (fail, delay) = lock.withLock { (failCreate, createDelayNs) }
            if delay > 0 { try await Task.sleep(nanoseconds: delay) }
            if fail { return json(["error": "InvalidRequest", "message": "Nope"], status: 400, url: url) }
            let n = lock.withLock { () -> Int in created += 1; return created }
            return json(["uri": .string("at://did:plc:viewer/im.flushing.reaction/r\(n)"), "cid": .string("bafyc\(n)")], url: url)
        case "/xrpc/com.atproto.repo.deleteRecord":
            let body = JSONValue.parse(request.httpBody ?? Data())
            lock.withLock { deleted.append(body?["rkey"]?.stringValue ?? "?") }
            return json([:], url: url)
        default:
            return json(["error": "NotFound"], status: 404, url: url)
        }
    }
}

/// The flush every test reacts to.
private let uri = "at://did:plc:author/im.flushing.right.now/abc"

/// The reaction bookkeeping: everybody else's count plus what the viewer
/// believes, swaps, failures, a reaction taken back mid-write, and a sheet's
/// list replacing a lagging batch count.
@MainActor
final class InteractionStoreTests: XCTestCase {
    var entry: FlushEntry {
        FlushEntry(id: uri, uri: uri, cid: "bafyflush", authorDid: "did:plc:author", authorHandle: "author.test", text: "is flushing", emoji: "🚽", createdAt: "2026-10-01T00:00:00Z")
    }

    func make(_ net: FakeServices) -> (InteractionStore, RepoWriter) {
        let http = HTTPClient(transport: net)
        let data = OAuthSessionData(
            did: "did:plc:viewer", handle: "viewer.test", pds: URL(string: "https://pds.example.com")!,
            issuer: "https://auth.example.com", tokenEndpoint: "https://auth.example.com/oauth/token", revocationEndpoint: nil,
            accessToken: "at", refreshToken: "rt", tokenType: "DPoP", scope: Scopes.scope,
            expiresAt: Date().addingTimeInterval(3600), dpopKey: DPoPKey().rawRepresentation, nonces: [:]
        )
        let session = ATProtoSession(data: data, client: OAuthClient(http: http), store: InMemorySessionStore(), http: http)
        return (InteractionStore(api: FlushesAPI(http: http)), RepoWriter(session: session, http: http))
    }

    func waitUntil(_ condition: @escaping @MainActor () -> Bool) async throws {
        for _ in 0..<300 {
            if condition() { return }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
        XCTFail("Timed out")
    }

    func mine(_ emoji: String, rkey: String = "old") -> JSONValue {
        ["uri": .string("at://did:plc:viewer/im.flushing.reaction/\(rkey)"), "cid": "c",
         "value": ["subject": ["uri": .string(uri), "cid": "bafyflush"], "emoji": .string(emoji), "createdAt": "2026-01-01T00:00:00Z"]]
    }

    func testTotalIsOthersPlusWhatTheViewerBelieves() async throws {
        let net = FakeServices()
        net.counts = [uri: ["reactions": 5, "reactors": 4, "replies": 2]]
        net.myReactions = [mine("💩")]
        let (store, writer) = make(net)
        store.viewerChanged(writer: writer)
        try await waitUntil { store.myReactions[uri] != nil }
        store.queue([entry])
        try await waitUntil { store.counts[uri] != nil }
        XCTAssertEqual(store.reactionTotal(uri), 5)
        XCTAssertEqual(store.reactorTotal(uri), 4)
        XCTAssertEqual(store.viewerEmoji(uri), "💩")

        await store.unreact(entry.strongRef)
        XCTAssertNil(store.viewerEmoji(uri))
        XCTAssertEqual(store.reactionTotal(uri), 4)
        XCTAssertEqual(net.deleted, ["old"])

        await store.react(entry.strongRef, emoji: "🧻")
        XCTAssertEqual(store.viewerEmoji(uri), "🧻")
        XCTAssertEqual(store.reactionTotal(uri), 5)

        // Swapping replaces the record; the total does not move.
        await store.react(entry.strongRef, emoji: "🚽")
        XCTAssertEqual(store.viewerEmoji(uri), "🚽")
        XCTAssertEqual(store.reactionTotal(uri), 5)
        XCTAssertEqual(net.deleted, ["old", "r1"])
        XCTAssertEqual(store.tally(uri)["🚽"], 1)
        XCTAssertNil(store.tally(uri)["🧻"])
        XCTAssertTrue(store.pending.isEmpty)
    }

    func testAFailedCreateLeavesTheRowWhereItWas() async throws {
        let net = FakeServices()
        net.counts = [uri: ["reactions": 3, "reactors": 3, "replies": 0]]
        net.failCreate = true
        let (store, writer) = make(net)
        store.viewerChanged(writer: writer)
        store.queue([entry])
        try await waitUntil { store.counts[uri] != nil }
        await store.react(entry.strongRef, emoji: "💩")
        XCTAssertNil(store.viewerEmoji(uri))
        XCTAssertEqual(store.reactionTotal(uri), 3)
        XCTAssertEqual(store.failures[uri], .message("Nope"))
    }

    func testTakingBackAReactionStillInTheAirDeletesIt() async throws {
        let net = FakeServices()
        net.counts = [uri: ["reactions": 2, "reactors": 2, "replies": 0]]
        net.createDelayNs = 200_000_000
        let (store, writer) = make(net)
        store.viewerChanged(writer: writer)
        store.queue([entry])
        try await waitUntil { store.counts[uri] != nil }

        let reacting = Task { await store.react(entry.strongRef, emoji: "💩") }
        try await waitUntil { store.viewerEmoji(uri) == "💩" }
        XCTAssertEqual(store.reactionTotal(uri), 3)
        await store.unreact(entry.strongRef)
        await reacting.value
        XCTAssertNil(store.viewerEmoji(uri))
        XCTAssertNil(store.myReactions[uri])
        XCTAssertEqual(store.reactionTotal(uri), 2)
        XCTAssertEqual(net.deleted, ["r1"])
    }

    func testTheSheetListReplacesTheBatchCountWithoutCountingTheViewerTwice() async throws {
        let net = FakeServices()
        net.counts = [uri: ["reactions": 2, "reactors": 2, "replies": 0]]
        net.myReactions = [mine("💩")]
        net.reactionList = [
            "reactions": [
                ["uri": "at://did:plc:viewer/im.flushing.reaction/old", "authorDid": "did:plc:viewer", "authorHandle": "viewer.test", "emoji": "💩", "subjectUri": .string(uri), "createdAt": "2026-01-01T00:00:00Z"],
                ["uri": "at://did:plc:a/im.flushing.reaction/1", "authorDid": "did:plc:a", "authorHandle": "a.test", "emoji": "🚽", "subjectUri": .string(uri), "createdAt": "2026-01-02T00:00:00Z"],
                ["uri": "at://did:plc:b/im.flushing.reaction/1", "authorDid": "did:plc:b", "authorHandle": "b.test", "emoji": "🚽", "subjectUri": .string(uri), "createdAt": "2026-01-03T00:00:00Z"],
            ],
            "byEmoji": [["emoji": "🚽", "count": 2], ["emoji": "💩", "count": 1]],
            "total": 3,
            "indexAvailable": true,
        ]
        let (store, writer) = make(net)
        store.viewerChanged(writer: writer)
        try await waitUntil { store.myReactions[uri] != nil }
        store.queue([entry])
        try await waitUntil { store.counts[uri] != nil }
        // The batch count lagged and missed somebody.
        XCTAssertEqual(store.reactionTotal(uri), 2)
        await store.loadThread(uri)
        XCTAssertEqual(store.reactionTotal(uri), 3)
        XCTAssertEqual(store.tally(uri), ["🚽": 2, "💩": 1])
        XCTAssertEqual(store.reactors(uri).map(\.authorDid), ["did:plc:a", "did:plc:b"])
        let summary = ReactionSummary(counts: store.displayCounts(uri), reactors: store.reactors(uri), viewerDid: writer.did, viewerReacted: true, myEmoji: "💩")
        XCTAssertEqual(summary.sentence, "you, @a.test and @b.test")
        XCTAssertEqual(summary.totalPeople, 3)
    }

    func testAnIndexOutageNeitherBlanksNorZeroesWhatIsShown() async throws {
        let net = FakeServices()
        net.counts = [uri: ["reactions": 4, "reactors": 3, "replies": 1]]
        let (store, writer) = make(net)
        store.viewerChanged(writer: writer)
        store.queue([entry])
        try await waitUntil { store.counts[uri] != nil }
        XCTAssertFalse(store.indexDown(uri))

        net.lock.withLock { net.reactionList = ["reactions": [], "byEmoji": [], "total": 0, "indexAvailable": false] }
        await store.loadThread(uri)
        XCTAssertEqual(store.reactionTotal(uri), 4)
        XCTAssertTrue(store.indexDown(uri))
    }
}
