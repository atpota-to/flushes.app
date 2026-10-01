import Foundation

/// The feedback board: userinput.app's lexicon as this app models it
/// (`src/lib/userinput.ts`), the API shapes (`src/lib/feedback.ts`), and the
/// board's copy. The board is userinput.app's board, so a suggestion filed in
/// either place is the same record.
public enum Userinput {
    public static let space = "app.userinput.space"
    public static let discussion = "app.userinput.discussion"
    public static let reply = "app.userinput.reply"
    public static let upvote = "app.userinput.upvote"
    public static let downvote = "app.userinput.downvote"
    public static let status = "app.userinput.status"
    public static let hide = "app.userinput.hide"

    public struct Limit: Sendable {
        public let graphemes: Int
        public let bytes: Int
    }

    public static let discussionTitle = Limit(graphemes: 300, bytes: 600)
    public static let discussionBody = Limit(graphemes: 10_000, bytes: 20_000)
    public static let replyBody = Limit(graphemes: 10_000, bytes: 20_000)
    public static let spaceName = Limit(graphemes: 100, bytes: 200)
    public static let spaceDescription = Limit(graphemes: 1500, bytes: 3000)
    public static let statusNote = Limit(graphemes: 1500, bytes: 3000)
    public static let discussionTags = 8
    public static let tagValue = 64
    public static let spaceTags = 24

    public static func withinLimit(_ text: String, _ limit: Limit) -> Bool {
        text.count <= limit.graphemes && text.utf8.count <= limit.bytes
    }
}

public enum StatusState: String, CaseIterable, Sendable {
    case open
    case underReview = "under-review"
    case backlog
    case planned
    case inProgress = "in-progress"
    case implemented
    case declined
    case duplicate
    case closed

    public enum Tone: Sendable { case open, live, done, shut }

    public var label: String {
        switch self {
        case .open: return "Open"
        case .underReview: return "Looking at it"
        case .backlog: return "On the list"
        case .planned: return "Planned"
        case .inProgress: return "Being built"
        case .implemented: return "Shipped"
        case .declined: return "Not doing this"
        case .duplicate: return "Already filed"
        case .closed: return "Closed"
        }
    }

    public var tone: Tone {
        switch self {
        case .open: return .open
        case .underReview, .backlog, .planned, .inProgress: return .live
        case .implemented: return .done
        case .declined, .duplicate, .closed: return .shut
        }
    }
}

public struct SpaceTag: Hashable, Sendable, Identifiable {
    public var value: String
    public var label: String
    public var id: String { value }

    public init(value: String, label: String) {
        self.value = value
        self.label = label
    }

    /// One tag per line; `value:Label` stores `value` and shows `Label`.
    public static func parseLines(_ raw: String) -> [SpaceTag] {
        var tags: [SpaceTag] = []
        for line in raw.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty else { continue }
            let value: String
            let label: String
            if let colon = trimmed.firstIndex(of: ":") {
                value = String(trimmed[..<colon]).trimmingCharacters(in: .whitespaces)
                label = String(trimmed[trimmed.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            } else {
                value = trimmed
                label = trimmed
            }
            guard !value.isEmpty, !tags.contains(where: { $0.value == value }) else { continue }
            tags.append(SpaceTag(value: value, label: label.isEmpty ? value : label))
        }
        return tags
    }

    public static func formatLines(_ tags: [SpaceTag]) -> String {
        tags.map { $0.label == $0.value ? $0.value : "\($0.value):\($0.label)" }.joined(separator: "\n")
    }
}

public struct FeedbackAuthor: Hashable, Sendable {
    public var did: String
    public var handle: String?
    public var displayName: String?
    public var avatar: URL?

    public init(did: String, handle: String? = nil, displayName: String? = nil, avatar: URL? = nil) {
        self.did = did
        self.handle = handle
        self.displayName = displayName
        self.avatar = avatar
    }

    init?(json: JSONValue?) {
        guard let json, let did = json["did"]?.nonEmptyString else { return nil }
        self.init(
            did: did,
            handle: json["handle"]?.nonEmptyString,
            displayName: json["displayName"]?.nonEmptyString,
            avatar: json["avatar"]?.stringValue.flatMap { $0.hasPrefix("https://") ? URL(string: $0) : nil }
        )
    }

