import FlushesKit
import SwiftUI

/// One flush in a list, from the row markup in `src/app/(feed)/page.tsx`.
///
/// Tapping the row opens its sheet. The handle goes to the profile, the time
/// goes to the flush's own page, and the pencil (on your own flushes) opens
/// the edit sheet. Swiping reacts, as `SwipeToReact` does on the website,
/// through the system's swipe actions: left leaves one emoji, right another,
/// both chosen in Settings, and swiping to the one you already left takes it
/// back.
struct FlushRow: View {
    let entry: FlushEntry
    var pending = false
    var arrival = false
    var droplet = false
    /// Whether this is the row that demonstrates the swipe, once per device.
    var hint = false
    var onOpen: () -> Void
    var onEdit: (() -> Void)? = nil

    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hinting = false
    @State private var stamp: Stamp?
    @State private var bubbles = 0
    @State private var dropped = false

    struct Stamp: Equatable {
        let id = UUID()
        let emoji: String
        let removing: Bool
        let trailing: Bool
    }

    private var interactions: InteractionStore { app.interactions }
    private var signedIn: Bool { app.auth.isSignedIn }
    private var isOwn: Bool { app.auth.did == entry.authorDid }
    private var mine: String? { interactions.viewerEmoji(entry.uri) }

    private var engagement: (reactions: Int, replies: Int) {
        (interactions.reactionTotal(entry.uri) ?? 0, interactions.replyTotal(entry.uri) ?? 0)
    }

