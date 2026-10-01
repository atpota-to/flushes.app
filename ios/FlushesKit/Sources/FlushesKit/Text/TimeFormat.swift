import Foundation

/// Every date the app prints, mirrored from `src/lib/time-utils.ts`.
public enum TimeFormat {
    static let minute: Double = 60
    static let hour: Double = 60 * minute
    static let day: Double = 24 * hour
    static let week: Double = 7 * day
    static let relativeLimitWeeks: Double = 5

    private static let absolute: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        // `y`, not `yyyy`: Intl prints the year 1 as "1", not "0001".
        formatter.dateFormat = "MMMM d, y"
        return formatter
    }()

    private static let lock = NSLock()

    /// "April 21, 2026" in UTC, or nil for a timestamp that will not parse.
    /// UTC so a permalink reads the same date everywhere.
    public static func flushDate(_ string: String?) -> String? {
        guard let date = ISODate.parse(string) else { return nil }
        lock.lock()
        defer { lock.unlock() }
        return absolute.string(from: date)
    }

    /// The feed's shorthand: "just now", "5m ago", "3h ago", "2d ago",
    /// "4w ago", then a date. A timestamp a few seconds ahead (clock skew) is
    /// "just now"; one genuinely in the future is printed as its date.
    public static func relative(_ string: String?, now: Date = Date()) -> String {
        guard let string, let date = ISODate.parse(string) else { return "" }
        let diff = ((now.timeIntervalSince1970 * 1000 - (date.timeIntervalSince1970 * 1000).rounded(.down)) / 1000)
            .rounded(.down)

        if diff < 0 {
            return diff > -minute ? "just now" : (flushDate(string) ?? "")
        }
        if diff < minute { return "just now" }
        if diff < hour { return "\(Int(diff / minute))m ago" }
        if diff < day { return "\(Int(diff / hour))h ago" }
        if diff < week { return "\(Int(diff / day))d ago" }
        let weeks = (diff / week).rounded(.down)
        if weeks < relativeLimitWeeks { return "\(Int(weeks))w ago" }
        return flushDate(string) ?? ""
    }
}

/// Whole numbers the way `toLocaleString('en-US')` prints them: "1,054".
public enum NumberFormat {
    private static let grouped: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 0
        formatter.usesGroupingSeparator = true
        return formatter
    }()

    private static let lock = NSLock()

    public static func grouped(_ n: Int) -> String {
        lock.lock()
        defer { lock.unlock() }
        return grouped.string(from: NSNumber(value: n)) ?? String(n)
    }

    public static func grouped(_ n: Double) -> String {
        grouped(Int(n.rounded()))
    }
}
