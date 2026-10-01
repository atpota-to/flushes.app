import Foundation

// MARK: - Contribution graph (UTC)

/// The year-long heat map on a profile, mirrored from
/// `src/lib/contribution-graph.ts`. Everything here is UTC, because the days it
/// draws are `YYYY-MM-DD` keys that Postgres computed at UTC.
public struct ContributionGraph: Sendable {
    public struct Cell: Hashable, Sendable {
        public let date: String
        public let count: Int
        public let level: Int
    }

    public struct Week: Hashable, Sendable {
        /// Sunday through Saturday; nil for padding outside the range.
        public let cells: [Cell?]
    }

    public struct MonthLabel: Hashable, Sendable {
        public let weekIndex: Int
        public let label: String
    }

    public let weeks: [Week]
    public let totalInRange: Int
    public let maxCount: Int
    public let monthLabels: [MonthLabel]
    public let rangeDays: Int

    public static let rangeDays = 365
    static let maxRangeDays = 371
    static let msPerDay: Double = 86_400_000
    public static let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    public static func level(_ count: Int) -> Int {
        if count <= 0 { return 0 }
        if count >= 7 { return 4 }
        if count >= 4 { return 3 }
        if count >= 2 { return 2 }
        return 1
    }

    static var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    static func utcMidnightMs(_ date: Date) -> Double {
        let start = utc.startOfDay(for: date)
        return start.timeIntervalSince1970 * 1000
    }

    static func key(_ ms: Double) -> String {
        ISODate.utcDayString(Date(timeIntervalSince1970: ms / 1000))
    }

    static func weekday(_ ms: Double) -> Int {
        utc.component(.weekday, from: Date(timeIntervalSince1970: ms / 1000)) - 1
    }

    static func month(_ ms: Double) -> Int {
        utc.component(.month, from: Date(timeIntervalSince1970: ms / 1000)) - 1
    }

    static func normaliseRange(_ range: Int) -> Int {
        min(max(range, 1), maxRangeDays)
    }

    /// First and last day keys of the window ending today.
    public static func window(today: Date, rangeDays: Int = rangeDays) -> (first: String, last: String) {
        let todayMs = utcMidnightMs(today)
        let range = normaliseRange(rangeDays)
        return (key(todayMs - Double(range - 1) * msPerDay), key(todayMs))
    }

    /// Days whose key falls inside the window, compared as strings.
    public static func daysInWindow(_ days: [DayCount], today: Date, rangeDays: Int = rangeDays) -> [DayCount] {
        let bounds = window(today: today, rangeDays: rangeDays)
        return days.filter { $0.date >= bounds.first && $0.date <= bounds.last }
    }

    public init(days: [DayCount], today: Date, rangeDays: Int = ContributionGraph.rangeDays) {
        let todayMs = Self.utcMidnightMs(today)
        let range = Self.normaliseRange(rangeDays)

        var counts: [String: Int] = [:]
        for day in days where day.count > 0 { counts[day.date, default: 0] += day.count }

        let todayDow = Self.weekday(todayMs)
        let rangeStartMs = todayMs - Double(range - 1) * Self.msPerDay
        let startDow = Self.weekday(rangeStartMs)
        let gridStartMs = rangeStartMs - Double(startDow) * Self.msPerDay
        let columns = (range + startDow + (6 - todayDow)) / 7

        var weeks: [Week] = []
        var labels: [MonthLabel] = []
        var total = 0
        var maxCount = 0
        var labelledMonth = -1

        for week in 0..<columns {
            let sundayMs = gridStartMs + Double(week * 7) * Self.msPerDay
            var cells: [Cell?] = []
            var firstVisibleMs: Double? = nil
            for dow in 0..<7 {
                let ms = sundayMs + Double(dow) * Self.msPerDay
                if ms < rangeStartMs || ms > todayMs {
                    cells.append(nil)
                    continue
                }
                let date = Self.key(ms)
                let count = counts[date] ?? 0
                total += count
                maxCount = max(maxCount, count)
                cells.append(Cell(date: date, count: count, level: Self.level(count)))
                if firstVisibleMs == nil { firstVisibleMs = ms }
            }
            weeks.append(Week(cells: cells))
            if let firstVisibleMs {
                let month = Self.month(firstVisibleMs)
                if month != labelledMonth {
                    labels.append(MonthLabel(weekIndex: week, label: Self.monthNames[month]))
                    labelledMonth = month
                }
            }
        }

        self.weeks = weeks
        self.totalInRange = total
        self.maxCount = maxCount
        self.monthLabels = labels
        self.rangeDays = range
    }

