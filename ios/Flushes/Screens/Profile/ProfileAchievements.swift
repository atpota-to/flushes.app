import FlushesKit
import SwiftUI

/// The badge grid, from `src/components/AchievementGrid.tsx`.
///
/// `Achievements.compute` decides what the badges are; this only folds them
/// into cards (`Achievements.cards`) and partitions unlocked before locked,
/// keeping source order inside each group.
struct ProfileAchievementGrid: View {
    let achievements: [Achievement]
    var loading = false

    /// Placeholder tiles while the stats request is out.
    static let skeletonTiles = 6

    @Environment(\.horizontalSizeClass) private var sizeClass

    private var columns: [GridItem] {
        [GridItem(.adaptive(minimum: sizeClass == .regular ? 190 : 150), spacing: 12, alignment: .top)]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if loading {
                heading
                LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
                    ForEach(0..<Self.skeletonTiles, id: \.self) { _ in
                        VStack(alignment: .leading, spacing: 8) {
                            SkeletonBlock(width: 36, height: 36)
                            SkeletonBlock(width: 90, height: 16)
                            SkeletonBlock(width: 128, height: 13)
                            SkeletonBlock(height: 10)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .card(radius: Radius.md, padding: 12, lift: 2)
                    }
                }
                .profileLoadingStatus("Loading achievements")
            } else {
                loaded
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var heading: some View {
        Text("Achievements")
            .font(.headline2)
            .foregroundStyle(Palette.ink)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var loaded: some View {
        let cards = Achievements.cards(achievements)
        let unlocked = cards.filter { $0.reached > 0 }
        let locked = cards.filter { $0.reached == 0 }
        let unlockedBadges = achievements.filter(\.unlocked).count
        let countLine = "\(unlockedBadges) of \(achievements.count) unlocked"

        HStack(alignment: .center, spacing: 8) {
            heading
            Spacer(minLength: 8)
            if !achievements.isEmpty {
                Text(countLine)
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.ink2)
                    .monospacedDigit()
                    .lineLimit(1)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(Palette.panel))
                    .background(Capsule().fill(Palette.shadowTint).offset(y: 2))
            }
        }

        if achievements.isEmpty {
            emptyNote("No badges yet. They turn up as soon as there are flushes to count.")
        } else {
            if unlocked.isEmpty {
                emptyNote("Nothing unlocked yet. The first flush takes care of that one.")
            } else {
                groupHeading("Unlocked")
                ProfileAchievementList(items: unlocked, groupLabel: "unlocked", columns: columns)
            }
            if !locked.isEmpty {
                groupHeading("Locked")
                ProfileAchievementList(items: locked, groupLabel: "locked", columns: columns)
            }
        }
    }

    private func groupHeading(_ title: String) -> some View {
        Text(title)
            .font(.flushes(.body, .bold))
            .foregroundStyle(Palette.ink2)
            .accessibilityAddTraits(.isHeader)
    }

    private func emptyNote(_ text: String) -> some View {
        Text(text)
            .font(.flushes(.subheadline, .semibold))
            .foregroundStyle(Palette.ink2)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(radius: Radius.lg, padding: 16, lift: 2)
    }
}

/// One group's cards, anything past nine folded behind a card that spans the
/// row. A single folded tile is shown rather than folded.
struct ProfileAchievementList: View {
    let items: [AchievementCard]
    /// "unlocked" or "locked", for the fold button's spoken name.
    let groupLabel: String
    let columns: [GridItem]

    static let collapsedTiles = 9

    @State private var expanded = false

    var body: some View {
        let foldable = items.count > Self.collapsedTiles + 1
        let visible = foldable && !expanded ? Array(items.prefix(Self.collapsedTiles)) : items
        let folded = items.count - visible.count
        let foldMark = expanded ? "−" : "+\(folded)"
        let spoken = expanded
            ? "Show fewer \(groupLabel) achievements"
            : "Show all \(items.count) \(groupLabel) achievements"

        VStack(spacing: 12) {
            LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
                ForEach(visible) { card in
                    ProfileAchievementTile(card: card)
                }
            }
            if foldable {
                Button {
                    SoundPlayer.shared.play(.pop)
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { expanded.toggle() }
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(foldMark)
                            .font(.flushes(.title3, .heavy))
                        Text(expanded ? "Show fewer" : "Show all")
                            .font(.flushes(.subheadline, .bold))
                    }
                    .foregroundStyle(Palette.skyText)
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .padding(.horizontal, 12)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.skySofter))
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.shadowTint).offset(y: 4))
                    .contentShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(spoken)
            }
        }
    }
}

