import Foundation

/// What "newest" means, mirrored from `src/lib/flush-order.ts`.
///
/// The server orders on `sort_at`, a sanitised `createdAt`. Rows that have no
/// index row yet — a live arrival, or a flush this device just wrote — are
/// placed by the same rule here, so a flush does not jump the moment it stops
/// being live and becomes a row.
public enum FlushOrder {
    static let backdateLimitMs: Double = 7 * 24 * 60 * 60 * 1000
    static let dayMs: Double = 24 * 60 * 60 * 1000

    /// The claimed time if it is believable, else when it was seen. The past is
    /// believed for a week; the future (beyond a day of clock skew) never is.
    public static func sortTime(createdAt: String?, seenAtMs: Double) -> Double {
        guard let createdAt, !createdAt.isEmpty, let ms = ISODate.parseMillis(createdAt) else { return seenAtMs }
        if ms < seenAtMs - backdateLimitMs { return seenAtMs }
        if ms > seenAtMs + dayMs { return seenAtMs }
        return ms
    }

    /// The sort key for one entry: the index's own `sortAt` when present.
    public static func entrySortTime(_ entry: FlushEntry, nowMs: Double) -> Double {
        if let sortAt = entry.sortAt, let ms = ISODate.parseMillis(sortAt) { return ms }
        return sortTime(createdAt: entry.createdAt, seenAtMs: nowMs)
    }

    public static func nowMs() -> Double { (Date().timeIntervalSince1970 * 1000).rounded(.down) }

    /// Place an entry in a list already sorted newest first.
    public static func insertByRecency(_ list: [FlushEntry], _ entry: FlushEntry, nowMs: Double = nowMs()) -> [FlushEntry] {
        let at = entrySortTime(entry, nowMs: nowMs)
        guard let index = list.firstIndex(where: { entrySortTime($0, nowMs: nowMs) < at }) else {
            return list + [entry]
        }
        var next = list
        next.insert(entry, at: index)
        return next
    }

    /// Fold a freshly fetched page into a list the reader has already paged
    /// through: union by URI, placed by recency. The reconnect catch-up.
    public static func mergeByRecency(_ current: [FlushEntry], _ incoming: [FlushEntry], nowMs: Double = nowMs()) -> [FlushEntry] {
        let held = Set(current.map(\.uri))
        let fresh = incoming.filter { !held.contains($0.uri) }
        guard !fresh.isEmpty else { return current }
        var next = current
        for entry in fresh { next = insertByRecency(next, entry, nowMs: nowMs) }
        return next
    }
}

/// The pure half of the interaction layer, from `src/lib/flush-interactions.ts`.
public enum FlushInteractions {
    /// Both batch routes cap at 25 URIs per request.
    public static let batchSize = 25
    /// How long to coalesce newly visible URIs before asking about them.
    public static let batchDelay: TimeInterval = 0.3

    public static func safeCount(_ value: JSONValue?) -> Int {
        guard let number = value?.doubleValue, number > 0 else { return 0 }
        return Int(number.rounded(.down))
    }

    public static func depth(_ value: JSONValue?) -> Int {
        safeCount(value)
    }

    /// Put a reply written on this device where the server will put it:
    /// directly after its parent's subtree, or at the end for a top-level reply.
    public static func insertReply(_ list: [HydratedReply], _ reply: HydratedReply) -> [HydratedReply] {
        guard let parentIndex = list.firstIndex(where: { $0.uri == reply.parentUri }) else {
            return list + [reply]
        }
        let parentDepth = max(0, list[parentIndex].depth)
        var at = parentIndex + 1
        while at < list.count, max(0, list[at].depth) > parentDepth { at += 1 }
        var next = list
        next.insert(reply, at: at)
        return next
    }
}

/// The three fields threading needs.
public protocol Threadable {
    var uri: String { get }
    var parentUri: String { get }
    var createdAt: String { get }
}

/// Turning a flat list of replies into a thread, from `src/lib/thread-order.ts`.
/// Both steps are defensive, because a reply's parent pointer is written by a
/// stranger and may point at nothing, at something off the page, or at itself.
public enum ThreadOrder {
    public static func assignDepths<T: Threadable>(_ replies: [T], rootUri: String) -> [String: Int] {
        let present = Set(replies.map(\.uri))
        var depths: [String: Int] = [:]
        for reply in replies where reply.parentUri == rootUri || !present.contains(reply.parentUri) {
            depths[reply.uri] = 0
        }
        var pass = 0
        while pass < replies.count, depths.count < replies.count {
            var placed = false
            for reply in replies where depths[reply.uri] == nil {
                guard let parentDepth = depths[reply.parentUri] else { continue }
                depths[reply.uri] = parentDepth + 1
                placed = true
            }
            if !placed { break }
            pass += 1
        }
        return depths
    }

    static func timeValue(_ createdAt: String) -> Double {
        ISODate.parseMillis(createdAt) ?? 0
    }