    public var cells: [Cell] { weeks.flatMap { $0.cells.compactMap { $0 } } }

    // MARK: Copy, from ContributionGraph.tsx

    public static func countPhrase(_ n: Int) -> String {
        if n <= 0 { return "No flushes" }
        if n == 1 { return "1 flush" }
        return "\(NumberFormat.grouped(n)) flushes"
    }

    public static func windowPhrase(_ rangeDays: Int) -> String {
        if rangeDays >= 365, rangeDays <= 366 { return "in the last year" }
        if rangeDays == 1 { return "today" }
        return "in the last \(rangeDays) days"
    }

    static let fullMonthNames = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    ]

    /// "12 March 2026".
    public static func dayLabel(_ key: String) -> String {
        let parts = key.split(separator: "-")
        guard parts.count == 3, let month = Int(parts[1]), let day = Int(parts[2]), (1...12).contains(month) else {
            return key
        }
        return "\(day) \(fullMonthNames[month - 1]) \(parts[0])"
    }

    public func cellTitle(_ cell: Cell) -> String {
        "\(Self.countPhrase(cell.count)) on \(Self.dayLabel(cell.date))"
    }

    public var activeDays: Int { cells.filter { $0.count > 0 }.count }

    public var accessibilityDescription: String {
        let all = cells
        guard let first = all.first, let last = all.last else { return "Flush activity heat map." }
        let firstLabel = Self.dayLabel(first.date)
        let lastLabel = Self.dayLabel(last.date)
        if totalInRange == 0 {
            return "Flush activity heat map. No flushes between \(firstLabel) and \(lastLabel). Each square is one day."
        }
        var busiest = ""
        if let peak = all.first(where: { $0.count == maxCount && maxCount > 0 }) {
            busiest = " Busiest day: \(Self.countPhrase(maxCount)) on \(Self.dayLabel(peak.date))."
        }
        return "Flush activity heat map. \(Self.countPhrase(totalInRange)) between \(firstLabel) and \(lastLabel), on \(activeDays) of \(rangeDays) days.\(busiest) Each square is one day; darker squares mean more flushes."
    }

    public var footer: String {
        guard totalInRange > 0 else { return "No flushes \(Self.windowPhrase(rangeDays))" }
        let days = activeDays
        return [
            "\(Self.countPhrase(totalInRange)) \(Self.windowPhrase(rangeDays))",
            "\(days) active \(days == 1 ? "day" : "days")",
            "busiest \(maxCount) in a day",
        ].joined(separator: " · ")
    }

    public static let levelTitles = ["No flushes", "1 flush", "2–3 flushes", "4–6 flushes", "7 or more flushes"]
}

// MARK: - Activity chart (viewer's local time)

/// The bar chart under a profile's statistics, from `src/lib/activity-chart.ts`.
/// Picks days, weeks or months by how long the history is. Local time.
public struct ActivityChart: Sendable {
    public enum Granularity: String, Sendable { case day, week, month }

    public struct Bucket: Hashable, Sendable, Identifiable {
        public let key: String
        public let endKey: String
        public var count: Int
        public var id: String { key }
    }

    public let granularity: Granularity
    public let buckets: [Bucket]
    public let total: Int
    public let max: Int

    static let minWindowDays = 30
    static let dayViewMaxSpanDays = 35
    static let weekViewMaxSpanDays = 182
    static let minWeekBuckets = 10
    static let maxMonthBuckets = 24