/// One card: a ladder folded onto the rung its holder stands on, or a single
/// badge. The face is the highest rung reached; the bar is the next one up.
struct ProfileAchievementTile: View {
    let card: AchievementCard

    @Environment(\.horizontalSizeClass) private var sizeClass

    /// The bar's fill, clamped as the website clamps it.
    static func percent(_ progress: Double) -> Int {
        guard progress.isFinite, progress > 0 else { return 0 }
        if progress >= 1 { return 100 }
        return Int((progress * 100).rounded())
    }

    private var started: Bool { card.reached > 0 }
    private var laddered: Bool { card.isLaddered }

    private var statusText: String {
        if laddered, started { return "\(card.reached) of \(card.tiers.count)" }
        return started ? "Unlocked" : "Locked"
    }

    /// What the web's progress bar says through `aria-valuetext`, or the
    /// result line when there is no bar.
    private var spokenValue: String {
        guard let next = card.next else { return card.face.detail }
        return laddered ? "Next, \(next.name): \(next.detail)" : next.detail
    }

    private var spokenLabel: String {
        var parts = [statusText, card.face.name, card.face.description]
        if laddered { parts.append("\(card.reached) of \(card.tiers.count) unlocked in this group.") }
        return parts.joined(separator: ". ")
    }

    var body: some View {
        let wellSize: CGFloat = sizeClass == .regular ? 44 : 36
        let bodyInk = started ? Palette.ink2 : Palette.ink

        VStack(alignment: .leading, spacing: sizeClass == .regular ? 12 : 8) {
            HStack(alignment: .center, spacing: 8) {
                EmojiWell(
                    emoji: card.face.emoji,
                    fill: started ? Palette.sky : Palette.skySoft,
                    size: wellSize,
                    emojiScale: 0.5
                )
                Spacer(minLength: 4)
                HStack(spacing: 4) {
                    Text(started ? "✓" : "🔒")
                    Text(statusText)
                }
                .font(.flushes(.caption2, .bold))
                .foregroundStyle(started ? Palette.ok : Palette.ink)
                .lineLimit(1)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Capsule().fill(started ? Palette.okSoft : Palette.skySoft))
            }

            Text(card.face.name)
                .font(.flushes(.body, .bold))
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
            Text(card.face.description)
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(bodyInk)
                .fixedSize(horizontal: false, vertical: true)

            if laddered {
                HStack(spacing: 4) {
                    ForEach(0..<card.tiers.count, id: \.self) { index in
                        Circle()
                            .fill(index < card.reached ? Palette.sky : Palette.skySoft)
                            .frame(width: 7, height: 7)
                    }
                }
            }

            if let next = card.next {
                let pct = Self.percent(next.progress)
                Capsule()
                    .fill(Palette.skySoft)
                    .frame(height: 10)
                    .overlay(alignment: .leading) {
                        GeometryReader { proxy in
                            Capsule()
                                .fill(Palette.sky)
                                .frame(width: proxy.size.width * CGFloat(pct) / 100)
                        }
                    }
                    .clipShape(Capsule())
            }

            Text(card.next?.detail ?? card.face.detail)
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(bodyInk)
                .monospacedDigit()
                .fixedSize(horizontal: false, vertical: true)

            if let next = card.next, laddered, started {
                Text("Next: \(next.name)")
                    .font(.flushes(.caption, .semibold))
                    .foregroundStyle(Palette.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(sizeClass == .regular ? 16 : 12)
        .background(
            RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                .fill(started ? Palette.panel : Palette.skySofter)
        )
        .background(
            RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                .fill(Palette.shadowTint)
                .offset(y: started ? 2 : 1)
        )
        .opacity(started ? 1 : 0.85)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spokenLabel)
        .accessibilityValue(spokenValue)
        .profileSoapTap(started ? 9 : 4)
    }
}
