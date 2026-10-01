import FlushesKit
import Foundation
import Observation

/// The home feed: the first page over HTTP, older pages on request, and new
/// flushes live from Jetstream on top. Mirrored from `src/app/(feed)/page.tsx`
/// and `src/lib/useFlushStream.ts`.
@MainActor
@Observable
final class FeedModel {
    enum StreamStatus { case connecting, live, offline }

    struct Row: Identifiable, Hashable {
        var entry: FlushEntry
        /// Written on this device and not yet returned by the feed route.
        var pending: Bool
        var id: String { entry.uri }
    }

    /// How long a live arrival keeps its droplet and its highlight.
    static let dropletDuration: Duration = .milliseconds(800)
    static let arrivalDuration: Duration = .seconds(4)
    /// The drip is throttled so a busy firehose is not a drum roll.
    static let dripThrottle: TimeInterval = 0.7
    /// A DID whose handle did not resolve is asked again after this long.
    static let resolveMissTTL: TimeInterval = 60

    private let api: FlushesAPI

    private(set) var entries: [FlushEntry] = []
    private(set) var pendingEntries: [FlushEntry] = []
    private(set) var nextCursor: String?
    private(set) var loading = true
    private(set) var refreshing = false
    private(set) var loadingMore = false
    private(set) var error: String?
    private(set) var streamStatus: StreamStatus = .connecting
    private(set) var arrivals: Set<String> = []
    private(set) var droplets: Set<String> = []
    /// A flush has been posted from this device this launch (for the one-time
    /// note under the composer).
    private(set) var hasFlushed = false
    /// "Flush updated successfully!" and the like, for three seconds.
    private(set) var actionSuccess: String?

    @ObservationIgnored private var loadedOnce = false
    @ObservationIgnored private var ownWrites: Set<String> = []
    @ObservationIgnored private var lastDripAt: Date = .distantPast
    @ObservationIgnored private var handleCache: [String: (handle: String?, at: Date)] = [:]
    @ObservationIgnored private var streamTask: Task<Void, Never>?
    @ObservationIgnored private var jetstream: JetstreamClient?
    @ObservationIgnored private var hasConnected = false
    @ObservationIgnored private var wasLive = false
    @ObservationIgnored private var fetchGeneration = 0

    init(api: FlushesAPI) {
        self.api = api
    }

    /// Pending rows first (unless the feed has caught up with them), then the
    /// feed, with anything outside the emoji palette left out.
    var rows: [Row] {
        let known = Set(entries.map(\.uri))
        let pending = pendingEntries.filter { !known.contains($0.uri) }.map { Row(entry: $0, pending: true) }
        return (pending + entries.map { Row(entry: $0, pending: false) }).filter { FlushEmoji.isAllowed($0.entry.emoji) }
    }

    func entry(_ uri: String) -> FlushEntry? {
        pendingEntries.first { $0.uri == uri } ?? entries.first { $0.uri == uri }
    }

    // MARK: Loading

    func loadIfNeeded() async {
        guard !loadedOnce else { return }
        loadedOnce = true
        await fetchLatest(mode: .replace)
    }

    enum FetchMode { case replace, merge }

    func fetchLatest(mode: FetchMode = .replace) async {
        if entries.isEmpty { loading = true } else { refreshing = true }
        error = nil
        fetchGeneration += 1
        let generation = fetchGeneration
        defer {
            if generation == fetchGeneration {
                loading = false
                refreshing = false
            }
        }
        do {
            let page = try await api.feed()
            guard generation == fetchGeneration else { return }
            let receivedUris = Set(page.entries.map(\.uri))
            if mode == .replace { nextCursor = page.nextCursor }
            if !entries.isEmpty {
                let current = Set(entries.map(\.uri)).union(pendingEntries.map(\.uri))
                let fresh = page.entries.filter { !current.contains($0.uri) }.map(\.uri)
                if !fresh.isEmpty { highlight(fresh, for: .seconds(2)) }
            }
            switch mode {
            case .replace: entries = page.entries
            case .merge: entries = FlushOrder.mergeByRecency(entries, page.entries)
            }
            pendingEntries.removeAll { receivedUris.contains($0.uri) }
        } catch {
            guard generation == fetchGeneration else { return }
            self.error = error.displayMessage
        }
    }

