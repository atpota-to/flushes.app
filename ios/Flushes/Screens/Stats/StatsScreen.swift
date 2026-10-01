import FlushesKit
import SwiftUI

/// The stats page, from `src/app/stats/page.tsx`: the tiles, the fundraiser,
/// the monthly chart, the leaderboard, emoji usage and emoji trends, and the
/// share button.
struct StatsScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var model = StatsScreenModel()

    init() {}

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                header
                controls
                if let error = model.error {
                    Notice(tone: .bad, text: error)
                }
                if model.loading {
                    loadingCard
                } else if let stats = model.stats {
                    content(stats)
                } else {
                    emptyState
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 40)
            .readableWidth(760)
        }
        .screenBackground()
        .navigationTitle("Stats")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load(api: app.api, showLoader: false) }
        .onAppear { model.startIfNeeded(api: app.api) }
    }

    // MARK: Head and controls

    private var header: some View {
        VStack(spacing: 8) {
            Text("Plumbing stats")
                .font(.flushes(.title, .bold))
                .foregroundStyle(Palette.ink)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text("Global statistics for the Flushes network")
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }

    private var controls: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                refreshButton
                homeButton
            }
            VStack(spacing: 12) {
                refreshButton
                homeButton
            }
        }
    }

    private var refreshButton: some View {
        Button(model.loading ? "Refreshing…" : "Refresh") {
            model.refresh(api: app.api)
        }
        .buttonStyle(SkyButtonStyle(fullWidth: true, minHeight: 48))
        .disabled(model.loading)
    }

    private var homeButton: some View {
        Button("Back to the feed") { app.router.show(.feed) }
            .buttonStyle(PanelButtonStyle(fullWidth: true))
    }

    // MARK: Loading and empty

    private var loadingCard: some View {
        VStack(spacing: 12) {
            ProgressView()
                .controlSize(.large)
                .tint(Palette.sky)
            Text("Loading stats...")
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink2)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .card(radius: Radius.xl, padding: 16)
        .accessibilityElement(children: .combine)
    }

    private var emptyState: some View {
        Text("Nothing to count yet.")
            .font(.flushes(.body, .semibold))
            .foregroundStyle(Palette.ink)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 24)
            .card(radius: Radius.xl, padding: 16)
    }

    // MARK: Content

    @ViewBuilder
    private func content(_ stats: GlobalStats) -> some View {
        StatsPanel {
            SectionHeading(title: "Overall flush activity")
            StatsTileGrid(tiles: Self.tiles(stats))
        }

        StatsPanel {
            SectionHeading(title: "The fundraiser")
            raisedSentence
                .font(.flushes(.title3, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .card(radius: Radius.lg, padding: 20, fill: Palette.skySofter)
            // Flat: this is already inside a panel card.
            FundraiserBar(onDonate: { app.router.open(.donate) }, flat: true)
        }

        StatsPanel {
            SectionHeading(title: "Monthly activity")
            if stats.chartData.isEmpty {
                StatsNoDataMessage(text: "Nothing to chart yet.")
            } else {
                StatsMonthlyChart(points: stats.chartData)
            }
        }

        StatsPanel {
            StatsLeaderboard(allTime: stats.leaderboard, windowed: stats.leaderboard30d)
        }

        StatsPanel {
            SectionHeading(title: "Emoji usage")
            StatsEmojiUsage(stats: stats.emojiStats)
        }

        StatsPanel {
            trendsHeading
            Text("Ordered by the biggest change in uses, up or down, so a rare emoji that jumped outranks a common one that held steady. “new” means nobody used it at all in the earlier window.")
                .font(.flushes(.footnote, .semibold))
                .foregroundStyle(Palette.ink3)
                .lineSpacing(3)
            StatsEmojiTrends(trends: stats.emojiTrends)
        }

        Button("Share These Stats") {
            openURL(ShareIntent.blueskyCompose(StatsFormat.shareText(stats)))
        }
        .buttonStyle(SkyButtonStyle(fullWidth: true, minHeight: 52))
    }

    private static func tiles(_ stats: GlobalStats) -> [StatsTileData] {
        var tiles = [
            StatsTileData(value: NumberFormat.grouped(stats.totalCount), label: "Total flushes"),
            StatsTileData(value: StatsFormat.decimal(stats.flushesPerDay), label: "Flushes per day"),
            StatsTileData(value: NumberFormat.grouped(stats.totalFlushers), label: "Total flushers"),
            StatsTileData(value: NumberFormat.grouped(stats.monthlyActiveFlushers), label: "Monthly active flushers"),
            StatsTileData(value: StatsFormat.decimal(stats.dailyActiveFlushers), label: "Daily active flushers (avg)"),
        ]
        // Only when the payload carries it: a missing key is not a zero.
        if let newFlushers = stats.newFlushers {
            tiles.append(StatsTileData(value: NumberFormat.grouped(newFlushers), label: "New flushers (30 days)"))
        }
        return tiles
    }

    /// Reads the shared fundraiser store, so it cannot disagree with the bar
    /// beneath it. Without a total it says what is true without a number.
    private var raisedSentence: Text {
        if let total = app.fundraiser.total {
            return Text("Flushers have put ")
                + Text(Fundraiser.formatUsd(total.raisedUsd))
                    .font(.flushes(.title2, .bold))
                    .foregroundColor(Palette.skyText)
                + Text(" toward \(Fundraiser.orgName).")
        }
        return Text("Flushers are raising money for \(Fundraiser.orgName).")
    }

    private var trendsHeading: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                trendsTitle
                trendsWindow
                Spacer(minLength: 0)
            }
            VStack(alignment: .leading, spacing: 8) {
                trendsTitle
                trendsWindow
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var trendsTitle: some View {
        Text("Emoji trends")
            .font(.headline2)
            .foregroundStyle(Palette.ink)
            .lineLimit(1)
            .fixedSize()
    }

    private var trendsWindow: some View {
        Text("last 30 days vs the 30 before")
            .font(.flushes(.caption, .bold))
            .foregroundStyle(Palette.ink2)
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
            .background(Capsule().fill(Palette.skySofter))
            .background(Capsule().fill(Palette.shadowTint).offset(y: 2))
    }
}

/// `/api/bluesky/stats`, once on arrival and again on Refresh.
@MainActor
@Observable
final class StatsScreenModel {
    private(set) var stats: GlobalStats?
    private(set) var loading = true
    private(set) var error: String?

    @ObservationIgnored private var started = false
    @ObservationIgnored private var generation = 0

    /// The first load runs in a task of its own rather than the view's, so
    /// switching tabs mid-request does not cancel it.
    func startIfNeeded(api: FlushesAPI) {
        guard !started else { return }
        started = true
        Task { await load(api: api) }
    }

    /// The Refresh button, which swaps the page for the loader as the website's does.
    func refresh(api: FlushesAPI) {
        Task { await load(api: api) }
    }

    /// `showLoader: false` is pull to refresh, where the system spinner is
    /// already the loading state and the page stays put underneath it.
    func load(api: FlushesAPI, showLoader: Bool = true) async {
        generation += 1
        let mine = generation
        if showLoader { loading = true }
        error = nil
        do {
            let result = try await api.globalStats()
            guard mine == generation else { return }
            stats = result
            loading = false
        } catch {
            guard mine == generation else { return }
            loading = false
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = error.displayMessage
        }
    }
}

/// Formatting the page does that FlushesKit has no helper for.
enum StatsFormat {
    /// `Number.prototype.toLocaleString()` on a figure that can carry a
    /// fraction, such as flushes per day: grouped, at most three decimals.
    static func decimal(_ value: Double) -> String {
        let formatter = NumberFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 3
        formatter.roundingMode = .halfUp
        return formatter.string(from: NSNumber(value: value)) ?? String(value)
    }

    /// A number as a JavaScript template literal prints it: no grouping, and
    /// no ".0" on a whole number.
    static func plain(_ value: Double) -> String {
        if value.isFinite, value == value.rounded(), abs(value) < 1e15 {
            return String(Int(value))
        }
        return String(value)
    }

    /// `2026-08` as `Aug 2026`, pinned to en-US like the website's `monthLabel`.
    static func month(_ key: String) -> String {
        RollUp.formatMonthKey(key, withYear: true, locale: Locale(identifier: "en_US"))
    }

    /// What Share These Stats composes. The link stays on production.
    static func shareText(_ stats: GlobalStats) -> String {
        "\(stats.totalCount) flushes by \(stats.totalFlushers) people on @flushes.app. \(stats.monthlyActiveFlushers) of them flushed in the last month, \(plain(stats.dailyActiveFlushers)) on an average day. https://flushes.app/stats"
    }
}

/// The quiet well every empty section on the page uses (`.noDataMessage`).
struct StatsNoDataMessage: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.flushes(.body, .semibold))
            .italic()
            .foregroundStyle(Palette.ink3)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 24)
            .padding(.horizontal, 16)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Palette.skySofter))
    }
}

