import FlushesKit
import SwiftUI

/// `useSoapTap`: a tile that looks pressable and is not answers a tap with
/// bubbles and a pop. Adds nothing to the accessibility tree, as on the site.
struct ProfileSoapTap: ViewModifier {
    var count: Int = 6
    @State private var trigger = 0

    func body(content: Content) -> some View {
        content
            .overlay {
                SoapBubbles(trigger: trigger, count: count, rise: 70...130, size: 7...18)
                    .allowsHitTesting(false)
            }
            .contentShape(Rectangle())
            .onTapGesture {
                trigger += 1
                SoundPlayer.shared.play(.pop)
            }
    }
}

extension View {
    func profileSoapTap(_ count: Int = 6) -> some View {
        modifier(ProfileSoapTap(count: count))
    }

    /// A loading placeholder that VoiceOver reads as one status line, since
    /// the skeleton blocks inside it are hidden.
    func profileLoadingStatus(_ label: String) -> some View {
        accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
    }
}

/// The small emoji disc beside a card heading.
struct ProfileHeadingEmoji: View {
    let emoji: String
    var size: CGFloat = 36

    var body: some View {
        EmojiWell(emoji: emoji, fill: Palette.skySofter, size: size, emojiScale: 0.48)
    }
}

/// "Fundraiser donor", from `src/components/DonorBadge.tsx`. Not a link and
/// not a button; VoiceOver reads the full sentence rather than the glyph.
struct ProfileDonorBadge: View {
    var body: some View {
        HStack(spacing: 4) {
            Text(Donors.emoji).font(.system(size: 13))
            Text(Donors.badgeLabel)
        }
        .font(.flushes(.caption, .bold))
        .foregroundStyle(Palette.ink2)
        .lineLimit(1)
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
        .background(Capsule().fill(Palette.panel).overlay(Gloss(strength: 0.5).clipShape(Capsule())))
        .overlay(Capsule().stroke(Palette.panel, lineWidth: 3))
        .background(Capsule().fill(Palette.shadowTint).offset(y: 2))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Donors.badgeTitle)
    }
}

/// The streak card, from `src/components/StreakBadge.tsx`. A streak that
/// already counts today is safe; one that does not is a day from zero, and
/// `activeToday` is the only thing that tells them apart.
struct ProfileStreakCard: View {
    let currentStreak: Int
    let longestStreak: Int
    let activeToday: Bool
    var loading = false

    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        Group {
            if loading {
                skeleton
            } else {
                content.profileSoapTap(7)
            }
        }
    }

    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 16) {
                SkeletonBlock(width: 40, height: 40)
                VStack(alignment: .leading, spacing: 6) {
                    SkeletonBlock(width: 112, height: 32)
                    SkeletonBlock(width: 88, height: 14)
                }
            }
            SkeletonBlock(width: 176, height: 14)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 20)
        .profileLoadingStatus("Loading streak")
    }

    private static func safeDays(_ value: Int) -> Int { max(0, value) }

    private static func dayUnit(_ days: Int) -> String { days == 1 ? "day" : "days" }

    @ViewBuilder private var content: some View {
        let current = Self.safeDays(currentStreak)
        let longest = Self.safeDays(longestStreak)
        let alive = current > 0
        let personalBest = alive && current >= longest
        let nudge = activeToday
            ? "Today counts. Come back tomorrow to make it a streak."
            : "Flush today to start one."

        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 16) {
                Text("🧻")
                    .font(.system(size: 40))
                    .opacity(alive ? 1 : 0.6)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    if alive {
                        (Text(NumberFormat.grouped(current))
                            .font(.system(sizeClass == .regular ? .largeTitle : .title, design: .rounded, weight: .bold))
                            .foregroundStyle(Palette.ink)
                            + Text(" " + Self.dayUnit(current))
                            .font(.flushes(.title3, .semibold))
                            .foregroundStyle(Palette.ink2))
                            .monospacedDigit()
                    } else {
                        Text("No active streak")
                            .font(.system(sizeClass == .regular ? .title2 : .title3, design: .rounded, weight: .bold))
                            .foregroundStyle(Palette.ink)
                    }
                    Text(alive ? "Current streak" : nudge)
                        .font(.flushes(.subheadline, .semibold))
                        .foregroundStyle(Palette.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .accessibilityElement(children: .combine)

            if alive {
                if activeToday {
                    HStack(spacing: 8) {
                        Text("✓").accessibilityHidden(true)
                        Text("Counted today")
                    }
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.ok)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(Palette.okSoft))
                } else {
                    Text("Flush today to keep it.")
                        .font(.flushes(.subheadline, .semibold))
                        .foregroundStyle(Palette.ink2)
                }
            }

            if longest > 0 {
                Group {
                    if personalBest {
                        Text("Longest streak: \(NumberFormat.grouped(longest)) \(Self.dayUnit(longest))")
                            + Text(", your best yet").fontWeight(.bold).foregroundStyle(Palette.ink)
                    } else {
                        Text("Longest streak: \(NumberFormat.grouped(longest)) \(Self.dayUnit(longest))")
                    }
                }
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.ink2)
                .monospacedDigit()
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(Capsule().fill(Palette.skySofter))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 20)
    }
}