    public init(dates: [Date], today: Date, calendar: Calendar = .current) {
        var calendar = calendar
        calendar.firstWeekday = 1

        func startOfDay(_ d: Date) -> Date { calendar.startOfDay(for: d) }
        func addDays(_ d: Date, _ n: Int) -> Date {
            let c = calendar.dateComponents([.year, .month, .day], from: d)
            return calendar.date(from: DateComponents(year: c.year, month: c.month, day: (c.day ?? 1) + n)) ?? d
        }
        func startOfWeek(_ d: Date) -> Date { addDays(d, -(calendar.component(.weekday, from: d) - 1)) }
        func startOfMonth(_ d: Date) -> Date {
            let c = calendar.dateComponents([.year, .month], from: d)
            return calendar.date(from: DateComponents(year: c.year, month: c.month, day: 1)) ?? d
        }
        func addMonths(_ d: Date, _ n: Int) -> Date {
            let c = calendar.dateComponents([.year, .month], from: d)
            return calendar.date(from: DateComponents(year: c.year, month: (c.month ?? 1) + n, day: 1)) ?? d
        }
        func daysBetween(_ from: Date, _ to: Date) -> Int {
            Int(jsRound((to.timeIntervalSince1970 - from.timeIntervalSince1970) / 86_400))
        }
        func monthKey(_ d: Date) -> String {
            let c = calendar.dateComponents([.year, .month], from: d)
            return String(format: "%04d-%02d", c.year ?? 0, c.month ?? 0)
        }
        func dayKey(_ d: Date) -> String {
            let c = calendar.dateComponents([.year, .month, .day], from: d)
            return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
        }

        let lastDay = startOfDay(today)
        let firstDay = dates.min() ?? today
        let spanDays = Swift.max(1, daysBetween(startOfDay(firstDay), lastDay) + 1)

        let granularity: Granularity
        var starts: [Date] = []
        let lastDayOf: (Date) -> Date
        if spanDays <= Self.dayViewMaxSpanDays {
            granularity = .day
            let count = Swift.max(Self.minWindowDays, spanDays)
            starts = (0..<count).map { addDays(lastDay, $0 - count + 1) }
            lastDayOf = { $0 }
        } else if spanDays <= Self.weekViewMaxSpanDays {
            granularity = .week
            let lastWeek = startOfWeek(lastDay)
            let firstWeek = startOfWeek(startOfDay(firstDay))
            let count = Swift.max(Self.minWeekBuckets, Int(jsRound(Double(daysBetween(firstWeek, lastWeek)) / 7)) + 1)
            starts = (0..<count).map { addDays(lastWeek, ($0 - count + 1) * 7) }
            lastDayOf = { addDays($0, 6) }
        } else {
            granularity = .month
            let lastMonth = startOfMonth(lastDay)
            let firstMonth = startOfMonth(startOfDay(firstDay))
            let ly = calendar.component(.year, from: lastMonth), fy = calendar.component(.year, from: firstMonth)
            let lm = calendar.component(.month, from: lastMonth), fm = calendar.component(.month, from: firstMonth)
            let count = Swift.min(Self.maxMonthBuckets, (ly - fy) * 12 + (lm - fm) + 1)
            starts = (0..<count).map { addMonths(lastMonth, $0 - count + 1) }
            lastDayOf = { addDays(addMonths($0, 1), -1) }
        }

        var buckets = starts.map { start -> Bucket in
            let end = lastDayOf(start)
            return Bucket(
                key: granularity == .month ? monthKey(start) : dayKey(start),
                endKey: dayKey(end > lastDay ? lastDay : end),
                count: 0
            )
        }
        var index: [String: Int] = [:]
        for (i, bucket) in buckets.enumerated() { index[bucket.key] = i }

        var total = 0
        for date in dates {
            let key: String
            switch granularity {
            case .month: key = monthKey(date)
            case .week: key = dayKey(startOfWeek(startOfDay(date)))
            case .day: key = dayKey(date)
            }
            guard let i = index[key] else { continue }
            buckets[i].count += 1
            total += 1
        }

        self.granularity = granularity
        self.buckets = buckets
        self.total = total
        self.max = buckets.reduce(0) { Swift.max($0, $1.count) }
    }
}

// MARK: - Daily rhythm (viewer's local time)

/// Flushes by hour of the day, from `src/lib/day-rhythm.ts`.
public struct DayRhythm: Sendable {
    public static let buckets = 24

    public let hours: [Int]
    public let max: Int
    public let total: Int
    /// The busiest hour, earliest wins a tie; nil when there is nothing.
    public let peakHour: Int?

    public init(dates: [Date], calendar: Calendar = .current) {
        var hours = Array(repeating: 0, count: Self.buckets)
        for date in dates {
            hours[calendar.component(.hour, from: date)] += 1
        }
        let total = hours.reduce(0, +)
        self.hours = hours
        self.total = total
        guard total > 0 else {
            self.max = 0
            self.peakHour = nil
            return
        }
        var best = 0
        var peak = 0
        for hour in 0..<Self.buckets where hours[hour] > best {
            best = hours[hour]
            peak = hour
        }
        self.max = best
        self.peakHour = peak
    }

