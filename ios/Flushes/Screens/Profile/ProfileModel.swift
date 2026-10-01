import FlushesKit
import Foundation
import Observation

/// Everything the profile screen loads, from `src/app/profile/[handle]/page.tsx`.
///
/// Two sources, as on the website. The flushes come straight from the
/// account's own repo (`com.atproto.repo.listRecords` on their PDS), and the
/// one headline total is counted from that crawl. The streak, the year grid,
/// the badges and the buddies come from `/api/flushes/profile-stats`, which
/// reads the index; the index drifts from the repo, so the screen names both
/// figures when they disagree by more than `indexDriftTolerance`.
@MainActor
@Observable
final class ProfileModel {
    struct EmojiStat: Hashable, Identifiable {
        let emoji: String
        let count: Int
        var id: String { emoji }
    }

    /// Ceiling on the crawl, so a PDS that hands back a cursor forever cannot
    /// keep the screen paging.
    static let maxRecords = 2000
    /// How many flushes the list shows before "Load more".
    static let pageSize = 25
    /// Past this many bars the activity chart draws them narrower.
    static let denseChartBars = 16
    /// How far the index may drift from the repo before the note names both.
    static let indexDriftTolerance = 0.01
    static let recordsPerPage = 100

    /// The handle or DID this screen was opened with.
    let identifier: String
    /// The same, trimmed, as the website's decoded path segment.
    let handle: String

    private(set) var entries: [FlushEntry] = []
    private(set) var visibleCount = ProfileModel.pageSize
    /// Records in the repo, counted as pages arrive. Includes records the read
    /// filter hides, so the list can be shorter than this.
    private(set) var totalCount = 0
    private(set) var loading = true
    /// The account's DID, once resolved.
    private(set) var did: String?
    private(set) var stats: ProfileStats?
    private(set) var statsFailed = false
    private(set) var profile: ActorProfile?
    private(set) var profileLoading = true
    private(set) var profileError: String?
    private(set) var error: String?
    /// The handle does not resolve: the not-found screen rather than an error.
    private(set) var handleNotFound = false
    private(set) var flushesPerDay: Double = 0
    private(set) var chart: ActivityChart?
    private(set) var rhythm = DayRhythm(dates: [])
    private(set) var emojiStats: [EmojiStat] = []
    private(set) var rollUp: RollUp?
    /// "Flush updated successfully!" and the like, for three seconds.
    private(set) var actionSuccess: String?

    /// The day the contribution grid is anchored to, read once, so the trim
    /// and the grid agree on what "today" is.
    let graphToday = Date()

    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var started = false
    @ObservationIgnored private var crawlTask: Task<Void, Never>?
    @ObservationIgnored private var profileTask: Task<Void, Never>?
    @ObservationIgnored private var statsTask: Task<Void, Never>?

    init(identifier: String) {
        self.identifier = identifier
        var trimmed = identifier.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("@") { trimmed.removeFirst() }
        handle = trimmed
    }

    var isDidAddress: Bool { handle.hasPrefix("did:") }

    // MARK: Loading

    /// Load once. The work runs in tasks this model owns rather than in the
    /// view's `.task`, so pushing a flush on top does not abort the crawl.
    func start(_ app: AppModel) {
        guard !started else { return }
        started = true
        begin(app)
    }

    /// Start over, for pull to refresh, and wait for the crawl to finish.
    func reload(_ app: AppModel) async {
        started = true
        begin(app)
        await crawlTask?.value
    }

    private func begin(_ app: AppModel) {
        generation += 1
        let current = generation
        crawlTask?.cancel()
        profileTask?.cancel()
        statsTask?.cancel()
        reset()
        profileTask = Task { [weak self] in
            guard let self else { return }
            await self.fetchProfile(app, current)
        }
        crawlTask = Task { [weak self] in
            guard let self else { return }
            await self.crawl(app, current)
        }
    }

    private func reset() {
        entries = []
        visibleCount = Self.pageSize
        totalCount = 0
        loading = true
        did = nil
        stats = nil
        statsFailed = false
        profile = nil
        profileLoading = true
        profileError = nil
        error = nil
        handleNotFound = false
        flushesPerDay = 0
        chart = nil
        rhythm = DayRhythm(dates: [])
        emojiStats = []
        rollUp = nil
    }

    /// The Bluesky profile: name, avatar, bio, pronouns. Optional to the page;
    /// a failure is one quiet line under the header.
    private func fetchProfile(_ app: AppModel, _ current: Int) async {
        do {
            let fetched = try await app.appView.profile(handle)
            guard current == generation else { return }
            profile = fetched
        } catch {
            guard current == generation else { return }
            profileError = error.displayMessage
        }
        if current == generation { profileLoading = false }
    }

