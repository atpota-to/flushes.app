import FlushesKit
import SwiftUI
import UIKit

/// One flush at its own address, from `src/app/flush/[handle]/[rkey]/page.tsx`,
/// `FlushPageClient.tsx` and `flush.module.css`.
///
/// Two blocks: the flush as a card (the feed's row given room, with its
/// milestone or donor sticker, its ordinal and a way to copy its link), and
/// under it the same reactions and replies the feed's sheet shows, open,
/// because a permalink is that expanded state arrived at directly.
///
/// The website has no edit control on this page; the pencil in the toolbar
/// opens the same editor the feed's rows do, for the viewer's own flush.
struct FlushPermalinkScreen: View {
    let handle: String
    let rkey: String

    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var model = FlushPermalinkModel()
    @State private var editing: FlushEntry?
    @State private var deleted = false
    @State private var copied = false
    @State private var copyStamp = 0

    init(handle: String, rkey: String) {
        self.handle = handle
        self.rkey = rkey
    }

    /// How long "Link copied" stays on the button.
    static let copyFeedback: Duration = .milliseconds(2500)

    var body: some View {
        content
            .screenBackground()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if let flush = model.flush {
                        if isOwn(flush) {
                            Button {
                                editing = flush.entry
                            } label: {
                                Image(systemName: "square.and.pencil")
                            }
                            .accessibilityLabel("Edit flush")
                            .accessibilityHint("Edit or delete this flush")
                        }
                        ShareLink(item: permalink(flush)) {
                            Label("Share", systemImage: "square.and.arrow.up")
                        }
                    }
                }
            }
            .task {
                await model.load(handle: handle, rkey: rkey, identity: app.identity, repo: app.publicRepo)
            }
            .task(id: model.flush?.entry.uri) {
                // Counts and the ordinal through the shared batch, then the
                // thread and who reacted, as the feed's sheet reads them.
                guard let entry = model.flush?.entry else { return }
                app.interactions.queue([entry])
                await app.interactions.loadThread(entry.uri)
            }
            .sheet(item: $editing, onDismiss: {
                // Deleted from the editor: there is nothing left to show here.
                if deleted { dismiss() }
            }) { entry in
                EditFlushSheet(
                    entry: entry,
                    onSave: { text, emoji in
                        try await save(entry, text: text, emoji: emoji)
                    },
                    onDelete: {
                        try await delete(entry)
                    }
                )
            }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            ScrollView {
                skeleton
                    .padding(16)
                    .readableWidth(704)
            }
        case .notFound:
            ScrollView {
                notFound
                    .padding(16)
                    .readableWidth(704)
            }
        case .failed:
            ScrollView {
                failed
                    .padding(16)
                    .readableWidth(704)
            }
        case .loaded(let flush):
            loaded(flush)
        }
    }

    // MARK: The page

    private func loaded(_ flush: PermalinkFlush) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: sizeClass == .regular ? 24 : 20) {
                card(flush)
                if indexDown(flush.entry.uri) {
                    indexNotice
                }
                EngagementView(entry: flush.entry)
            }
            .padding(16)
            .padding(.bottom, 24)
            .readableWidth(704)
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await reload(flush) }
    }

    /// The flush, and only the flush: whose it is, when, what it says, and
    /// the two things you do to a whole flush (read its ordinal, copy its
    /// link).
    private func card(_ flush: PermalinkFlush) -> some View {
        let uri = flush.entry.uri
        let ordinal = app.interactions.ordinals[uri]
        let milestone = app.interactions.milestone(uri)
        let milestonePlacement: StickerPlacement? = milestone == nil ? nil : StickerPlacement.forKey(uri)
        let donorPlacement: StickerPlacement? = app.donors.isDonor(flush.entry.authorDid)
            ? StickerPlacement.second(forKey: uri, first: milestonePlacement)
            : nil
        // The card makes room on whichever edge a sticker hangs off, so the
        // sticker does not sit on the words.
        let bands = [milestonePlacement, donorPlacement].compactMap { $0?.band }

        return VStack(alignment: .leading, spacing: 16) {
            head(flush, onMilestone: milestone != nil)

            let text = flush.bodyText
            if !text.isEmpty {
                Text(text)
                    .font(.flushes(sizeClass == .regular ? Font.TextStyle.title : Font.TextStyle.title2, .semibold))
                    .foregroundStyle(Palette.ink)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }

            footer(flush, ordinal: milestone == nil ? ordinal : nil)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, bands.contains(.top) ? 16 : 0)
        .padding(.bottom, bands.contains(.bottom) ? 16 : 0)
        .card(radius: Radius.xl, padding: sizeClass == .regular ? 20 : 16, fill: milestone == nil ? Palette.panel : Palette.warnSoft)
        // A milestone flush wears its row's soft double ring.
        .overlay(
            RoundedRectangle(cornerRadius: Radius.xl, style: .continuous)
                .stroke(milestone == nil ? Color.clear : Palette.panel, lineWidth: 2)
        )
        .background(
            RoundedRectangle(cornerRadius: Radius.xl + 5, style: .continuous)
                .fill(milestone == nil ? Color.clear : Palette.warnSoft)
                .padding(-5)
        )
        .sticker(milestoneSticker(milestone, placement: milestonePlacement))
        .sticker(donorSticker(donorPlacement))
    }

    private func head(_ flush: PermalinkFlush, onMilestone: Bool) -> some View {
        HStack(spacing: 16) {
            // The same fill the feed deals this flush, hashed from its URI.
            EmojiWell(emoji: flush.entry.emoji, tone: EmojiTone.tone(for: flush.entry.uri), size: sizeClass == .regular ? 80 : 64)

            VStack(alignment: .leading, spacing: 4) {
                Button {
                    app.router.open(.profile(flush.identity))
                } label: {
                    (Text(flush.authorLabel).foregroundStyle(Palette.skyText).fontWeight(.bold)
                        + Text(" flushed").foregroundStyle(Palette.ink2).fontWeight(.semibold))
                        .font(.flushes(sizeClass == .regular ? Font.TextStyle.title2 : Font.TextStyle.title3, .semibold))
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .buttonStyle(.borderless)
                .accessibilityAddTraits(.isHeader)
                .accessibilityHint("Opens their profile")

                // Dropped rather than faked when the stored timestamp is not
                // plausible.
                if let absolute = TimeFormat.flushDate(flush.createdAt) {
                    HStack(spacing: 0) {
                        Text(absolute)
                        Text(" · ").accessibilityHidden(true)
                        RelativeTime(iso: flush.createdAt)
                    }
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(onMilestone ? Palette.ink2 : Palette.ink3)
                    .monospacedDigit()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// The ordinal on the left (not on a milestone, where the sticker already
    /// says which flush this was) and the copy button pushed to the right.
    private func footer(_ flush: PermalinkFlush, ordinal: Int?) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                ordinalLine(ordinal)
                Spacer(minLength: 0)
                copyButton(flush)
            }
            VStack(alignment: .leading, spacing: 10) {
                ordinalLine(ordinal)
                copyButton(flush)
            }
        }
        .padding(.top, 4)
    }

    @ViewBuilder private func ordinalLine(_ ordinal: Int?) -> some View {
        if let ordinal {
            Text("\(Milestone.formatOrdinal(ordinal)) flush")
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.ink3)
                .monospacedDigit()
        }
    }

    private func copyButton(_ flush: PermalinkFlush) -> some View {
        Button {
            copyLink(flush)
        } label: {
            HStack(spacing: 8) {
                Text(copied ? "✓" : "🔗").accessibilityHidden(true)
                // The label confirms the copy; the control's name stays fixed.
                Text(copied ? "Link copied" : "Copy link")
            }
        }
        .buttonStyle(QuietButtonStyle())
        .accessibilityLabel("Copy a link to this flush")
    }

    private func milestoneSticker(_ milestone: Milestone?, placement: StickerPlacement?) -> Sticker? {
        guard let milestone, let placement else { return nil }
        return Sticker(
            text: "\(milestone.emoji) \(milestone.label)",
            placement: placement,
            accessibilityText: "This was their \(milestone.label)"
        )
    }

    private func donorSticker(_ placement: StickerPlacement?) -> Sticker? {
        guard let placement else { return nil }
        return Sticker(
            text: "\(Donors.emoji) \(Donors.stickerLabel)",
            placement: placement,
            foreground: Palette.ink2,
            accessibilityText: Donors.badgeTitle
        )
    }

    private var indexNotice: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("🛠️").accessibilityHidden(true)
            Text("Reactions and replies are read from a public index that is not answering right now, so some may be missing from this page. Nothing you have posted is affected.")
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(.flushes(.subheadline, .semibold))
        .foregroundStyle(Palette.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.warnSoft))
    }

    // MARK: Loading, missing, failed

    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 16) {
                Circle().fill(Palette.skeleton).frame(width: 64, height: 64)
                VStack(alignment: .leading, spacing: 8) {
                    SkeletonBlock(width: 170, height: 16)
                    SkeletonBlock(width: 120, height: 12)
                }
            }
            SkeletonBlock(width: 240, height: 20)
            SkeletonBlock(width: 110, height: 12)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
        .accessibilityHidden(true)
    }

    /// `src/app/not-found.tsx`, which is what the website answers for every
    /// missing or hidden flush.
    private var notFound: some View {
        StatusScreen(
            emoji: "🚽",
            title: "This stall is empty",
            message: "There’s nothing at that address. The link may be mistyped, or the flush it pointed at may have been deleted by its author."
        ) {
            Button("Back to the feed") { app.router.show(.feed) }
                .buttonStyle(QuietButtonStyle(minHeight: 48))
        }
        .card(radius: Radius.xl, padding: 8)
    }

    /// `src/app/error.tsx`, for a lookup that failed rather than came back
    /// empty.
    private var failed: some View {
        StatusScreen(
            emoji: "🪠",
            title: "Something’s clogged",
            message: "This page hit an error on the way to your screen. Nothing you posted was lost, and a second attempt usually clears it."
        ) {
            VStack(spacing: 10) {
                Button("Try again") {
                    Task {
                        await model.load(handle: handle, rkey: rkey, identity: app.identity, repo: app.publicRepo, force: true)
                    }
                }
                .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 48))
                Button("Back to the feed") { app.router.show(.feed) }
                    .buttonStyle(QuietButtonStyle(minHeight: 48))
            }
        }
        .card(radius: Radius.xl, padding: 8)
    }

    // MARK: Actions

    private func isOwn(_ flush: PermalinkFlush) -> Bool {
        app.auth.isSignedIn && app.auth.did == flush.entry.authorDid
    }

    /// The canonical address, built from the resolved handle (or the DID)
    /// rather than whatever was in the link that led here.
    private func permalink(_ flush: PermalinkFlush) -> URL {
        app.api.flushPermalink(handle: flush.identity, rkey: flush.entry.rkey ?? rkey)
    }

    private func copyLink(_ flush: PermalinkFlush) {
        Clipboard.copy(permalink(flush).absoluteString)
        copied = true
        copyStamp += 1
        let stamp = copyStamp
        UIAccessibility.post(notification: .announcement, argument: "Link copied to your clipboard.")
        Task {
            try? await Task.sleep(for: Self.copyFeedback)
            if copyStamp == stamp { copied = false }
        }
    }

    /// An index that could not answer for this flush's reactions or replies.
    /// The store records a failed read, which is the part of the website's
    /// condition it can see.
    private func indexDown(_ uri: String) -> Bool {
        app.interactions.indexDown(uri)
    }

    private func reload(_ flush: PermalinkFlush) async {
        await model.load(handle: handle, rkey: rkey, identity: app.identity, repo: app.publicRepo, force: true)
        app.interactions.refresh([flush.entry])
        await app.interactions.loadThread(flush.entry.uri, force: true)
    }

    private func save(_ entry: FlushEntry, text: String, emoji: String) async throws {
        guard let writer = app.auth.writer else { throw OAuthError.notSignedIn }
        try await writer.updateFlush(uri: entry.uri, text: text, emoji: emoji, originalCreatedAt: entry.createdAt)
        model.applyEdit(text: text, emoji: emoji)
        // The feed may be holding the same flush.
        app.feed.update(entry.uri) { row in
            row.text = text
            row.emoji = emoji
        }
    }

    private func delete(_ entry: FlushEntry) async throws {
        guard let writer = app.auth.writer else { throw OAuthError.notSignedIn }
        try await writer.deleteFlush(uri: entry.uri)
        app.feed.remove(entry.uri)
        app.interactions.forget(entry.uri)
        deleted = true
    }
}
