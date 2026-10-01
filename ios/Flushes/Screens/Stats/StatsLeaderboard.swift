import FlushesKit
import SwiftUI

/// "Top flushers", from `TopFlushers` in `src/app/stats/page.tsx`: ten rows
/// of all time by default, with a 30-day window when the payload carries one
/// and a disclosure for the runners-up.
struct StatsLeaderboard: View {
    let allTime: [LeaderboardEntry]
    /// Nil when the payload has no windowed board; the toggle is then absent.
    let windowed: [LeaderboardEntry]?

    private enum Window: Hashable { case allTime, thirtyDays }

    /// Rows shown before the runners-up disclosure opens.
    private static let preview = 10

    @Environment(AppModel.self) private var app
    @State private var window: Window = .allTime
    @State private var expanded = false

    init(allTime: [LeaderboardEntry], windowed: [LeaderboardEntry]?) {
        self.allTime = allTime
        self.windowed = windowed
    }

    var body: some View {
        let rows = window == .thirtyDays ? (windowed ?? allTime) : allTime
        let visible = expanded ? rows : Array(rows.prefix(Self.preview))
        let runnersUp = max(0, rows.count - Self.preview)

        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                head
                // Shown for both windows, so the board does not shift under
                // the thumb that just flipped the toggle.
                if windowed != nil {
                    Text(window == .thirtyDays ? "Flushes in the last 30 days." : "Flushes since the beginning.")
                        .font(.flushes(.footnote, .semibold))
                        .italic()
                        .foregroundStyle(Palette.ink3)
                }
            }

