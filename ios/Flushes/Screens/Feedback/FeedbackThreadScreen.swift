import FlushesKit
import Observation
import SwiftUI

/// One suggestion's data, from `src/app/feedback/[handle]/[rkey]/page.tsx` and
/// the state in `src/components/FeedbackThread.tsx`.
///
/// The website resolves the handle on its server and builds the URI there; the
/// app does the same here and then asks `/api/feedback/thread`, which refuses
/// anything not filed on this site's own board.
@MainActor
@Observable
final class FeedbackThreadModel {
    enum Address: Equatable {
        case resolving
        /// The handle does not resolve to an account.
        case notFound
        /// Resolving the handle failed for some other reason.
        case failed
        case resolved(String)
    }

    private(set) var address: Address = .resolving
    private(set) var data: ThreadResponse?
    private(set) var failed = false
    private var started = false

    /// Replies written on this screen, shown before the index catches up.
    var posted: [ThreadReply] = []
    var nudge = FeedbackNudge()

    func loadOnce(handle: String, rkey: String, identity: IdentityResolver, api: FlushesAPI) async {
        guard !started else { return }
        started = true
        await load(handle: handle, rkey: rkey, identity: identity, api: api)
    }

    func retry(handle: String, rkey: String, identity: IdentityResolver, api: FlushesAPI) async {
        address = .resolving
        started = true
        await load(handle: handle, rkey: rkey, identity: identity, api: api)
    }

    private func load(handle: String, rkey: String, identity: IdentityResolver, api: FlushesAPI) async {
        if case .resolved = address {
            await fetch(api: api)
            return
        }

        var identifier = handle.trimmingCharacters(in: .whitespacesAndNewlines)
        if identifier.hasPrefix("@") { identifier.removeFirst() }

        let did: String
        if identifier.hasPrefix("did:") {
            did = identifier
        } else {
            do {
                did = try await identity.resolveHandle(identifier)
            } catch is IdentityResolver.ResolutionError {
                address = .notFound
                return
            } catch {
                if Task.isCancelled {
                    started = false
                    return
                }
                address = .failed
                return
            }
        }

        address = .resolved(AtURI(repo: did, collection: Userinput.discussion, rkey: rkey).description)
        await fetch(api: api)
    }

    /// Ask the route again. Replies and votes made on this screen stay laid
    /// over the answer, as the website's Reload keeps them.
    func fetch(api: FlushesAPI) async {
        guard case .resolved(let uri) = address else { return }
        do {
            let response = try await api.feedbackThread(uri: uri)
            data = response
            failed = false
        } catch {
            if Task.isCancelled {
                if data == nil { started = false }
                return
            }
            failed = true
        }
    }

    /// The route's order is the thread's order and is kept exactly as it
    /// arrived; anything written here that the fetch has not caught up with is
    /// appended.
    var replies: [ThreadReply] {
        let fetched = data?.replies ?? []
        let known = Set(fetched.map(\.uri))
        return fetched + posted.filter { !known.contains($0.uri) }
    }
}

/// One suggestion, its status, and the conversation under it, from
/// `src/components/FeedbackThread.tsx`.
///
/// Replies are indented by depth up to three steps; a reply nested deeper
/// still appears directly under its parent, just not further in.
@MainActor
struct FeedbackThreadScreen: View {
    let handle: String
    let rkey: String

    @Environment(AppModel.self) private var app

    @State private var thread = FeedbackThreadModel()
    @State private var votes = FeedbackVotes()
    @State private var replyingTo: String?

    static let maxIndent = 3
    static let indentStep: CGFloat = 20

    init(handle: String, rkey: String) {
        self.handle = handle
        self.rkey = rkey
    }

    private var signedIn: Bool { app.auth.isSignedIn }

    var body: some View {
        content
            .navigationTitle(Feedback.title)
            .navigationBarTitleDisplayMode(.inline)
            .task { await thread.loadOnce(handle: handle, rkey: rkey, identity: app.identity, api: app.api) }
            .task(id: app.auth.did) { await votes.load(writer: app.auth.writer) }
    }

