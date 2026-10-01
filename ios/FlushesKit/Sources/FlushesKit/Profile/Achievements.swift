import Foundation

/// A flusher's badges, derived from their profile stats and nothing else.
/// Mirrored from `src/lib/achievements.ts`; read the header there for why
/// nothing is stored and why thresholds are fixed numbers.
///
/// Hours and weekdays are UTC because the index buckets them at UTC and the
/// histograms cannot be shifted afterwards, which is why the badges that talk
/// about times of day say "UTC" in their descriptions.
public struct Achievement: Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let description: String
    public let emoji: String
    /// The ladder this badge is a rung of, or nil when it stands alone.
    public let group: String?
    /// 0...1
    public let progress: Double
    public let unlocked: Bool
    /// Human-readable progress, e.g. "62 / 100 flushes".
    public let detail: String
}

/// One tile: a whole ladder, or a single badge with no ladder.
public struct AchievementCard: Hashable, Sendable, Identifiable {
    public let id: String
    /// The highest unlocked rung, or the lowest when none are unlocked.
    public let face: Achievement
    /// Every rung, ascending.
    public let tiers: [Achievement]
    public let reached: Int
    /// The rung being climbed towards, or nil when the ladder is finished.
    public let next: Achievement?

    public var isLaddered: Bool { tiers.count > 1 }
}

/// What the author wrote, counted from their own repo by the profile crawl.
public struct AuthoredText: Hashable, Sendable {
    /// Flushes whose text is something other than the default.
    public var custom: Int
    /// How many records that was counted over.
    public var counted: Int

    public init(custom: Int = 0, counted: Int = 0) {
        self.custom = custom
        self.counted = counted
    }
}

public enum Achievements {
    static let msPerDay: Double = 86_400_000
    static let settledDays = 30.0
    static let seasonedDays = 100.0
    static let oldFaithfulDays = 365.0
    static let landmarkDays = 730.0
    static let comebackGapDays = 30

    /// Pride flags. 🏳️ is a white flag and deliberately not one of these.
    static let prideEmoji = ["🏳️‍🌈", "🏳️‍⚧️", "⚧️"]
    static let numberEmoji = ["1️⃣", "2️⃣"]

    struct Unit {
        let one: String
        let many: String
    }

    static let flushes = Unit(one: "flush", many: "flushes")
    static let days = Unit(one: "day", many: "days")
    static let emoji = Unit(one: "emoji", many: "emoji")
    static let buddies = Unit(one: "buddy", many: "buddies")
    static let hours = Unit(one: "hour", many: "hours")
    static let weekdays = Unit(one: "weekday", many: "weekdays")

