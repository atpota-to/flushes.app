// Content moderation for flush text and replies, ported from
// `src/lib/content-filter.ts`.
//
// The matching is a port of obscenity (see Obscenity.swift and the generated
// ObscenityEnglishData.swift); the policy is the website's, unchanged:
//
//   hate / spam  -> hide   the record is not shown at all
//   profanity    -> mask   the record is shown with the word asterisked
//
// and it is asymmetric between writing and reading. The compose box refuses
// anything that is not `allow`, because a person there can rewrite the
// sentence. A record that is already public only loses its place in the feed
// for the hide tier.
//
// Third-party notices: obscenity is MIT licensed (Copyright (c) 2021 Joseph
// Liu). Its English word list derives from the cuss project (MIT, Copyright (c)
// 2016 Titus Wormer) and its confusables table from the confusables project
// (MIT, Copyright (c) 2019 https://github.com/gc/).

import Foundation

public enum ContentSeverity: String, Sendable {
    case hate, spam, profanity
}

public enum ContentAction: String, Sendable, Comparable {
    case allow, mask, hide

    var rank: Int {
        switch self {
        case .allow: return 0
        case .mask: return 1
        case .hide: return 2
        }
    }

    public static func < (lhs: ContentAction, rhs: ContentAction) -> Bool { lhs.rank < rhs.rank }
}

public struct ContentMatch: Equatable, Sendable {
    /// The canonical term, not the text that matched it.
    public let term: String
    public let severity: ContentSeverity
    /// UTF-16 offset of the first unit of the match in the original string.
    public let startIndex: Int
    /// UTF-16 offset of the last unit of the match, inclusive.
    public let endIndex: Int
    /// Code points in the transformed match; the number of asterisks it becomes.
    public let matchLength: Int
}

public struct ContentVerdict: Sendable {
    public let action: ContentAction
    public let matches: [ContentMatch]
}

public enum ContentFilter {
    /// Terms from the English dataset treated as hate speech rather than
    /// profanity: hidden, not masked.
    static let hateTerms: Set<String> = [
        "abeed", "abo", "africoon", "arabush", "boonga", "chingchong", "chink", "dyke", "fag", "kike",
        "negro", "nigger", "retard", "spastic", "tranny",
    ]

    /// Terms the English dataset flags that this product exists to talk about.
    static let permittedTerms: Set<String> = ["shit", "piss", "turd", "anus"]

    /// Whitelist additions on top of the dataset's own, each a confirmed false
    /// positive.
    static let extraWhitelist: [String] = [
        "cockpit", "cockroach", "cockatoo", "cockerel", "cockle", "peacock", "shuttlecock", "hancock",
        "babcock", "dickinson", "dickie", "shiitake", "pissarro", "cumin", "penistone", "kaffir lime",
    ]

    struct ExtraTerm {
        let term: String
        let severity: ContentSeverity
        let patterns: [String]
    }

    /// Terms the dataset lacks or carries at the wrong severity. Doubled letters
    /// are written singly unless the letter is one of `beglos`, because the
    /// duplicate-collapsing transformer only preserves those six.
    static let extraTerms: [ExtraTerm] = [
        ExtraTerm(term: "coon", severity: .hate, patterns: ["|coon|", "|coons|", "|coonery|"]),
        ExtraTerm(term: "gook", severity: .hate, patterns: ["|gook|", "|gooks|"]),
        ExtraTerm(term: "spic", severity: .hate, patterns: ["|spic|", "|spics|"]),
        ExtraTerm(term: "beaner", severity: .hate, patterns: ["|beaner|", "|beaners|"]),
        ExtraTerm(term: "wetback", severity: .hate, patterns: ["|wetback|", "|wetbacks|"]),
        ExtraTerm(term: "raghead", severity: .hate, patterns: ["|raghead|", "|ragheads|"]),
        ExtraTerm(term: "towelhead", severity: .hate, patterns: ["|towelhead|", "|towelheads|"]),
        ExtraTerm(term: "paki", severity: .hate, patterns: ["|paki|", "|pakis|"]),
        ExtraTerm(term: "jap", severity: .hate, patterns: ["|jap|", "|japs|"]),
        ExtraTerm(term: "chinaman", severity: .hate, patterns: ["|chinaman|", "|chinamen|"]),
        ExtraTerm(term: "darkie", severity: .hate, patterns: ["|darkie|", "|darky|", "|darkies|"]),
        ExtraTerm(term: "jigaboo", severity: .hate, patterns: ["|jigaboo|", "|jigaboos|"]),
        ExtraTerm(term: "zipperhead", severity: .hate, patterns: ["|ziperhead|", "|ziperheads|"]),
        ExtraTerm(term: "kaffir", severity: .hate, patterns: ["|kafir|", "|kafirs|"]),
        ExtraTerm(term: "wog", severity: .hate, patterns: ["|wog|", "|wogs|"]),
        ExtraTerm(term: "heeb", severity: .hate, patterns: ["|heeb|", "|heebs|"]),
        ExtraTerm(term: "mongoloid", severity: .hate, patterns: ["|mongoloid|", "|mongoloids|"]),
        ExtraTerm(term: "shemale", severity: .hate, patterns: ["|shemale|", "|shemales|"]),
        ExtraTerm(term: "ladyboy", severity: .hate, patterns: ["|ladyboy|", "|ladyboys|"]),
        ExtraTerm(term: "trannie", severity: .hate, patterns: ["|tranie|", "|tranies|"]),
        ExtraTerm(term: "damn", severity: .profanity, patterns: ["|damn|", "|damned|", "|damnit|", "|godamn|"]),
        ExtraTerm(term: "bollocks", severity: .profanity, patterns: ["|bolocks|", "|bolox|"]),
        ExtraTerm(term: "bugger", severity: .profanity, patterns: ["|buger|", "|bugering|"]),
    ]

