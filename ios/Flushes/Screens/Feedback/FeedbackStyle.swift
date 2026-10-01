import FlushesKit
import SwiftUI

/// The pale-until-picked pill used for the board's sort and filter buttons
/// (`src/app/feedback/feedback.module.css`) and the composer's tag buttons
/// (`src/components/FeedbackComposer.module.css`). Picked, it takes the sky
/// fill, the cap and the hard shadow back.
struct FeedbackPillStyle: ButtonStyle {
    var picked: Bool
    var restingFill: Color = Palette.panel
    var restingText: Color = Palette.ink3
    var restingShadow = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.flushes(.caption, .bold))
            .foregroundStyle(picked ? Palette.onSky : restingText)
            .padding(.horizontal, 16)
            .frame(minHeight: 36)
            .background(Capsule().fill(picked ? Palette.sky : restingFill))
            .overlay(Gloss(strength: picked ? 1 : 0).clipShape(Capsule()))
            .background(
                Capsule()
                    .fill(picked ? Palette.skyShadow : (restingShadow ? Palette.shadowTint : Color.clear))
                    .offset(y: configuration.isPressed ? 0 : 2)
            )
            .offset(y: configuration.isPressed ? 1 : 0)
            .contentShape(Capsule())
    }
}

/// A press that only nudges, for controls that draw their own fill.
struct FeedbackPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .offset(y: configuration.isPressed ? 1 : 0)
            .animation(.spring(response: 0.18, dampingFraction: 0.6), value: configuration.isPressed)
    }
}

extension View {
    /// The recessed text field the composers use: a sky well, no border.
    func feedbackFieldWell() -> some View {
        self
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(Palette.skySofter)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                            .stroke(Palette.shadowTint, lineWidth: 2)
                            .blur(radius: 1.5)
                            .offset(y: 1.5)
                            .mask(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    )
            )
    }

    /// The board's centred notice card, for the empty, unopened and
    /// unreachable states.
    func feedbackNoticeCard() -> some View {
        self
            .font(.flushes(.body, .semibold))
            .foregroundStyle(Palette.ink3)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
            .card(radius: Radius.lg, padding: 16)
    }
}

/// Keep a field to the number of UTF-16 code units the website's `maxLength`
/// allows, dropping whole characters from the end.
func feedbackCapped(_ text: String, to limit: Int) -> String {
    guard text.utf16.count > limit else { return text }
    var capped = text
    while capped.utf16.count > limit, !capped.isEmpty {
        capped.removeLast()
    }
    return capped
}

/// Who wrote something, as the website's bylines print it: the display name,
/// else `@handle`, else the DID, linked to the profile when there is a handle.
struct FeedbackByline: View {
    let author: FeedbackAuthor
    let createdAt: String
    var font: Font = .flushes(.caption, .semibold)
    var authorColor: Color = Palette.ink3

    @Environment(AppModel.self) private var app

    var body: some View {
        HStack(spacing: 0) {
            if let handle = author.handle {
                Button {
                    app.router.open(.profile(handle))
                } label: {
                    Text(author.name)
                        .fontWeight(.bold)
                        .foregroundStyle(authorColor)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                .buttonStyle(.borderless)
                .accessibilityHint("Opens their profile")
            } else {
                Text(author.name)
                    .fontWeight(.bold)
                    .foregroundStyle(authorColor)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            if !createdAt.isEmpty {
                Text(" · ")
                    .foregroundStyle(Palette.ink3)
                    .accessibilityHidden(true)
                RelativeTime(iso: createdAt)
                    .foregroundStyle(Palette.ink3)
                    .lineLimit(1)
                    .fixedSize()
            }
        }
        .font(font)
    }
}

/// Blank lines become paragraphs and nothing else is interpreted, from
/// `paragraphs` in `src/components/FeedbackThread.tsx`. Single newlines stay.
struct FeedbackParagraphs: View {
    let text: String
    var font: Font = .flushes(.body, .medium)
    var color: Color = Palette.ink2

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(Feedback.paragraphs(text).enumerated()), id: \.offset) { _, block in
                Text(block)
                    .font(font)
                    .foregroundStyle(color)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
        }
    }
}

/// A tag as a board row or the permalink prints it: the stored value, in a
/// pale sky pill.
struct FeedbackTagPill: View {
    let value: String
    var large = false

    var body: some View {
        Text(value)
            .font(large ? Font.flushes(.footnote, .bold) : Font.flushes(.caption2, .bold))
            .foregroundStyle(Palette.skyText)
            .lineLimit(1)
            .padding(.horizontal, large ? 12 : 8)
            .padding(.vertical, large ? 4 : 3)
            .background(Capsule().fill(Palette.skySofter))
    }
}
