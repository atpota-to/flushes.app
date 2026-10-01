import FlushesKit
import SwiftUI

/// Every flush ever posted, rolling as more arrive. From
/// `src/components/FlushTicker.tsx` and `src/components/LiveOdometer.tsx`.
///
/// Renders nothing if the seed never arrives: a counter stuck at zero is a
/// worse answer than no counter.
struct AboutFlushTicker: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var model = AboutTickerModel()
    @State private var onScreen = false

    init() {}

    var body: some View {
        VStack {
            if !model.seedFailed {
                AboutOdometer(
                    value: model.count,
                    label: "flushes and counting",
                    loading: model.loading,
                    spoken: model.spoken
                )
            }
        }
        .onAppear {
            onScreen = true
            model.start(api: app.api)
            model.setLive(scenePhase == .active)
        }
        .onDisappear {
            onScreen = false
            model.setLive(false)
        }
        .onChange(of: scenePhase) { _, phase in
            model.setLive(onScreen && phase == .active)
        }
    }
}

/// The count as two numbers, because they arrive from different places and in
/// either order: `seed` is what the index held when the page opened, `delta`
/// is everything Jetstream has reported since. A create that lands before the
/// seed is therefore not lost.
@MainActor
@Observable
final class AboutTickerModel {
    private(set) var seed: Int?
    private(set) var seedFailed = false
    private(set) var delta = 0
    /// The total as VoiceOver was last given it, at most once every ten
    /// seconds, so a busy stream never floods it.
    private(set) var spoken = 0

    /// Which flushes have already moved the count, and which way. The socket
    /// is rebuilt on every return to the foreground, and a frame repeated
    /// across that seam would otherwise count twice.
    @ObservationIgnored private var applied: [String: Int] = [:]
    @ObservationIgnored private var seeding = false
    @ObservationIgnored private var streamTask: Task<Void, Never>?
    @ObservationIgnored private var jetstream: JetstreamClient?
    @ObservationIgnored private var lastSpokenAt: Date?
    @ObservationIgnored private var speakTask: Task<Void, Never>?

    static let announceInterval: TimeInterval = 10

    var loading: Bool { seed == nil }
    var count: Int { max(0, (seed ?? 0) + delta) }

    /// Seeds once. The stats route is cached for minutes server-side, so a
    /// later re-seed could hand back a smaller number than the one on screen.
    func start(api: FlushesAPI) {
        guard seed == nil, !seedFailed, !seeding else { return }
        seeding = true
        Task { [weak self] in
            let stats = try? await api.globalStats()
            guard let self else { return }
            self.seeding = false
            if let stats {
                self.seed = max(0, stats.totalCount)
                self.countChanged()
            } else {
                self.seedFailed = true
                self.setLive(false)
            }
        }
    }

    /// Holds the socket open only while the page is on screen and the app is
    /// in front. No cursor, so nothing is replayed.
    func setLive(_ live: Bool) {
        if live, !seedFailed {
            guard streamTask == nil else { return }
            let client = JetstreamClient()
            jetstream = client
            streamTask = Task { [weak self] in
                for await event in client.events() {
                    guard let self else { return }
                    if case .commit(let commit) = event {
                        self.handle(commit)
                    }
                }
            }
        } else {
            streamTask?.cancel()
            streamTask = nil
            jetstream?.stop()
            jetstream = nil
        }
    }

    /// Every create and delete in the collection, before any of the feed's
    /// filters, so a create and its later delete are always the same one either
    /// way. An update is not a new flush and is not counted.
    private func handle(_ commit: JetstreamCommit) {
        guard commit.collection == NSID.flush else { return }
        switch commit.operation {
        case .delete:
            apply(commit.uri, -1)
        case .create:
            if commit.record?.objectValue != nil { apply(commit.uri, 1) }
        case .update:
            break
        }
    }

    private func apply(_ uri: String, _ direction: Int) {
        guard applied[uri] != direction else { return }
        applied[uri] = direction
        delta += direction
        countChanged()
    }

    /// Nothing is spoken before the seed. After it, a change speaks at once if
    /// ten seconds have passed, and otherwise books one trailing update that
    /// reads the count when it fires.
    private func countChanged() {
        guard seed != nil, speakTask == nil else { return }
        let waited = lastSpokenAt.map { Date().timeIntervalSince($0) } ?? .infinity
        if waited >= Self.announceInterval {
            speak()
            return
        }
        let wait = Self.announceInterval - waited
        speakTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
            self?.speak()
        }
    }

    private func speak() {
        speakTask = nil
        lastSpokenAt = Date()
        spoken = count
    }
}

/// The digits as tiles, one capped porcelain chip per digit, each rolling to
/// its new value. Columns are keyed by their distance from the last digit, so
/// 999 becoming 1,000 adds a column at the front and leaves the rest alone.
/// Under Reduce Motion the digits change without rolling.
private struct AboutOdometer: View {
    let value: Int
    let label: String
    let loading: Bool
    let spoken: Int

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private struct Column: Identifiable {
        let id: Int
        let character: Character
    }

    private var columns: [Column] {
        let characters = Array(NumberFormat.grouped(value))
        return characters.enumerated().map { index, character in
            Column(id: characters.count - 1 - index, character: character)
        }
    }

    /// The throttled total, never the one on screen; see `AboutTickerModel.spoken`.
    private var spokenLabel: String {
        loading ? "Loading \(label)" : "\(NumberFormat.grouped(spoken)) \(label)"
    }

    var body: some View {
        VStack(spacing: 8) {
            if loading {
                // Roughly the box a seven-figure count will take, so nothing
                // under it moves when the number lands.
                SkeletonBlock(width: 190, height: 42)
            } else {
                // A step down in size when the row would not fit, as the
                // website steps down below 600px.
                ViewThatFits(in: .horizontal) {
                    number(.title, height: 42)
                    number(.title2, height: 36)
                    number(.title3, height: 32)
                }
            }
            Text(label)
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spokenLabel)
        .accessibilityAddTraits(.updatesFrequently)
    }

    private func number(_ style: Font.TextStyle, height: CGFloat) -> some View {
        let font = Font.system(style, design: .rounded, weight: .bold)
        return HStack(spacing: 5) {
            ForEach(columns) { column in
                if column.character.isNumber {
                    tile(column.character, font: font, height: height)
                } else {
                    // The grouping comma is the space between tiles, not a tile.
                    Text(String(column.character))
                        .font(font)
                        .foregroundStyle(Palette.ink3)
                        .frame(width: 9, height: height)
                }
            }
        }
        .fixedSize()
        .animation(reduceMotion ? nil : Animation.spring(response: 0.45, dampingFraction: 0.72), value: value)
    }

    private func tile(_ digit: Character, font: Font, height: CGFloat) -> some View {
        Text(String(digit))
            .font(font)
            .monospacedDigit()
            .foregroundStyle(Palette.ink)
            .contentTransition(.numericText(value: Double(value)))
            .padding(.horizontal, 7)
            .frame(height: height)
            .clipped()
            .background(
                RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                    .fill(Palette.panel)
                    .overlay(Gloss(strength: 0.6).clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)))
            )
            .background(
                RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                    .fill(Palette.shadowTint)
                    .offset(y: 2)
            )
    }
}