/// One section of the page: a panel card at the extra-large radius.
private struct StatsPanel<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
    }
}

private struct StatsTileData {
    let value: String
    let label: String
}

/// Two tiles to a row, each row as tall as its tallest label.
private struct StatsTileGrid: View {
    let tiles: [StatsTileData]

    var body: some View {
        Grid(horizontalSpacing: 12, verticalSpacing: 12) {
            ForEach(Array(stride(from: 0, to: tiles.count, by: 2)), id: \.self) { start in
                GridRow {
                    StatsTile(tile: tiles[start])
                    if start + 1 < tiles.count {
                        StatsTile(tile: tiles[start + 1])
                    }
                }
            }
        }
    }
}

/// A number tile. It looks pressable and is not, so a tap gets soap and a pop
/// (`src/lib/useSoapTap.ts`) and nothing is added for VoiceOver.
private struct StatsTile: View {
    let tile: StatsTileData

    @Environment(AppModel.self) private var app
    @State private var bubbles = 0

    var body: some View {
        VStack(spacing: 4) {
            Text(tile.value)
                .font(.system(.largeTitle, design: .rounded, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(Palette.skyText)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            Text(tile.label)
                .font(.flushes(.caption, .bold))
                .foregroundStyle(Palette.ink3)
                .multilineTextAlignment(.center)
        }
        .padding(.vertical, 16)
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .card(radius: Radius.lg, padding: 0, fill: Palette.skySofter)
        .overlay { SoapBubbles(trigger: bubbles, count: 6) }
        .contentShape(Rectangle())
        .onTapGesture {
            bubbles += 1
            app.play(.pop)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The monthly chart: a recessed well of pill bars, the busiest month picked
/// out in the darker blue. VoiceOver reads it as one image with the website's
/// description.
private struct StatsMonthlyChart: View {
    let points: [DayCount]

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var grown = false

    private static let wellHeight: CGFloat = 176
    private static let barMinWidth: CGFloat = 10
    private static let barGap: CGFloat = 4

    var body: some View {
        let maxCount = points.map(\.count).max() ?? 0

        VStack(spacing: 12) {
            bars(maxCount: maxCount)
                .padding(.top, 20)
                .padding(.horizontal, 16)
                .padding(.bottom, 12)
                .frame(height: Self.wellHeight)
                .well(radius: Radius.lg, padding: 0)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(accessibilityDescription)
                .accessibilityAddTraits(.isImage)

            HStack(spacing: 12) {
                Chip(text: StatsFormat.month(points[0].date))
                Spacer(minLength: 0)
                Chip(text: StatsFormat.month(points[points.count - 1].date))
            }
        }
        .onAppear { grown = true }
    }

    /// Scrolls sideways only when the months no longer fit at their minimum width.
    private func bars(maxCount: Int) -> some View {
        GeometryReader { proxy in
            let needed = CGFloat(points.count) * Self.barMinWidth + CGFloat(max(0, points.count - 1)) * Self.barGap
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .bottom, spacing: Self.barGap) {
                    ForEach(Array(points.enumerated()), id: \.offset) { index, point in
                        bar(point, index: index, maxCount: maxCount, plotHeight: proxy.size.height)
                    }
                }
                .frame(width: max(proxy.size.width, needed), height: proxy.size.height, alignment: .bottom)
            }
            .scrollDisabled(needed <= proxy.size.width)
        }
    }

    private func bar(_ point: DayCount, index: Int, maxCount: Int, plotHeight: CGFloat) -> some View {
        let share: CGFloat = point.count <= 0 || maxCount <= 0 ? 0 : min(1, CGFloat(point.count) / CGFloat(maxCount))
        let busiest = share >= 1
        return Capsule()
            .fill(busiest ? Palette.skyText : Palette.sky)
            .background {
                if busiest {
                    Capsule().fill(Palette.panel).padding(-3)
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: plotHeight * share)
            .scaleEffect(x: 1, y: grown || reduceMotion ? 1 : 0, anchor: .bottom)
            .animation(
                reduceMotion ? nil : Animation.spring(response: 0.6, dampingFraction: 0.72).delay(Double(min(index, 8)) * 0.03),
                value: grown
            )
    }

    private var accessibilityDescription: String {
        let busiest = points.dropFirst().reduce(points[0]) { $1.count > $0.count ? $1 : $0 }
        let unit = busiest.count == 1 ? "flush" : "flushes"
        return "Flushes per month, \(StatsFormat.month(points[0].date)) to \(StatsFormat.month(points[points.count - 1].date)). "
            + "Busiest month: \(NumberFormat.grouped(busiest.count)) \(unit) in \(StatsFormat.month(busiest.date))."
    }
}