    /// Display name, else `@handle`, else the DID.
    public var name: String {
        if let displayName { return displayName }
        if let handle { return "@\(handle)" }
        return did
    }
}

public struct FeedbackStatus: Hashable, Sendable {
    public var state: StatusState
    public var note: String?
    public var duplicateOfUri: String?
    public var createdAt: String

    init?(json: JSONValue?) {
        guard let json, let raw = json["state"]?.stringValue, let state = StatusState(rawValue: raw) else { return nil }
        self.state = state
        note = json["note"]?.nonEmptyString
        duplicateOfUri = json["duplicateOfUri"]?.nonEmptyString
        createdAt = json["createdAt"]?.stringValue ?? ""
    }

    public init(state: StatusState, note: String?, duplicateOfUri: String? = nil, createdAt: String) {
        self.state = state
        self.note = note
        self.duplicateOfUri = duplicateOfUri
        self.createdAt = createdAt
    }
}

public struct BoardItem: Hashable, Sendable, Identifiable {
    public var uri: String
    public var cid: String
    public var author: FeedbackAuthor
    public var title: String
    public var body: String?
    public var tags: [String]
    public var createdAt: String
    public var imageCount: Int
    /// Distinct accounts.
    public var upvotes: Int
    public var downvotes: Int
    /// Records, not accounts.
    public var replyCount: Int
    public var status: FeedbackStatus?
    public var id: String { uri }

    public init(
        uri: String, cid: String, author: FeedbackAuthor, title: String, body: String?, tags: [String],
        createdAt: String, imageCount: Int, upvotes: Int, downvotes: Int, replyCount: Int, status: FeedbackStatus?
    ) {
        self.uri = uri
        self.cid = cid
        self.author = author
        self.title = title
        self.body = body
        self.tags = tags
        self.createdAt = createdAt
        self.imageCount = imageCount
        self.upvotes = upvotes
        self.downvotes = downvotes
        self.replyCount = replyCount
        self.status = status
    }

    init?(json: JSONValue) {
        guard let uri = json["uri"]?.nonEmptyString, let author = FeedbackAuthor(json: json["author"]),
              let title = json["title"]?.nonEmptyString
        else { return nil }
        self.init(
            uri: uri,
            cid: json["cid"]?.stringValue ?? "",
            author: author,
            title: title,
            body: json["body"]?.nonEmptyString,
            tags: (json["tags"]?.arrayValue ?? []).compactMap(\.nonEmptyString),
            createdAt: json["createdAt"]?.stringValue ?? "",
            imageCount: max(0, json["imageCount"]?.intValue ?? 0),
            upvotes: FlushInteractions.safeCount(json["upvotes"]),
            downvotes: FlushInteractions.safeCount(json["downvotes"]),
            replyCount: FlushInteractions.safeCount(json["replyCount"]),
            status: FeedbackStatus(json: json["status"])
        )
    }

    public var score: Int { upvotes - downvotes }
    public var ref: StrongRef { StrongRef(uri: uri, cid: cid) }
}

public struct BoardSpace: Hashable, Sendable {
    public var uri: String
    public var cid: String
    public var name: String
    public var description: String?
    public var tags: [SpaceTag]

    init?(json: JSONValue?) {
        guard let json, let uri = json["uri"]?.nonEmptyString, let name = json["name"]?.nonEmptyString else { return nil }
        self.uri = uri
        cid = json["cid"]?.stringValue ?? ""
        self.name = name
        description = json["description"]?.nonEmptyString
        tags = (json["tags"]?.arrayValue ?? []).compactMap { entry in
            guard let value = entry["value"]?.nonEmptyString else { return nil }
            return SpaceTag(value: value, label: entry["label"]?.nonEmptyString ?? value)
        }
    }

    public var rkey: String? { AtURI(uri)?.rkey }
    public var ref: StrongRef { StrongRef(uri: uri, cid: cid) }
}

public struct BoardResponse: Hashable, Sendable {
    public var space: BoardSpace?
    public var items: [BoardItem]
    public var total: Int
    public var indexAvailable: Bool

