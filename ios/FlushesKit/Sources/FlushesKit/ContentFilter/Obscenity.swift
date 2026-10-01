// A port of the parts of obscenity 0.4.6 (MIT, Joseph Liu,
// https://github.com/jo3-l/obscenity) that the website's content filter uses:
// the pattern language, the RegExpMatcher, the four transformers in the English
// preset, and the TextCensor with the asterisk strategy.
//
// It is a port rather than a reimplementation on NSRegularExpression because
// the two would disagree. obscenity compiles each pattern to a JavaScript
// regular expression without the `u` flag, so `\b` is an ASCII word boundary
// (`[A-Za-z0-9_]`), `.` matches one UTF-16 code unit, and match positions are
// UTF-16 offsets. ICU's `\b` is Unicode-aware and would find boundaries next to
// accented letters that JavaScript does not. Everything below works on UTF-16
// code units so that every position, and every asterisk, lands where the
// website's would. The fixtures in the test target are generated from the
// website's own filter to hold the two together.

import Foundation

struct ObscenityPattern {
    indirect enum Node {
        case literal([UInt16])
        case wildcard
        case optional(Node)
    }

    let requireWordBoundaryAtStart: Bool
    let requireWordBoundaryAtEnd: Bool
    let nodes: [Node]

    enum ParseError: Error {
        case invalid(String)
    }

    /// Parses obscenity's pattern syntax: literals, `?` wildcards, `[x]`
    /// optionals, and `|` word-boundary assertions at either end, with `\`
    /// escaping any of `\ [ ] ? |`.
    init(parsing raw: String) throws {
        let scalars = Array(raw.unicodeScalars)
        var index = 0
        var nodes: [Node] = []
        var atStart = false
        var atEnd = false

        func isSpecial(_ scalar: Unicode.Scalar) -> Bool {
            scalar == "[" || scalar == "]" || scalar == "?" || scalar == "|"
        }

        func parseLiteral() throws -> Node {
            var units: [UInt16] = []
            while index < scalars.count {
                let scalar = scalars[index]
                if isSpecial(scalar) { break }
                index += 1
                if scalar == "\\" {
                    guard index < scalars.count else { throw ParseError.invalid("trailing backslash") }
                    let escaped = scalars[index]
                    guard escaped == "\\" || isSpecial(escaped) else {
                        throw ParseError.invalid("cannot escape \(escaped)")
                    }
                    index += 1
                    units.append(contentsOf: Array(String(escaped).utf16))
                } else {
                    units.append(contentsOf: Array(String(scalar).utf16))
                }
            }
            return .literal(units)
        }

        func parseAtom() throws -> Node {
            let scalar = scalars[index]
            switch scalar {
            case "?":
                index += 1
                return .wildcard
            case "[":
                index += 1
                guard index < scalars.count else { throw ParseError.invalid("unclosed [") }
                guard scalars[index] != "[" else { throw ParseError.invalid("nested optional") }
                guard scalars[index] != "|" else { throw ParseError.invalid("boundary inside optional") }
                let child = try parseAtom()
                guard index < scalars.count, scalars[index] == "]" else { throw ParseError.invalid("unclosed [") }
                index += 1
                return .optional(child)
            case "]":
                throw ParseError.invalid("unexpected ]")
            default:
                return try parseLiteral()
            }
        }

        if index < scalars.count, scalars[index] == "|" {
            atStart = true
            index += 1
        }
        while index < scalars.count {
            if scalars[index] == "|" {
                index += 1
                guard index == scalars.count else {
                    throw ParseError.invalid("boundary assertions are only allowed at the start or end")
                }
                atEnd = true
                break
            }
            nodes.append(try parseAtom())
        }

        if nodes.allSatisfy({ if case .optional = $0 { return true } else { return false } }) {
            throw ParseError.invalid("pattern potentially matches the empty string")
        }

        self.requireWordBoundaryAtStart = atStart
        self.requireWordBoundaryAtEnd = atEnd
        self.nodes = nodes
    }

