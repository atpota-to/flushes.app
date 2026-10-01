import Foundation

/// The website's read routes, which the app shares with it.
///
/// The global feed, the counts and the stats come out of an index only the
/// website's server can query, so the app asks the same routes the site's own
/// pages ask. Every route's answer is re-checked here rather than trusted, as
/// the browser does, because a CDN copy can outlive the code that made it.
public struct FlushesAPI: Sendable {
    public static let productionOrigin = URL(string: "https://flushes.app")!

    public let origin: URL
    let http: HTTPClient

    public init(origin: URL = FlushesAPI.productionOrigin, http: HTTPClient = HTTPClient()) {
        self.origin = origin
        self.http = http
    }

    func url(_ path: String, _ query: [(String, String)] = []) -> URL {
        Query.url(origin.absoluteString + path, query)
    }

    // MARK: Feed

    public struct FeedPage: Sendable {
        public var entries: [FlushEntry]
        /// Opaque; pass back verbatim. Nil when there is nothing older.
        public var nextCursor: String?
    }

    public func feed(before cursor: String? = nil) async throws -> FeedPage {
        let json = try await http.getJSON(url("/api/bluesky/feed-simple", cursor.map { [("before", $0)] } ?? []))
        let entries = (json["entries"]?.arrayValue ?? []).compactMap(FlushEntry.init(json:))
            // Moderated on the server already; the read gate runs again here,
            // since it is idempotent and the cost of trusting a stale copy is a
            // slur on the feed.
            .compactMap { entry -> FlushEntry? in
                guard let text = ContentFilter.moderate(entry.text) else { return nil }
                var copy = entry
                copy.text = text
                return copy
            }
        return FeedPage(entries: entries, nextCursor: json["nextCursor"]?.nonEmptyString)
    }

    // MARK: Interactions

    /// Counts per flush, or nil when the index could not be asked (as against a
    /// real zero). Takes up to 25 URIs as a repeated `uri` parameter.
    public func interactions(_ uris: [String]) async throws -> [String: InteractionCounts]? {
        guard !uris.isEmpty else { return [:] }
        let json = try await http.getJSON(url("/api/flush/interactions", uris.prefix(FlushInteractions.batchSize).map { ("uri", $0) }))
        guard json["indexAvailable"]?.boolValue == true else { return nil }
        var result: [String: InteractionCounts] = [:]
        for (uri, value) in json["interactions"]?.objectValue ?? [:] {
            result[uri] = InteractionCounts(json: value)
        }
        return result
    }

    /// Each flush's position in its author's history. Takes up to 25 URIs as a
    /// single comma-separated `uris` parameter, unlike the route above.
    public func ordinals(_ uris: [String]) async throws -> [String: Int] {
        guard !uris.isEmpty else { return [:] }
        let json = try await http.getJSON(url("/api/flushes/ordinals", [("uris", uris.prefix(FlushInteractions.batchSize).joined(separator: ","))]))
        var result: [String: Int] = [:]
        for (uri, value) in json["ordinals"]?.objectValue ?? [:] {
            if let n = value.intValue, n >= 1 { result[uri] = n }
        }
        return result
    }

    public struct ReactionList: Sendable {
        public var reactions: [HydratedReaction]
        public var byEmoji: [EmojiCount]
        public var total: Int
        public var indexAvailable: Bool
    }

    public func reactions(on uri: String, limit: Int = 100) async throws -> ReactionList {
        let json = try await http.getJSON(url("/api/flush/reactions", [("uri", uri), ("limit", String(limit))]))
        return ReactionList(
            reactions: (json["reactions"]?.arrayValue ?? []).compactMap(HydratedReaction.init(json:)),
            byEmoji: (json["byEmoji"]?.arrayValue ?? []).compactMap(EmojiCount.init(json:)).filter { ReactionEmoji.isRenderable($0.emoji) },
            total: FlushInteractions.safeCount(json["total"]),
            indexAvailable: json["indexAvailable"]?.boolValue ?? false
        )
    }