    public init(parsing json: JSONValue?) {
        space = BoardSpace(json: json?["space"])
        items = (json?["items"]?.arrayValue ?? []).compactMap(BoardItem.init(json:))
        total = FlushInteractions.safeCount(json?["total"])
        indexAvailable = json?["indexAvailable"]?.boolValue ?? false
    }
}

public struct ThreadReply: Hashable, Sendable, Identifiable {
    public var uri: String
    public var cid: String
    public var author: FeedbackAuthor
    public var body: String
    public var parentUri: String?
    public var createdAt: String
    public var depth: Int
    public var id: String { uri }

    public init(uri: String, cid: String, author: FeedbackAuthor, body: String, parentUri: String?, createdAt: String, depth: Int) {
        self.uri = uri
        self.cid = cid
        self.author = author
        self.body = body
        self.parentUri = parentUri
        self.createdAt = createdAt
        self.depth = depth
    }

    init?(json: JSONValue) {
        guard let uri = json["uri"]?.nonEmptyString, let author = FeedbackAuthor(json: json["author"]),
              let body = json["body"]?.nonEmptyString
        else { return nil }
        self.init(
            uri: uri,
            cid: json["cid"]?.stringValue ?? "",
            author: author,
            body: body,
            parentUri: json["parentUri"]?.nonEmptyString,
            createdAt: json["createdAt"]?.stringValue ?? "",
            depth: FlushInteractions.safeCount(json["depth"])
        )
    }

    public var ref: StrongRef { StrongRef(uri: uri, cid: cid) }
}

public struct ThreadResponse: Hashable, Sendable {
    public var discussion: BoardItem?
    public var replies: [ThreadReply]
    public var total: Int
    public var indexAvailable: Bool

    public init(parsing json: JSONValue?) {
        discussion = json?["discussion"].flatMap { BoardItem(json: $0) }
        replies = (json?["replies"]?.arrayValue ?? []).compactMap(ThreadReply.init(json:))
        total = FlushInteractions.safeCount(json?["total"])
        indexAvailable = json?["indexAvailable"]?.boolValue ?? false
    }
}

public enum VoteDirection: String, Sendable {
    case up, down

    /// The change in counts from holding `held` to holding `next`.
    public static func delta(held: VoteDirection?, next: VoteDirection?) -> (up: Int, down: Int) {
        ((next == .up ? 1 : 0) - (held == .up ? 1 : 0), (next == .down ? 1 : 0) - (held == .down ? 1 : 0))
    }
}

public enum Feedback {
    public static let boardOwnerDid = Fundraiser.adminDid
    public static let boardOwnerHandle = Fundraiser.adminHandle

    public static let title = "Feedback"
    public static let lead = "Ask for a feature, report a bug, or vote on what other people have asked for."
    public static let explainer = "What you post here is a record in your own repository, the same as a flush. Delete it there and it leaves this page. The board uses userinput.app’s lexicon, so a suggestion filed on either site shows up on both, carrying the same votes and replies."
    public static let empty = "Nothing has been filed yet."
    public static let unconfigured = "The feedback board isn’t open yet."
    public static let unavailable = "Couldn’t reach the index the board reads from. Try again in a moment."
    public static let composeTitlePlaceholder = "What should change?"
    public static let composeBodyPlaceholder = "For a bug, what you did and what happened. For a request, what you’d use it for."
    public static let signedOutPrompt = "Sign in to post, vote and reply."
    public static let defaultSpaceName = "Flushes"
    public static let defaultSpaceDescription = "Feature requests, bug reports and complaints about flushes.app, the Internet’s Bathroom."
    public static let defaultSpaceTags = [
        SpaceTag(value: "bug", label: "Bug"),
        SpaceTag(value: "feature", label: "Feature"),
        SpaceTag(value: "design", label: "Design"),
        SpaceTag(value: "accessibility", label: "Accessibility"),
        SpaceTag(value: "other", label: "Other"),
    ]