    /// Spam, as JavaScript regexes with the `i` flag. Kept as regexes, not
    /// patterns, because the signal is the punctuation obscenity strips.
    static let spamSources: [String] = [
        #"\bdiscord\s*\.\s*gg\b"#,
        #"\btelegram\s*\.\s*me\b"#,
        #"\bt\s*\.\s*me\s*\/"#,
        #"\b(?:bit\s*\.\s*ly|tinyurl\s*\.\s*com)\b"#,
        #"\bviagra\b"#,
        #"\bcialis\b"#,
        #"\b(?:make|earn)\s+(?:some\s+)?(?:easy|fast|quick|real)?\s*(?:money|cash)\s+(?:fast|quick|now|online|today)\b"#,
        #"\bget\s+rich\s+(?:quick|fast)\b"#,
        #"\bpyramid\s+scheme\b"#,
        #"\bponzi\b"#,
        #"\bfree\s+(?:bitcoin|crypto|ethereum|nft)s?\b"#,
        #"\b(?:bitcoin|crypto|ethereum|nft)\s+giveaway\b"#,
        #"\bclick\s+(?:here|this|the\s+link)\b"#,
        #"\bpenis\s+enlarge"#,
    ]

    /// The spam regexes translated so ICU reads them the way JavaScript does:
    /// `\b` as an ASCII word boundary and `\s` as ECMAScript's whitespace set.
    /// Case-insensitivity is done by ASCII-lowercasing the input, which is what
    /// the `i` flag does to an all-ASCII pattern without the `u` flag.
    static let spamPatterns: [NSRegularExpression] = spamSources.map { source in
        let word = "[A-Za-z0-9_]"
        let boundary = "(?:(?<=\(word))(?!\(word))|(?<!\(word))(?=\(word)))"
        let space = "[\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]"
        let translated = source
            .replacingOccurrences(of: #"\b"#, with: boundary)
            .replacingOccurrences(of: #"\s"#, with: space)
            .replacingOccurrences(of: #"\/"#, with: "/")
        return try! NSRegularExpression(pattern: translated, options: [])
    }

    static func asciiLowercased(_ text: String) -> String {
        var units = Array(text.utf16)
        for index in units.indices where units[index] >= 0x41 && units[index] <= 0x5A {
            units[index] |= 0x20
        }
        return String(decoding: units, as: UTF16.self)
    }

    static func isSpam(_ text: String) -> Bool {
        let lowered = asciiLowercased(text)
        let range = NSRange(location: 0, length: (lowered as NSString).length)
        return spamPatterns.contains { $0.firstMatch(in: lowered, options: [], range: range) != nil }
    }

    // MARK: Matchers

    static let blacklistTransformers: [ObscenityTransformer] = [
        .remap(pairs(ObscenityEnglishData.confusablePairs)),
        .remap(pairs(ObscenityEnglishData.leetspeakPairs)),
        .toAsciiLowerCase,
        .collapseDuplicates(
            defaultThreshold: 1,
            customThresholds: [
                UInt32(UInt8(ascii: "b")): 2, UInt32(UInt8(ascii: "e")): 2, UInt32(UInt8(ascii: "o")): 2,
                UInt32(UInt8(ascii: "l")): 2, UInt32(UInt8(ascii: "s")): 2, UInt32(UInt8(ascii: "g")): 2,
            ]
        ),
    ]

    static let whitelistTransformers: [ObscenityTransformer] = [
        .toAsciiLowerCase,
        .collapseDuplicates(
            defaultThreshold: ObscenityTransformer.infinity,
            customThresholds: [UInt32(UInt8(ascii: " ")): 1]
        ),
    ]

    static func pairs(_ flat: [UInt32]) -> [UInt32: UInt32] {
        var map: [UInt32: UInt32] = [:]
        var index = 0
        while index + 1 < flat.count {
            map[flat[index]] = flat[index + 1]
            index += 2
        }
        return map
    }

    struct TermInfo {
        let term: String
        let severity: ContentSeverity?
    }

    /// The English dataset's matcher, and for every term id the phrase it
    /// belongs to.
    static let english: (matcher: ObscenityMatcher, info: [TermInfo]) = {
        var terms: [ObscenityMatcher.Term] = []
        var info: [TermInfo] = []
        var whitelist: [String] = []
        for phrase in ObscenityEnglishData.phrases {
            for raw in phrase.patterns {
                // The patterns are generated from obscenity's own parsed nodes.
                let pattern = try! ObscenityPattern(parsing: raw)
                terms.append(.init(id: terms.count, pattern: pattern))
                info.append(TermInfo(term: phrase.originalWord, severity: nil))
            }
            whitelist.append(contentsOf: phrase.whitelistedTerms)
        }
        let matcher = ObscenityMatcher(
            blacklistedTerms: terms,
            whitelistedTerms: whitelist + extraWhitelist,
            blacklistTransformers: blacklistTransformers,
            whitelistTransformers: whitelistTransformers
        )
        return (matcher, info)
    }()

    static let extra: (matcher: ObscenityMatcher, info: [TermInfo]) = {
        var terms: [ObscenityMatcher.Term] = []
        var info: [TermInfo] = []
        for extraTerm in extraTerms {
            for raw in extraTerm.patterns {
                terms.append(.init(id: terms.count, pattern: try! ObscenityPattern(parsing: raw)))
                info.append(TermInfo(term: extraTerm.term, severity: extraTerm.severity))
            }
        }
        let matcher = ObscenityMatcher(
            blacklistedTerms: terms,
            whitelistedTerms: [],
            blacklistTransformers: blacklistTransformers,
            whitelistTransformers: whitelistTransformers
        )
        return (matcher, info)
    }()

    static func collectMatches(_ text: String) -> [ContentMatch] {
        var matches: [ContentMatch] = []
        for payload in english.matcher.allMatches(text) {
            let info = english.info[payload.termId]
            if permittedTerms.contains(info.term) { continue }
            matches.append(
                ContentMatch(
                    term: info.term,
                    severity: hateTerms.contains(info.term) ? .hate : .profanity,
                    startIndex: payload.startIndex,
                    endIndex: payload.endIndex,
                    matchLength: payload.matchLength
                )
            )
        }
        for payload in extra.matcher.allMatches(text) {
            let info = extra.info[payload.termId]
            matches.append(
                ContentMatch(
                    term: info.term,
                    severity: info.severity ?? .profanity,
                    startIndex: payload.startIndex,
                    endIndex: payload.endIndex,
                    matchLength: payload.matchLength
                )
            )
        }
        // Stable, as Array.prototype.sort is.
        return matches.enumerated().sorted { a, b in
            if a.element.startIndex != b.element.startIndex { return a.element.startIndex < b.element.startIndex }
            if a.element.endIndex != b.element.endIndex { return a.element.endIndex < b.element.endIndex }
            return a.offset < b.offset
        }.map(\.element)
    }

    static func action(for severity: ContentSeverity) -> ContentAction {
        switch severity {
        case .hate, .spam: return .hide
        case .profanity: return .mask
        }
    }

    // MARK: De-obfuscation

    static func isLetter(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: return true
        default: return false
        }
    }

    static func isLetterOrNumber(_ scalar: Unicode.Scalar) -> Bool {
        if isLetter(scalar) { return true }
        switch scalar.properties.generalCategory {
        case .decimalNumber, .letterNumber, .otherNumber: return true
        default: return false
        }
    }

    static func isZeroWidth(_ scalar: Unicode.Scalar) -> Bool {
        (0x200B...0x200F).contains(scalar.value) || scalar.value == 0x2060 || scalar.value == 0xFEFF
    }

    /// Collapse a word spelled one letter at a time — `f a g`, `n.i.g.g.e.r` —
    /// which the transformer pipeline cannot see because each letter is still
    /// its own word to the boundary assertions. Only runs of three or more
    /// isolated single letters, each separated by one to three non-alphanumeric
    /// characters, are joined. Feeds the hide decision only; its offsets do not
    /// map back to the original string.
    static func deobfuscate(_ text: String) -> String {
        let scalars = Array(text.unicodeScalars.filter { !isZeroWidth($0) })
        let count = scalars.count

        func isolatedLetter(_ i: Int) -> Bool {
            guard isLetter(scalars[i]) else { return false }
            if i > 0, isLetterOrNumber(scalars[i - 1]) { return false }
            if i + 1 < count, isLetterOrNumber(scalars[i + 1]) { return false }
            return true
        }

        var output = String.UnicodeScalarView()
        var i = 0
        while i < count {
            guard isolatedLetter(i) else {
                output.append(scalars[i])
                i += 1
                continue
            }
            // Extend a chain of isolated letters joined by short separators.
            var letters = [i]
            var cursor = i
            while true {
                var gap = cursor + 1
                while gap < count, gap - cursor - 1 < 3, !isLetterOrNumber(scalars[gap]) { gap += 1 }
                let separators = gap - cursor - 1
                guard separators >= 1, gap < count, isolatedLetter(gap) else { break }
                letters.append(gap)
                cursor = gap
            }
            if letters.count >= 3 {
                for index in letters { output.append(scalars[index]) }
                i = cursor + 1
            } else {
                output.append(scalars[i])
                i += 1
            }
        }
        return String(output)
    }

    static func hitsHideTier(_ text: String) -> Bool {
        if isSpam(text) { return true }
        return collectMatches(text).contains { action(for: $0.severity) == .hide }
    }

    // MARK: Verdict cache

    private static let cacheLock = NSLock()
    nonisolated(unsafe) private static var cache: [String: ContentVerdict] = [:]
    nonisolated(unsafe) private static var cacheOrder: [String] = []
    private static let cacheLimit = 512

    // MARK: Public API

    /// The one place text is judged.
    public static func evaluate(_ text: String) -> ContentVerdict {
        if text.isEmpty { return ContentVerdict(action: .allow, matches: []) }

        cacheLock.lock()
        if let cached = cache[text] {
            cacheLock.unlock()
            return cached
        }
        cacheLock.unlock()

        let matches = collectMatches(text)
        var action = ContentAction.allow
        for match in matches where self.action(for: match.severity) > action {
            action = self.action(for: match.severity)
        }
        if action != .hide, isSpam(text) { action = .hide }
        if action != .hide {
            let collapsed = deobfuscate(text)
            if collapsed != text || !collapsed.unicodeScalars.elementsEqual(text.unicodeScalars),
               hitsHideTier(collapsed)
            {
                action = .hide
            }
        }

        let verdict = ContentVerdict(action: action, matches: matches)
        cacheLock.lock()
        if cache[text] == nil {
            if cacheOrder.count >= cacheLimit {
                let oldest = cacheOrder.removeFirst()
                cache.removeValue(forKey: oldest)
            }
            cacheOrder.append(text)
        }
        cache[text] = verdict
        cacheLock.unlock()
        return verdict
    }

    /// The read-path gate: hate speech and spam only.
    public static func containsBannedWords(_ text: String) -> Bool {
        evaluate(text).action == .hide
    }

    /// The write-path gate: anything at all.
    public static func violatesPostingRules(_ text: String) -> Bool {
        evaluate(text).action != .allow
    }

    /// What to tell somebody whose flush the write path just refused, or nil.
    public static func postingRejection(_ text: String) -> String? {
        switch evaluate(text).action {
        case .allow: return nil
        case .hide: return "Flushes will not post that. Slurs and spam links are the two things it turns away."
        case .mask: return "That is a bit strong for a public restroom. Try it again with milder language."
        }
    }

    /// Asterisk out every match, preserving surrounding text.
    public static func sanitize(_ text: String) -> String {
        if text.isEmpty { return text }
        let verdict = evaluate(text)
        if verdict.matches.isEmpty { return text }
        return ObscenityCensor.apply(
            text,
            verdict.matches.map {
                ObscenityMatch(termId: 0, startIndex: $0.startIndex, endIndex: $0.endIndex, matchLength: $0.matchLength)
            }
        )
    }

    /// Gate and censor in one call: nil for a record that must not render.
    public static func moderate(_ text: String) -> String? {
        let verdict = evaluate(text)
        switch verdict.action {
        case .hide: return nil
        case .allow: return text
        case .mask: return sanitize(text)
        }
    }

    public static func containsExplicitSlurs(_ text: String) -> Bool {
        evaluate(text).matches.contains { $0.severity == .hate }
    }
}
