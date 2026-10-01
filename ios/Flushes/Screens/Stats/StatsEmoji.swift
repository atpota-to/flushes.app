import FlushesKit
import SwiftUI

/// The emoji breakdown, from `EmojiUsage` in `src/app/stats/page.tsx`: the
/// first eleven, then a "•••" cell in the same grid that opens the rest.
struct StatsEmojiUsage: View {
    let stats: [EmojiCount]

    /// Eleven, because the "•••" cell takes the twelfth place in the grid.
    private static let preview = 11

    @State private var expanded = false

    init(stats: [EmojiCount]) {
        self.stats = stats
    }

    var body: some View {
        if stats.isEmpty {
            StatsNoDataMessage(text: "Nobody has picked an emoji yet.")
        } else {
            let overflow = max(0, stats.count - Self.preview)
            let visible = expanded ? stats : Array(stats.prefix(Self.preview))

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 64), spacing: 12)], spacing: 12) {
                ForEach(Array(visible.enumerated()), id: \.offset) { _, stat in
                    card(stat)
                }
                if overflow > 0 {
                    moreCard(overflow)
                }
            }
        }
    }

    private func card(_ stat: EmojiCount) -> some View {
        let count = NumberFormat.grouped(stat.count)
        return VStack(spacing: 8) {
            EmojiWell(emoji: stat.emoji, tone: EmojiTone.tone(for: stat.emoji), size: 56, emojiScale: 0.5)
            Text(count)
                .font(.flushes(.footnote, .bold))
                .monospacedDigit()
                .foregroundStyle(Palette.ink2)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(FlushEmoji.label(for: stat.emoji)), \(count)")
    }

    /// The control that opens the rest: the one well on the page with no
    /// emoji in it, in plain sky like every chosen control.
    private func moreCard(_ overflow: Int) -> some View {
        let glyph = expanded ? "\u{25B2}\u{FE0E}" : "•••"
        let caption = expanded ? "Less" : "+\(overflow)"
        let label = expanded ? "Show fewer emoji" : "Show \(overflow) more emoji"

        return Button {
            expanded.toggle()
        } label: {
            VStack(spacing: 8) {
                Text(glyph)
                    .font(.flushes(.title3, .bold))
                    .tracking(2)
                    .foregroundStyle(Palette.onSky)
                    .frame(width: 56, height: 56)
                    .background(
                        Circle()
                            .fill(Palette.sky)
                            .overlay(Gloss().clipShape(Circle()))
                    )
                    .background(Circle().fill(Palette.shadowTint).offset(y: 2))
                Text(caption)
                    .font(.flushes(.footnote, .bold))
                    .foregroundStyle(Palette.skyText)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// Which emoji are on the way up and which are on the way out, from
/// `src/components/EmojiTrends.tsx`. The order is the route's, biggest movers
/// first, and is not re-sorted here.
struct StatsEmojiTrends: View {
    let trends: [EmojiTrend]
    var limit: Int

    /// Top movers shown before the disclosure.
    static let defaultLimit = 8

    @State private var expanded = false

    init(trends: [EmojiTrend], limit: Int = StatsEmojiTrends.defaultLimit) {
        self.trends = trends
        self.limit = limit
    }

    var body: some View {
        let rows = trends.compactMap(StatsTrendMovement.init(trend:))

        if rows.isEmpty {
            Text("Nothing has moved yet. Trends need at least one flush in the last 60 days to compare.")
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink)
                .lineSpacing(3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .well(radius: Radius.lg, padding: 16)
        } else {
            let cap = max(1, limit)
            let overflow = max(0, rows.count - cap)
            let visible = expanded ? rows : Array(rows.prefix(cap))

            VStack(spacing: 12) {
                VStack(spacing: 8) {
                    ForEach(Array(visible.enumerated()), id: \.offset) { _, movement in
                        StatsTrendRow(movement: movement)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Emoji trends")

                if overflow > 0 {
                    Button(moreTitle(cap: cap, overflow: overflow)) { expanded.toggle() }
                        .buttonStyle(QuietButtonStyle(fullWidth: true, minHeight: 44))
                }
            }
        }
    }

    private func moreTitle(cap: Int, overflow: Int) -> String {
        expanded ? "Show top \(NumberFormat.grouped(cap)) only" : "Show \(NumberFormat.grouped(overflow)) more"
    }
}

/// One payload row, normalised, or nil for a row that cannot say anything (no
/// emoji, or no uses in either window).
struct StatsTrendMovement: Hashable {
    enum Direction: Hashable { case up, down, flat }

    let emoji: String
    let count: Int
    let prevCount: Int
    let change: Int
    let direction: Direction
    /// Percent movement, or nil when there was no baseline to move from.
    let percent: Double?

    init?(trend: EmojiTrend) {
        guard !trend.emoji.isEmpty else { return nil }
        let count = max(0, trend.count)
        let prevCount = max(0, trend.prevCount)
        guard count > 0 || prevCount > 0 else { return nil }

        emoji = trend.emoji
        self.count = count
        self.prevCount = prevCount
        // Recomputed from the two counts on screen rather than read from
        // `delta`, so the arrow can never contradict the figures beside it.
        change = count - prevCount
        direction = change > 0 ? .up : (change < 0 ? .down : .flat)
        if prevCount > 0, let pct = trend.pctChange, pct.isFinite {
            percent = pct
        } else {
            percent = nil
        }
    }
}

/// The strings a trend row prints, as the website builds them (en-US digits).
enum StatsTrendFormat {
    static func unit(_ value: Int) -> String {
        value == 1 ? "use" : "uses"
    }

    /// The sign is always drawn: this column is nothing but direction.
    static func signed(_ value: Int) -> String {
        if value > 0 { return "+\(NumberFormat.grouped(value))" }
        if value < 0 { return "-\(NumberFormat.grouped(abs(value)))" }
        return "±0"
    }

    /// Whole percent, rounded the way `Math.round` rounds, with no "-0%".
    static func percent(_ pct: Double) -> String {
        let rounded = Int((pct + 0.5).rounded(.down))
        if rounded > 0 { return "+\(NumberFormat.grouped(rounded))%" }
        if rounded < 0 { return "-\(NumberFormat.grouped(abs(rounded)))%" }
        return "0%"
    }

    /// U+25B6 carries U+FE0E so it stays a small triangle, not a play button.
    static func glyph(_ direction: StatsTrendMovement.Direction) -> String {
        switch direction {
        case .up: return "\u{25B2}"
        case .down: return "\u{25BC}"
        case .flat: return "\u{25B6}\u{FE0E}"
        }
    }

    static func baseline(_ movement: StatsTrendMovement) -> String {
        movement.prevCount > 0 ? "was \(NumberFormat.grouped(movement.prevCount))" : "none before"
    }

    /// The whole row as one sentence: the website's tooltip, and VoiceOver's label here.
    static func describe(_ movement: StatsTrendMovement) -> String {
        let uses = "\(NumberFormat.grouped(movement.count)) \(unit(movement.count)) in the last 30 days"
        let direction: String
        switch movement.direction {
        case .flat: direction = "no change"
        case .up: direction = "up \(NumberFormat.grouped(abs(movement.change)))"
        case .down: direction = "down \(NumberFormat.grouped(abs(movement.change)))"
        }
        let from = movement.prevCount > 0 ? "from \(NumberFormat.grouped(movement.prevCount))" : "from none"
        let pct = movement.percent.map { Self.percent($0) } ?? "new"
        return "\(movement.emoji): \(uses), \(direction) \(from) (\(pct))"
    }
}

/// One mover: the emoji's well, its uses against the window before, and the
/// change as a chip. The change drops onto its own line when the row is narrow.
private struct StatsTrendRow: View {
    let movement: StatsTrendMovement

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                well
                metric
                Spacer(minLength: 0)
                change
            }
            VStack(alignment: .trailing, spacing: 8) {
                HStack(spacing: 8) {
                    well
                    metric
                    Spacer(minLength: 0)
                }
                change
            }
        }
        .padding(.vertical, 8)
        .padding(.leading, 8)
        .padding(.trailing, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 0, fill: Palette.panel2, lift: 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(StatsTrendFormat.describe(movement))
    }

    private var well: some View {
        EmojiWell(emoji: movement.emoji, tone: EmojiTone.tone(for: movement.emoji), size: 44, emojiScale: 0.5)
    }

    private var metric: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(NumberFormat.grouped(movement.count))
                    .font(.flushes(.title3, .bold))
                    .monospacedDigit()
                    .foregroundStyle(Palette.ink)
                Text(StatsTrendFormat.unit(movement.count))
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.ink2)
            }
            .lineLimit(1)
            Text(StatsTrendFormat.baseline(movement))
                .font(.flushes(.caption, .semibold))
                .monospacedDigit()
                .foregroundStyle(Palette.ink3)
                .lineLimit(1)
        }
        .fixedSize()
    }

    private var change: some View {
        VStack(alignment: .trailing, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(StatsTrendFormat.glyph(movement.direction))
                Text(StatsTrendFormat.signed(movement.change))
                    .monospacedDigit()
            }
            .font(.flushes(.footnote, .bold))
            .lineLimit(1)
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
            .background(Capsule().fill(chipFill))
            // The soft fills are translucent in dark mode; the panel under
            // them fixes the chip's ground wherever the row sits.
            .background(Capsule().fill(Palette.panel))
            .background(Capsule().fill(Palette.shadowTint).offset(y: 2))

            if let percent = movement.percent {
                Text(StatsTrendFormat.percent(percent))
                    .font(.flushes(.caption, .semibold))
                    .monospacedDigit()
                    .lineLimit(1)
            } else {
                // A statement about the baseline, not the movement, so it does
                // not take the direction colour.
                Text("new")
                    .font(.flushes(.caption, .bold))
                    .foregroundStyle(Palette.onSky)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(Palette.emB1))
                    .background(Capsule().fill(Palette.shadowTint).offset(y: 2))
            }
        }
        .foregroundStyle(tint)
        .fixedSize()
    }

    private var tint: Color {
        switch movement.direction {
        case .up: return Palette.ok
        case .down: return Palette.bad
        case .flat: return Palette.ink2
        }
    }

    private var chipFill: Color {
        switch movement.direction {
        case .up: return Palette.okSoft
        case .down: return Palette.badSoft
        case .flat: return Palette.skySofter
        }
    }
}