    func loadOlder() async {
        guard let cursor = nextCursor, !loadingMore else { return }
        loadingMore = true
        error = nil
        defer { loadingMore = false }
        do {
            let page = try await api.feed(before: cursor)
            nextCursor = page.nextCursor
            let held = Set(entries.map(\.uri))
            entries += page.entries.filter { !held.contains($0.uri) }
        } catch {
            self.error = error.displayMessage
        }
    }

    private func highlight(_ uris: [String], for duration: Duration) {
        arrivals.formUnion(uris)
        Task { [weak self] in
            try? await Task.sleep(for: duration)
            self?.arrivals.subtract(uris)
        }
    }

    /// A row that arrived live: a droplet briefly, a highlight a little longer.
    private func flagArrival(_ uri: String) {
        arrivals.insert(uri)
        droplets.insert(uri)
        Task { [weak self] in
            try? await Task.sleep(for: Self.dropletDuration)
            self?.droplets.remove(uri)
        }
        Task { [weak self] in
            try? await Task.sleep(for: Self.arrivalDuration)
            self?.arrivals.remove(uri)
        }
    }

    // MARK: Live

    /// Connect while the app is in front, disconnect when it is not.
    func setLive(_ active: Bool) {
        if active {
            guard streamTask == nil else { return }
            let client = JetstreamClient()
            jetstream = client
            streamStatus = .connecting
            streamTask = Task { [weak self] in
                for await event in client.events() {
                    guard let self else { return }
                    switch event {
                    case .status(let status): self.statusChanged(status)
                    case .commit(let commit): self.handle(commit)
                    }
                }
            }
        } else {
            streamTask?.cancel()
            streamTask = nil
            jetstream?.stop()
            jetstream = nil
            wasLive = false
            streamStatus = .offline
        }
    }

    private func statusChanged(_ status: JetstreamClient.Status) {
        switch status {
        case .live:
            streamStatus = .live
            guard !wasLive else { return }
            // Anything posted while the socket was down is not replayed, so a
            // reconnect re-reads the first page and merges it in.
            if hasConnected { Task { await fetchLatest(mode: .merge) } }
            hasConnected = true
            wasLive = true
        case .connecting:
            streamStatus = .connecting
            wasLive = false
        case .offline:
            streamStatus = .offline
            wasLive = false
        }
    }

    private func handle(_ commit: JetstreamCommit) {
        guard commit.collection == NSID.flush else { return }
        let uri = commit.uri
        switch commit.operation {
        case .delete:
            entries.removeAll { $0.uri == uri }
            pendingEntries.removeAll { $0.uri == uri }
        case .update, .create:
            guard let record = commit.record else { return }
            let raw = record["text"]?.stringValue ?? ""
            let emoji = record["emoji"]?.stringValue ?? ""
            guard let text = ContentFilter.moderate(raw), FlushEmoji.isAllowed(emoji) else { return }
            if commit.operation == .update {
                update(uri) { $0.text = text; $0.emoji = emoji }
                return
            }
            let createdAt = record["createdAt"]?.stringValue ?? ISODate.now()
            Task {
                // A row with no handle would have no profile link and no name,
                // so a DID that does not resolve is not shown.
                guard let handle = await resolveHandle(commit.did) else { return }
                let entry = FlushEntry(
                    id: uri,
                    uri: uri,
                    cid: commit.cid ?? "",
                    authorDid: commit.did,
                    authorHandle: handle,
                    text: text,
                    emoji: emoji,
                    createdAt: createdAt
                )
                arrived(entry)
            }
        }
    }

