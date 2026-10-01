import FlushesKit
import SwiftUI

/// The two arrows and the net score between them, from
/// `src/components/VoteControl.tsx`. Stateless: it draws what it is told and
/// reports presses. The score can go below zero and is drawn as such.
///
/// Signed out, the arrows and the number become one control that asks the
/// person to sign in, rather than two disabled buttons.
struct FeedbackVoteControl: View {
    let score: Int
    let held: VoteDirection?
    let pending: Bool
    let signedIn: Bool
    /// What is being voted on, for the accessibility labels.
    let label: String
    /// The board row's size. False is the permalink header's.
    var compact = false
    let onVote: (VoteDirection) -> Void
    let onSignIn: () -> Void

    private var arrowHeight: CGFloat { compact ? 34 : 44 }
    private var chevronSize: CGFloat { compact ? 15 : 19 }

    var body: some View {
        Group {
            if signedIn {
                VStack(spacing: 2) {
                    arrow(.up)
                    scoreText
                    arrow(.down)
                }
            } else {
                Button(action: onSignIn) {
                    VStack(spacing: 2) {
                        chevron("chevron.up")
                        scoreText
                        chevron("chevron.down")
                    }
                    .foregroundStyle(Palette.ink3)
                    .contentShape(Rectangle())
                }
                .buttonStyle(FeedbackPressStyle())
                .accessibilityLabel("Sign in to vote on “\(label)”")
            }
        }
        .padding(.vertical, compact ? 4 : 8)
        .padding(.horizontal, 4)
        .frame(minWidth: compact ? 44 : 52)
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
        .fixedSize()
    }

    private var scoreText: some View {
        Text(String(score))
            .font(compact ? Font.flushes(.subheadline, .bold) : Font.flushes(.body, .bold))
            .foregroundStyle(Palette.ink)
            .monospacedDigit()
    }

    private func chevron(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: chevronSize, weight: .bold))
            .frame(width: 44, height: arrowHeight)
            .accessibilityHidden(true)
    }

    /// Pressed is drawn in the coral, on the panel colour, so a held vote reads
    /// against a card that is already blue. A vote in flight stops taking
    /// presses and keeps its colour.
    private func arrow(_ direction: VoteDirection) -> some View {
        let active = held == direction
        let name: String = direction == .up ? "Upvote “\(label)”" : "Downvote “\(label)”"
        return Button {
            onVote(direction)
        } label: {
            chevron(direction == .up ? "chevron.up" : "chevron.down")
                .foregroundStyle(active ? Palette.emB3 : Palette.ink3)
                .background(
                    RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                        .fill(active ? Palette.panel : Color.clear)
                        .shadow(color: active ? Palette.shadowTint : Color.clear, radius: 0, x: 0, y: 2)
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(FeedbackPressStyle())
        .disabled(pending)
        .accessibilityLabel(name)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}

/// What the board owner has said about a suggestion, in one pill, from
/// `src/components/StatusChip.tsx`. `open` is drawn as nothing at all: it is
/// the absence of an answer.
struct FeedbackStatusChip: View {
    let state: StatusState
    /// The permalink header's size.
    var large = false

    var body: some View {
        if state != .open {
            Text(state.label)
                .font(large ? Font.flushes(.subheadline, .bold) : Font.flushes(.caption2, .bold))
                .foregroundStyle(colors.text)
                .lineLimit(1)
                .padding(.horizontal, large ? 12 : 8)
                .padding(.vertical, large ? 4 : 3)
                .background(Capsule().fill(colors.fill))
        }
    }

    /// The four tones from the stylesheet: `live` in the house sky, then the
    /// ok and warn pairs.
    private var colors: (fill: Color, text: Color) {
        switch state.tone {
        case .open: return (Palette.skySofter, Palette.ink3)
        case .live: return (Palette.skySoft, Palette.skyTextHover)
        case .done: return (Palette.okSoft, Palette.ok)
        case .shut: return (Palette.warnSoft, Palette.warn)
        }
    }
}