    /// JavaScript's `\b` without the `u` flag.
    @inline(__always)
    static func isWordUnit(_ unit: UInt16) -> Bool {
        (unit >= 0x30 && unit <= 0x39) || (unit >= 0x41 && unit <= 0x5A) || (unit >= 0x61 && unit <= 0x7A) || unit == 0x5F
    }

    @inline(__always)
    static func isBoundary(_ text: [UInt16], _ position: Int) -> Bool {
        let before = position > 0 && isWordUnit(text[position - 1])
        let after = position < text.count && isWordUnit(text[position])
        return before != after
    }

    /// The end of the match beginning at `start`, or nil. Optionals are tried
    /// greedily, with backtracking, which is the order a JS regex tries
    /// `(?:x)?` in, so the first match found is the one JavaScript finds.
    func match(in text: [UInt16], at start: Int) -> Int? {
        if requireWordBoundaryAtStart, !Self.isBoundary(text, start) { return nil }
        return matchNodes(text, 0, start)
    }

    private func matchNodes(_ text: [UInt16], _ nodeIndex: Int, _ position: Int) -> Int? {
        if nodeIndex == nodes.count {
            if requireWordBoundaryAtEnd, !Self.isBoundary(text, position) { return nil }
            return position
        }
        switch nodes[nodeIndex] {
        case .optional(let child):
            if let next = matchSingle(child, text, position), let end = matchNodes(text, nodeIndex + 1, next) {
                return end
            }
            return matchNodes(text, nodeIndex + 1, position)
        case let node:
            guard let next = matchSingle(node, text, position) else { return nil }
            return matchNodes(text, nodeIndex + 1, next)
        }
    }

    private func matchSingle(_ node: Node, _ text: [UInt16], _ position: Int) -> Int? {
        switch node {
        case .literal(let units):
            guard position + units.count <= text.count else { return nil }
            for (offset, unit) in units.enumerated() where text[position + offset] != unit {
                return nil
            }
            return position + units.count
        case .wildcard:
            return position < text.count ? position + 1 : nil
        case .optional:
            // The parser never nests optionals.
            return nil
        }
    }

    /// Every match, left to right, non-overlapping: `String.matchAll` with the
    /// `g` flag.
    func allMatches(in text: [UInt16]) -> [Range<Int>] {
        var results: [Range<Int>] = []
        var start = 0
        while start <= text.count {
            if let end = match(in: text, at: start) {
                results.append(start..<end)
                start = end > start ? end : start + 1
            } else {
                start += 1
            }
        }
        return results
    }
}

/// A character transformer, applied one code point at a time. Returning nil
/// drops the character from the transformed text.
enum ObscenityTransformer {
    case remap([UInt32: UInt32])
    case toAsciiLowerCase
    case collapseDuplicates(defaultThreshold: Int, customThresholds: [UInt32: Int])

    static let infinity = Int.max
}

/// The stateful half of a transformer list, reset after every pass.
struct ObscenityTransformerSet {
    private let transformers: [ObscenityTransformer]
    private var remaining: [Int]
    private var lastChar: [Int64]

    init(_ transformers: [ObscenityTransformer]) {
        self.transformers = transformers
        self.remaining = Array(repeating: -1, count: transformers.count)
        self.lastChar = Array(repeating: -1, count: transformers.count)
    }

    mutating func apply(_ char: UInt32) -> UInt32? {
        var current = char
        for (index, transformer) in transformers.enumerated() {
            switch transformer {
            case .remap(let map):
                current = map[current] ?? current
            case .toAsciiLowerCase:
                if current >= 0x41, current <= 0x5A { current ^= 0x20 }
            case .collapseDuplicates(let defaultThreshold, let custom):
                if Int64(current) == lastChar[index] {
                    let keep = remaining[index] > 0
                    if remaining[index] != ObscenityTransformer.infinity { remaining[index] -= 1 }
                    if !keep { return nil }
                } else {
                    let threshold = custom[current] ?? defaultThreshold
                    remaining[index] = threshold == ObscenityTransformer.infinity ? threshold : threshold - 1
                    lastChar[index] = Int64(current)
                    if threshold <= 0 { return nil }
                }
            }
        }
        return current
    }