    /// "12am", "9pm".
    public static func hourLabel(_ hour: Int) -> String {
        let clamped = ((hour % 24) + 24) % 24
        let period = clamped < 12 ? "am" : "pm"
        let twelve = clamped % 12 == 0 ? 12 : clamped % 12
        return "\(twelve)\(period)"
    }

    /// "9 pm", for screen readers.
    public static func spokenHour(_ hour: Int) -> String {
        let label = hourLabel(hour)
        return String(label.dropLast(2)) + " " + String(label.suffix(2))
    }

    public static func countPhrase(_ n: Int) -> String {
        n == 1 ? "1 flush" : "\(NumberFormat.grouped(n)) flushes"
    }

    /// The hour to draw darker, only when there is a real peak.
    public var highlight: Int? { max > 1 ? peakHour : nil }

    public var accessibilityDescription: String {
        guard let peak = peakHour else { return "Flushes by hour of the day. None to plot yet." }
        guard let h = highlight else {
            return "Flushes by hour of the day, in your time zone. \(Self.countPhrase(total)), no more than one in any hour."
        }
        _ = peak
        return "Flushes by hour of the day, in your time zone. Busiest at \(Self.spokenHour(h)), with \(Self.countPhrase(hours[h]))."
    }
}

// MARK: - Roll Up (viewer's local time)

/// The "Flushes Roll Up" card set on a profile: one calendar year, local time.
public struct RollUp: Hashable, Sendable {
    public let year: Int
    public let totalFlushes: Int
    public let daysActive: Int
    public let topEmoji: String
    public let mostFlushesInDay: Int
    public let activeStreak: Int
    public let mostActiveMonth: String
    public let avgStatusLength: Int
    public let mostFrequentTime: String

    /// "9 pm", the roll-up's own formatter (with a space, unlike the dial's).
    public static func formatHour(_ hour: Int) -> String {
        let period = hour >= 12 ? "pm" : "am"
        let display = hour == 0 ? 12 : hour > 12 ? hour - 12 : hour
        return "\(display) \(period)"
    }

    /// Built from the crawled entries; nil when none has a usable date.
    public init?(entries: [FlushEntry], calendar: Calendar = .current, locale: Locale = .current) {
        let dated: [(FlushEntry, Date)] = entries.compactMap { entry in
            ISODate.parse(entry.createdAt).map { (entry, $0) }
        }
        guard let year = dated.map({ calendar.component(.year, from: $0.1) }).max() else { return nil }
        let inYear = dated.filter { calendar.component(.year, from: $0.1) == year }

        var activeDays = Set<String>()
        var hourCounts: [(Int, Int)] = []
        var monthCounts: [(String, Int)] = []
        var dayCounts: [String: Int] = [:]
        var emojiCounts: [(String, Int)] = []
        var totalLength = 0
        var withText = 0

        func bump<K: Equatable>(_ list: inout [(K, Int)], _ key: K) {
            if let i = list.firstIndex(where: { $0.0 == key }) { list[i].1 += 1 } else { list.append((key, 1)) }
        }

        for (entry, date) in inYear {
            let c = calendar.dateComponents([.year, .month, .day, .hour], from: date)
            let day = String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
            let month = String(format: "%04d-%02d", c.year ?? 0, c.month ?? 0)
            activeDays.insert(day)
            bump(&hourCounts, c.hour ?? 0)
            bump(&monthCounts, month)
            dayCounts[day, default: 0] += 1
            let trimmed = entry.emoji.trimmingCharacters(in: .whitespacesAndNewlines)
            let glyph = trimmed.isEmpty ? "🚽" : trimmed
            bump(&emojiCounts, FlushEmoji.isAllowed(glyph) ? glyph : "🚽")
            if !entry.text.isEmpty {
                totalLength += entry.text.utf16.count
                withText += 1
            }
        }

        func top<K>(_ list: [(K, Int)], _ fallback: K) -> K {
            var best = fallback
            var bestCount = 0
            for (key, count) in list where count > bestCount {
                best = key
                bestCount = count
            }
            return best
        }

        let sorted = activeDays.sorted()
        var streak = 1
        var maxStreak = 1
        for i in sorted.indices.dropFirst() {
            if let prev = ISODate.parse(sorted[i - 1]), let curr = ISODate.parse(sorted[i]) {
                let diff = Int((abs(curr.timeIntervalSince(prev)) / 86_400).rounded(.up))
                if diff == 1 {
                    streak += 1
                    maxStreak = max(maxStreak, streak)
                } else {
                    streak = 1
                }
            }
        }

        let topMonthKey = top(monthCounts, "")
        self.year = year
        totalFlushes = inYear.count
        daysActive = activeDays.count
        topEmoji = top(emojiCounts, "🚽")
        mostFlushesInDay = dayCounts.values.max() ?? 0
        activeStreak = maxStreak
        mostActiveMonth = topMonthKey.isEmpty ? "N/A" : RollUp.formatMonthKey(topMonthKey, withYear: false, locale: locale)
        avgStatusLength = withText > 0 ? Int(jsRound(Double(totalLength) / Double(withText))) : 0
        mostFrequentTime = RollUp.formatHour(top(hourCounts, 0))
    }

