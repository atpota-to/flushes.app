import Foundation

/// The posting rate limit, from `src/lib/rate-limit.ts`: two flushes in half
/// an hour, counted from the person's own rows in the lists on screen.
public enum RateLimit {
    public static let max = 2
    public static let windowMs: Double = 30 * 60 * 1000

    /// How long until another flush is allowed, in milliseconds; 0 when now.
    public static func flushWaitMs(_ lists: [[FlushEntry]], did: String?, nowMs: Double) -> Double {
        guard let did, !did.isEmpty else { return 0 }
        var seen = Set<String>()
        var recent: [Double] = []
        for list in lists {
            for entry in list where entry.authorDid == did && !seen.contains(entry.uri) {
                seen.insert(entry.uri)
                guard let time = ISODate.parseMillis(entry.createdAt), time > nowMs - windowMs else { continue }
                recent.append(time)
            }
        }
        guard recent.count >= max else { return 0 }
        recent.sort()
        let blocking = recent[recent.count - max]
        return Swift.max(0, blocking + windowMs - nowMs)
    }

    /// "less than a minute", "1 minute", "12 minutes".
    public static func formatWait(_ ms: Double) -> String {
        let minutes = Int((ms / 60_000).rounded(.up))
        if minutes < 1 { return "less than a minute" }
        return minutes == 1 ? "1 minute" : "\(minutes) minutes"
    }

    public static func message(waitMs: Double) -> String {
        "2 flushes in half an hour is plenty. Any more and it’s plunger territory. 🪠 Try again in \(formatWait(waitMs))."
    }
}

/// The reactor sentence under a flush's reactions, from
/// `src/components/EngagementDrawer.tsx`: "🚽💩 you, @dame.is and 4 others".
public struct ReactionSummary: Sendable, Equatable {
    public static let maxNames = 3
    public static let maxGlyphs = 3
    static let maxNameChars = 32

    /// Up to three most-used glyphs.
    public let glyphs: [String]
    /// The joined sentence, or nil when nobody is named.
    public let sentence: String?
    /// Distinct people who reacted, as far as anybody knows.
    public let totalPeople: Int
    /// Per-emoji tally, from the counts row or, failing that, the reactors.
    public let tally: [String: Int]

    public init(counts: InteractionCounts?, reactors: [HydratedReaction], viewerDid: String?, viewerReacted: Bool, myEmoji: String?) {
        var tally: [String: Int] = [:]
        for entry in counts?.byEmoji ?? [] where ReactionEmoji.isRenderable(entry.emoji) {
            tally[entry.emoji] = Swift.max(0, entry.count)
        }
        if tally.isEmpty {
            for reaction in reactors where ReactionEmoji.isRenderable(reaction.emoji) {
                tally[reaction.emoji, default: 0] += 1
            }
        }
        var glyphs = tally.sorted { a, b in
            a.value != b.value ? a.value > b.value : a.key.localizedCompare(b.key) == .orderedAscending
        }.prefix(Self.maxGlyphs).map(\.key)
        if glyphs.isEmpty, let myEmoji, ReactionEmoji.isRenderable(myEmoji) { glyphs.append(myEmoji) }

        var names: [String] = []
        var people = Set<String>()
        let knowsViewer = !(viewerDid ?? "").isEmpty
        if viewerReacted {
            names.append("you")
            if knowsViewer, let viewerDid { people.insert(viewerDid) }
        }
        for reaction in (viewerReacted && !knowsViewer) ? [] : reactors {
            guard !reaction.authorDid.isEmpty, !people.contains(reaction.authorDid) else { continue }
            people.insert(reaction.authorDid)
            if names.count < Self.maxNames { names.append(Self.name(of: reaction)) }
        }
        let knownPeople = Swift.max(people.count, viewerReacted ? 1 : 0)
        let totalPeople = Swift.max(counts?.reactors ?? 0, knownPeople)
        let others = Swift.max(0, totalPeople - names.count)
        var parts = names
        if others > 0 { parts.append("\(NumberFormat.grouped(others)) \(others == 1 ? "other" : "others")") }

        self.glyphs = glyphs
        self.sentence = names.isEmpty ? nil : Self.join(parts)
        self.totalPeople = totalPeople
        self.tally = tally
    }

    static func truncate(_ value: String, _ max: Int) -> String {
        let units = Array(value.utf16)
        guard units.count > max else { return value }
        return String(decoding: units[0..<max], as: UTF16.self) + "…"
    }

    static func name(of reaction: HydratedReaction) -> String {
        var handle = (reaction.authorHandle ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if handle.hasPrefix("@") { handle.removeFirst() }
        if !handle.isEmpty, !handle.lowercased().hasSuffix(".invalid") {
            return "@\(truncate(handle, maxNameChars))"
        }
        return reaction.authorDid.isEmpty ? "someone" : truncate(reaction.authorDid, FlushText.didVisibleChars)
    }

    /// "a", "a and b", "a, b and c". No serial comma.
    public static func join(_ names: [String]) -> String {
        guard let last = names.last else { return "" }
        if names.count == 1 { return last }
        return names.dropLast().joined(separator: ", ") + " and " + last
    }

    /// "No reactions yet. Be the first." and the rest of the readout line.
    public static func readout(total: Int, people: Int, signedIn: Bool) -> String {
        if total <= 0 { return signedIn ? "No reactions yet. Be the first." : "No reactions yet." }
        let reactions = "\(NumberFormat.grouped(total)) \(total == 1 ? "reaction" : "reactions")"
        let m = Swift.min(people, total)
        return m > 0 ? "\(reactions) from \(NumberFormat.grouped(m)) \(m == 1 ? "person" : "people")" : reactions
    }
}

/// The accessible name for a feed row's engagement, from the home page.
public enum EngagementLabel {
    public static func text(handle: String?, reactions: Int, replies: Int, myEmoji: String?) -> String {
        let whose = FlushText.linkableHandle(handle).map { "@\($0)’s flush" } ?? "this flush"
        var parts: [String] = []
        if reactions > 0 { parts.append("\(NumberFormat.grouped(reactions)) \(reactions == 1 ? "reaction" : "reactions")") }
        if replies > 0 { parts.append("\(NumberFormat.grouped(replies)) \(replies == 1 ? "reply" : "replies")") }
        if let myEmoji { parts.append("you reacted with \(FlushEmoji.label(for: myEmoji).lowercased())") }
        return "Reactions and replies on \(whose): \(parts.isEmpty ? "none yet" : parts.joined(separator: ", "))"
    }
}