    /// Is this text somebody typed, or what the composer writes for nothing?
    public static func isCustomFlushText(_ text: String?) -> Bool {
        guard let text else { return false }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if trimmed.isEmpty || trimmed == "is" { return false }
        let body = trimmed.hasPrefix("is ")
            ? String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespacesAndNewlines)
            : trimmed
        return !body.isEmpty && body != "flushing"
    }

    /// Fold badges into cards, one per ladder, preserving order.
    public static func cards(_ achievements: [Achievement]) -> [AchievementCard] {
        var order: [String] = []
        var tiersByID: [String: [Achievement]] = [:]
        for achievement in achievements {
            let key = achievement.group ?? achievement.id
            if tiersByID[key] == nil {
                order.append(key)
                tiersByID[key] = []
            }
            tiersByID[key]?.append(achievement)
        }
        return order.map { key in
            let tiers = tiersByID[key] ?? []
            let unlocked = tiers.filter(\.unlocked)
            return AchievementCard(
                id: key,
                face: unlocked.last ?? tiers[0],
                tiers: tiers,
                reached: unlocked.count,
                next: tiers.first { !$0.unlocked }
            )
        }
    }

    static func nonNegative(_ n: Int) -> Int { max(0, n) }

    static func bucket(_ histogram: [Int], _ index: Int) -> Int {
        histogram.indices.contains(index) ? max(0, histogram[index]) : 0
    }

    static func sumBuckets(_ histogram: [Int], _ from: Int, _ to: Int) -> Int {
        (from...to).reduce(0) { $0 + bucket(histogram, $1) }
    }

    static func coveredBuckets(_ histogram: [Int], _ count: Int) -> Int {
        (0..<count).filter { bucket(histogram, $0) > 0 }.count
    }

    static func fmt(_ n: Double) -> String { NumberFormat.grouped(Int(n.rounded())) }

    static func pluralise(_ n: Double, _ unit: Unit) -> String { n == 1 ? unit.one : unit.many }

    struct Definition {
        let id: String
        let name: String
        let description: String
        let emoji: String
        var group: String? = nil
    }

    static func threshold(_ def: Definition, _ value: Double, _ target: Double, _ unit: Unit) -> Achievement {
        let reached = value.isFinite && value > 0 ? value : 0
        let unlocked = target > 0 ? reached >= target : true
        let progress = target > 0 ? min(1, max(0, reached / target)) : 1
        let detail = unlocked
            ? "\(fmt(reached)) \(pluralise(reached, unit))"
            : "\(fmt(reached)) / \(fmt(target)) \(pluralise(target, unit))"
        return Achievement(
            id: def.id, name: def.name, description: def.description, emoji: def.emoji, group: def.group,
            progress: progress, unlocked: unlocked, detail: detail
        )
    }

    static func binary(_ def: Definition, _ done: Bool, _ detail: String) -> Achievement {
        Achievement(
            id: def.id, name: def.name, description: def.description, emoji: def.emoji, group: def.group,
            progress: done ? 1 : 0, unlocked: done, detail: detail
        )
    }

    static func daysSince(_ iso: String?, now: Date) -> Double {
        guard let started = ISODate.parseMillis(iso) else { return 0 }
        let elapsed = now.timeIntervalSince1970 * 1000 - started
        guard elapsed.isFinite, elapsed > 0 else { return 0 }
        return (elapsed / msPerDay).rounded(.down)
    }

    static func realDays(_ days: [DayCount]) -> [DayCount] {
        days.filter { $0.date.count >= 10 && $0.count > 0 }
    }

    static func dayStart(_ date: String) -> Double? {
        ISODate.parseMillis(String(date.prefix(10)) + "T00:00:00Z")
    }

    static func busiestDay(_ days: [DayCount]) -> Int {
        days.reduce(0) { max($0, nonNegative($1.count)) }
    }

    static func longestGap(_ days: [DayCount]) -> Int {
        var longest = 0
        var previous: Double? = nil
        for day in days {
            guard let start = dayStart(day.date) else { continue }
            if let prev = previous, start > prev {
                let gap = Int(((start - prev) / msPerDay).rounded()) - 1
                if gap > longest { longest = gap }
            }
            if previous == nil || start > previous! { previous = start }
        }
        return longest
    }

    static func flushedOn(_ days: [DayCount], _ monthDay: String) -> Bool {
        days.contains { day in
            let units = Array(day.date.utf16)
            guard units.count >= 10 else { return false }
            return String(decoding: units[5..<10], as: UTF16.self) == monthDay
        }
    }

    static func usedAny(_ used: Set<String>, _ wanted: [String]) -> Int {
        wanted.filter { used.contains($0) }.count
    }

    /// The forty-nine badges, in display order.
    public static func compute(
        _ stats: ProfileStats,
        now: Date = Date(),
        authored: AuthoredText = AuthoredText()
    ) -> [Achievement] {
        let total = Double(nonNegative(stats.totalCount))
        let longestStreak = Double(nonNegative(stats.longestStreak))
        let hourHistogram = stats.hourHistogram
        let weekdayHistogram = stats.weekdayHistogram
        let dayList = realDays(stats.days)

        let emojiStats = stats.emojiStats.filter { !$0.emoji.isEmpty && $0.count > 0 }
        let usedEmoji = Set(emojiStats.map(\.emoji))
        let distinctEmoji = Double(usedEmoji.count)
        let buddyCount = Double(stats.buddies.count)

        let activeDays = Double(dayList.count)
        let bestDay = Double(busiestDay(dayList))
        let biggestGap = longestGap(dayList)

        let earlyMorning = Double(sumBuckets(hourHistogram, 5, 7))
        let smallHours = Double(sumBuckets(hourHistogram, 0, 3))
        let weekendFlushes = Double(bucket(weekdayHistogram, 0) + bucket(weekdayHistogram, 6))
        let hoursCovered = Double(coveredBuckets(hourHistogram, 24))
        let weekdaysCovered = Double(coveredBuckets(weekdayHistogram, 7))

        // An estimate: business-hour flushes times the weekday share, because
        // the two histograms are independent and the joint distribution is gone.
        let businessHourFlushes = Double(sumBuckets(hourHistogram, 9, 16))
        let weekdayFlushes = Double(sumBuckets(weekdayHistogram, 1, 5))
        let allWeekdayBuckets = Double(sumBuckets(weekdayHistogram, 0, 6))
        let companyTime = allWeekdayBuckets > 0
            ? jsRound(businessHourFlushes * (weekdayFlushes / allWeekdayBuckets))
            : 0

        let tenure = daysSince(stats.firstFlushAt, now: now)
        let custom = Double(max(0, authored.custom))
        let pride = usedAny(usedEmoji, prideEmoji) > 0
        let newYear = flushedOn(dayList, "01-01")
        let leap = flushedOn(dayList, "02-29")
        let gap = Double(biggestGap)

        return [
            threshold(.init(id: "first-flush", name: "First Flush", description: "Post your first flush", emoji: "🚽", group: "flushes"), total, 1, flushes),
            threshold(.init(id: "ten", name: "Getting Started", description: "10 flushes", emoji: "🌱", group: "flushes"), total, 10, flushes),
            threshold(.init(id: "century", name: "Century Club", description: "100 flushes", emoji: "💯", group: "flushes"), total, 100, flushes),
            threshold(.init(id: "two-fifty", name: "Frequent Flusher", description: "250 flushes", emoji: "✈️", group: "flushes"), total, 250, flushes),
            threshold(.init(id: "five-hundred", name: "Regular", description: "500 flushes", emoji: "🏆", group: "flushes"), total, 500, flushes),
            threshold(.init(id: "thousand", name: "Porcelain Legend", description: "1,000 flushes", emoji: "👑", group: "flushes"), total, 1000, flushes),
            threshold(.init(id: "twenty-five-hundred", name: "Sewer Dragon", description: "2,500 flushes", emoji: "🐉", group: "flushes"), total, 2500, flushes),

            threshold(.init(id: "days-50", name: "Clocked In", description: "Flush on 50 separate days", emoji: "📊", group: "days"), activeDays, 50, days),
            threshold(.init(id: "days-100", name: "Hundred Days", description: "Flush on 100 separate days", emoji: "📈", group: "days"), activeDays, 100, days),
            threshold(.init(id: "days-365", name: "The Daily Grind", description: "Flush on 365 separate days", emoji: "⚙️", group: "days"), activeDays, 365, days),

            threshold(.init(id: "streak-3", name: "On a Roll", description: "3-day streak", emoji: "🧻", group: "streak"), longestStreak, 3, days),
            threshold(.init(id: "streak-7", name: "Week Long", description: "7-day streak", emoji: "📅", group: "streak"), longestStreak, 7, days),
            threshold(.init(id: "streak-14", name: "Fortnight", description: "14-day streak", emoji: "🌗", group: "streak"), longestStreak, 14, days),
            threshold(.init(id: "streak-30", name: "Iron Constitution", description: "30-day streak", emoji: "🛡️", group: "streak"), longestStreak, 30, days),
            threshold(.init(id: "streak-100", name: "Century Streak", description: "100-day streak", emoji: "🔥", group: "streak"), longestStreak, 100, days),
            threshold(.init(id: "streak-365", name: "Perfect Year", description: "365-day streak", emoji: "🗓️", group: "streak"), longestStreak, 365, days),

            threshold(.init(id: "busy-day-5", name: "Rough Day", description: "5 flushes in a single day", emoji: "😵‍💫", group: "busy-day"), bestDay, 5, flushes),
            threshold(.init(id: "busy-day-10", name: "Blowout", description: "10 flushes in a single day", emoji: "💥", group: "busy-day"), bestDay, 10, flushes),

            threshold(.init(id: "early-bird", name: "Early Bird", description: "10 flushes between 5am and 8am UTC", emoji: "🌅", group: "early"), earlyMorning, 10, flushes),
            threshold(.init(id: "early-bird-50", name: "Sunrise Regular", description: "50 flushes between 5am and 8am UTC", emoji: "☀️", group: "early"), earlyMorning, 50, flushes),
            threshold(.init(id: "early-bird-100", name: "First Light", description: "100 flushes between 5am and 8am UTC", emoji: "🌄", group: "early"), earlyMorning, 100, flushes),
            threshold(.init(id: "night-owl", name: "Night Owl", description: "10 flushes between midnight and 4am UTC", emoji: "🦉", group: "night"), smallHours, 10, flushes),
            threshold(.init(id: "night-owl-50", name: "Moonlighter", description: "50 flushes between midnight and 4am UTC", emoji: "🌙", group: "night"), smallHours, 50, flushes),
            threshold(.init(id: "night-owl-100", name: "Small Hours", description: "100 flushes between midnight and 4am UTC", emoji: "🌌", group: "night"), smallHours, 100, flushes),
            threshold(.init(id: "round-the-clock", name: "Round the Clock", description: "Flush in all 24 hours of the day, UTC", emoji: "🕛"), hoursCovered, 24, hours),
            threshold(.init(id: "full-week", name: "Full Week", description: "Flush on all 7 days of the week, UTC", emoji: "📆"), weekdaysCovered, 7, weekdays),

            threshold(.init(id: "emoji-5", name: "Dabbler", description: "Use 5 different emoji", emoji: "🎭", group: "emoji"), distinctEmoji, 5, emoji),
            threshold(.init(id: "emoji-collector", name: "Emoji Collector", description: "Use 15 different emoji", emoji: "🎨", group: "emoji"), distinctEmoji, 15, emoji),
            threshold(.init(id: "emoji-30", name: "Deep Cuts", description: "Use 30 different emoji", emoji: "🎪", group: "emoji"), distinctEmoji, 30, emoji),
            threshold(.init(id: "completionist", name: "Completionist", description: "Use all \(FlushEmoji.all.count) emoji", emoji: "🌈", group: "emoji"), distinctEmoji, Double(FlushEmoji.all.count), emoji),
            threshold(.init(id: "both-kinds", name: "Both Kinds", description: "Use both 1️⃣ and 2️⃣", emoji: "🔢"), Double(usedAny(usedEmoji, numberEmoji)), Double(numberEmoji.count), emoji),
            binary(.init(id: "pride", name: "Pride", description: "Fly a pride flag on a flush", emoji: "🏳️‍🌈"), pride, pride ? "Flag flown" : "No flag yet"),
            threshold(.init(id: "said-something", name: "Said Something", description: "Post a flush with your own words", emoji: "✍️", group: "text"), custom, 1, flushes),
            threshold(.init(id: "chatty", name: "Chatty", description: "10 flushes with your own words", emoji: "💬", group: "text"), custom, 10, flushes),
            threshold(.init(id: "storyteller", name: "Storyteller", description: "50 flushes with your own words", emoji: "📝", group: "text"), custom, 50, flushes),

            threshold(.init(id: "weekend-warrior", name: "Weekend Warrior", description: "25 weekend flushes", emoji: "🎉", group: "weekend"), weekendFlushes, 25, flushes),
            threshold(.init(id: "weekend-100", name: "Weekend Regular", description: "100 weekend flushes", emoji: "🏖️", group: "weekend"), weekendFlushes, 100, flushes),
            threshold(.init(id: "weekend-250", name: "Long Weekend", description: "250 weekend flushes", emoji: "🏝️", group: "weekend"), weekendFlushes, 250, flushes),
            threshold(.init(id: "company-time", name: "Company Time", description: "25 flushes on a weekday between 9am and 5pm UTC", emoji: "💼", group: "company"), companyTime, 25, flushes),
            threshold(.init(id: "company-time-100", name: "On the Clock", description: "100 flushes on a weekday between 9am and 5pm UTC", emoji: "🏢", group: "company"), companyTime, 100, flushes),

            threshold(.init(id: "social", name: "Social Flusher", description: "Flush within 5 minutes of 5 different people, twice each", emoji: "🤝", group: "buddies"), buddyCount, 5, buddies),
            threshold(.init(id: "social-10", name: "Well Connected", description: "Reach 10 flush buddies", emoji: "👯", group: "buddies"), buddyCount, 10, buddies),

            binary(.init(id: "resolution", name: "Resolution", description: "Flush on New Year’s Day, UTC", emoji: "🎆"), newYear, newYear ? "January 1st, done" : "Not on a January 1st yet"),
            binary(.init(id: "leap-day", name: "Leap Day", description: "Flush on February 29th, UTC", emoji: "🐸"), leap, leap ? "February 29th, done" : "Next one comes round rarely"),
            binary(
                .init(id: "comeback", name: "The Comeback", description: "Return after \(comebackGapDays) days away", emoji: "🔁"),
                biggestGap >= comebackGapDays,
                biggestGap >= comebackGapDays
                    ? "Back after \(fmt(gap)) \(pluralise(gap, days))"
                    : "Longest gap: \(fmt(gap)) \(pluralise(gap, days))"
            ),

            threshold(.init(id: "settled-in", name: "Settled In", description: "Flushing for a month", emoji: "🪑", group: "tenure"), tenure, settledDays, days),
            threshold(.init(id: "seasoned", name: "Seasoned", description: "Flushing for 100 days", emoji: "🧂", group: "tenure"), tenure, seasonedDays, days),
            threshold(.init(id: "veteran", name: "Old Faithful", description: "Flushing for over a year", emoji: "⛲", group: "tenure"), tenure, oldFaithfulDays, days),
            threshold(.init(id: "landmark", name: "Landmark", description: "Flushing for two years", emoji: "🏛️", group: "tenure"), tenure, landmarkDays, days),
        ]
    }
}

/// `Math.round`: halves go up, towards positive infinity.
func jsRound(_ value: Double) -> Double {
    (value + 0.5).rounded(.down)
}
