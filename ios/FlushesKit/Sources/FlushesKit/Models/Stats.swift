import Foundation

/// One day in a contribution graph. `date` is `YYYY-MM-DD` in UTC.
public struct DayCount: Hashable, Sendable {
    public var date: String
    public var count: Int

    public init(date: String, count: Int) {
        self.date = date
        self.count = count
    }

    init?(json: JSONValue) {
        guard let date = json["date"]?.stringValue else { return nil }
        self.date = date
        self.count = json["count"]?.intValue ?? 0
    }
}

/// Somebody who keeps flushing within five minutes of this person.
public struct FlushBuddy: Hashable, Sendable, Identifiable {
    public var did: String
    public var handle: String?
    public var syncCount: Int
    public var lastSyncAt: String
    public var id: String { did }

    public init(did: String, handle: String?, syncCount: Int, lastSyncAt: String) {
        self.did = did
        self.handle = handle
        self.syncCount = syncCount
        self.lastSyncAt = lastSyncAt
    }

    init?(json: JSONValue) {
        guard let did = json["did"]?.nonEmptyString else { return nil }
        self.init(
            did: did,
            handle: json["handle"]?.nonEmptyString,
            syncCount: json["syncCount"]?.intValue ?? 0,
            lastSyncAt: json["lastSyncAt"]?.stringValue ?? ""
        )
    }
}

/// Everything `/api/flushes/profile-stats` knows about one flusher.
public struct ProfileStats: Hashable, Sendable {
    public var did: String
    public var handle: String?
    public var totalCount: Int
    public var firstFlushAt: String?
    public var lastFlushAt: String?
    /// Days with at least one flush, ascending.
    public var days: [DayCount]
    public var currentStreak: Int
    public var longestStreak: Int
    public var streakActiveToday: Bool
    /// 24 buckets, index = UTC hour.
    public var hourHistogram: [Int]
    /// 7 buckets, index 0 = Sunday, UTC.
    public var weekdayHistogram: [Int]
    public var emojiStats: [EmojiCount]
    public var buddies: [FlushBuddy]

    public init(
        did: String,
        handle: String? = nil,
        totalCount: Int = 0,
        firstFlushAt: String? = nil,
        lastFlushAt: String? = nil,
        days: [DayCount] = [],
        currentStreak: Int = 0,
        longestStreak: Int = 0,
        streakActiveToday: Bool = false,
        hourHistogram: [Int] = Array(repeating: 0, count: 24),
        weekdayHistogram: [Int] = Array(repeating: 0, count: 7),
        emojiStats: [EmojiCount] = [],
        buddies: [FlushBuddy] = []
    ) {
        self.did = did
        self.handle = handle
        self.totalCount = totalCount
        self.firstFlushAt = firstFlushAt
        self.lastFlushAt = lastFlushAt
        self.days = days
        self.currentStreak = currentStreak
        self.longestStreak = longestStreak
        self.streakActiveToday = streakActiveToday
        self.hourHistogram = hourHistogram
        self.weekdayHistogram = weekdayHistogram
        self.emojiStats = emojiStats
        self.buddies = buddies
    }

    public init?(json: JSONValue) {
        guard let did = json["did"]?.nonEmptyString else { return nil }
        self.did = did
        handle = json["handle"]?.nonEmptyString
        totalCount = max(0, json["totalCount"]?.intValue ?? 0)
        firstFlushAt = json["firstFlushAt"]?.nonEmptyString
        lastFlushAt = json["lastFlushAt"]?.nonEmptyString
        days = (json["days"]?.arrayValue ?? []).compactMap(DayCount.init(json:))
        currentStreak = max(0, json["currentStreak"]?.intValue ?? 0)
        longestStreak = max(0, json["longestStreak"]?.intValue ?? 0)
        streakActiveToday = json["streakActiveToday"]?.boolValue ?? false
        hourHistogram = (json["hourHistogram"]?.arrayValue ?? []).map { max(0, $0.intValue ?? 0) }
        weekdayHistogram = (json["weekdayHistogram"]?.arrayValue ?? []).map { max(0, $0.intValue ?? 0) }
        emojiStats = (json["emojiStats"]?.arrayValue ?? []).compactMap(EmojiCount.init(json:))
            .filter { FlushEmoji.isAllowed($0.emoji) }
        buddies = (json["buddies"]?.arrayValue ?? []).compactMap(FlushBuddy.init(json:))
    }
}

