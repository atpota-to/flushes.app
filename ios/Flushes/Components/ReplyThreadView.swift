import FlushesKit
import SwiftUI

/// The conversation under a flush, from `src/components/ReplyThread.tsx`.
///
/// Rows arrive in pre-order (each reply followed by its own subtree) and are
/// drawn in that order, indented by depth up to four levels; deeper replies
/// say whom they answer instead of indenting further.
struct ReplyThreadView: View {
    let root: StrongRef

    @Environment(AppModel.self) private var app
    @State private var text = ""
    @State private var targetUri: String?
    @State private var busy = false
    @State private var localError: Error?
    @State private var confirmingUri: String?
    @State private var deletingUri: String?
    @FocusState private var composerFocused: Bool

    static let maxIndentDepth = 4
    static let skeletonRows = 3
    static let excerptChars = 60
    static let oversizeCodeUnits = 4 * ReplyLimits.maxBytes

    private var thread: InteractionStore.Thread? { app.interactions.threads[root.uri] }
    private var signedIn: Bool { app.auth.isSignedIn }
    private var viewerDid: String? { app.auth.did }

    /// De-duplicated and with empty texts dropped, as the website does.
    private var rows: [HydratedReply] {
        var seen = Set<String>()
        return (thread?.replies ?? []).filter { reply in
            guard !reply.uri.isEmpty, !reply.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !seen.contains(reply.uri) else { return false }
            seen.insert(reply.uri)
            return true
        }
    }