    @ViewBuilder private var content: some View {
        switch thread.address {
        case .notFound:
            ScrollView {
                StatusScreen(
                    emoji: "🚽",
                    title: "This stall is empty",
                    message: "There’s nothing at that address. The link may be mistyped, or the flush it pointed at may have been deleted by its author."
                ) {
                    Button("Back to the feed") { app.router.show(.feed) }
                        .buttonStyle(PanelButtonStyle(fullWidth: false))
                }
            }
            .screenBackground()
        case .failed:
            ScrollView {
                StatusScreen(
                    emoji: "🪠",
                    title: "Something’s clogged",
                    message: "This page hit an error on the way to your screen. Nothing you posted was lost, and a second attempt usually clears it."
                ) {
                    VStack(spacing: 12) {
                        Button("Try again") {
                            Task { await thread.retry(handle: handle, rkey: rkey, identity: app.identity, api: app.api) }
                        }
                        .buttonStyle(SkyButtonStyle(fullWidth: false))
                        Button("Back to the feed") { app.router.show(.feed) }
                            .buttonStyle(PanelButtonStyle(fullWidth: false))
                    }
                }
            }
            .screenBackground()
        case .resolving, .resolved:
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    page
                }
                .padding(16)
                .readableWidth()
            }
            .scrollDismissesKeyboard(.interactively)
            .screenBackground()
        }
    }

    @ViewBuilder private var page: some View {
        if let discussion = thread.data?.discussion {
            backLink
            card(discussion)
            repliesSection(discussion)
        } else if thread.data == nil && !thread.failed {
            FeedbackThreadSkeleton()
        } else {
            backLink
            Text(missingMessage)
                .feedbackNoticeCard()
        }
    }

    /// The two ways there can be no suggestion to show. Nothing here can tell
    /// a deleted suggestion from an address that never held one.
    private var missingMessage: String {
        if thread.data?.indexAvailable == false || thread.failed {
            return "Couldn’t reach the index this page reads from. Try again in a moment."
        }
        return "Nothing is at that address. If a suggestion was here, its author has deleted it."
    }

    /// "All feedback": back to the board when it is the screen underneath,
    /// and onto it otherwise (a link opened straight to this page).
    private var backLink: some View {
        Button {
            backToBoard()
        } label: {
            Label("All feedback", systemImage: "arrow.left")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.skyText)
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .background(Capsule().fill(Palette.panel))
                .background(Capsule().fill(Palette.shadowTint).offset(y: 2))
        }
        .buttonStyle(FeedbackPressStyle())
    }

    // MARK: The suggestion

    private func card(_ discussion: BoardItem) -> some View {
        let counts = thread.nudge.applied(up: discussion.upvotes, down: discussion.downvotes)

        return VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 16) {
                FeedbackVoteControl(
                    score: counts.up - counts.down,
                    held: votes.votes[discussion.uri],
                    pending: votes.pending.contains(discussion.uri),
                    signedIn: signedIn,
                    label: discussion.title,
                    onVote: { direction in
                        Task { await vote(discussion, direction) }
                    },
                    onSignIn: { app.router.signIn() }
                )

                VStack(alignment: .leading, spacing: 8) {
                    Text(discussion.title)
                        .font(.headline2)
                        .foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    FeedbackByline(
                        author: discussion.author,
                        createdAt: discussion.createdAt,
                        authorColor: Palette.ink2
                    )
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            if let text = discussion.body {
                FeedbackParagraphs(text: text)
            }

            if !discussion.tags.isEmpty || discussion.status != nil {
                FlowLayout(spacing: 8) {
                    if let status = discussion.status, status.state != .open {
                        FeedbackStatusChip(state: status.state, large: true)
                    }
                    ForEach(Array(discussion.tags.enumerated()), id: \.offset) { _, tag in
                        FeedbackTagPill(value: tag, large: true)
                    }
                }
            }

            // The board owner's answer, in its own block: a state with no
            // reason is worse than no status at all.
            if let status = discussion.status, let note = status.note {
                VStack(alignment: .leading, spacing: 8) {
                    Text(status.state.label)
                        .font(.flushes(.caption, .bold))
                        .kerning(0.4)
                        .textCase(.uppercase)
                        .foregroundStyle(Palette.skyText)
                    FeedbackParagraphs(text: note, font: .flushes(.subheadline, .medium))
                }
                .padding(.vertical, 12)
                .padding(.leading, 19)
                .padding(.trailing, 16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                        .fill(Palette.skySofter)
                        .overlay(alignment: .leading) {
                            Rectangle().fill(Palette.sky).frame(width: 3)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                )
            }

            // A count, not the images: they live on the author's own server
            // and this app does not fetch them.
            if discussion.imageCount > 0 {
                Text(attachmentLine(discussion.imageCount))
                    .font(.flushes(.caption, .semibold))
                    .foregroundStyle(Palette.ink3)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
        .card(radius: Radius.xl, padding: 16)
    }

    private func attachmentLine(_ count: Int) -> String {
        count == 1
            ? "1 image is attached to this record. Flushes doesn’t display it."
            : "\(count) images are attached to this record. Flushes doesn’t display them."
    }

    // MARK: Replies

    private func repliesSection(_ discussion: BoardItem) -> some View {
        let replies = thread.replies

        return VStack(alignment: .leading, spacing: 12) {
            Text(replyHeading(replies.count))
                .font(.headline3)
                .foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)

            if let message = votes.errorMessage {
                Notice(tone: .bad, text: message)
            }

            FeedbackReplyComposer(subject: discussion.ref, parent: nil) { reply in
                thread.posted.append(reply)
                replyingTo = nil
            }

            ForEach(replies) { reply in
                replyRow(reply, discussion: discussion)
            }

            if let data = thread.data, data.total > replies.count {
                HStack(spacing: 4) {
                    Text("Showing \(replies.count) of \(data.total).")
                    Button {
                        Task { await thread.fetch(api: app.api) }
                    } label: {
                        Text("Reload").underline()
                    }
                    .buttonStyle(.borderless)
                    .foregroundStyle(Palette.skyText)
                }
                .font(.flushes(.caption, .semibold))
                .foregroundStyle(Palette.ink3)
                .monospacedDigit()
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func replyHeading(_ count: Int) -> String {
        switch count {
        case 0: return "No replies yet"
        case 1: return "1 reply"
        default: return "\(count) replies"
        }
    }

    private func replyRow(_ reply: ThreadReply, discussion: BoardItem) -> some View {
        let depth = min(max(0, reply.depth), Self.maxIndent)
        let open = replyingTo == reply.uri

        return VStack(alignment: .leading, spacing: 8) {
            FeedbackByline(author: reply.author, createdAt: reply.createdAt, authorColor: Palette.ink2)

            FeedbackParagraphs(text: reply.body, font: .flushes(.subheadline, .medium))

            if signedIn {
                Button(open ? "Cancel" : "Reply") {
                    replyingTo = open ? nil : reply.uri
                }
                .buttonStyle(.borderless)
                .font(.flushes(.caption, .bold))
                .foregroundStyle(Palette.ink3)
                .frame(minHeight: 44)
                .accessibilityAddTraits(open ? .isSelected : [])
            }

            if open {
                FeedbackReplyComposer(subject: discussion.ref, parent: reply.ref, autoFocus: true) { written in
                    thread.posted.append(written)
                    replyingTo = nil
                }
            }
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                .fill(depth == 0 ? Palette.panel : Palette.panel2)
        )
        .background(
            RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                .fill(Palette.shadowTint)
                .offset(y: 2)
        )
        .padding(.leading, CGFloat(depth) * Self.indentStep)
    }

    // MARK: Actions

    private func vote(_ discussion: BoardItem, _ direction: VoteDirection) async {
        guard let delta = await votes.cast(discussion.ref, direction, writer: app.auth.writer) else {
            if votes.error?.isSessionExpired == true { app.auth.sessionExpired() }
            return
        }
        thread.nudge.add(delta)
    }

    private func backToBoard() {
        let tab = app.router.tab
        var path = app.router.paths[tab] ?? []
        if path.count >= 2, path[path.count - 2] == .feedback {
            path.removeLast()
            app.router.paths[tab] = path
        } else {
            app.router.open(.feedback)
        }
    }
}

/// The reply box, at the top of the thread and inline under a reply, from
/// `ReplyComposer` in `src/components/FeedbackThread.tsx`. One view for both,
/// so the two cannot drift apart on limits.
@MainActor
struct FeedbackReplyComposer: View {
    let subject: StrongRef
    let parent: StrongRef?
    var autoFocus = false
    let onPosted: (ThreadReply) -> Void

    @Environment(AppModel.self) private var app

    @State private var text = ""
    @State private var busy = false
    @State private var error: String?
    @State private var needsUpgrade = false
    @FocusState private var focused: Bool

    private var canSubmit: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !busy
    }

    var body: some View {
        if app.auth.isSignedIn {
            form
        } else if parent == nil {
            // Only at the top. Under a reply the button that opens this is
            // already hidden for somebody signed out.
            signedOut
        }
    }

    private var signedOut: some View {
        Button {
            app.router.signIn()
        } label: {
            (Text("Sign in").underline().foregroundColor(Palette.skyText).bold() + Text(" to reply.").foregroundColor(Palette.ink3))
                .font(.flushes(.subheadline, .semibold))
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.borderless)
        .padding(.vertical, 12)
        .padding(.horizontal, 16)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.panel))
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.shadowTint).offset(y: 2))
    }

    private var lineRange: ClosedRange<Int> { parent == nil ? 3...10 : 2...10 }
    private var placeholder: String { parent == nil ? "Add something" : "Reply to this" }
    private var fieldLabel: String { parent == nil ? "Reply to this suggestion" : "Reply to this reply" }

    private var form: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(placeholder, text: $text, axis: .vertical)
                .lineLimit(lineRange)
                .font(.flushes(.subheadline, .medium))
                .foregroundStyle(Palette.ink)
                .focused($focused)
                .disabled(busy)
                .feedbackFieldWell()
                .accessibilityLabel(fieldLabel)
                .onChange(of: text) { _, typed in
                    let capped = feedbackCapped(typed, to: Userinput.replyBody.bytes)
                    if capped != typed { text = capped }
                }
                .onAppear {
                    guard autoFocus else { return }
                    DispatchQueue.main.async { focused = true }
                }

            HStack {
                Spacer(minLength: 0)
                Button(busy ? "Posting…" : "Reply") {
                    Task { await submit() }
                }
                .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
                .disabled(!canSubmit)
            }

            if needsUpgrade {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Your session was never granted permission to reply on this board.")
                        .fixedSize(horizontal: false, vertical: true)
                    Button {
                        Task { await approve() }
                    } label: {
                        Text("Approve it").underline().bold()
                    }
                    .buttonStyle(.borderless)
                    .foregroundStyle(Palette.skyText)
                }
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.bad)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Palette.badSoft))
            } else if let error {
                Notice(tone: .bad, text: error)
            }
        }
    }

    private func submit() async {
        guard canSubmit, let writer = app.auth.writer else { return }
        busy = true
        error = nil
        needsUpgrade = false
        defer { busy = false }

        let cleanBody = text.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let written = try await writer.createFeedbackReply(subject: subject, parent: parent, body: cleanBody)
            onPosted(
                ThreadReply(
                    uri: written.uri,
                    cid: written.cid,
                    author: FeedbackAuthor(did: writer.did),
                    body: cleanBody,
                    parentUri: parent?.uri,
                    createdAt: ISODate.now(),
                    // One level in from whatever it answers; the next fetch
                    // works out the real depth.
                    depth: parent == nil ? 0 : 1
                )
            )
            text = ""
        } catch {
            if error.isScopeUpgrade {
                needsUpgrade = true
            } else {
                let message = error.displayMessage
                self.error = message.isEmpty ? "Could not post that reply." : message
            }
            if error.isSessionExpired { app.auth.sessionExpired() }
        }
    }

    private func approve() async {
        do {
            try await app.auth.reauthorize()
            needsUpgrade = false
            error = nil
        } catch {
            guard AuthModel.message(for: error) != nil else { return }
            needsUpgrade = false
            self.error = "Could not reach your server. Try again in a moment."
        }
    }
}

/// The permalink's loading shape, from `ThreadSkeleton` in
/// `src/components/FeedbackThread.tsx`.
struct FeedbackThreadSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 16) {
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(Palette.skeleton)
                    .frame(width: 52, height: 72)
                VStack(alignment: .leading, spacing: 8) {
                    SkeletonBlock(width: 240, height: 26)
                    SkeletonBlock(width: 120, height: 14)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            SkeletonBlock(height: 14)
            SkeletonBlock(width: 260, height: 14)
        }
        .card(radius: Radius.xl, padding: 20)
        .accessibilityHidden(true)
    }
}
