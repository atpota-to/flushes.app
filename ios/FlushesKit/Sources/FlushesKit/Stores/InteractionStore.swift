import Foundation
import Observation

/// Reactions and replies for every flush on screen, shared by the feed, the
/// profile and the permalink. Mirrored from `src/lib/useFlushInteractions.ts`
/// and the thread handling in the feed page.
///
/// One difference in bookkeeping, not in behaviour: the website holds the
/// viewer's own reaction as a delta that two components each apply and then
/// reconcile when a sheet closes. Here there is one store, so the count is
/// kept as "everybody but the viewer" plus "what the viewer currently
/// believes", which gives the same numbers without the reconciliation step.
@MainActor
@Observable
public final class InteractionStore {
    public struct ViewerReaction: Hashable {
        public var uri: String
        public var emoji: String
    }

    /// The viewer's reaction while a write is in the air.
    public struct PendingReaction: Hashable {
        public var seq: Int
        public var emoji: String?
    }

    public enum Failure: Equatable {
        case scopeUpgrade
        case message(String)

        public init(_ error: Error) {
            self = error.isScopeUpgrade ? .scopeUpgrade : .message(error.displayMessage)
        }
    }

    /// What a sheet learned about one flush's reactions, with the viewer's own
    /// records taken out (they are added back from what the viewer believes).
    public struct ReactionDetail: Hashable {
        public var others: [HydratedReaction]
        public var othersTotal: Int
        public var othersByEmoji: [String: Int]
    }

    public struct Thread: Hashable {
        public var replies: [HydratedReply] = []
        public var loading = false
        public var loaded = false
        /// The replies route answered `indexAvailable: false`, or not at all.
        public var repliesUnavailable = false
    }

    private let api: FlushesAPI
    @ObservationIgnored private var writer: RepoWriter?

    public private(set) var counts: [String: InteractionCounts] = [:]
    public private(set) var ordinals: [String: Int] = [:]
    public private(set) var myReactions: [String: ViewerReaction] = [:]
    public private(set) var pending: [String: PendingReaction] = [:]
    public private(set) var failures: [String: Failure] = [:]
    public private(set) var details: [String: ReactionDetail] = [:]
    public private(set) var threads: [String: Thread] = [:]
    /// Flushes the batch route was asked about and could not answer for.
    public private(set) var unanswered: Set<String> = []

    /// The viewer's reactions as their repo held them when the session began.
    /// The index has had time to count these, so they are subtracted from the
    /// batch totals to get "everybody else".
    @ObservationIgnored private var initialMine: [String: String] = [:]
    @ObservationIgnored private var seq = 0
    @ObservationIgnored private var latestAction: [String: Int] = [:]
    /// The create still in the air per flush, so a reaction taken straight back
    /// can wait for the record it has to delete. Never throws: the error is
    /// carried in the result for the one caller that reports it.
    @ObservationIgnored private var pendingCreate: [String: Task<Result<String, Error>, Never>] = [:]
    @ObservationIgnored private var askedFor: Set<String> = []
    @ObservationIgnored private var askQueue: [String] = []
    @ObservationIgnored private var drainTask: Task<Void, Never>?
    /// Replies written or deleted on this device, so a re-read from an index
    /// that lags by seconds does not undo them.
    @ObservationIgnored private var localReplies: [String: [HydratedReply]] = [:]
    @ObservationIgnored private var deletedReplies: Set<String> = []

    public init(api: FlushesAPI) {
        self.api = api
    }

    public var viewerDid: String? { writer?.did }

    // MARK: Session

    public func viewerChanged(writer: RepoWriter?) {
        let previous = self.writer?.did
        self.writer = writer
        guard previous != writer?.did else { return }
        myReactions = [:]
        pending = [:]
        failures = [:]
        initialMine = [:]
        latestAction = [:]
        pendingCreate = [:]
        localReplies = [:]
        deletedReplies = []
        guard let writer else { return }
        Task { await loadMyReactions(writer) }
    }

    /// What the viewer has already reacted to, from their own repo rather than
    /// the index, which lags their writes by seconds.
    private func loadMyReactions(_ writer: RepoWriter) async {
        guard let mine = try? await writer.listMyReactions(), self.writer?.did == writer.did else { return }
        var newest: [String: HydratedReaction] = [:]
        for reaction in mine {
            if let held = newest[reaction.subjectUri], held.createdAt >= reaction.createdAt { continue }
            newest[reaction.subjectUri] = reaction
        }
        var confirmed: [String: ViewerReaction] = [:]
        for (subject, reaction) in newest {
            confirmed[subject] = ViewerReaction(uri: reaction.uri, emoji: reaction.emoji)
            initialMine[subject] = reaction.emoji
        }
        // Writes made while the list was loading win over it.
        myReactions = confirmed.merging(myReactions) { _, written in written }
    }