    public enum Sort: String, CaseIterable, Sendable, Identifiable {
        case top, new, discussed
        public var id: String { rawValue }
        public var label: String {
            switch self {
            case .top: return "Most wanted"
            case .new: return "Newest"
            case .discussed: return "Most discussed"
            }
        }
    }

    static func time(_ value: String) -> Double { ISODate.parseMillis(value) ?? 0 }

    public static func sort(_ items: [BoardItem], by mode: Sort) -> [BoardItem] {
        items.sorted { a, b in
            switch mode {
            case .top:
                if a.score != b.score { return a.score > b.score }
            case .discussed:
                if a.replyCount != b.replyCount { return a.replyCount > b.replyCount }
            case .new:
                break
            }
            let ta = time(a.createdAt), tb = time(b.createdAt)
            if ta != tb { return ta > tb }
            return a.uri > b.uri
        }
    }

    /// Body paragraphs: split on blank lines, single newlines kept.
    public static func paragraphs(_ text: String?) -> [String] {
        guard let text else { return [] }
        var result: [String] = []
        var current: [Substring] = []
        var blankRun = 0
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.isEmpty {
                blankRun += 1
                continue
            }
            if blankRun >= 1, !current.isEmpty {
                // A single newline between two lines is an empty-free join, two or
                // more newlines (one or more empty lines) start a new paragraph.
                result.append(current.joined(separator: "\n"))
                current = []
            }
            blankRun = 0
            current.append(line)
        }
        if !current.isEmpty { result.append(current.joined(separator: "\n")) }
        return result.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    /// The newest status wins; unparseable time is 0; ties go to the larger URI.
    public static func latestStatus(_ statuses: [(uri: String, status: FeedbackStatus)]) -> FeedbackStatus? {
        var latest: (uri: String, status: FeedbackStatus)?
        var latestTime = -Double.infinity
        for entry in statuses {
            let at = time(entry.status.createdAt)
            if latest == nil || at > latestTime || (at == latestTime && entry.uri > latest!.uri) {
                latest = entry
                latestTime = at
            }
        }
        return latest?.status
    }
}

/// The admin panel's "Flushes update" post, from `src/lib/flushes-update.ts`.
/// Builds text only; nothing is posted.
public enum FlushesUpdate {
    public static let maxPostGraphemes = 300

    public struct Link: Hashable, Sendable, Identifiable {
        public let href: String
        public let label: String
        public var id: String { href }
    }

    public static let links = [
        Link(href: "https://flushes.app", label: "The feed"),
        Link(href: "https://flushes.app/stats", label: "The stats page"),
        Link(href: "https://flushes.app/donate", label: "The fundraiser"),
    ]

    public static let defaultLines: Set<String> = ["lead", "scale", "month", "emoji", "fundraiser"]

    public struct Line: Hashable, Sendable, Identifiable {
        public let id: String
        public let label: String
        public let text: String
    }

    static func fmt(_ n: Int) -> String { NumberFormat.grouped(n) }
    static func fmt(_ n: Double) -> String {
        n == n.rounded() ? NumberFormat.grouped(Int(n)) : decimal(n)
    }

    static func decimal(_ n: Double) -> String {
        let formatter = NumberFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 3
        return formatter.string(from: NSNumber(value: n)) ?? String(n)
    }

    static func plural(_ n: Double, _ one: String, _ many: String) -> String { n == 1 ? one : many }

