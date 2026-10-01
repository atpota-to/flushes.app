import FlushesKit
import SwiftUI

/// A flush, opened: `FlushSheet`, `EngagementDrawer` and `ReactionBar` from
/// the website, as one bottom sheet. Opening it reads the thread and who
/// reacted, once.
struct FlushSheet: View {
    let entry: FlushEntry

    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    private var author: String {
        app.auth.did == entry.authorDid ? "You" : FlushText.authorName(handle: entry.authorHandle, did: entry.authorDid)
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    quote
                    EngagementView(entry: entry)
                }
                .padding(16)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Palette.panel2.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Radius.xl)
        .task { await app.interactions.loadThread(entry.uri) }
    }

    private var header: some View {
        HStack(spacing: 10) {
            Text(entry.emoji).font(.system(size: 26)).accessibilityHidden(true)
            Text("\(author == "You" ? "You are" : "\(author) is") flushing")
                .font(.headline3)
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
                .truncationMode(.middle)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button {
                SoundPlayer.shared.play(.tapSoft)
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Palette.ink2)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Palette.skySofter))
            }
            .accessibilityLabel("Close")
        }
        .padding(.horizontal, 16)
        .padding(.top, 20)
        .padding(.bottom, 8)
    }

    @ViewBuilder private var quote: some View {
        let text = FlushText.truncate(FlushText.body(entry.text, handle: entry.authorHandle))
        VStack(alignment: .leading, spacing: 6) {
            if !text.isEmpty {
                Text(text)
                    .font(.flushes(.title3, .semibold))
                    .foregroundStyle(Palette.ink)
                    .textSelection(.enabled)
            }
            HStack {
                RelativeTime(iso: entry.sortAt ?? entry.createdAt)
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.ink3)
                Spacer()
                if let handle = FlushText.linkableHandle(entry.authorHandle), let rkey = entry.rkey {
                    ShareLink(item: app.api.flushPermalink(handle: handle, rkey: rkey)) {
                        Label("Share", systemImage: "square.and.arrow.up")
                            .font(.flushes(.footnote, .bold))
                    }
                    .foregroundStyle(Palette.skyText)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .well(radius: Radius.lg, padding: 14)
    }
}

/// Reactions and replies for one flush: the dial (or the reel), the tally,
/// the readout with who reacted, then the thread.
struct EngagementView: View {
    let entry: FlushEntry

    @Environment(AppModel.self) private var app
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var aim = ReactionEmoji.default
    @State private var expanded = false

    private var uri: String { entry.uri }
    private var subject: StrongRef { entry.strongRef }
    private var store: InteractionStore { app.interactions }
    private var signedIn: Bool { app.auth.isSignedIn }
    private var mine: String? { store.viewerEmoji(uri) }
    private var tally: [String: Int] { store.tally(uri) }
    private var counts: InteractionCounts? { store.displayCounts(uri) }
    private var loading: Bool { store.threads[uri]?.loading ?? true }

    /// A phone with somebody signed in gets the dial as the picker; a wide
    /// screen, or a signed-out phone, keeps the reel.
    private var dialIsPicker: Bool { signedIn && sizeClass != .regular }

    /// The reaction palette minus what Settings switched off, plus the
    /// viewer's own reaction so it can always be taken back.
    private var dialEmojis: [String] {
        let visible = app.preferences.reactionEmojis
        guard let mine, ReactionEmoji.isRenderable(mine), !visible.contains(mine) else { return visible }
        let shown = Set(visible)
        return ReactionEmoji.renderable.filter { shown.contains($0) || $0 == mine }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 12) {
                if dialIsPicker {
                    dialTray
                }
                ReactionBarView(
                    subject: subject,
                    showPicker: !dialIsPicker,
                    expanded: $expanded
                ) {
                    reactorLine
                }
            }
            if store.failures[uri] == .scopeUpgrade {
                ScopeUpgradeNotice(
                    title: "Sign out and back in to enable reactions and replies",
                    message: "Reactions and replies are new, and permission to write them is fixed when you sign in. Your session predates them, so your server is refusing to store one until you authorise again. Nothing you have posted is affected."
                )
            }
            ReplyThreadView(root: subject)
        }
        .onAppear(perform: seatAim)
        .onChange(of: uri) { _, _ in seatAim() }
    }

    private func seatAim() {
        if let mine, ReactionEmoji.isRenderable(mine), dialEmojis.contains(mine) {
            aim = mine
            return
        }
        let pool = dialEmojis
        if app.preferences.value.randomizeReactionEmoji, let pick = pool.randomElement() {
            aim = pick
        } else {
            aim = pool.contains(ReactionEmoji.default) ? ReactionEmoji.default : (pool.first ?? ReactionEmoji.default)
        }
    }

    private func commit(_ emoji: String) {
        Haptics.commit()
        Task { await store.toggle(subject, emoji: emoji) }
    }

    private var dialTray: some View {
        VStack(spacing: 6) {
            HStack(spacing: 8) {
                Text(ReactionEmoji.labels[aim] ?? aim)
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.ink)
                if let count = tally[aim], count > 0 {
                    Text(NumberFormat.grouped(count))
                        .font(.flushes(.caption, .bold))
                        .foregroundStyle(Palette.skyText)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Palette.skySoft))
                }
            }
            EmojiDial(
                emojis: dialEmojis,
                labels: ReactionEmoji.labels,
                value: $aim,
                onCommit: commit,
                activeEmoji: mine,
                label: "Spin to a reaction"
            )
            .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            Button {
                commit(aim)
            } label: {
                Text("\(mine == aim ? "Take back" : "React with") \(aim)")
            }
            .buttonStyle(SkyButtonStyle(fullWidth: true, minHeight: 48))
        }
        .card(radius: Radius.lg, padding: 12, fill: Palette.panel)
    }

    /// "🚽💩 you, @dame.is and 4 others", or a placeholder while it could land.
    @ViewBuilder private var reactorLine: some View {
        let summary = ReactionSummary(
            counts: counts,
            reactors: store.reactors(uri),
            viewerDid: app.auth.did,
            viewerReacted: mine != nil,
            myEmoji: mine
        )
        if let sentence = summary.sentence {
            HStack(spacing: 8) {
                if !summary.glyphs.isEmpty {
                    HStack(spacing: -6) {
                        ForEach(summary.glyphs, id: \.self) { glyph in
                            Text(glyph)
                                .font(.system(size: 15))
                                .frame(width: 28, height: 28)
                                .background(Circle().fill(Palette.panel))
                                .overlay(Circle().stroke(Palette.skySofter, lineWidth: 2))
                        }
                    }
                    .accessibilityHidden(true)
                }
                Text(sentence)
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.ink2)
                    .accessibilityLabel("Reacted by \(sentence)")
            }
        } else if loading, counts == nil || summary.totalPeople > 0 {
            HStack(spacing: 8) {
                Circle().fill(Palette.skeleton).frame(width: 28, height: 28)
                SkeletonBlock(width: 170, height: 12)
            }
            .accessibilityHidden(true)
        }
    }
}