    mutating func reset() {
        for index in remaining.indices {
            remaining[index] = -1
            lastChar[index] = -1
        }
    }
}

/// One match, in UTF-16 offsets of the original string. `endIndex` is
/// inclusive, as obscenity's is.
struct ObscenityMatch {
    let termId: Int
    let startIndex: Int
    let endIndex: Int
    let matchLength: Int
}

/// obscenity's `RegExpMatcher`.
final class ObscenityMatcher {
    struct Term {
        let id: Int
        let pattern: ObscenityPattern
    }

    private let blacklistedTerms: [Term]
    private let whitelistedTerms: [[UInt16]]
    private let blacklistTransformers: [ObscenityTransformer]
    private let whitelistTransformers: [ObscenityTransformer]

    init(
        blacklistedTerms: [Term],
        whitelistedTerms: [String],
        blacklistTransformers: [ObscenityTransformer],
        whitelistTransformers: [ObscenityTransformer]
    ) {
        self.blacklistedTerms = blacklistedTerms
        self.whitelistedTerms = whitelistedTerms.filter { !$0.isEmpty }.map { Array($0.utf16) }
        self.blacklistTransformers = blacklistTransformers
        self.whitelistTransformers = whitelistTransformers
    }

    func allMatches(_ input: String) -> [ObscenityMatch] {
        let original = Array(input.utf16)
        let whitelisted = whitelistedIntervals(original)
        let (toOriginal, transformed) = Self.applyTransformers(original, blacklistTransformers)

        var matches: [ObscenityMatch] = []
        for term in blacklistedTerms {
            for range in term.pattern.allMatches(in: transformed) {
                let start = toOriginal[range.lowerBound]
                var end = toOriginal[range.upperBound - 1]
                end = Self.extendOverSurrogatePair(original, end)
                if !whitelisted.contains(start, end) {
                    matches.append(
                        ObscenityMatch(
                            termId: term.id,
                            startIndex: start,
                            endIndex: end,
                            matchLength: Self.codePointCount(transformed[range])
                        )
                    )
                }
            }
        }
        return matches
    }

    private func whitelistedIntervals(_ original: [UInt16]) -> IntervalCollection {
        var intervals = IntervalCollection()
        let (toOriginal, transformed) = Self.applyTransformers(original, whitelistTransformers)
        for term in whitelistedTerms {
            var searchFrom = 0
            while let start = Self.indexOf(term, in: transformed, from: searchFrom) {
                var end = toOriginal[start + term.count - 1]
                end = Self.extendOverSurrogatePair(original, end)
                intervals.insert(toOriginal[start], end)
                searchFrom = start + term.count
            }
        }
        return intervals
    }

    /// Walks the input a code point at a time, as obscenity's
    /// CharacterIterator does (a lone surrogate is its own code point), and
    /// records, for every UTF-16 unit of output, which input offset it came from.
    static func applyTransformers(_ input: [UInt16], _ transformers: [ObscenityTransformer]) -> ([Int], [UInt16]) {
        var set = ObscenityTransformerSet(transformers)
        var toOriginal: [Int] = []
        var transformed: [UInt16] = []
        toOriginal.reserveCapacity(input.count)
        transformed.reserveCapacity(input.count)

        var index = 0
        while index < input.count {
            let position = index
            let unit = input[index]
            var codePoint = UInt32(unit)
            index += 1
            if UTF16.isLeadSurrogate(unit), index < input.count, UTF16.isTrailSurrogate(input[index]) {
                codePoint = 0x10000 + ((UInt32(unit) - 0xD800) << 10) + (UInt32(input[index]) - 0xDC00)
                index += 1
            }
            guard let out = set.apply(codePoint) else { continue }
            appendCodePoint(out, to: &transformed)
            while toOriginal.count < transformed.count { toOriginal.append(position) }
        }
        set.reset()
        return (toOriginal, transformed)
    }