/// The people this profile keeps flushing alongside, from
/// `src/components/FlushBuddies.tsx`. The explainer stays in every state,
/// since without it the list is strangers beside a number with no unit.
struct ProfileFlushBuddies: View {
    let buddies: [FlushBuddy]
    var loading = false

    /// The window `get_flusher_profile_stats` joins on.
    static let windowMinutes = 5
    static let skeletonRows = 3

    @Environment(AppModel.self) private var app

    private var rows: [FlushBuddy] {
        buddies.filter { buddy in
            let hasIdentity = !buddy.did.isEmpty || FlushText.linkableHandle(buddy.handle) != nil
            return hasIdentity && buddy.syncCount > 0
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                ProfileHeadingEmoji(emoji: "🤝", size: 34)
                Text("Flush buddies")
                    .font(.headline3)
                    .foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
            }

            Text("A buddy is someone whose flushes keep landing within \(String(Self.windowMinutes)) minutes of this profile’s. Once is a coincidence; twice or more is a habit.")
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink2)
                .fixedSize(horizontal: false, vertical: true)

            if loading {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(0..<Self.skeletonRows, id: \.self) { _ in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 12) {
                                SkeletonBlock(width: 144, height: 16)
                                SkeletonBlock(width: 112, height: 16)
                            }
                            .frame(minHeight: 44)
                            SkeletonBlock(width: 96, height: 13)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.panel2))
                    }
                }
                .profileLoadingStatus("Loading flush buddies")
            } else if rows.isEmpty {
                Text("No regular sync-ups yet. It takes two near-simultaneous flushes with the same person before anyone turns up here.")
                    .font(.flushes(.body, .semibold))
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .well(radius: Radius.md, padding: 16)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, buddy in
                        row(buddy)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 20)
    }

    private func row(_ buddy: FlushBuddy) -> some View {
        let handle = FlushText.linkableHandle(buddy.handle)
        let syncs = max(0, buddy.syncCount)
        let lastSync = ISODate.parse(buddy.lastSyncAt)

        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                if let handle {
                    Button {
                        app.router.open(.profile(handle))
                    } label: {
                        Text("@\(handle)")
                            .font(.flushes(.body, .bold))
                            .foregroundStyle(Palette.skyText)
                            .underline()
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("@\(handle)")
                    .accessibilityHint("Opens their profile")
                } else {
                    Text(FlushText.shortenDid(buddy.did))
                        .font(.flushes(.body, .bold))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .frame(minHeight: 44)
                }
                Text("·")
                    .foregroundStyle(Palette.ink3)
                    .accessibilityHidden(true)
                Group {
                    if syncs == 1 {
                        Text("synced once")
                    } else {
                        Text("synced ")
                            + Text(NumberFormat.grouped(syncs)).fontWeight(.bold).foregroundStyle(Palette.ink)
                            + Text(" times")
                    }
                }
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink2)
                .monospacedDigit()
                .lineLimit(1)
                .fixedSize()
            }

            if handle == nil || lastSync != nil {
                HStack(spacing: 8) {
                    if handle == nil {
                        Text("No verified handle")
                    }
                    if handle == nil, lastSync != nil {
                        Text("·").accessibilityHidden(true)
                    }
                    if let lastSync {
                        HStack(spacing: 4) {
                            Text("Last sync")
                            RelativeTime(iso: ISODate.string(from: lastSync))
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.ink3)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.panel2))
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.shadowTint).offset(y: 2))
    }
}
