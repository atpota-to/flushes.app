import FlushesKit
import Observation
import SwiftUI

/// How far a reader's votes have moved a suggestion's two counts in this
/// screen, laid over whatever the route returned. From the `nudges` state in
/// `src/app/feedback/page.tsx` and `nudge` in `src/components/FeedbackThread.tsx`.
struct FeedbackNudge: Equatable {
    var up = 0
    var down = 0

    mutating func add(_ other: FeedbackNudge) {
        up += other.up
        down += other.down
    }

    /// The counts with this laid over them, clamped at zero as the website
    /// clamps them.
    func applied(up upvotes: Int, down downvotes: Int) -> (up: Int, down: Int) {
        (max(0, upvotes + up), max(0, downvotes + down))
    }
}

/// Which suggestions the signed-in person has voted on, and how to change
/// that, from `src/lib/useFeedbackVotes.ts`. One per screen, as the website
/// keeps one per page.
///
/// The person's own repo is the source of truth for which arrow is pressed,
/// because the index the counts come from lags by seconds.
@MainActor
@Observable
final class FeedbackVotes {
    /// Subject URI to the direction held. Empty while loading and when signed out.
    private(set) var votes: [String: VoteDirection] = [:]
    /// Subject URIs with a write in flight.
    private(set) var pending: Set<String> = []
    /// The last write failure, cleared by the next attempt.
    private(set) var error: Error?

    var errorMessage: String? {
        guard let error else { return nil }
        let message = error.displayMessage
        return message.isEmpty ? "Could not save your vote." : message
    }

    /// Read the person's votes from their repo. A failed read leaves the
    /// arrows unpressed rather than raising anything, as the website does.
    func load(writer: RepoWriter?) async {
        guard let writer else {
            votes = [:]
            return
        }
        let mine = await writer.listMyVotes()
        guard !Task.isCancelled else { return }
        votes = mine
    }

    /// Cast, change or clear a vote. Pressing the direction already held
    /// clears it. Optimistic: the arrow moves at once and is rolled back to
    /// what the repo still holds if the write fails.
    ///
    /// Returns how the counts should move when the write landed, and nil when
    /// it did not (the caller then leaves the number alone).
    func cast(_ subject: StrongRef, _ direction: VoteDirection, writer: RepoWriter?) async -> FeedbackNudge? {
        guard let writer else { return nil }

        let held = votes[subject.uri]
        let next: VoteDirection? = held == direction ? nil : direction

        error = nil
        pending.insert(subject.uri)
        votes[subject.uri] = next
        defer { pending.remove(subject.uri) }

        do {
            _ = try await writer.castVote(subject: subject, direction: next)
            let delta = VoteDirection.delta(held: held, next: next)
            return FeedbackNudge(up: delta.up, down: delta.down)
        } catch {
            votes[subject.uri] = held
            self.error = error
            return nil
        }
    }
}