            if rows.isEmpty {
                StatsNoDataMessage(
                    text: window == .thirtyDays ? "Nobody has flushed in the last 30 days." : "Nobody has flushed yet."
                )
            } else {
                VStack(spacing: 8) {
                    columnHeader
                    ForEach(Array(visible.enumerated()), id: \.offset) { index, entry in
                        row(entry, rank: index + 1)
                    }
                }
                // A new window re-deals the whole board rather than reusing
                // the rows of whoever appears in both.
                .id(window)

                if runnersUp > 0 {
                    Button(moreTitle(runnersUp)) { expanded.toggle() }
                        .buttonStyle(QuietButtonStyle(fullWidth: true, minHeight: 44))
                }
            }
        }
    }

    private func moreTitle(_ runnersUp: Int) -> String {
        if expanded { return "Show top \(Self.preview) only" }
        return "Show \(runnersUp) runner\(runnersUp == 1 ? "-up" : "s-up")"
    }

    // MARK: Head

    private var head: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                title
                Spacer(minLength: 0)
                toggle
            }
            VStack(alignment: .leading, spacing: 12) {
                title
                toggle
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var title: some View {
        Text("Top flushers")
            .font(.headline2)
            .foregroundStyle(Palette.ink)
            .lineLimit(1)
            .fixedSize()
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var toggle: some View {
        if windowed != nil {
            HStack(spacing: 3) {
                segment(.allTime, "All time")
                segment(.thirtyDays, "30 days")
            }
            .padding(3)
            .background(
                Capsule()
                    .fill(Palette.skySofter)
                    .overlay(
                        Capsule()
                            .stroke(Palette.shadowTint, lineWidth: 2)
                            .blur(radius: 1)
                            .offset(y: 1.5)
                            .mask(Capsule())
                    )
            )
            .fixedSize()
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Leaderboard window")
        }
    }

    private func segment(_ value: Window, _ label: String) -> some View {
        let on = window == value
        return Button {
            window = value
        } label: {
            Text(label)
                .font(.flushes(.footnote, .bold))
                .foregroundStyle(on ? Palette.onSky : Palette.ink2)
                .lineLimit(1)
                .padding(.horizontal, 16)
                .frame(minHeight: 38)
                .background {
                    if on {
                        Capsule()
                            .fill(Palette.sky)
                            .overlay(Gloss().clipShape(Capsule()))
                            .background(Capsule().fill(Palette.skyShadow).offset(y: 2))
                    }
                }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: Board

    /// Rank, User, Flushes. Hidden from VoiceOver, which hears each row's
    /// count with its column name instead.
    private var columnHeader: some View {
        HStack(spacing: 12) {
            Text("Rank")
                .frame(width: 52)
            Text("User")
                .frame(maxWidth: .infinity, alignment: .leading)
            Text("Flushes")
                .padding(.trailing, 16)
        }
        .font(.flushes(.caption2, .bold))
        .textCase(.uppercase)
        .tracking(0.8)
        .foregroundStyle(Palette.ink3)
        .padding(.leading, 8)
        .padding(.trailing, 20)
        .accessibilityHidden(true)
    }

    /// One pill row. The top three share the soft ground and are told apart by
    /// the size and depth of the badge, so the order is never colour alone.
    private func row(_ entry: LeaderboardEntry, rank: Int) -> some View {
        let podium = rank <= 3
        let count = NumberFormat.grouped(entry.count)

        return HStack(spacing: 12) {
            badge(rank)
                .frame(width: 52)
            user(entry)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(count)
                .font(.flushes(.footnote, .bold))
                .monospacedDigit()
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
                .padding(.horizontal, 16)
                .padding(.vertical, 4)
                .background(Capsule().fill(podium ? Palette.panel : Palette.skySofter))
                .background {
                    if podium {
                        Capsule().fill(Palette.shadowTint).offset(y: 2)
                    }
                }
                .fixedSize()
                .accessibilityLabel("Flushes, \(count)")
        }
        .padding(.vertical, 8)
        .padding(.leading, 8)
        .padding(.trailing, 20)
        .background(Capsule().fill(podium ? Palette.skySofter : Palette.panel2))
        .background(Capsule().fill(Palette.shadowTint).offset(y: rank == 1 ? 4 : 2))
        .accessibilityElement(children: .combine)
    }

    private func badge(_ rank: Int) -> some View {
        let podium = rank <= 3
        let size: CGFloat
        let drop: CGFloat
        let font: Font
        switch rank {
        case 1:
            size = 52
            drop = 3
            font = .flushes(.title3, .bold)
        case 2:
            size = 48
            drop = 2
            font = .flushes(.body, .bold)
        case 3:
            size = 46
            drop = 1
            font = .flushes(.body, .bold)
        default:
            size = 44
            drop = 2
            font = .flushes(.footnote, .bold)
        }

        return Text(verbatim: "#\(rank)")
            .font(font)
            .monospacedDigit()
            .foregroundStyle(podium ? Palette.onSky : Palette.ink2)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(width: size, height: size)
            .background(
                Circle()
                    .fill(podium ? Palette.sky : Palette.skySofter)
                    .overlay(Gloss(strength: podium ? 1 : 0).clipShape(Circle()))
            )
            .background(Circle().fill(podium ? Palette.skyShadow : Palette.shadowTint).offset(y: drop))
            .background {
                // First place alone wears the halo ring.
                if rank == 1 {
                    Circle().fill(Palette.panel).padding(-3)
                }
            }
    }

    /// A profile link through the same guard the feed uses, or the shortened
    /// DID when there is no handle a link can be built from.
    @ViewBuilder private func user(_ entry: LeaderboardEntry) -> some View {
        if let handle = FlushText.linkableHandle(entry.handle) {
            Button {
                app.router.open(.profile(handle))
            } label: {
                Text("@" + handle)
                    .font(.flushes(.footnote, .bold))
                    .foregroundStyle(Palette.skyText)
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityHint("Opens their profile")
        } else {
            Text(FlushText.shortenDid(entry.did))
                .font(.flushes(.footnote, .semibold))
                .italic()
                .foregroundStyle(Palette.ink3)
                .lineLimit(1)
                .truncationMode(.tail)
        }
    }
}