/// One row of the /stats leaderboard.
public struct LeaderboardEntry: Hashable, Sendable, Identifiable {
    public var did: String
    public var count: Int
    public var handle: String?
    public var id: String { did }

    public init(did: String, count: Int, handle: String?) {
        self.did = did
        self.count = count
        self.handle = handle
    }

    init?(json: JSONValue) {
        guard let did = json["did"]?.nonEmptyString else { return nil }
        self.init(did: did, count: max(0, json["count"]?.intValue ?? 0), handle: json["handle"]?.nonEmptyString)
    }
}

/// Month-over-month movement for one emoji.
public struct EmojiTrend: Hashable, Sendable, Identifiable {
    public var emoji: String
    public var count: Int
    public var prevCount: Int
    public var delta: Int
    /// Nil when there is no baseline to divide by.
    public var pctChange: Double?
    public var id: String { emoji }

    public init(emoji: String, count: Int, prevCount: Int, delta: Int, pctChange: Double?) {
        self.emoji = emoji
        self.count = count
        self.prevCount = prevCount
        self.delta = delta
        self.pctChange = pctChange
    }

    init?(json: JSONValue) {
        guard let emoji = json["emoji"]?.nonEmptyString, FlushEmoji.isAllowed(emoji) else { return nil }
        let count = json["count"]?.intValue ?? 0
        let prev = json["prevCount"]?.intValue ?? 0
        self.init(
            emoji: emoji,
            count: count,
            prevCount: prev,
            delta: json["delta"]?.intValue ?? (count - prev),
            pctChange: json["pctChange"]?.doubleValue
        )
    }
}

/// The payload of `/api/bluesky/stats`. Three keys are optional because
/// Postgres and the website deploy separately; a missing one hides its tile
/// rather than printing a confident zero.
public struct GlobalStats: Hashable, Sendable {
    public var totalCount: Int
    public var flushesPerDay: Double
    public var chartData: [DayCount]
    public var leaderboard: [LeaderboardEntry]
    public var leaderboard30d: [LeaderboardEntry]?
    public var totalFlushers: Int
    public var monthlyActiveFlushers: Int
    public var dailyActiveFlushers: Double
    public var newFlushers: Int?
    public var emojiStats: [EmojiCount]
    public var emojiTrends: [EmojiTrend]

    public init?(json: JSONValue) {
        guard json.objectValue != nil, json["error"] == nil else { return nil }
        totalCount = max(0, json["totalCount"]?.intValue ?? 0)
        flushesPerDay = json["flushesPerDay"]?.doubleValue ?? 0
        chartData = (json["chartData"]?.arrayValue ?? []).compactMap(DayCount.init(json:))
        leaderboard = (json["leaderboard"]?.arrayValue ?? []).compactMap(LeaderboardEntry.init(json:))
        leaderboard30d = json["leaderboard30d"]?.arrayValue?.compactMap(LeaderboardEntry.init(json:))
        totalFlushers = max(0, json["totalFlushers"]?.intValue ?? 0)
        monthlyActiveFlushers = max(0, json["monthlyActiveFlushers"]?.intValue ?? 0)
        dailyActiveFlushers = json["dailyActiveFlushers"]?.doubleValue ?? 0
        newFlushers = json["newFlushers"]?.intValue
        emojiStats = (json["emojiStats"]?.arrayValue ?? []).compactMap(EmojiCount.init(json:))
            .filter { FlushEmoji.isAllowed($0.emoji) }
        emojiTrends = (json["emojiTrends"]?.arrayValue ?? []).compactMap(EmojiTrend.init(json:))
    }
}
