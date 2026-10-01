import Foundation

/// Timestamps as the website reads and writes them.
///
/// Records carry ISO 8601 strings that the author's own client chose, so the
/// app has to accept every shape `Date.parse` accepts in practice: with or
/// without fractional seconds (and with any number of digits in them), with
/// `Z` or a numeric offset, and the bare `YYYY-MM-DD` the stats routes use for
/// days. Foundation's `ISO8601DateFormatter` needs a separate configuration
/// per shape and rejects more than three fractional digits, so this is a small
/// parser instead.
public enum ISODate {
    /// Milliseconds since the epoch, the way `Date.parse` answers, or nil for
    /// anything it would call `NaN`.
    public static func parseMillis(_ string: String?) -> Double? {
        guard let date = parse(string) else { return nil }
        return (date.timeIntervalSince1970 * 1000).rounded(.down)
    }

    public static func parse(_ string: String?) -> Date? {
        guard let string, !string.isEmpty else { return nil }
        var scanner = Cursor(Array(string.utf8))

        guard let year = scanner.digits(exactly: 4) else { return nil }
        var month = 1, day = 1
        if scanner.consume(UInt8(ascii: "-")) {
            guard let m = scanner.digits(exactly: 2) else { return nil }
            month = m
            if scanner.consume(UInt8(ascii: "-")) {
                guard let d = scanner.digits(exactly: 2) else { return nil }
                day = d
            }
        }

        var hour = 0, minute = 0, second = 0
        var fraction = 0.0
        var offsetSeconds: Int? = nil
        var hasTime = false

        if scanner.consume(UInt8(ascii: "T")) || scanner.consume(UInt8(ascii: "t")) || scanner.consume(UInt8(ascii: " ")) {
            hasTime = true
            guard let h = scanner.digits(exactly: 2), scanner.consume(UInt8(ascii: ":")),
                  let mi = scanner.digits(exactly: 2)
            else { return nil }
            hour = h
            minute = mi
            if scanner.consume(UInt8(ascii: ":")) {
                guard let s = scanner.digits(exactly: 2) else { return nil }
                second = s
                if scanner.consume(UInt8(ascii: ".")) || scanner.consume(UInt8(ascii: ",")) {
                    guard let digits = scanner.digitString(), !digits.isEmpty else { return nil }
                    fraction = Double("0." + digits) ?? 0
                }
            }
            if scanner.consume(UInt8(ascii: "Z")) || scanner.consume(UInt8(ascii: "z")) {
                offsetSeconds = 0
            } else if let sign = scanner.peek(), sign == UInt8(ascii: "+") || sign == UInt8(ascii: "-") {
                scanner.advance()
                guard let oh = scanner.digits(exactly: 2) else { return nil }
                _ = scanner.consume(UInt8(ascii: ":"))
                let om = scanner.digits(exactly: 2) ?? 0
                let total = oh * 3600 + om * 60
                offsetSeconds = sign == UInt8(ascii: "-") ? -total : total
            }
        }

        guard scanner.isAtEnd else { return nil }
        guard (1...12).contains(month), (1...31).contains(day), hour <= 24, minute <= 59, second <= 59 else {
            return nil
        }
        if hour == 24, minute != 0 || second != 0 || fraction != 0 { return nil }

        // A date with no time is UTC; a date-time with no offset is local
        // time. That asymmetry is ECMAScript's, and matching it is the point.
        let zone: TimeZone
        if let offsetSeconds {
            guard let fixed = TimeZone(secondsFromGMT: offsetSeconds) else { return nil }
            zone = fixed
        } else if hasTime {
            zone = .current
        } else {
            zone = TimeZone(identifier: "UTC")!
        }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        var components = DateComponents()
        components.year = year
        components.month = month
        components.day = day
        components.hour = hour == 24 ? 0 : hour
        components.minute = minute
        components.second = second
        guard var date = calendar.date(from: components) else { return nil }
        // Reject day overflow (Feb 30) rather than rolling it into March.
        let check = calendar.dateComponents([.year, .month, .day], from: date)
        guard check.year == year, check.month == month, check.day == day else { return nil }
        if hour == 24 { date = date.addingTimeInterval(86_400) }
        return date.addingTimeInterval(fraction)
    }

    /// `Date.prototype.toISOString()`: UTC, millisecond precision, `Z`.
    public static func string(from date: Date) -> String {
        let millis = (date.timeIntervalSince1970 * 1000).rounded(.down)
        let whole = Date(timeIntervalSince1970: (millis / 1000).rounded(.down))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: whole)
        let ms = Int(millis - (millis / 1000).rounded(.down) * 1000)
        return String(
            format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
            c.year ?? 1970, c.month ?? 1, c.day ?? 1, c.hour ?? 0, c.minute ?? 0, c.second ?? 0, ms
        )
    }

    /// The current moment, as `new Date().toISOString()`.
    public static func now() -> String { string(from: Date()) }

    /// `YYYY-MM-DD` of a date in UTC.
    public static func utcDayString(_ date: Date) -> String {
        String(string(from: date).prefix(10))
    }

    private struct Cursor {
        let bytes: [UInt8]
        var index = 0

        init(_ bytes: [UInt8]) { self.bytes = bytes }

        var isAtEnd: Bool { index >= bytes.count }

        func peek() -> UInt8? { isAtEnd ? nil : bytes[index] }

        mutating func advance() { index += 1 }

        mutating func consume(_ byte: UInt8) -> Bool {
            guard peek() == byte else { return false }
            index += 1
            return true
        }

        mutating func digits(exactly count: Int) -> Int? {
            guard index + count <= bytes.count else { return nil }
            var value = 0
            for offset in 0..<count {
                let byte = bytes[index + offset]
                guard byte >= 48, byte <= 57 else { return nil }
                value = value * 10 + Int(byte - 48)
            }
            index += count
            return value
        }

        mutating func digitString() -> String? {
            let start = index
            while let byte = peek(), byte >= 48, byte <= 57 { index += 1 }
            return String(decoding: bytes[start..<index], as: UTF8.self)
        }
    }
}
