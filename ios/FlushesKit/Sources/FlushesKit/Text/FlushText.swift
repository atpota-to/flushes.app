import Foundation

/// What a surface prints for a flush: whose it is and what it says.
/// Mirrors `src/lib/flush-text.ts`, which exists because every surface used to
/// compute these on its own and the copies drifted.
public enum FlushText {
    /// Longest text a list row prints before it ellipses.
    public static let displayLimit = 60

    /// Enough of a DID to tell two authors apart beside a timestamp.
    static let didVisibleChars = 18

    /// The composer's limit, in UTF-16 units, the same as the website's
    /// `maxLength` on the input. The lexicon allows 59 graphemes and 236 bytes,
    /// and counting units keeps the app from accepting text the site's own
    /// composer would refuse.
    public static let maxFlushLength = 59

    /// The text a flush gets when nobody typed any.
    public static let defaultText = "is flushing"

    private static let handlePattern = try! NSRegularExpression(
        pattern: "^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$",
        options: [.caseInsensitive]
    )

    /// The handle if it is one a profile link can be built from, else nil.
    /// Blank, `.invalid`, a DID, and the old `'unknown'` placeholder all fail.
    public static func linkableHandle(_ handle: String?) -> String? {
        guard let handle else { return nil }
        var trimmed = handle.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("@") { trimmed.removeFirst() }
        guard matches(handlePattern, trimmed) else { return nil }
        if trimmed.lowercased().hasSuffix(".invalid") { return nil }
        return trimmed
    }

    /// A DID cut to fit beside a timestamp.
    public static func shortenDid(_ did: String?) -> String {
        guard let did, !did.isEmpty else { return "unknown author" }
        let units = Array(did.utf16)
        guard units.count > didVisibleChars else { return did }
        return String(decoding: units[0..<didVisibleChars], as: UTF16.self) + "…"
    }

    /// `@handle` when there is one, else the shortened DID with no `@`, because
    /// a DID is not a handle and should not invite being typed where one goes.
    public static func authorName(handle: String?, did: String?) -> String {
        if let linkable = linkableHandle(handle) { return "@\(linkable)" }
        return shortenDid(did)
    }

    /// The whole of what a flush says. Drops the leading "is " for handles that
    /// already end in `.is`, so "@dame.is is flushing" does not stutter.
    /// Sanitises again on the way out; it is idempotent.
    public static func body(_ text: String?, handle: String?) -> String {
        let endsWithIs = linkableHandle(handle)?.lowercased().hasSuffix(".is") ?? false
        guard let text, !text.isEmpty else { return endsWithIs ? "flushing" : "is flushing" }
        let clean = ContentFilter.sanitize(text)
        if endsWithIs, clean.lowercased().hasPrefix("is ") {
            // UTF-16 units, as `clean.slice(3)` counts them, so a combining mark
            // after the space stays with the text rather than leaving with it.
            return String(decoding: Array(clean.utf16.dropFirst(3)), as: UTF16.self)
        }
        return clean
    }

    /// The same text cut to one line for list rows, counting code points.
    public static func truncate(_ body: String, limit: Int = displayLimit) -> String {
        let scalars = Array(body.unicodeScalars)
        guard scalars.count > limit else { return body }
        var view = String.UnicodeScalarView()
        view.append(contentsOf: scalars[0..<limit])
        return String(view) + "..."
    }

    /// What the composer writes for what was typed. The website's composer
    /// guarantees the "is " prefix and substitutes the default for an empty box
    /// or a bare "is"; see `isCustomFlushText` in `achievements.ts`.
    public static func composedText(_ typed: String) -> String {
        let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed.lowercased() == "is" { return defaultText }
        if trimmed.lowercased().hasPrefix("is ") { return trimmed }
        return "is \(trimmed)"
    }

    static func matches(_ regex: NSRegularExpression, _ string: String) -> Bool {
        let range = NSRange(location: 0, length: (string as NSString).length)
        return regex.firstMatch(in: string, options: [], range: range) != nil
    }
}

/// The caps on a reply, mirrored from `src/lib/reply-limits.ts`.
public enum ReplyLimits {
    /// The lexicon's `maxGraphemes` for `im.flushing.reply.text`.
    public static let maxGraphemes = 240
    /// The lexicon's `maxLength`, which counts UTF-8 bytes.
    public static let maxBytes = 1000

    /// User-perceived characters. Swift's `Character` is an extended grapheme
    /// cluster, the same unit `Intl.Segmenter` counts.
    public static func countGraphemes(_ text: String) -> Int { text.count }
}