    private var targetReply: HydratedReply? {
        targetUri.flatMap { uri in rows.first { $0.uri == uri } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading
            list
            if signedIn {
                composer
            } else {
                signedOutLine
            }
            if localError?.isScopeUpgrade == true {
                ScopeUpgradeNotice(
                    title: "Sign out and back in to enable replies",
                    message: "Replies are new, and permission to write them is fixed when you sign in. Your session predates them, so your server is refusing to store one until you authorise again. Nothing you have posted is affected."
                )
            } else if let localError {
                Text(localError.displayMessage)
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.bad)
            }
        }
        .card(radius: Radius.lg, padding: 16)
    }

    // MARK: Heading and list

    private var heading: some View {
        HStack(spacing: 8) {
            Text("💬").accessibilityHidden(true)
            Text(rows.isEmpty ? "Replies" : "\(NumberFormat.grouped(rows.count)) \(rows.count == 1 ? "reply" : "replies")")
                .font(.headline3)
                .foregroundStyle(Palette.ink)
        }
        .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var list: some View {
        if thread?.loading == true, rows.isEmpty {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(0..<Self.skeletonRows, id: \.self) { _ in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            SkeletonBlock(width: 110, height: 12)
                            SkeletonBlock(width: 56, height: 10)
                        }
                        SkeletonBlock(height: 12)
                        SkeletonBlock(width: 200, height: 12)
                    }
                }
            }
            .accessibilityElement()
            .accessibilityLabel("Loading replies")
        } else if rows.isEmpty {
            Text(signedIn ? "No replies yet. Say something." : "No replies yet.")
                .font(.flushes(.subheadline, .medium))
                .foregroundStyle(Palette.ink3)
        } else {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(rows) { reply in
                    row(reply)
                }
            }
        }
    }

    private func name(_ reply: HydratedReply) -> String {
        FlushText.authorName(handle: reply.authorHandle, did: reply.authorDid)
    }

    private func row(_ reply: HydratedReply) -> some View {
        let depth = max(0, reply.depth)
        let indent = min(depth, Self.maxIndentDepth)
        let mine = viewerDid.map { !$0.isEmpty && reply.authorDid == $0 } ?? false
        let parent = depth > Self.maxIndentDepth ? rows.first(where: { $0.uri == reply.parentUri }) : nil
        let emoji = (reply.emoji?.count == 1) ? reply.emoji : nil
        let created = ISODate.parse(reply.createdAt) != nil ? reply.createdAt : nil

        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                AuthorLink(handle: reply.authorHandle, did: reply.authorDid, font: .flushes(.footnote, .bold))
                if let created {
                    Text("·").foregroundStyle(Palette.ink3).accessibilityHidden(true)
                    RelativeTime(iso: created)
                        .font(.flushes(.caption, .semibold))
                        .foregroundStyle(Palette.ink3)
                }
                if mine {
                    Chip(text: "You", foreground: Palette.skyText, background: Palette.skySoft)
                }
            }
            if let parent {
                Text("Replying to \(name(parent))")
                    .font(.flushes(.caption, .semibold))
                    .foregroundStyle(Palette.ink3)
            }
            (Text(emoji.map { "\($0) " } ?? "") + Text(reply.text))
                .font(.flushes(.subheadline, .medium))
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
            actions(for: reply, mine: mine, created: created)
        }
        .padding(.leading, CGFloat(indent) * 16)
        .overlay(alignment: .leading) {
            if indent > 0 {
                Capsule()
                    .fill(Palette.skySoft)
                    .frame(width: 3)
                    .padding(.leading, CGFloat(indent) * 16 - 10)
            }
        }
        .padding(8)
        .background(
            RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                .fill(targetUri == reply.uri ? Palette.skySofter : .clear)
        )
    }

    @ViewBuilder
    private func actions(for reply: HydratedReply, mine: Bool, created: String?) -> some View {
        HStack(spacing: 14) {
            if signedIn {
                Button("Reply") {
                    targetUri = reply.uri
                    localError = nil
                    composerFocused = true
                }
                .accessibilityLabel("Reply to \(name(reply))")
            } else {
                Button("Sign in to reply") { app.router.signIn() }
                    .accessibilityLabel("Sign in to reply to \(name(reply))")
            }
            if mine {
                if confirmingUri == reply.uri {
                    Text("Delete this reply?")
                        .font(.flushes(.caption, .bold))
                        .foregroundStyle(Palette.ink2)
                    Button("Cancel") {
                        if deletingUri == nil { confirmingUri = nil }
                    }
                    .accessibilityLabel("Keep this reply")
                    Button(deletingUri == reply.uri ? "Deleting…" : "Yes, delete") {
                        Task { await delete(reply.uri) }
                    }
                    .foregroundStyle(Palette.bad)
                    .accessibilityLabel("Yes, delete this reply")
                } else {
                    Button("Delete") { confirmingUri = reply.uri }
                        .accessibilityLabel(created.map { "Delete your reply from \(TimeFormat.relative($0))" } ?? "Delete your reply")
                }
            }
        }
        .font(.flushes(.caption, .bold))
        .foregroundStyle(Palette.skyText)
        .buttonStyle(.borderless)
    }

    // MARK: Composer

    private struct Measurement {
        let oversize: Bool
        let graphemes: Int
        let bytes: Int
    }

    private var measured: Measurement {
        if text.utf16.count > Self.oversizeCodeUnits { return Measurement(oversize: true, graphemes: 0, bytes: 0) }
        return Measurement(oversize: false, graphemes: ReplyLimits.countGraphemes(text), bytes: text.utf8.count)
    }

    private var blockedMessage: String? {
        let m = measured
        if m.oversize { return "That is far too long to send." }
        if m.graphemes > ReplyLimits.maxGraphemes {
            return "\(NumberFormat.grouped(m.graphemes - ReplyLimits.maxGraphemes)) over the \(NumberFormat.grouped(ReplyLimits.maxGraphemes)) character limit."
        }
        if m.bytes > ReplyLimits.maxBytes { return "Too long to send. Emoji count for several characters each." }
        return nil
    }

    private var canSubmit: Bool {
        signedIn && !busy && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && blockedMessage == nil
    }

    private func excerpt(_ text: String) -> String {
        let flat = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let units = Array(flat.utf16)
        guard units.count > Self.excerptChars else { return flat }
        return String(decoding: units[0..<Self.excerptChars], as: UTF16.self) + "…"
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let target = targetReply {
                HStack(alignment: .top) {
                    (Text("Replying to ") + Text(name(target)).bold() + Text(" “\(excerpt(target.text))”"))
                        .font(.flushes(.caption, .medium))
                        .foregroundStyle(Palette.ink2)
                    Spacer()
                    Button("Cancel") {
                        targetUri = nil
                        composerFocused = true
                    }
                    .font(.flushes(.caption, .bold))
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Stop replying to \(name(target))")
                }
                .padding(10)
                .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Palette.skySofter))
            }
            Text(targetReply.map { "Your reply to \(name($0))" } ?? "Add a reply")
                .font(.flushes(.footnote, .bold))
                .foregroundStyle(Palette.ink2)
            TextField("Say something", text: $text, axis: .vertical)
                .lineLimit(3...8)
                .font(.flushes(.body, .medium))
                .padding(12)
                .background(
                    RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                        .fill(Palette.panel2)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                                .stroke(blockedMessage != nil ? Palette.bad : Palette.skySoft, lineWidth: 2)
                        )
                )
                .focused($composerFocused)
                .disabled(busy)
                .accessibilityLabel(targetReply.map { "Your reply to \(name($0))" } ?? "Add a reply")
            HStack {
                Text(measured.oversize ? "Over \(NumberFormat.grouped(ReplyLimits.maxGraphemes))" : "\(NumberFormat.grouped(measured.graphemes)) / \(NumberFormat.grouped(ReplyLimits.maxGraphemes))")
                    .font(.flushes(.caption, .semibold))
                    .foregroundStyle(blockedMessage != nil ? Palette.bad : Palette.ink3)
                    .monospacedDigit()
                Spacer()
                Button(busy ? "Posting…" : "Reply") {
                    Task { await submit() }
                }
                .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
                .disabled(!canSubmit)
            }
            if let blockedMessage {
                Text("⚠ \(blockedMessage)")
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.bad)
            }
        }
    }

    private var signedOutLine: some View {
        (Text("Sign in").foregroundStyle(Palette.skyText).bold() + Text(" to join the thread. Replies live in your own Atmosphere account, so they are yours to delete."))
            .font(.flushes(.footnote, .medium))
            .foregroundStyle(Palette.ink2)
            .onTapGesture { app.router.signIn() }
            .accessibilityAddTraits(.isButton)
    }

    // MARK: Actions

    private func submit() async {
        guard canSubmit else {
            composerFocused = true
            return
        }
        busy = true
        localError = nil
        defer { busy = false }
        let parent = targetReply?.strongRef ?? root
        do {
            try await app.interactions.reply(to: root, text: text.trimmingCharacters(in: .whitespacesAndNewlines), parent: parent)
            text = ""
            targetUri = nil
            Haptics.success()
        } catch {
            localError = error
            if error.isSessionExpired { app.auth.sessionExpired() }
        }
    }

    private func delete(_ uri: String) async {
        guard deletingUri == nil else { return }
        deletingUri = uri
        localError = nil
        defer { deletingUri = nil }
        do {
            try await app.interactions.deleteReply(uri, root: root.uri)
            confirmingUri = nil
        } catch {
            localError = error
        }
    }
}
