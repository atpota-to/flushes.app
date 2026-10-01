import FlushesKit
import Foundation
import Observation

/// Settings, and the machinery that makes them the same on the person's other
/// devices. Mirrored from `src/lib/preferences-context.tsx`.
///
/// Two copies of the truth here rather than the website's three: what is on
/// screen (also written to UserDefaults on every change) and the
/// `im.flushing.preferences` record. A change applies at once and is published
/// afterwards; a record newer than the local copy replaces it on arrival.
/// Nothing is merged, as on the website.
@MainActor
@Observable
final class PreferencesModel {
    /// Where a setting stands with the copy in the repo.
    enum SyncState: Equatable {
        /// Nobody is signed in: nothing to sync with and nothing wrong.
        case local
        case syncing
        case synced
        /// The session predates `repo:im.flushing.preferences`.
        case upgrade
        case error
    }

    /// How long a burst of changes settles before it is published. Pruning an
    /// emoji palette is thirty taps, and a write per tap would be thirty
    /// putRecords to arrive at one record.
    static let debounce: Duration = .milliseconds(1200)

    private(set) var value: Preferences
    private(set) var syncState: SyncState = .local

    @ObservationIgnored private var writer: RepoWriter?
    @ObservationIgnored private var published: Preferences?
    @ObservationIgnored private var publishTask: Task<Void, Never>?
    @ObservationIgnored private var loadedFor: String?

    init() {
        value = Preferences.decode(UserDefaults.standard.data(forKey: LocalFlags.preferences))
    }

    var flushEmojis: [String] { value.visibleFlushEmojis }
    var reactionEmojis: [String] { value.visibleReactionEmojis }

    // MARK: Changing

    /// Change one or more settings. Applies at once; syncs when it can.
    func update(_ change: (inout Preferences) -> Void) {
        var next = value
        change(&next)
        next.updatedAt = ISODate.now()
        let soundChanged = next.sound != value.sound
        commitLocal(next)
        if soundChanged { SoundPlayer.shared.enabled = next.sound }
        schedulePublish(next)
    }

    /// Everything back to how it ships.
    func reset() {
        update { $0 = .default }
    }

    private func commitLocal(_ next: Preferences) {
        value = next
        UserDefaults.standard.set(next.encoded(), forKey: LocalFlags.preferences)
    }

    // MARK: Publishing

    private func schedulePublish(_ next: Preferences) {
        guard writer != nil else { return }
        publishTask?.cancel()
        publishTask = Task { [weak self] in
            try? await Task.sleep(for: Self.debounce)
            guard !Task.isCancelled else { return }
            await self?.publish(next)
        }
    }

    private func publish(_ next: Preferences) async {
        guard let writer else { return }
        if let published, published.sameSettings(as: next) { return }
        syncState = .syncing
        do {
            let updatedAt = try await writer.writePreferences(next)
            published = next
            // Adopt the timestamp the record carries, unless the settings moved
            // on while the write was in flight: a change made mid-request must
            // not be backdated and then lose to another device.
            if value.sameSettings(as: next) {
                var adopted = value
                adopted.updatedAt = updatedAt
                commitLocal(adopted)
            }
            syncState = .synced
        } catch {
            syncState = error.isScopeUpgrade ? .upgrade : .error
        }
    }

    // MARK: Reading the repo

    /// Once per session. A settings record changes when a person changes it,
    /// so there is nothing worth polling for.
    func sessionChanged(writer: RepoWriter?, grantedScope: String) async {
        self.writer = writer
        guard let writer else {
            syncState = .local
            loadedFor = nil
            published = nil
            publishTask?.cancel()
            return
        }
        guard loadedFor != writer.did else { return }
        loadedFor = writer.did
        published = nil

        // Ask what this session may do before doing it, so the explanation
        // comes before the mistake rather than after.
        if !grantedScope.isEmpty, !Scopes.grantsCollection(grantedScope, NSID.preferences) {
            syncState = .upgrade
            return
        }

        syncState = .syncing
        guard let remote = await writer.readPreferences() else {
            // Nothing published yet. Local settings become the first record
            // only if they are a real choice: untouched defaults are not worth
            // writing to somebody's repo for having opened the app.
            if !value.updatedAt.isEmpty { schedulePublish(value) }
            syncState = .synced
            return
        }
        guard loadedFor == writer.did else { return }
        published = remote
        let current = value
        let winner = Preferences.newer(local: current, remote: remote)
        if winner == current {
            if !current.sameSettings(as: remote) { schedulePublish(current) }
        } else {
            commitLocal(winner)
            SoundPlayer.shared.enabled = winner.sound
        }
        syncState = .synced
    }

}