    /// The index side: fired as soon as the DID is known, alongside the crawl.
    private func fetchStats(_ app: AppModel, did: String, _ current: Int) async {
        do {
            var fetched = try await app.api.profileStats(did: did)
            guard current == generation else { return }
            // Cut to the window the grid draws, so nothing totals days it does not show.
            fetched.days = ContributionGraph.daysInWindow(fetched.days, today: graphToday)
            stats = fetched
        } catch {
            guard current == generation else { return }
            statsFailed = true
        }
    }

    /// Handle to DID, DID to PDS, then every flush record, a page at a time.
    private func crawl(_ app: AppModel, _ current: Int) async {
        defer {
            if current == generation { loading = false }
        }
        do {
            let resolvedDid: String
            if isDidAddress {
                resolvedDid = handle
            } else {
                do {
                    resolvedDid = try await app.identity.resolveHandle(handle)
                } catch let failure as IdentityResolver.ResolutionError {
                    guard current == generation else { return }
                    if case .notFound = failure {
                        handleNotFound = true
                        return
                    }
                    throw failure
                }
            }
            guard current == generation else { return }
            did = resolvedDid
            statsTask = Task { [weak self] in
                guard let self else { return }
                await self.fetchStats(app, did: resolvedDid, current)
            }

            let pds: URL
            do {
                pds = try await app.identity.pdsEndpoint(for: resolvedDid)
            } catch let failure as IdentityResolver.ResolutionError {
                guard current == generation else { return }
                // A DID with no document is the same "nobody here" as a handle
                // that does not resolve.
                if case .notFound = failure, isDidAddress {
                    did = nil
                    handleNotFound = true
                    return
                }
                throw failure
            }

            var crawled: [FlushEntry] = []
            var fetched = 0
            var cursor: String? = nil
            var hasMore = true
            while hasMore {
                let page = try await app.publicRepo.listRecords(
                    pds: pds,
                    repo: resolvedDid,
                    collection: NSID.flush,
                    limit: Self.recordsPerPage,
                    cursor: cursor
                )
                guard current == generation else { return }
                let pageEntries = await Self.flushEntries(from: page.records, did: resolvedDid, handle: isDidAddress ? nil : handle)
                crawled += pageEntries
                entries += pageEntries
                totalCount += page.records.count
                fetched += page.records.count
                cursor = page.cursor
                hasMore = cursor != nil && page.records.count == Self.recordsPerPage && fetched < Self.maxRecords
            }

            summarise(crawled)
        } catch {
            guard current == generation else { return }
            let message = error.displayMessage
            self.error = message.isEmpty ? "Failed to load profile" : message
        }
    }

    /// Records as the list renders them, with anything the read filter hides
    /// left out. Off the main actor: a long history is a thousand or more
    /// texts through the content filter.
    nonisolated static func flushEntries(from records: [RepoRecord], did: String, handle: String?) async -> [FlushEntry] {
        records.compactMap { record in
            guard let text = ContentFilter.moderate(record.value["text"]?.stringValue ?? "") else { return nil }
            let emoji = record.value["emoji"]?.stringValue ?? ""
            return FlushEntry(
                id: record.uri,
                uri: record.uri,
                cid: record.cid,
                authorDid: did,
                authorHandle: handle,
                text: text,
                emoji: emoji.isEmpty ? FlushEmoji.default : emoji,
                createdAt: record.value["createdAt"]?.stringValue ?? ""
            )
        }
    }

    /// The roll-up, the favourite emoji, the dial, the average and the chart,
    /// all from the finished crawl.
    private func summarise(_ crawled: [FlushEntry]) {
        let dates = crawled.compactMap { ISODate.parse($0.createdAt) }

        rollUp = RollUp(entries: crawled)

        var order: [String] = []
        var counts: [String: Int] = [:]
        for entry in crawled {
            let trimmed = entry.emoji.trimmingCharacters(in: .whitespacesAndNewlines)
            let glyph = trimmed.isEmpty ? FlushEmoji.default : trimmed
            let key = FlushEmoji.isAllowed(glyph) ? glyph : FlushEmoji.default
            if counts[key] == nil { order.append(key) }
            counts[key, default: 0] += 1
        }
        // Busiest first; ties keep the order they were first seen in.
        let ranked: [(index: Int, stat: EmojiStat)] = order.enumerated().map { item in
            (index: item.offset, stat: EmojiStat(emoji: item.element, count: counts[item.element] ?? 0))
        }
        emojiStats = ranked
            .sorted { $0.stat.count != $1.stat.count ? $0.stat.count > $1.stat.count : $0.index < $1.index }
            .map { $0.stat }

        rhythm = DayRhythm(dates: dates)

        if dates.isEmpty {
            flushesPerDay = 0
            chart = nil
        } else {
            let calendar = Calendar.current
            let activeDays = Set(dates.map { calendar.startOfDay(for: $0) }).count
            flushesPerDay = (Double(dates.count) / Double(max(1, activeDays)) * 10).rounded() / 10
            chart = ActivityChart(dates: dates, today: Date())
        }
    }

