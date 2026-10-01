import FlushesKit
import SwiftUI

/// The box a suggestion is filed in, from `src/components/FeedbackComposer.tsx`.
///
/// One line until the title is focused, then the detail field, the tags and
/// the buttons. Signed out, it is a prompt to sign in instead.
@MainActor
struct FeedbackComposer: View {
    let space: BoardSpace
    /// Called with the new record so the board can show it without a refetch.
    let onPosted: (Posted) -> Void

    struct Posted {
        let ref: StrongRef
        let title: String
        let body: String
        let tags: [String]
    }

    @Environment(AppModel.self) private var app

    @State private var open = false
    @State private var title = ""
    @State private var details = ""
    @State private var tags: [String] = []
    @State private var busy = false
    @State private var error: String?
    @State private var needsUpgrade = false
    @FocusState private var titleFocused: Bool

    private var titleLength: Int { title.count }
    /// Both halves of the lexicon cap, as the write path checks them.
    private var overLimit: Bool { !Userinput.withinLimit(title, Userinput.discussionTitle) }
    /// Only from three-quarters of the way to the limit.
    private var counter: String {
        let limit = Userinput.discussionTitle.graphemes
        return Double(titleLength) > Double(limit) * 0.75 ? "\(titleLength)/\(limit)" : ""
    }

    private var canSubmit: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !overLimit && !busy
    }

    var body: some View {
        if app.auth.isSignedIn {
            form
        } else {
            signedOut
        }
    }

    private var signedOut: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                signedOutText
                Spacer(minLength: 8)
                signInButton
            }
            VStack(alignment: .leading, spacing: 12) {
                signedOutText
                signInButton
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 16)
    }

    private var signedOutText: some View {
        Text(Feedback.signedOutPrompt)
            .font(.flushes(.subheadline, .semibold))
            .foregroundStyle(Palette.ink2)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var signInButton: some View {
        Button("Sign in") { app.router.signIn() }
            .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField(Feedback.composeTitlePlaceholder, text: $title)
                .font(.flushes(.body, .bold))
                .foregroundStyle(Palette.ink)
                .focused($titleFocused)
                .disabled(busy)
                .feedbackFieldWell()
                .accessibilityLabel("What should change?")
                .onChange(of: titleFocused) { _, focused in
                    if focused { open = true }
                }
                .onChange(of: title) { _, typed in
                    let capped = feedbackCapped(typed, to: Userinput.discussionTitle.bytes)
                    if capped != typed { title = capped }
                }

            // The rest appears on focus and stays until the form is posted or
            // cleared.
            if open {
                TextField(Feedback.composeBodyPlaceholder, text: $details, axis: .vertical)
                    .lineLimit(4...12)
                    .font(.flushes(.subheadline, .medium))
                    .foregroundStyle(Palette.ink)
                    .disabled(busy)
                    .feedbackFieldWell()
                    .accessibilityLabel("Any detail that would help")

                if !space.tags.isEmpty {
                    tagPicker
                }

                actions
            }

            messages
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 16)
    }

    private var tagPicker: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("What kind of thing is this?")
                .font(.flushes(.caption, .bold))
                .foregroundStyle(Palette.ink3)
            FlowLayout(spacing: 8) {
                ForEach(space.tags) { tag in
                    let picked = tags.contains(tag.value)
                    Button(tag.label) {
                        toggle(tag.value, picked: picked)
                    }
                    .buttonStyle(
                        FeedbackPillStyle(
                            picked: picked,
                            restingFill: Palette.skySofter,
                            restingText: Palette.skyText,
                            restingShadow: false
                        )
                    )
                    .disabled(busy)
                    .accessibilityAddTraits(picked ? .isSelected : [])
                }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var actions: some View {
        HStack(spacing: 12) {
            Text(counter)
                .font(.flushes(.caption, .bold))
                .foregroundStyle(overLimit ? Palette.bad : Palette.ink3)
                .monospacedDigit()

            Spacer(minLength: 0)

            Button("Cancel") { reset() }
                .buttonStyle(.borderless)
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink3)
                .frame(minHeight: 44)
                .padding(.horizontal, 8)

            Button(busy ? "Posting…" : "Post it") {
                Task { await submit() }
            }
            .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
            .disabled(!canSubmit)
        }
    }

    @ViewBuilder private var messages: some View {
        if needsUpgrade {
            VStack(alignment: .leading, spacing: 8) {
                Text("🔑 One more permission")
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.warn)
                Text("The board writes to a collection your session was never granted, because it did not exist when you signed in. Approving it takes one trip to your own server. Nothing you have already posted changes.")
                    .font(.flushes(.caption, .medium))
                    .foregroundStyle(Palette.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Approve it") {
                    Task { await approve() }
                }
                .buttonStyle(PanelButtonStyle(fullWidth: false))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.warnSoft))
        } else if let error {
            Notice(tone: .bad, text: error)
        }
    }

    // MARK: Actions

    private func toggle(_ value: String, picked: Bool) {
        if picked {
            tags.removeAll { $0 == value }
        } else if tags.count < Userinput.discussionTags {
            // Capped here as well as in the write path, so the ninth press
            // does nothing visible rather than being dropped on posting.
            tags.append(value)
        }
    }

    private func reset() {
        title = ""
        details = ""
        tags = []
        open = false
        titleFocused = false
    }

    private func submit() async {
        guard canSubmit, let writer = app.auth.writer else { return }
        busy = true
        error = nil
        needsUpgrade = false
        defer { busy = false }

        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanBody = details.trimmingCharacters(in: .whitespacesAndNewlines)
        let picked = tags

        do {
            let ref = try await writer.createDiscussion(
                space: space.ref,
                title: cleanTitle,
                body: cleanBody,
                tags: picked,
                allowedTags: space.tags
            )
            onPosted(Posted(ref: ref, title: cleanTitle, body: cleanBody, tags: picked))
            reset()
        } catch {
            if error.isScopeUpgrade {
                needsUpgrade = true
            } else {
                let message = error.displayMessage
                self.error = message.isEmpty ? "Could not post that. Try again in a moment." : message
            }
            if error.isSessionExpired { app.auth.sessionExpired() }
        }
    }

    /// One trip to the person's own server for the wider grant. Closing that
    /// sheet leaves the notice where it was.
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