    // MARK: Batched counts

    /// Ask about any flush on screen not yet asked about. Pending rows (written
    /// on this device a moment ago) are skipped: the index has nothing yet.
    public func queue(_ entries: [FlushEntry]) {
        for entry in entries {
            guard !askedFor.contains(entry.uri), AtURI(entry.uri)?.collection == NSID.flush else { continue }
            askedFor.insert(entry.uri)
            askQueue.append(entry.uri)
        }
        guard !askQueue.isEmpty, drainTask == nil else { return }
        drainTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(Int(FlushInteractions.batchDelay * 1000)))
            self?.drain()
        }
    }

    private func drain() {
        drainTask = nil
        let queued = askQueue
        askQueue = []
        stride(from: 0, to: queued.count, by: FlushInteractions.batchSize).forEach { start in
            let batch = Array(queued[start..<min(start + FlushInteractions.batchSize, queued.count)])
            Task { await loadBatch(batch) }
        }
    }

    private func loadBatch(_ uris: [String]) async {
        async let countsResult = try? api.interactions(uris)
        async let ordinalsResult = try? api.ordinals(uris)
        // An absent key means "could not ask", not zero, so the row says less.
        let fetched = await countsResult ?? nil
        if let fetched {
            counts.merge(fetched) { _, new in new }
        }
        let answered = Set(fetched?.keys.map { $0 } ?? [])
        for uri in uris {
            if answered.contains(uri) { unanswered.remove(uri) } else { unanswered.insert(uri) }
        }
        if let fetched = await ordinalsResult {
            ordinals.merge(fetched) { _, new in new }
        }
    }

    /// Forget which rows were asked about, so pull-to-refresh re-reads them.
    public func refresh(_ entries: [FlushEntry]) {
        for entry in entries { askedFor.remove(entry.uri) }
        queue(entries)
    }

    // MARK: Reading

    /// What the viewer believes their reaction is: the write in flight, or the
    /// confirmed record.
    public func viewerEmoji(_ uri: String) -> String? {
        if let flight = pending[uri] { return flight.emoji }
        return myReactions[uri]?.emoji
    }

    public func isPending(_ uri: String) -> Bool { pending[uri] != nil }

    private func viewerCount(_ uri: String) -> Int { viewerEmoji(uri) == nil ? 0 : 1 }

    /// Reactions from everybody but the viewer, or nil when nobody could say.
    private func othersTotal(_ uri: String) -> Int? {
        if let detail = details[uri] { return detail.othersTotal }
        guard let row = counts[uri] else { return nil }
        return max(0, row.reactions - (initialMine[uri] == nil ? 0 : 1))
    }

    /// The reaction total to show, or nil when it is not known.
    public func reactionTotal(_ uri: String) -> Int? {
        othersTotal(uri).map { $0 + viewerCount(uri) }
    }

    /// Distinct people who reacted, as far as anybody knows.
    public func reactorTotal(_ uri: String) -> Int? {
        guard let row = counts[uri] else {
            return details[uri].map { Set($0.others.map(\.authorDid)).count + viewerCount(uri) }
        }
        let others = max(0, row.reactors - (initialMine[uri] == nil ? 0 : 1))
        let fromDetail = details[uri].map { Set($0.others.map(\.authorDid)).count } ?? 0
        return max(others, fromDetail) + viewerCount(uri)
    }

    public func replyTotal(_ uri: String) -> Int? {
        counts[uri]?.replies
    }

    /// Per-emoji tally including the viewer's current belief.
    public func tally(_ uri: String) -> [String: Int] {
        var tally: [String: Int]
        if let detail = details[uri] {
            tally = detail.othersByEmoji
        } else {
            tally = [:]
            for entry in counts[uri]?.byEmoji ?? [] where ReactionEmoji.isRenderable(entry.emoji) {
                tally[entry.emoji] = max(0, entry.count)
            }
            if let initial = initialMine[uri], let held = tally[initial] {
                tally[initial] = max(0, held - 1)
            }
        }
        if let mine = viewerEmoji(uri) { tally[mine, default: 0] += 1 }
        return tally.filter { $0.value > 0 }
    }

    /// The counts a sheet shows, assembled from the pieces above.
    public func displayCounts(_ uri: String) -> InteractionCounts? {
        guard let total = reactionTotal(uri) else { return nil }
        let byEmoji = tally(uri)
            .map { EmojiCount(emoji: $0.key, count: $0.value) }
            .sorted { $0.count != $1.count ? $0.count > $1.count : $0.emoji < $1.emoji }
        return InteractionCounts(
            reactions: total,
            reactors: reactorTotal(uri) ?? 0,
            replies: counts[uri]?.replies ?? 0,
            byEmoji: byEmoji
        )
    }

    public func reactors(_ uri: String) -> [HydratedReaction] {
        details[uri]?.others ?? []
    }

    /// Whether the public index is not answering for this flush, so some
    /// reactions or replies may be missing: the thread's own read said so, or
    /// neither the batch count nor the sheet's reaction list could answer.
    public func indexDown(_ uri: String) -> Bool {
        if threads[uri]?.repliesUnavailable == true { return true }
        return unanswered.contains(uri) && details[uri] == nil
    }

    public func milestone(_ uri: String) -> Milestone? {
        Milestone.forOrdinal(ordinals[uri])
    }

    // MARK: Reacting

    public func clearFailure(_ uri: String) {
        failures[uri] = nil
    }

    private func markPending(_ uri: String, _ emoji: String?) -> Int {
        seq += 1
        latestAction[uri] = seq
        pending[uri] = PendingReaction(seq: seq, emoji: emoji)
        return seq
    }

    private func isLatest(_ uri: String, _ seq: Int) -> Bool { latestAction[uri] == seq }

    private func clearPending(_ uri: String, _ seq: Int) {
        if pending[uri]?.seq == seq { pending[uri] = nil }
    }

    /// React to a flush, or swap the reaction already on it. Optimistic: the
    /// row shows the new reaction at once and goes back if the write fails.
    public func react(_ subject: StrongRef, emoji: String) async {
        guard let writer else { return }
        let uri = subject.uri
        let previous = myReactions[uri]
        let replacing = previous == nil ? pendingCreate[uri] : nil
        failures[uri] = nil
        let seq = markPending(uri, emoji)

        let write = Task<Result<String, Error>, Never> {
            do {
                return .success(try await writer.createReaction(subject: subject, emoji: emoji).uri)
            } catch {
                return .failure(error)
            }
        }
        pendingCreate[uri] = write
        let result = await write.value
        if pendingCreate[uri] == write { pendingCreate[uri] = nil }

        let createdUri: String
        switch result {
        case .success(let uri):
            createdUri = uri
        case .failure(let error):
            // Back to whatever the last confirmed record says; the reaction
            // leaving the row is the report, and the sheet shows why.
            clearPending(uri, seq)
            failures[uri] = Failure(error)
            return
        }
        if isLatest(uri, seq) {
            myReactions[uri] = ViewerReaction(uri: createdUri, emoji: emoji)
        }
        clearPending(uri, seq)

        // Changing your mind: the new record is already on screen, so the old
        // one is removed afterwards, and a failure to remove it costs an extra
        // count rather than the reaction just asked for.
        let replacedUri: String?
        if let previous { replacedUri = previous.uri } else { replacedUri = try? await replacing?.value.get() }
        if let replacedUri, replacedUri != createdUri {
            try? await writer.deleteReaction(uri: replacedUri)
        }
    }

    /// Take back the reaction on a flush, confirmed or still in the air.
    public func unreact(_ subject: StrongRef) async {
        guard let writer else { return }
        let uri = subject.uri
        guard viewerEmoji(uri) != nil else { return }
        let existing = myReactions[uri]
        let flight = existing == nil ? pendingCreate[uri] : nil
        guard existing != nil || flight != nil else { return }
        failures[uri] = nil
        let seq = markPending(uri, nil)

        let recordUri: String?
        if let existing { recordUri = existing.uri } else { recordUri = try? await flight?.value.get() }
        guard let recordUri else {
            // The create failed, so there is nothing to remove.
            clearPending(uri, seq)
            return
        }
        do {
            try await writer.deleteReaction(uri: recordUri)
            if isLatest(uri, seq) { myReactions[uri] = nil }
            clearPending(uri, seq)
        } catch {
            clearPending(uri, seq)
            failures[uri] = Failure(error)
        }
    }

    /// The dial and the wells: pressing your own reaction takes it back.
    public func toggle(_ subject: StrongRef, emoji: String) async {
        if viewerEmoji(subject.uri) == emoji {
            await unreact(subject)
        } else {
            await react(subject, emoji: emoji)
        }
    }

    // MARK: Threads

    /// One flush's replies and reactors, read when its sheet opens. A failed
    /// half leaves the thread un-asked so opening the sheet again retries.
    public func loadThread(_ uri: String, force: Bool = false) async {
        if !force, let thread = threads[uri], thread.loaded || thread.loading { return }
        threads[uri, default: Thread()].loading = true
        async let repliesResult = try? api.replies(to: uri)
        async let reactionsResult = try? api.reactions(on: uri)
        let (replyList, reactionList) = await (repliesResult, reactionsResult)

        // An index that is down answers with empty lists; writing those over
        // what is on screen would read as everybody withdrawing at once.
        if let replyList, replyList.indexAvailable || !replyList.replies.isEmpty {
            threads[uri, default: Thread()].replies = merged(server: replyList.replies, root: uri)
        }
        threads[uri, default: Thread()].repliesUnavailable = replyList?.indexAvailable != true
        if let reactionList, reactionList.indexAvailable {
            absorb(reactionList, for: uri)
        }
        threads[uri, default: Thread()].loading = false
        threads[uri, default: Thread()].loaded = replyList != nil && reactionList != nil
    }

    private func absorb(_ list: FlushesAPI.ReactionList, for uri: String) {
        let viewer = viewerDid
        let others = list.reactions.filter { $0.authorDid != viewer }
        let viewerInList = list.reactions.count - others.count
        var byEmoji: [String: Int] = [:]
        if list.total > list.reactions.count, !list.byEmoji.isEmpty {
            // The list is truncated: start from the route's own tally.
            for entry in list.byEmoji { byEmoji[entry.emoji] = entry.count }
            for reaction in list.reactions where reaction.authorDid == viewer {
                byEmoji[reaction.emoji] = max(0, (byEmoji[reaction.emoji] ?? 0) - 1)
            }
        } else {
            for reaction in others where ReactionEmoji.isRenderable(reaction.emoji) {
                byEmoji[reaction.emoji, default: 0] += 1
            }
        }
        details[uri] = ReactionDetail(
            others: others,
            othersTotal: max(others.count, list.total - viewerInList),
            othersByEmoji: byEmoji.filter { $0.value > 0 }
        )
    }

    /// The index's thread plus anything written here that it has not seen yet,
    /// minus anything deleted here that it still has.
    private func merged(server: [HydratedReply], root: String) -> [HydratedReply] {
        var list = server.filter { !deletedReplies.contains($0.uri) }
        let present = Set(list.map(\.uri))
        let stillLocal = (localReplies[root] ?? []).filter { !present.contains($0.uri) }
        localReplies[root] = stillLocal
        for reply in stillLocal { list = FlushInteractions.insertReply(list, reply) }
        return list
    }

    /// Post a reply and show it straight away. Throws so the composer can keep
    /// the draft and explain.
    public func reply(to root: StrongRef, text: String, emoji: String? = nil, parent: StrongRef) async throws {
        guard let writer else { throw OAuthError.notSignedIn }
        let created = try await writer.createReply(text: text, emoji: emoji, root: root, parent: parent)
        let thread = threads[root.uri]?.replies ?? []
        let parentRow = thread.first { $0.uri == parent.uri }
        let reply = HydratedReply(
            uri: created.uri,
            cid: created.cid,
            authorDid: writer.did,
            authorHandle: nil,
            text: ContentFilter.sanitize(text.trimmingCharacters(in: .whitespacesAndNewlines)),
            emoji: emoji.map { ReactionEmoji.narrow($0) },
            rootUri: root.uri,
            parentUri: parent.uri,
            createdAt: ISODate.now(),
            depth: parent.uri == root.uri ? 0 : (parentRow.map { $0.depth + 1 } ?? 0)
        )
        localReplies[root.uri, default: []].append(reply)
        threads[root.uri, default: Thread()].replies = FlushInteractions.insertReply(thread, reply)
        // The route counts direct replies to the flush, so only those move it.
        if parent.uri == root.uri { nudgeReplies(root.uri, by: 1) }
    }

    public func deleteReply(_ replyUri: String, root: String) async throws {
        guard let writer else { throw OAuthError.notSignedIn }
        try await writer.deleteReply(uri: replyUri)
        deletedReplies.insert(replyUri)
        localReplies[root]?.removeAll { $0.uri == replyUri }
        let removed = threads[root]?.replies.first { $0.uri == replyUri }
        threads[root]?.replies.removeAll { $0.uri == replyUri }
        if removed?.parentUri == root { nudgeReplies(root, by: -1) }
    }

    private func nudgeReplies(_ uri: String, by delta: Int) {
        guard var row = counts[uri] else { return }
        row.replies = max(0, row.replies + delta)
        counts[uri] = row
    }

    /// A flush deleted on this device: drop what is held about it.
    public func forget(_ uri: String) {
        counts[uri] = nil
        details[uri] = nil
        threads[uri] = nil
        myReactions[uri] = nil
        pending[uri] = nil
    }
}