    public static func lines(stats: GlobalStats?, fundraiser: FundraiserTotal?) -> [Line] {
        var lines: [Line] = []
        lines.append(Line(id: "lead", label: "Header line", text: "Flushes update 🚽"))

        if let stats {
            let total = Double(stats.totalCount), people = Double(stats.totalFlushers)
            lines.append(Line(
                id: "scale", label: "Flushes and flushers",
                text: "\(fmt(stats.totalCount)) \(plural(total, "flush", "flushes")) from \(fmt(stats.totalFlushers)) \(plural(people, "person", "people")), all of it on the Atmosphere."
            ))

            let perDay = stats.flushesPerDay
            let ppd = stats.dailyActiveFlushers
            let pace = ppd > 0
                ? "\(fmt(perDay)) \(plural(perDay, "flush", "flushes")) a day from \(fmt(ppd)) \(plural(ppd, "person", "people")), on an average day."
                : "\(fmt(perDay)) \(plural(perDay, "flush", "flushes")) a day, on average."
            lines.append(Line(id: "pace", label: "Flushes per day", text: pace))

            let active = Double(stats.monthlyActiveFlushers)
            let head = "\(fmt(stats.monthlyActiveFlushers)) \(plural(active, "person", "people")) \(plural(active, "has", "have")) flushed in the last 30 days"
            let month: String
            if let fresh = stats.newFlushers, fresh > 0 {
                month = "\(head), \(fmt(fresh)) of them for the first time."
            } else {
                month = "\(head)."
            }
            lines.append(Line(id: "month", label: "Active and new this month", text: month))

            if let top = stats.emojiStats.first, top.count > 0 {
                lines.append(Line(
                    id: "emoji", label: "Top emoji",
                    text: "Most-flushed emoji: \(top.emoji), \(fmt(top.count)) \(plural(Double(top.count), "time", "times"))."
                ))
            }

            if let mover = stats.emojiTrends.first, mover.delta != 0 {
                let text: String
                if mover.prevCount == 0 {
                    text = "Biggest mover: \(mover.emoji), which nobody had used at all until this month."
                } else {
                    let direction = mover.delta > 0 ? "up" : "down"
                    let size = mover.pctChange.map { "\(fmt(Int(jsRound(abs($0)))))%" } ?? "by \(fmt(abs(mover.delta)))"
                    text = "Biggest mover: \(mover.emoji), \(direction) \(size) in 30 days."
                }
                lines.append(Line(id: "mover", label: "Biggest emoji mover", text: text))
            }

            if let row = (stats.leaderboard30d ?? []).first(where: { !($0.handle ?? "").trimmingCharacters(in: .whitespaces).isEmpty }) {
                if row.count > 0, let handle = row.handle {
                    lines.append(Line(
                        id: "board", label: "Top of the board",
                        text: "@\(handle) is top of the 30-day board with \(fmt(row.count)) \(plural(Double(row.count), "flush", "flushes"))."
                    ))
                }
            } else if let row = stats.leaderboard.first(where: { !($0.handle ?? "").trimmingCharacters(in: .whitespaces).isEmpty }),
                      row.count > 0, let handle = row.handle
            {
                lines.append(Line(
                    id: "board", label: "Top of the board",
                    text: "@\(handle) leads all time with \(fmt(row.count)) \(plural(Double(row.count), "flush", "flushes"))."
                ))
            }
        }

        if let fundraiser, fundraiser.raisedUsd > 0 {
            let raised = Fundraiser.formatUsd(fundraiser.raisedUsd)
            let text: String
            if fundraiser.goalUsd <= 0 {
                text = "\(raised) raised for \(Fundraiser.orgName)."
            } else if fundraiser.raisedUsd >= fundraiser.goalUsd {
                text = "\(raised) raised for \(Fundraiser.orgName), past our \(Fundraiser.formatUsd(fundraiser.goalUsd)) goal."
            } else {
                text = "\(raised) of our \(Fundraiser.formatUsd(fundraiser.goalUsd)) goal raised for \(Fundraiser.orgName)."
            }
            lines.append(Line(id: "fundraiser", label: "Fundraiser total", text: text))
        }

        lines.append(Line(id: "stance", label: "All-gender, always", text: "\(Fundraiser.allGenderLine) \(Fundraiser.transFlag)"))
        lines.append(Line(id: "invite", label: "Invitation to flush", text: "Sign in with Bluesky and flush."))
        return lines
    }

    public static func build(_ lines: [Line], selected: Set<String>, link: String) -> String {
        let body = lines.filter { selected.contains($0.id) }.map(\.text).joined(separator: "\n")
        return body.isEmpty ? link : "\(body)\n\n\(link)"
    }

    public static func measure(_ text: String) -> (used: Int, remaining: Int, overBy: Int, fits: Bool) {
        let used = text.count
        let remaining = maxPostGraphemes - used
        return (used, remaining, max(0, -remaining), used > 0 && remaining >= 0)
    }
}
