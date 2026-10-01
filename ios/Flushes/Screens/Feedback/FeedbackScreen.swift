import FlushesKit
import Observation
import SwiftUI

/// The board's data, from the state in `src/app/feedback/page.tsx`: one fetch
/// of `/api/feedback/board`, and the adjustments made on this screen kept
/// apart from it (suggestions posted here, and the counts the reader's votes
/// have moved).
@MainActor
@Observable
final class FeedbackBoardModel {
    private(set) var data: BoardResponse?
    private(set) var failed = false
    private var started = false

    /// Suggestions filed on this screen, shown before the index catches up.
    var posted: [BoardItem] = []
    var nudges: [String: FeedbackNudge] = [:]

    /// The first fetch, once. Leaving the screen and coming back keeps what is
    /// here rather than asking again.
    func loadOnce(api: FlushesAPI) async {
        guard !started else { return }
        started = true
        await fetch(api: api)
    }

    /// Pull to refresh, standing in for reloading the page: what this screen
    /// had laid over the board goes, and the board is asked again.
    func reload(api: FlushesAPI) async {
        posted = []
        nudges = [:]
        started = true
        await fetch(api: api)
    }

    private func fetch(api: FlushesAPI) async {
        do {
            let response = try await api.feedbackBoard()
            data = response
            failed = false
        } catch {
            if Task.isCancelled {
                // Left before it answered; ask again on the way back.
                if data == nil { started = false }
                return
            }
            failed = true
        }
    }

    /// Posted first and then the fetched copies over them, so a fetch that
    /// did catch up replaces the optimistic row rather than doubling it. Then
    /// the nudges, sorted, and filtered by tag.
    func items(sort: Feedback.Sort, tag: String?) -> [BoardItem] {
        var merged: [String: BoardItem] = [:]
        for item in posted { merged[item.uri] = item }
        for item in data?.items ?? [] { merged[item.uri] = item }

        let adjusted = merged.values.map { item -> BoardItem in
            guard let nudge = nudges[item.uri] else { return item }
            let counts = nudge.applied(up: item.upvotes, down: item.downvotes)
            var copy = item
            copy.upvotes = counts.up
            copy.downvotes = counts.down
            return copy
        }

        let ranked = Feedback.sort(adjusted, by: sort)
        guard let tag else { return ranked }
        return ranked.filter { $0.tags.contains(tag) }
    }

    /// Every tag the board offers, plus any a suggestion carries that it no
    /// longer declares, so no row is left that nothing can filter to.
    var tagOptions: [SpaceTag] {
        var options: [SpaceTag] = []
        for tag in data?.space?.tags ?? [] where !options.contains(where: { $0.value == tag.value }) {
            options.append(tag)
        }
        for item in data?.items ?? [] {
            for value in item.tags where !options.contains(where: { $0.value == value }) {
                options.append(SpaceTag(value: value, label: value))
            }
        }
        return options
    }
}

/// The feedback board, from `src/app/feedback/page.tsx`: a heading, the
/// paragraph about where a suggestion goes, the composer, the sort and tag
/// controls, and the suggestions with their votes.
@MainActor
struct FeedbackScreen: View {
    @Environment(AppModel.self) private var app

    @State private var board = FeedbackBoardModel()
    @State private var votes = FeedbackVotes()
    @State private var sort: Feedback.Sort = .top
    @State private var tag: String?

    init() {}