    /// Pre-order depth-first, siblings oldest first, orphans after the real
    /// top-level replies.
    public static func orderThread<T: Threadable>(_ replies: [T], depthOf: (T) -> Int, rootUri: String) -> [T] {
        var byUri: [String: T] = [:]
        for reply in replies where byUri[reply.uri] == nil { byUri[reply.uri] = reply }
        var children: [String: [T]] = [:]
        var topLevel: [T] = []
        var orphans: [T] = []

        for reply in replies {
            if let parent = byUri[reply.parentUri], parent.uri != reply.uri, depthOf(reply) == depthOf(parent) + 1 {
                children[reply.parentUri, default: []].append(reply)
            } else if reply.parentUri == rootUri {
                topLevel.append(reply)
            } else {
                orphans.append(reply)
            }
        }

        func oldestFirst(_ list: [T]) -> [T] {
            list.enumerated().sorted { a, b in
                let x = timeValue(a.element.createdAt), y = timeValue(b.element.createdAt)
                return x != y ? x < y : a.offset < b.offset
            }.map(\.element)
        }

        topLevel = oldestFirst(topLevel)
        orphans = oldestFirst(orphans)
        for key in children.keys { children[key] = oldestFirst(children[key] ?? []) }

        var ordered: [T] = []
        var emitted = Set<String>()

        func walk(_ reply: T) {
            if emitted.contains(reply.uri) { return }
            emitted.insert(reply.uri)
            ordered.append(reply)
            for child in children[reply.uri] ?? [] { walk(child) }
        }

        for reply in topLevel { walk(reply) }
        for reply in orphans { walk(reply) }
        for reply in replies where !emitted.contains(reply.uri) { ordered.append(reply) }
        return ordered
    }
}

/// Milestone badges, from `src/lib/milestones.ts`. Deliberately stingy.
public struct Milestone: Hashable, Sendable {
    public enum Kind: String, Sendable { case first, hundred, thousand, meme }

    public let ordinal: Int
    public let kind: Kind
    public let emoji: String
    public let label: String

    static let memeOrdinals: Set<Int> = [69, 420]

    public static func ordinalSuffix(_ n: Int) -> String {
        let lastTwo = abs(n) % 100
        if (11...13).contains(lastTwo) { return "th" }
        switch abs(n) % 10 {
        case 1: return "st"
        case 2: return "nd"
        case 3: return "rd"
        default: return "th"
        }
    }

    /// "1,000th", "42nd", "111th".
    public static func formatOrdinal(_ n: Int) -> String {
        "\(NumberFormat.grouped(n))\(ordinalSuffix(n))"
    }

    /// The milestone for an ordinal, or nil. Rarest rule first.
    public static func forOrdinal(_ ordinal: Int?) -> Milestone? {
        guard let ordinal, ordinal >= 1 else { return nil }
        if ordinal == 1 { return Milestone(ordinal: 1, kind: .first, emoji: "🎉", label: "first flush") }
        if ordinal % 1000 == 0 {
            return Milestone(ordinal: ordinal, kind: .thousand, emoji: "👑", label: "\(formatOrdinal(ordinal)) flush")
        }
        if ordinal % 100 == 0 {
            return Milestone(ordinal: ordinal, kind: .hundred, emoji: "💯", label: "\(formatOrdinal(ordinal)) flush")
        }
        if memeOrdinals.contains(ordinal) {
            return Milestone(ordinal: ordinal, kind: .meme, emoji: "😎", label: "\(formatOrdinal(ordinal)) flush")
        }
        return nil
    }
}

/// Where a sticker hangs off a card, from `src/lib/sticker-placement.ts`.
public struct StickerPlacement: Hashable, Sendable {
    public enum Band: Sendable { case top, bottom }

    /// 0 above towards the right, 1 above towards the left, 2 below towards
    /// the right, 3 below towards the left, 4 above centre.
    public let slot: Int
    /// Degrees.
    public let rotation: Int

    public static let slotCount = 5
    static let rotations = [-3, -3, -2, -2, -2, -1, -1, -1, 0, 1, 1, 1, 2, 2, 2, 3]
    static let allSlots = [0, 1, 2, 3, 4]
    static let topSlots = [0, 1, 4]
    static let bottomSlots = [2, 3]

    public var band: Band { Self.band(of: slot) }

    public static func band(of slot: Int) -> Band {
        slot == 2 || slot == 3 ? .bottom : .top
    }

    public static func forKey(_ key: String) -> StickerPlacement {
        from(hash: Hashing.mixedFNV1a(key), slots: allSlots)
    }

    /// A second sticker on the same card goes on the opposite edge.
    public static func second(forKey key: String, first: StickerPlacement?) -> StickerPlacement {
        let slots: [Int]
        if let first {
            slots = first.band == .top ? bottomSlots : topSlots
        } else {
            slots = allSlots
        }
        return from(hash: Hashing.mixedFNV1a("2:\(key)"), slots: slots)
    }

    static func from(hash h: UInt32, slots: [Int]) -> StickerPlacement {
        StickerPlacement(
            slot: slots[Int((h & 0xFFFFF) % UInt32(slots.count))],
            rotation: rotations[Int((h >> 20) % UInt32(rotations.count))]
        )
    }
}