    private func arrived(_ entry: FlushEntry) {
        if !entries.contains(where: { $0.uri == entry.uri }) {
            entries = FlushOrder.insertByRecency(entries, entry)
        }
        pendingEntries.removeAll { $0.uri == entry.uri }
        if ownWrites.contains(entry.uri) { return }
        flagArrival(entry.uri)
        if Date().timeIntervalSince(lastDripAt) > Self.dripThrottle {
            lastDripAt = Date()
            SoundPlayer.shared.play(.drop)
        }
    }

    private func resolveHandle(_ did: String) async -> String? {
        if let cached = handleCache[did], cached.handle != nil || Date().timeIntervalSince(cached.at) < Self.resolveMissTTL {
            return cached.handle
        }
        let handle = (try? await api.verifiedHandle(did: did)) ?? nil
        handleCache[did] = (handle, Date())
        return handle
    }

    // MARK: Writing

    /// How long until this account may flush again, in ms; 0 means go ahead.
    func waitMs(for did: String?) -> Double {
        RateLimit.flushWaitMs([pendingEntries, entries], did: did, nowMs: FlushOrder.nowMs())
    }

    /// Why a post would be refused, before anything is sent.
    func checkBeforePost(text: String, did: String?) -> String? {
        guard did != nil else { return "Please sign in to post a flush." }
        if !text.isEmpty, let rejection = ContentFilter.postingRejection(text) { return rejection }
        let wait = waitMs(for: did)
        if wait > 0 { return RateLimit.message(waitMs: wait) }
        return nil
    }

    /// Post a flush and put it at the top straight away. Returns the entry.
    @discardableResult
    func post(typed: String, emoji: String, writer: RepoWriter, handle: String?) async throws -> FlushEntry {
        let text = FlushText.composedText(typed)
        let createdAt = ISODate.now()
        let created: StrongRef
        do {
            created = try await writer.createFlush(text: text, emoji: emoji, createdAt: createdAt)
        } catch {
            if error.isScopeUpgrade || error.isSessionExpired { throw error }
            throw FlushesError.invalid("Couldn’t post that flush: \(error.displayMessage)")
        }
        let entry = FlushEntry(
            id: created.uri,
            uri: created.uri,
            cid: created.cid,
            authorDid: writer.did,
            authorHandle: handle ?? entries.first { $0.authorDid == writer.did }?.authorHandle,
            text: text,
            emoji: emoji,
            createdAt: createdAt
        )
        ownWrites.insert(entry.uri)
        pendingEntries.insert(entry, at: 0)
        flagArrival(entry.uri)
        hasFlushed = true
        return entry
    }

    /// The viewer's handle resolved after they posted: put it on their rows.
    func viewerHandleResolved(did: String, handle: String) {
        guard pendingEntries.contains(where: { $0.authorDid == did && $0.authorHandle != handle }) else { return }
        pendingEntries = pendingEntries.map { entry in
            guard entry.authorDid == did else { return entry }
            var copy = entry
            copy.authorHandle = handle
            return copy
        }
    }

    func update(_ uri: String, _ change: (inout FlushEntry) -> Void) {
        if let i = entries.firstIndex(where: { $0.uri == uri }) { change(&entries[i]) }
        if let i = pendingEntries.firstIndex(where: { $0.uri == uri }) { change(&pendingEntries[i]) }
    }

    func remove(_ uri: String) {
        entries.removeAll { $0.uri == uri }
        pendingEntries.removeAll { $0.uri == uri }
    }

    /// Edit a flush in place; the original timestamp is kept.
    func edit(_ entry: FlushEntry, text: String, emoji: String, writer: RepoWriter) async throws {
        actionSuccess = nil
        try await writer.updateFlush(uri: entry.uri, text: text, emoji: emoji, originalCreatedAt: entry.createdAt)
        update(entry.uri) { $0.text = text; $0.emoji = emoji }
        flash("Flush updated successfully!")
    }

    func delete(_ entry: FlushEntry, writer: RepoWriter) async throws {
        actionSuccess = nil
        try await writer.deleteFlush(uri: entry.uri)
        remove(entry.uri)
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
