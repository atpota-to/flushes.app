import FlushesKit
import SwiftUI

/// One flush in a profile's list, from the row markup in
/// `src/app/profile/[handle]/page.tsx`.
///
/// Not the feed's `FlushRow`: every row here is by the same person, so the
/// author is a plain label rather than a link, there is no donor sticker per
/// row (the header says it once), and there is no swipe to react. The whole
/// card is the button that opens the sheet; the time and the pencil sit above
/// it as their own controls.
struct ProfileFlushRow: View {
    let entry: FlushEntry
    /// The resolved handle where there is one, else the address.
    let rowHandle: String
    /// The handle a permalink can be built from, nil until there is one.
    let permalinkHandle: String?
    var canEdit = false
    var onOpen: () -> Void
    var onEdit: () -> Void = {}

    @Environment(AppModel.self) private var app

    private var interactions: InteractionStore { app.interactions }

    private var milestone: Milestone? { interactions.milestone(entry.uri) }

    private var engagementTotal: Int {
        (interactions.reactionTotal(entry.uri) ?? 0) + (interactions.replyTotal(entry.uri) ?? 0)
    }

    private var quietInk: Color { milestone == nil ? Palette.ink3 : Palette.ink2 }

    var body: some View {
        let relative = TimeFormat.relative(entry.createdAt)

        HStack(alignment: .center, spacing: 12) {
            HStack(alignment: .center, spacing: 12) {
                EmojiWell(emoji: entry.emoji, tone: EmojiTone.tone(for: entry.uri), size: 44)
                VStack(alignment: .leading, spacing: 4) {
                    Text("@\(rowHandle)")
                        .font(.flushes(.subheadline, .bold))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Text(FlushText.truncate(FlushText.body(entry.text, handle: rowHandle)))
                        .font(.flushes(.body, .semibold))
                        .foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            // Taps fall through to the card's button behind.
            .allowsHitTesting(false)
            .accessibilityElement(children: .combine)

            VStack(alignment: .trailing, spacing: 8) {
                timestamp(relative)
                if engagementTotal > 0 {
                    Text("\(NumberFormat.grouped(engagementTotal)) \(engagementTotal == 1 ? "reaction" : "reactions")")
                        .font(.flushes(.caption2, .semibold))
                        .foregroundStyle(quietInk)
                        .monospacedDigit()
                        .lineLimit(1)
                        .allowsHitTesting(false)
                }
            }
            .fixedSize()

            if canEdit {
                Button(action: onEdit) {
                    Image(systemName: "square.and.pencil")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Palette.skyText)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(Palette.skySofter))
                        .background(Circle().fill(Palette.shadowTint).offset(y: 2))
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Edit flush")
                .accessibilityHint("Edit or delete this flush")
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background {
            Button(action: onOpen) {
                Color.clear.contentShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Reactions and replies on the flush posted \(relative)")
            .accessibilitySortPriority(1)
        }
        .card(radius: Radius.xl, padding: 0, fill: milestone == nil ? Palette.panel : Palette.warnSoft)
        .background {
            // A milestone row wears a ring: a panel halo, then the amber.
            if milestone != nil {
                RoundedRectangle(cornerRadius: Radius.xl + 8, style: .continuous)
                    .fill(Palette.warnSoft)
                    .padding(-8)
                    .overlay {
                        RoundedRectangle(cornerRadius: Radius.xl + 3, style: .continuous)
                            .fill(Palette.panel)
                            .padding(-3)
                    }
                    .allowsHitTesting(false)
            }
        }
        .sticker(milestoneSticker)
        .accessibilityElement(children: .contain)
    }

    /// The row's way through to the flush's own page, when a handle is known.
    @ViewBuilder private func timestamp(_ relative: String) -> some View {
        if let handle = FlushText.linkableHandle(permalinkHandle), let rkey = entry.rkey {
            Button {
                app.router.open(.flush(handle: handle, rkey: rkey))
            } label: {
                RelativeTime(iso: entry.createdAt)
                    .font(.flushes(.caption2, .semibold))
                    .foregroundStyle(quietInk)
                    .monospacedDigit()
                    .padding(.horizontal, 8)
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Open this flush, posted \(relative)")
        } else {
            RelativeTime(iso: entry.createdAt)
                .font(.flushes(.caption2, .semibold))
                .foregroundStyle(quietInk)
                .monospacedDigit()
                .padding(.horizontal, 8)
                .allowsHitTesting(false)
        }
    }

    /// Hashed from the flush's own URI, so it hangs in the same place here as
    /// in the feed.
    private var milestoneSticker: Sticker? {
        guard let milestone else { return nil }
        return Sticker(
            text: "\(milestone.emoji) \(milestone.label)",
            placement: StickerPlacement.forKey(entry.uri),
            accessibilityText: "This was their \(milestone.label)"
        )
    }
}