    // MARK: Paging

    var visibleEntries: [FlushEntry] { Array(entries.prefix(visibleCount)) }

    var remainingCount: Int { max(0, entries.count - visibleCount) }

    /// Nothing to show yet: skeletons stand in for the rows that are coming.
    var showFeedSkeletons: Bool { loading && entries.isEmpty }

    func loadMore() {
        visibleCount += Self.pageSize
    }

    func entry(_ uri: String) -> FlushEntry? {
        entries.first { $0.uri == uri }
    }

    // MARK: Identity

    /// "Profile" for a DID address, else the handle from the address.
    var fallbackTitle: String { isDidAddress ? "Profile" : "@\(handle)" }

    var profileTitle: String {
        if let name = profile?.displayName, !name.isEmpty { return name }
        if let handle = profile?.handle { return "@\(handle)" }
        return fallbackTitle
    }

    var avatarInitial: String {
        var source = profile?.displayName ?? profile?.handle ?? handle
        if source.hasPrefix("@") { source.removeFirst() }
        return String(source.prefix(1)).uppercased()
    }

    /// The handle a flush permalink can be built from: the AppView's, or the
    /// address when it is a handle. Nil for a DID address until the profile
    /// has said what the handle is.
    var permalinkHandle: String? {
        profile?.handle ?? (isDidAddress ? nil : handle)
    }

    /// What each row prints as its author, and what the `.is` rule tests.
    var rowHandle: String { permalinkHandle ?? handle }

    /// Where "View account on" points.
    var externalActor: String { profile?.handle ?? profile?.did ?? handle }

    /// The handle "Share My Stats" links to.
    var shareHandle: String { profile?.handle ?? handle }

    func isOwnProfile(viewerDid: String?) -> Bool {
        guard let viewerDid, let resolved = self.did else { return false }
        return viewerDid == resolved
    }

    // MARK: Index block

    /// Gone when the index could not answer, or when there is no DID to ask
    /// about. Never zeroes it did not get from the index.
    var statsUnavailable: Bool { statsFailed || (error != nil && did == nil) }

    var statsLoading: Bool { stats == nil }

    var indexTotal: Int? { stats.map { max(0, $0.totalCount) } }

    /// Only once the crawl has finished, since the repo total climbs a page at
    /// a time until then.
    var showIndexDrift: Bool {
        guard !loading, let indexTotal = self.indexTotal else { return false }
        return Double(abs(indexTotal - totalCount)) > max(1, Double(totalCount) * Self.indexDriftTolerance)
    }

    /// What the author wrote, counted over the whole crawl.
    var authored: AuthoredText {
        AuthoredText(
            custom: entries.reduce(0) { $0 + (Achievements.isCustomFlushText($1.text) ? 1 : 0) },
            counted: entries.count
        )
    }

    var achievements: [Achievement] {
        guard let stats = self.stats else { return [] }
        return Achievements.compute(stats, authored: authored)
    }

    /// A chart whose busiest bucket is empty is nil, so the card can say so.
    var activityChart: ActivityChart? {
        guard let chart = self.chart, chart.max > 0, !chart.buckets.isEmpty else { return nil }
        return chart
    }

    // MARK: Editing

    func applyEdit(uri: String, text: String, emoji: String) {
        if let index = entries.firstIndex(where: { $0.uri == uri }) {
            entries[index].text = text
            entries[index].emoji = emoji
        }
        flash("Flush updated successfully!")
    }

    /// The total follows a deletion, since this screen shows its own.
    func applyDelete(uri: String) {
        entries.removeAll { $0.uri == uri }
        totalCount = max(0, totalCount - 1)
        flash("Flush deleted successfully!")
    }

    private func flash(_ message: String) {
        actionSuccess = message
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            if self?.actionSuccess == message { self?.actionSuccess = nil }
        }
    }
}