/// The reel of reaction chips, the tally row, and the readout under them,
/// from `src/components/ReactionBar.tsx` in its full (sheet) mode.
struct ReactionBarView<Readout: View>: View {
    let subject: StrongRef
    var showPicker = true
    @Binding var expanded: Bool
    @ViewBuilder var readout: Readout

    @Environment(AppModel.self) private var app

    private var uri: String { subject.uri }
    private var store: InteractionStore { app.interactions }
    private var signedIn: Bool { app.auth.isSignedIn }
    private var mine: String? { store.viewerEmoji(uri) }
    private var tally: [String: Int] { store.tally(uri) }
    private var total: Int? { store.reactionTotal(uri) }

    /// Offered and switched on, or already on this flush, or the viewer's own.
    private var offered: [String] {
        let allowed = Set(app.preferences.reactionEmojis)
        return ReactionEmoji.renderable.filter { emoji in
            (ReactionEmoji.isOffered(emoji) && allowed.contains(emoji)) || (tally[emoji] ?? 0) > 0 || emoji == mine
        }
    }

    private var visible: [String] {
        guard !expanded else { return offered }
        return offered.filter { ReactionEmoji.quick.contains($0) || (tally[$0] ?? 0) > 0 || $0 == mine }
    }

    private var tallied: [String] {
        ReactionEmoji.renderable.filter { (tally[$0] ?? 0) > 0 || $0 == mine }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if showPicker {
                chipGrid(visible, showCounts: !tally.isEmpty, withMore: true)
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("React to this flush")
            } else if !tallied.isEmpty {
                chipGrid(tallied, showCounts: true, withMore: false)
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("Reactions on this flush")
            }
            VStack(alignment: .leading, spacing: 10) {
                if let total {
                    Text(ReactionSummary.readout(total: total, people: store.reactorTotal(uri) ?? 0, signedIn: signedIn))
                        .font(.flushes(.subheadline, .bold))
                        .foregroundStyle(Palette.ink)
                } else {
                    SkeletonBlock(width: 150, height: 14)
                        .accessibilityElement()
                        .accessibilityLabel("Loading reaction counts")
                }
                readout
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .well(radius: Radius.lg, padding: 14)

            if case .message(let message) = store.failures[uri] {
                Text(message)
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.bad)
            }
        }
    }

    private func chipGrid(_ emojis: [String], showCounts: Bool, withMore: Bool) -> some View {
        FlowLayout(spacing: 8) {
            ForEach(emojis, id: \.self) { emoji in
                let count = tally[emoji] ?? 0
                let pressed = mine == emoji
                let name = ReactionEmoji.labels[emoji] ?? emoji
                let countLabel = count > 0 ? ", \(NumberFormat.grouped(count)) \(count == 1 ? "reaction" : "reactions")" : ""
                ReactionChip(emoji: emoji, count: count, showCount: showCounts, pressed: pressed) {
                    guard signedIn else {
                        app.router.signIn()
                        return
                    }
                    Haptics.tick()
                    Task { await store.toggle(subject, emoji: emoji) }
                }
                .accessibilityLabel(signedIn ? "\(name)\(countLabel)" : "Sign in to react with \(name)\(countLabel)")
            }
            if withMore, expanded || offered.count > visible.count {
                Button {
                    expanded.toggle()
                } label: {
                    HStack(spacing: 2) {
                        Text(expanded ? "−" : "+").font(.system(size: 20, weight: .bold))
                        if !expanded {
                            Text(NumberFormat.grouped(offered.count - visible.count)).font(.flushes(.footnote, .bold))
                        }
                    }
                    .foregroundStyle(Palette.skyText)
                    .padding(.horizontal, 12)
                    .frame(minWidth: 46, minHeight: 46)
                    .background(Capsule().fill(Palette.skySofter))
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(expanded ? "Show fewer reactions" : "Show all \(NumberFormat.grouped(offered.count)) reactions")
            }
        }
    }
}

/// Wraps its children onto as many rows as they need.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var widest: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                y += rowHeight + spacing
                x = 0
                rowHeight = 0
            }
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                y += rowHeight + spacing
                x = bounds.minX
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}
