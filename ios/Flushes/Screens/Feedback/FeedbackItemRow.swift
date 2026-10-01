import FlushesKit
import SwiftUI

/// One suggestion as a row on the board, from `src/components/FeedbackItem.tsx`.
///
/// The whole card opens the permalink; the vote arrows and the author's name
/// are their own controls on top of it, so a row is three destinations and
/// pressing an arrow never navigates.
struct FeedbackItemRow: View {
    let item: BoardItem
    let held: VoteDirection?
    let pending: Bool
    let signedIn: Bool
    let onVote: (VoteDirection) -> Void

    @Environment(AppModel.self) private var app

    /// `/feedback/<handle or DID>/<rkey>`, as `discussionPath` builds it, or
    /// nil for a URI that does not split.
    private var route: Route? {
        guard let parts = AtURI(item.uri) else { return nil }
        return .feedbackThread(handle: item.author.handle ?? parts.repo, rkey: parts.rkey)
    }

    private var replyLabel: String {
        item.replyCount == 1 ? "1 reply" : "\(item.replyCount) replies"
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            FeedbackVoteControl(
                score: item.score,
                held: held,
                pending: pending,
                signedIn: signedIn,
                label: item.title,
                compact: true,
                onVote: onVote,
                onSignIn: { app.router.signIn() }
            )

            VStack(alignment: .leading, spacing: 8) {
                Text(item.title)
                    .font(.headline3)
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(route == nil ? [] : .isLink)
                    .accessibilityAction {
                        if let route { app.router.open(route) }
                    }

                // Two lines and then cut: the board is an index and the
                // permalink is the document.
                if let excerpt = item.body {
                    Text(excerpt)
                        .font(.flushes(.subheadline, .medium))
                        .foregroundStyle(Palette.ink3)
                        .lineLimit(2)
                }

                FlowLayout(spacing: 8) {
                    if let status = item.status, status.state != .open {
                        FeedbackStatusChip(state: status.state)
                    }
                    ForEach(Array(item.tags.enumerated()), id: \.offset) { _, tag in
                        FeedbackTagPill(value: tag)
                    }
                    if item.replyCount > 0 {
                        HStack(spacing: 4) {
                            Image(systemName: "bubble.left")
                                .font(.system(size: 12, weight: .semibold))
                                .accessibilityHidden(true)
                            Text(String(item.replyCount))
                                .monospacedDigit()
                        }
                        .font(.flushes(.caption, .semibold))
                        .foregroundStyle(Palette.ink3)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(replyLabel)
                    }
                    FeedbackByline(author: item.author, createdAt: item.createdAt)
                        .frame(maxWidth: 260, alignment: .leading)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .card(radius: Radius.lg, padding: 16)
        .contentShape(Rectangle())
        .onTapGesture {
            if let route { app.router.open(route) }
        }
        .accessibilityElement(children: .contain)
    }
}