    /// "Mar" or "Mar 2026" in the given locale.
    public static func formatMonthKey(_ key: String, withYear: Bool, locale: Locale = .current) -> String {
        let parts = key.split(separator: "-")
        guard parts.count >= 2, let y = Int(parts[0]), let m = Int(parts[1]) else { return key }
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        guard let date = calendar.date(from: DateComponents(year: y, month: m, day: 1)) else { return key }
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.calendar = calendar
        formatter.setLocalizedDateFormatFromTemplate(withYear ? "MMMyyyy" : "MMM")
        return formatter.string(from: date)
    }

    /// "Aug 4, 2026" in the given locale.
    public static func formatDayKey(_ key: String, locale: Locale = .current) -> String {
        let parts = key.split(separator: "-")
        guard parts.count == 3, let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]) else { return key }
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        guard let date = calendar.date(from: DateComponents(year: y, month: m, day: d)) else { return key }
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.calendar = calendar
        formatter.setLocalizedDateFormatFromTemplate("MMMdyyyy")
        return formatter.string(from: date)
    }

    /// The Bluesky compose text "Share My Roll Up" opens.
    public var shareText: String {
        "My @flushes.app Roll Up \(year):\n\n\(totalFlushes) total flushes\n\(daysActive) days active\nTop emoji: \(topEmoji)\nMost in one day: \(mostFlushesInDay)\nLongest streak: \(activeStreak) days\nMost active month: \(mostActiveMonth)\nAvg. characters: \(avgStatusLength)\nPeak time: \(mostFrequentTime) (local time)\n\nSee your stats at flushes.app! 🚽"
    }
}

/// Bluesky's compose intent, which every share button opens.
public enum ShareIntent {
    public static func blueskyCompose(_ text: String) -> URL {
        var components = URLComponents(string: "https://bsky.app/intent/compose")!
        components.percentEncodedQuery = "text=" + encodeURIComponent(text)
        return components.url!
    }

    /// The text "Share My Stats" composes.
    public static func profileStatsText(totalCount: Int, flushesPerDay: Double, handle: String) -> String {
        let unit = totalCount == 1 ? "flush" : "flushes"
        let pace = flushesPerDay > 0 ? " (averaging \(formatPerDay(flushesPerDay)) per active day)" : ""
        return "I've made \(totalCount) decentralized \(unit)\(pace) on @flushes.app. Flush with me here: https://flushes.app/profile/\(handle)"
    }

    /// `parseFloat(x.toFixed(1))` printed back: "2.5", "3".
    public static func formatPerDay(_ value: Double) -> String {
        let rounded = (value * 10).rounded() / 10
        if rounded == rounded.rounded() { return String(Int(rounded)) }
        return String(format: "%.1f", rounded)
    }
}

/// `encodeURIComponent`.
public func encodeURIComponent(_ string: String) -> String {
    var allowed = CharacterSet.alphanumerics.intersection(CharacterSet(charactersIn: Unicode.Scalar(0)...Unicode.Scalar(127)))
    allowed.insert(charactersIn: "-_.!~*'()")
    return string.addingPercentEncoding(withAllowedCharacters: allowed) ?? string
}