    var body: some View {
        content
            .card(radius: Radius.xl, padding: 14)
            .overlay {
                if arrival {
                    RoundedRectangle(cornerRadius: Radius.xl, style: .continuous)
                        .stroke(Palette.sky, lineWidth: 2)
                        .transition(.opacity)
                }
            }
            .sticker(milestoneSticker)
            .sticker(donorSticker)
            .overlay(alignment: stamp?.trailing == true ? .trailing : .leading) { stampView }
            .offset(x: hinting ? -44 : 0)
            .background(alignment: .trailing) { hintWell }
            .contentShape(Rectangle())
            .onTapGesture(perform: onOpen)
            .accessibilityElement(children: .contain)
            .accessibilityAction(named: "Open", onOpen)
            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                if signedIn { swipeButton(app.preferences.value.swipeLeftEmoji, trailing: true) }
            }
            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                if signedIn { swipeButton(app.preferences.value.swipeRightEmoji, trailing: false) }
            }
            .task(id: hint) { await runHint() }
            .onChange(of: droplet) { _, falling in
                guard falling, !reduceMotion else { return }
                dropped = true
                withAnimation(.spring(response: 0.4, dampingFraction: 0.45)) { dropped = false }
            }
            .animation(.easeOut(duration: 0.3), value: arrival)
    }

    // MARK: Content

    private var content: some View {
        HStack(alignment: .center, spacing: 12) {
            EmojiWell(emoji: entry.emoji, tone: EmojiTone.tone(for: entry.uri), size: 48)
                .offset(y: dropped ? -18 : 0)
                .scaleEffect(dropped ? 0.8 : 1)

            VStack(alignment: .leading, spacing: 3) {
                AuthorLink(handle: entry.authorHandle, did: entry.authorDid, selfLabel: isOwn ? "You" : nil)
                Text(FlushText.truncate(FlushText.body(entry.text, handle: entry.authorHandle)))
                    .font(.flushes(.body, .medium))
                    .foregroundStyle(Palette.ink)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    // The row's own tap target for VoiceOver, as the hidden
                    // toggle button is on the website: the text, then what
                    // the row holds, and activating it opens the sheet.
                    .accessibilityValue(EngagementLabel.text(handle: entry.authorHandle, reactions: engagement.reactions, replies: engagement.replies, myEmoji: mine))
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction { onOpen() }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            VStack(alignment: .trailing, spacing: 4) {
                timestamp
                countsLine
            }
            if isOwn, signedIn, let onEdit {
                Button(action: onEdit) {
                    Image(systemName: "square.and.pencil")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Palette.skyText)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Edit flush")
                .accessibilityHint("Edit or delete this flush")
            }
        }
        .opacity(pending ? 0.92 : 1)
    }

    @ViewBuilder private var timestamp: some View {
        let shownAt = entry.sortAt ?? entry.createdAt
        if let handle = FlushText.linkableHandle(entry.authorHandle), let rkey = entry.rkey, entry.atURI?.collection == NSID.flush {
            Button {
                app.router.open(.flush(handle: handle, rkey: rkey))
            } label: {
                RelativeTime(iso: shownAt)
                    .font(.flushes(.caption, .semibold))
                    .foregroundStyle(Palette.ink3)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Open this flush, posted \(TimeFormat.relative(shownAt))")
        } else {
            RelativeTime(iso: shownAt)
                .font(.flushes(.caption, .semibold))
                .foregroundStyle(Palette.ink3)
        }
    }

    /// What the row says about itself at rest, and nothing when there is
    /// nothing to say. The viewer's own reaction shows even where the count is
    /// silent: an absent count is "could not ask", not a reason to hide it.
    @ViewBuilder private var countsLine: some View {
        let total = engagement.reactions + engagement.replies
        if total > 0 || mine != nil {
            HStack(spacing: 4) {
                if let mine {
                    Text(mine)
                        .font(.system(size: 14))
                        .transition(.scale.combined(with: .opacity))
                        .id(mine)
                }
                if total > 0 {
                    Text("\(NumberFormat.grouped(total)) \(total == 1 ? "reaction" : "reactions")")
                        .font(.flushes(.caption2, .bold))
                        .foregroundStyle(mine != nil ? Palette.skyText : Palette.ink3)
                }
            }
            .animation(.spring(response: 0.3, dampingFraction: 0.6), value: mine)
            .accessibilityHidden(true)
        }
    }

    // MARK: Stickers

    private var milestone: Milestone? { interactions.milestone(entry.uri) }

    private var milestonePlacement: StickerPlacement? {
        milestone == nil ? nil : StickerPlacement.forKey(entry.uri)
    }

    private var milestoneSticker: Sticker? {
        guard let milestone, let placement = milestonePlacement else { return nil }
        return Sticker(
            text: "\(milestone.emoji) \(milestone.label)",
            placement: placement,
            accessibilityText: "This was their \(milestone.label)"
        )
    }

    private var donorSticker: Sticker? {
        guard app.donors.isDonor(entry.authorDid) else { return nil }
        return Sticker(
            text: "\(Donors.emoji) \(Donors.stickerLabel)",
            placement: StickerPlacement.second(forKey: entry.uri, first: milestonePlacement),
            foreground: Palette.skyText,
            accessibilityText: Donors.badgeTitle
        )
    }

    // MARK: Swipe

    private func swipeButton(_ emoji: String, trailing: Bool) -> some View {
        let takeBack = mine == emoji
        return Button {
            commitSwipe(emoji, takeBack: takeBack, trailing: trailing)
        } label: {
            Text(emoji)
        }
        .tint(takeBack ? Palette.ink3 : Palette.sky)
        .accessibilityLabel(takeBack ? "Take back your \(ReactionEmoji.labels[emoji] ?? emoji) reaction" : "React with \(ReactionEmoji.labels[emoji] ?? emoji)")
    }

    private func commitSwipe(_ emoji: String, takeBack: Bool, trailing: Bool) {
        Haptics.commit()
        app.play(.drop)
        LocalFlags.set(LocalFlags.swipeHintSeen)
        stamp = Stamp(emoji: emoji, removing: takeBack, trailing: trailing)
        if !takeBack { bubbles += 1 }
        let shown = stamp
        Task {
            try? await Task.sleep(for: .milliseconds(900))
            if stamp == shown { stamp = nil }
        }
        let subject = entry.strongRef
        Task {
            if takeBack {
                await interactions.unreact(subject)
            } else {
                await interactions.react(subject, emoji: emoji)
            }
        }
    }

    /// The mark a committed swipe leaves, briefly, over the row.
    @ViewBuilder private var stampView: some View {
        if let stamp {
            ZStack {
                SoapBubbles(trigger: bubbles, count: 10, rise: 90...130, size: 7...17)
                    .frame(width: 60, height: 60)
                Text(stamp.emoji)
                    .font(.system(size: 30))
                    .opacity(stamp.removing ? 0.5 : 1)
                    .overlay {
                        if stamp.removing {
                            Rectangle().fill(Palette.ink3).frame(height: 2).rotationEffect(.degrees(-20))
                        }
                    }
            }
            .padding(.horizontal, 20)
            .transition(.scale(scale: 0.4).combined(with: .opacity))
            .id(stamp.id)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    // MARK: Hint

    /// The once-per-device demonstration: the row slides a little way left to
    /// show the emoji under it, then settles back.
    private func runHint() async {
        guard hint, signedIn, !reduceMotion, !LocalFlags.isSet(LocalFlags.swipeHintSeen) else { return }
        try? await Task.sleep(for: .milliseconds(1100))
        guard !Task.isCancelled, !LocalFlags.isSet(LocalFlags.swipeHintSeen) else { return }
        LocalFlags.set(LocalFlags.swipeHintSeen)
        withAnimation(.easeInOut(duration: 0.45)) { hinting = true }
        try? await Task.sleep(for: .milliseconds(800))
        withAnimation(.spring(response: 0.45, dampingFraction: 0.7)) { hinting = false }
    }

    @ViewBuilder private var hintWell: some View {
        if hinting {
            Text(app.preferences.value.swipeLeftEmoji)
                .font(.system(size: 24))
                .frame(width: 44, height: 44)
                .background(Circle().fill(Palette.skySoft))
                .transition(.opacity)
                .accessibilityHidden(true)
        }
    }
}

/// The placeholder row while the first page loads.
struct FlushRowSkeleton: View {
    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(Palette.skeleton).frame(width: 48, height: 48)
            VStack(alignment: .leading, spacing: 8) {
                SkeletonBlock(width: 110, height: 12)
                SkeletonBlock(width: 190, height: 14)
            }
            Spacer()
            SkeletonBlock(width: 44, height: 10)
        }
        .card(radius: Radius.xl, padding: 14)
        .accessibilityHidden(true)
    }
}
