import Foundation

/// The fundraiser, mirrored from `src/lib/fundraiser.ts`: the campaign's facts,
/// how to read its total, and every line of its copy. Flushes takes no money;
/// every donate control opens the charity's own page.
public enum Fundraiser {
    public static let orgName = "The Trevor Project"
    public static let orgURL = URL(string: "https://www.thetrevorproject.org/")!
    public static let fundraiserURL = URL(string: "https://give.thetrevorproject.org/flushes")!
    public static let pageID = 7_428_487
    public static let sourceURL = URL(string: "https://give.thetrevorproject.org/fundraiser/\(pageID)")!
    public static let donateURL = fundraiserURL
    public static let fallbackGoalUsd = 1_000

    /// The account that runs the site, whose repo the record is read from.
    public static let adminDid = "did:plc:omyqslmybfah7a5shue7hnqz"
    public static let adminHandle = "flushes.app"
    public static let recordRkey = "self"

    // MARK: Copy. Plain register; no puns, no guilt, one ask per surface.

    public static let statementLead = "Flushes is a silly app about going to the bathroom. Bathroom bills are not silly."
    public static let statementWhy = "They make a normal daily thing dangerous for trans people."
    public static let ask = "If Flushes made you smile, put a few dollars toward \(orgName)."
    public static let flushNoteWhy = "Trans people should be able to use the bathroom safely and normally."
    public static let flushNoteAsk = "If you’re enjoying Flushes, contribute a few dollars towards our fundraiser for \(orgName)."
    public static let shortAsk = "Fundraising for trans youth"
    public static let askCTA = "Donate to \(orgName)"
    /// U+1F3F3 U+FE0F U+200D U+26A7 U+FE0F; every part of it is load-bearing.
    public static let transFlag = "\u{1F3F3}\u{FE0F}\u{200D}\u{26A7}\u{FE0F}"
    public static let allGenderLine = "All-gender, always."

    // MARK: Formatting

    /// Whole dollars, en-US: "$1,219".
    public static func formatUsd(_ amount: Int) -> String {
        "$" + NumberFormat.grouped(max(0, amount))
    }

    /// "August 3, 2026" from an ISO datetime, in UTC.
    public static func formatAsOf(_ iso: String?) -> String? {
        TimeFormat.flushDate(iso)
    }
}

/// Exactly what the published `im.flushing.fundraiser` record stores.
public struct FundraiserRecord: Hashable, Sendable {
    public var raisedUsd: Int
    public var goalUsd: Int
    public var pastGoalsUsd: [Int]
    public var updatedAt: String

    public init(raisedUsd: Int, goalUsd: Int, pastGoalsUsd: [Int], updatedAt: String) {
        self.raisedUsd = raisedUsd
        self.goalUsd = goalUsd
        self.pastGoalsUsd = pastGoalsUsd
        self.updatedAt = updatedAt
    }

    /// Dropped whole if a figure is unreadable: half a total is a different
    /// number, not a smaller truth.
    public init?(parsing value: JSONValue?) {
        guard let value,
              let raised = value["raisedUsd"]?.doubleValue, raised >= 0,
              let goal = value["goalUsd"]?.doubleValue, goal > 0,
              let updatedAt = value["updatedAt"]?.stringValue, ISODate.parse(updatedAt) != nil
        else { return nil }
        self.init(
            raisedUsd: Int(raised.rounded(.down)),
            goalUsd: Int(goal.rounded(.down)),
            pastGoalsUsd: FundraiserTotal.pastGoals(value["pastGoalsUsd"]),
            updatedAt: updatedAt
        )
    }
}

/// The figures as the app shows them, and where they came from.
public struct FundraiserTotal: Hashable, Sendable {
    public enum Source: String, Sendable { case live, record }

    public var raisedUsd: Int
    public var goalUsd: Int
    public var pastGoalsUsd: [Int]
    public var source: Source
    /// Only ever set for a transcribed record, which would be a small lie
    /// without a date beside it.
    public var updatedAt: String?

    public init(raisedUsd: Int, goalUsd: Int, pastGoalsUsd: [Int], source: Source, updatedAt: String?) {
        self.raisedUsd = raisedUsd
        self.goalUsd = goalUsd
        self.pastGoalsUsd = pastGoalsUsd
        self.source = source
        self.updatedAt = updatedAt
    }

    /// A money figure off the wire, number or numeric string, floored. Never
    /// rounds up: it should not claim more than was given.
    static func wholeDollars(_ value: JSONValue?) -> Int? {
        let amount: Double?
        switch value {
        case .number(let n): amount = n
        case .string(let s) where !s.trimmingCharacters(in: .whitespaces).isEmpty: amount = Double(s.trimmingCharacters(in: .whitespaces))
        default: amount = nil
        }
        guard let amount, amount.isFinite, amount >= 0 else { return nil }
        return Int(amount.rounded(.down))
    }

    /// An unreadable list is an empty one; bad entries drop, the rest stand.
    static func pastGoals(_ value: JSONValue?) -> [Int] {
        guard let items = value?.arrayValue else { return [] }
        var goals = Set<Int>()
        for item in items {
            guard case .number(let n) = item, n.isFinite, n >= 1 else { continue }
            goals.insert(Int(n.rounded(.down)))
        }
        return goals.sorted()
    }

    /// Narrow what `/api/fundraiser/total` answered with.
    public init?(parsing value: JSONValue?) {
        guard let value, value.objectValue != nil,
              let raised = Self.wholeDollars(value["raisedUsd"]),
              let goal = Self.wholeDollars(value["goalUsd"]), goal > 0
        else { return nil }
        raisedUsd = raised
        goalUsd = goal
        pastGoalsUsd = Self.pastGoals(value["pastGoalsUsd"])
        source = value["source"]?.stringValue == "live" ? .live : .record
        if let updated = value["updatedAt"]?.stringValue, ISODate.parse(updated) != nil {
            updatedAt = updated
        } else {
            updatedAt = nil
        }
    }

    /// 0-100, capped so passing the goal fills the bar rather than overrunning it.
    public var progressPercent: Int? {
        guard goalUsd > 0 else { return nil }
        return max(0, min(100, Int(jsRound(Double(raisedUsd) / Double(goalUsd) * 100))))
    }

    public struct Checkpoint: Hashable, Sendable {
        public let amountUsd: Int
        public let percent: Double
        public let passed: Bool
    }

    /// The old goals, as marks on the track. Strictly below the current goal;
    /// passed is measured against the money.
    public var checkpoints: [Checkpoint] {
        guard goalUsd > 0 else { return [] }
        return pastGoalsUsd.filter { $0 > 0 && $0 < goalUsd }.map {
            Checkpoint(amountUsd: $0, percent: Double($0) / Double(goalUsd) * 100, passed: raisedUsd >= $0)
        }
    }

    /// "Past our $1,000 goal." for the marks the money is actually past.
    public var checkpointNote: String? {
        let passed = checkpoints.filter(\.passed)
        guard !passed.isEmpty else { return nil }
        let amounts = passed.map { Fundraiser.formatUsd($0.amountUsd) }
        let list = amounts.count == 1
            ? amounts[0]
            : amounts.dropLast().joined(separator: ", ") + " and " + amounts[amounts.count - 1]
        return "Past our \(list) \(passed.count == 1 ? "goal" : "goals")."
    }
}