    public struct ReplyList: Sendable {
        public var replies: [HydratedReply]
        public var total: Int
        public var indexAvailable: Bool
    }

    /// The thread in reading order, already moderated by the route.
    public func replies(to uri: String, limit: Int = 50) async throws -> ReplyList {
        let json = try await http.getJSON(url("/api/flush/replies", [("uri", uri), ("limit", String(limit))]))
        let replies = (json["replies"]?.arrayValue ?? []).compactMap(HydratedReply.init(json:)).compactMap { reply -> HydratedReply? in
            guard let text = ContentFilter.moderate(reply.text) else { return nil }
            var copy = reply
            copy.text = text
            return copy
        }
        return ReplyList(
            replies: replies,
            total: FlushInteractions.safeCount(json["total"]),
            indexAvailable: json["indexAvailable"]?.boolValue ?? false
        )
    }

    // MARK: Stats

    public func profileStats(did: String) async throws -> ProfileStats {
        let json = try await http.getJSON(url("/api/flushes/profile-stats", [("did", did)]))
        guard let stats = ProfileStats(json: json) else { throw HTTPError(status: 200, message: "Failed to fetch profile stats") }
        return stats
    }

    public func globalStats() async throws -> GlobalStats {
        let json = try await http.getJSON(url("/api/bluesky/stats"))
        guard let stats = GlobalStats(json: json) else { throw HTTPError(status: 200, message: "Failed to fetch stats") }
        return stats
    }

    // MARK: Fundraiser and donors

    public func fundraiserTotal(fresh: Bool = false) async throws -> FundraiserTotal? {
        let query: [(String, String)] = fresh ? [("_t", String(Int(Date().timeIntervalSince1970 * 1000)))] : []
        let json = try await http.getJSON(url("/api/fundraiser/total", query), noStore: fresh)
        return FundraiserTotal(parsing: json["total"])
    }

    public func donors(fresh: Bool = false) async throws -> DonorDirectory {
        let query: [(String, String)] = fresh ? [("_t", String(Int(Date().timeIntervalSince1970 * 1000)))] : []
        return DonorDirectory(parsing: try await http.getJSON(url("/api/donors", query), noStore: fresh))
    }

    // MARK: Identity

    /// The verified handle for a DID, through the site's resolver, which checks
    /// the handle resolves back to the DID.
    public func verifiedHandle(did: String) async throws -> String? {
        let json = try await http.postJSON(url("/api/bluesky/profile"), body: ["did": .string(did)], timeout: 8)
        return json["handle"]?.nonEmptyString
    }

    // MARK: Feedback

    public func feedbackBoard(limit: Int? = nil, fresh: Bool = false) async throws -> BoardResponse {
        var query: [(String, String)] = []
        if let limit { query.append(("limit", String(limit))) }
        if fresh { query.append(("_t", String(Int(Date().timeIntervalSince1970 * 1000)))) }
        return BoardResponse(parsing: try await http.getJSON(url("/api/feedback/board", query), noStore: fresh))
    }

    public func feedbackThread(uri: String) async throws -> ThreadResponse {
        ThreadResponse(parsing: try await http.getJSON(url("/api/feedback/thread", [("uri", uri)])))
    }

    // MARK: Links

    /// The permalink for a flush, as the website builds it.
    public func flushPermalink(handle: String, rkey: String) -> URL {
        URL(string: "\(FlushesAPI.productionOrigin.absoluteString)/flush/\(encodeURIComponent(handle))/\(encodeURIComponent(rkey))")!
    }

    public func profileURL(handle: String) -> URL {
        URL(string: "\(FlushesAPI.productionOrigin.absoluteString)/profile/\(encodeURIComponent(handle))")!
    }

    public func discussionURL(_ item: BoardItem) -> URL? {
        guard let parts = AtURI(item.uri) else { return nil }
        let who = item.author.handle ?? parts.repo
        return URL(string: "\(FlushesAPI.productionOrigin.absoluteString)/feedback/\(encodeURIComponent(who))/\(encodeURIComponent(parts.rkey))")
    }
}