    private var signedIn: Bool { app.auth.isSignedIn }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                header
                explainer
                content
            }
            .padding(16)
            .readableWidth()
        }
        .scrollDismissesKeyboard(.interactively)
        .screenBackground()
        .navigationTitle(Feedback.title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await board.loadOnce(api: app.api) }
        // Runs on every appearance, so the arrows match the repo after a vote
        // cast on a permalink, and again when the account changes.
        .task(id: app.auth.did) { await votes.load(writer: app.auth.writer) }
        .refreshable {
            await board.reload(api: app.api)
            await votes.load(writer: app.auth.writer)
        }
    }

    // MARK: Header

    private var header: some View {
        VStack(spacing: 8) {
            Text(Feedback.title)
                .font(.display)
                .foregroundStyle(Palette.skyText)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(Feedback.lead)
                .font(.flushes(.title3, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 8)
    }

    private var explainer: some View {
        Text(Feedback.explainer)
            .font(.flushes(.footnote, .medium))
            .foregroundStyle(Palette.ink3)
            .multilineTextAlignment(.center)
            .lineSpacing(3)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 8)
            .card(radius: Radius.lg, padding: 12, fill: Palette.panel2, lift: 2)
    }

    // MARK: Content

    @ViewBuilder private var content: some View {
        let data = board.data
        let indexAvailable = data?.indexAvailable ?? true

        if data == nil && !board.failed {
            FeedbackBoardSkeleton()
        } else if let space = data?.space {
            FeedbackComposer(space: space) { posted in
                board.posted.insert(optimisticItem(posted), at: 0)
            }

            controls

            if let message = votes.errorMessage {
                Notice(tone: .bad, text: message)
            }

            let items = board.items(sort: sort, tag: tag)
            if items.isEmpty {
                Text(emptyMessage(indexAvailable: indexAvailable))
                    .feedbackNoticeCard()
            } else {
                ForEach(items) { item in
                    FeedbackItemRow(
                        item: item,
                        held: votes.votes[item.uri],
                        pending: votes.pending.contains(item.uri),
                        signedIn: signedIn,
                        onVote: { direction in
                            Task { await vote(item, direction) }
                        }
                    )
                }

                // Said out loud: the route ranks everything before it
                // truncates, but this is still not all of it.
                if let data, data.total > items.count, tag == nil {
                    Text("Showing \(items.count) of \(data.total).")
                        .font(.flushes(.caption, .semibold))
                        .foregroundStyle(Palette.ink3)
                        .monospacedDigit()
                        .frame(maxWidth: .infinity)
                }
            }
        } else {
            Text(indexAvailable && !board.failed ? Feedback.unconfigured : Feedback.unavailable)
                .feedbackNoticeCard()
        }
    }

    private func emptyMessage(indexAvailable: Bool) -> String {
        if !indexAvailable || board.failed { return Feedback.unavailable }
        if tag != nil { return "Nothing filed under that yet." }
        return Feedback.empty
    }

    /// The sorts first, since they change what is at the top, then the tag
    /// filter when the board has any tags.
    private var controls: some View {
        VStack(alignment: .leading, spacing: 12) {
            FlowLayout(spacing: 8) {
                ForEach(Feedback.Sort.allCases) { mode in
                    Button(mode.label) { sort = mode }
                        .buttonStyle(FeedbackPillStyle(picked: sort == mode))
                        .accessibilityAddTraits(sort == mode ? .isSelected : [])
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Sort suggestions")

            let options = board.tagOptions
            if !options.isEmpty {
                FlowLayout(spacing: 8) {
                    Button("All") { tag = nil }
                        .buttonStyle(FeedbackPillStyle(picked: tag == nil))
                        .accessibilityAddTraits(tag == nil ? .isSelected : [])
                    ForEach(options) { option in
                        Button(option.label) {
                            tag = tag == option.value ? nil : option.value
                        }
                        .buttonStyle(FeedbackPillStyle(picked: tag == option.value))
                        .accessibilityAddTraits(tag == option.value ? .isSelected : [])
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Filter by kind")
            }
        }
    }

    // MARK: Actions

    /// The row a suggestion filed here shows until the board catches up.
    /// Nothing is known about the author beyond the DID, so the byline falls
    /// back to it.
    private func optimisticItem(_ posted: FeedbackComposer.Posted) -> BoardItem {
        BoardItem(
            uri: posted.ref.uri,
            cid: posted.ref.cid,
            author: FeedbackAuthor(did: app.auth.did ?? ""),
            title: posted.title,
            body: posted.body.isEmpty ? nil : posted.body,
            tags: posted.tags,
            createdAt: ISODate.now(),
            imageCount: 0,
            upvotes: 0,
            downvotes: 0,
            replyCount: 0,
            status: nil
        )
    }

    /// The count moves only when the write landed; a failure has already put
    /// the arrow back.
    private func vote(_ item: BoardItem, _ direction: VoteDirection) async {
        guard let delta = await votes.cast(item.ref, direction, writer: app.auth.writer) else {
            if votes.error?.isSessionExpired == true { app.auth.sessionExpired() }
            return
        }
        var nudge = board.nudges[item.uri] ?? FeedbackNudge()
        nudge.add(delta)
        board.nudges[item.uri] = nudge
    }
}

/// Three card-shaped blanks while the first fetch is in flight, from
/// `BoardSkeleton` in `src/app/feedback/page.tsx`.
struct FeedbackBoardSkeleton: View {
    var body: some View {
        VStack(spacing: 12) {
            ForEach(0..<3, id: \.self) { _ in
                HStack(alignment: .top, spacing: 12) {
                    RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                        .fill(Palette.skeleton)
                        .frame(width: 44, height: 60)
                    VStack(alignment: .leading, spacing: 8) {
                        SkeletonBlock(width: 200, height: 18)
                        SkeletonBlock(height: 13)
                        SkeletonBlock(width: 110, height: 12)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .card(radius: Radius.lg, padding: 16)
            }
        }
        .accessibilityHidden(true)
    }
}