    static func appendCodePoint(_ codePoint: UInt32, to units: inout [UInt16]) {
        if codePoint >= 0x10000 {
            let value = codePoint - 0x10000
            units.append(UInt16(0xD800 + (value >> 10)))
            units.append(UInt16(0xDC00 + (value & 0x3FF)))
        } else {
            units.append(UInt16(codePoint))
        }
    }

    /// obscenity's end index is inclusive and points at the first unit of the
    /// last code point; widen it over a surrogate pair's second half.
    static func extendOverSurrogatePair(_ original: [UInt16], _ end: Int) -> Int {
        if end < original.count - 1, UTF16.isLeadSurrogate(original[end]), UTF16.isTrailSurrogate(original[end + 1]) {
            return end + 1
        }
        return end
    }

    /// `[...string].length`: code points, with a lone surrogate counted as one.
    static func codePointCount(_ units: ArraySlice<UInt16>) -> Int {
        var count = 0
        var index = units.startIndex
        while index < units.endIndex {
            if UTF16.isLeadSurrogate(units[index]), index + 1 < units.endIndex, UTF16.isTrailSurrogate(units[index + 1]) {
                index += 2
            } else {
                index += 1
            }
            count += 1
        }
        return count
    }

    static func indexOf(_ needle: [UInt16], in haystack: [UInt16], from start: Int) -> Int? {
        guard !needle.isEmpty, needle.count <= haystack.count else { return nil }
        var index = max(0, start)
        while index + needle.count <= haystack.count {
            if haystack[index] == needle[0] {
                var found = true
                for offset in 1..<needle.count where haystack[index + offset] != needle[offset] {
                    found = false
                    break
                }
                if found { return index }
            }
            index += 1
        }
        return nil
    }
}

/// obscenity's IntervalCollection: does any whitelisted interval fully contain
/// a match?
struct IntervalCollection {
    private var intervals: [(Int, Int)] = []
    private var sorted = true

    mutating func insert(_ lower: Int, _ upper: Int) {
        intervals.append((lower, upper))
        sorted = false
    }

    func contains(_ lower: Int, _ upper: Int) -> Bool {
        guard !intervals.isEmpty else { return false }
        // A stable sort by lower bound, as Array.prototype.sort is.
        let ordered = sorted
            ? intervals
            : intervals.enumerated().sorted { a, b in
                a.element.0 != b.element.0 ? a.element.0 < b.element.0 : a.offset < b.offset
            }.map(\.element)
        for interval in ordered {
            if interval.0 > lower { break }
            if interval.0 <= lower, upper <= interval.1 { return true }
        }
        return false
    }
}

/// obscenity's `TextCensor` with `asteriskCensorStrategy()`.
enum ObscenityCensor {
    static func apply(_ input: String, _ matches: [ObscenityMatch]) -> String {
        guard !matches.isEmpty else { return input }
        let original = Array(input.utf16)
        let sorted = matches.enumerated().sorted { a, b in
            let x = a.element, y = b.element
            if x.startIndex != y.startIndex { return x.startIndex < y.startIndex }
            if x.endIndex != y.endIndex { return x.endIndex < y.endIndex }
            if x.termId != y.termId { return x.termId < y.termId }
            return a.offset < b.offset
        }.map(\.element)

        var censored: [UInt16] = []
        var lastIndex = 0
        for match in sorted {
            if lastIndex > match.endIndex { continue }
            let overlapsAtStart = match.startIndex < lastIndex
            if !overlapsAtStart, lastIndex < match.startIndex {
                censored.append(contentsOf: original[lastIndex..<min(match.startIndex, original.count)])
            }
            censored.append(contentsOf: Array(repeating: UInt16(0x2A), count: max(0, match.matchLength)))
            lastIndex = match.endIndex + 1
        }
        if lastIndex < original.count {
            censored.append(contentsOf: original[lastIndex...])
        }
        return String(decoding: censored, as: UTF16.self)
    }
}
