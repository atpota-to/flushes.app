import FlushesKit
import SwiftUI

/// "Post a flush", from `src/components/ComposeFlushModal.tsx`.
///
/// The emoji on a dial (a phone) or a grid (iPad), the status with its fixed
/// "is" prefix, and a button that has to be held: a flush is public the
/// moment it lands, so the one button the app is named after asks for a
/// deliberate press.
struct ComposeSheet: View {
    static let maxLength = FlushText.maxFlushLength
    /// What the field itself may hold: the limit less "is ".
    static let fieldLimit = FlushText.maxFlushLength - 3

    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var typed = ""
    @State private var emoji = FlushEmoji.default
    @State private var submitting = false
    @State private var error: String?
    @FocusState private var fieldFocused: Bool

    /// "is " plus what was typed, which is what the website measures.
    private var text: String { "is \(typed)" }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let error {
                        Notice(tone: .bad, text: error)
                            .accessibilityAddTraits(.isStaticText)
                    }
                    emojiPicker
                    statusField
                    HoldToFlushButton(
                        title: "Hold to flush",
                        busy: submitting,
                        disabled: text.utf16.count > Self.maxLength
                    ) {
                        Task { await submit() }
                    }
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .sheetChrome([.large])
        .interactiveDismissDisabled(submitting)
        .onAppear(perform: reset)
    }

    private func reset() {
        typed = ""
        let pool = app.preferences.flushEmojis
        emoji = app.preferences.value.randomizeFlushEmoji
            ? FlushEmoji.random(from: pool)
            : (pool.contains(FlushEmoji.default) ? FlushEmoji.default : (pool.first ?? FlushEmoji.default))
        error = nil
        submitting = false
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Post a flush")
                    .font(.headline2)
                    .foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
                if let handle = app.auth.handle {
                    Text("as @\(handle)")
                        .font(.flushes(.subheadline, .semibold))
                        .foregroundStyle(Palette.ink3)
                }
            }
            Spacer()
            CloseButton { dismiss() }
                .disabled(submitting)
        }
        .padding(.horizontal, 16)
        .padding(.top, 20)
    }

    @ViewBuilder private var emojiPicker: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Pick an emoji for your flush")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink2)
            if sizeClass == .regular {
                EmojiGrid(emojis: app.preferences.flushEmojis, labels: FlushEmoji.labels, selection: $emoji)
                    .disabled(submitting)
            } else {
                EmojiDial(
                    emojis: app.preferences.flushEmojis,
                    labels: FlushEmoji.labels,
                    value: $emoji,
                    label: "Pick an emoji for your flush",
                    disabled: submitting
                )
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            }
        }
    }

    private var statusField: some View {
        StatusField(typed: $typed, counted: text.utf16.count, limit: Self.maxLength, fieldLimit: Self.fieldLimit, disabled: submitting)
            .focused($fieldFocused)
    }

    private func submit() async {
        error = nil
        if text.utf16.count > Self.maxLength {
            error = "That flush runs long. The limit is \(Self.maxLength) characters, counting the \"is\"."
            return
        }
        guard let writer = app.auth.writer else {
            error = "Please sign in to post a flush."
            return
        }
        if let blocked = app.feed.checkBeforePost(text: text, did: app.auth.did) {
            error = blocked
            return
        }
        submitting = true
        defer { submitting = false }
        do {
            try await app.feed.post(typed: text, emoji: emoji, writer: writer, handle: app.auth.handle)
            dismiss()
            app.runCascade()
        } catch {
            if error.isSessionExpired { app.auth.sessionExpired() }
            self.error = error.displayMessage
        }
    }
}

/// The "is ___" field with its count, shared by the composer and the editor.
struct StatusField: View {
    @Binding var typed: String
    let counted: Int
    let limit: Int
    let fieldLimit: Int
    var disabled = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Customize your status")
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.ink2)
                Spacer()
                Text("\(counted)/\(limit)")
                    .font(.flushes(.caption, .bold))
                    .foregroundStyle(counted > limit ? Palette.bad : Palette.ink3)
                    .monospacedDigit()
                    .accessibilityLabel("\(counted) of \(limit) characters")
            }
            HStack(spacing: 6) {
                Text("is")
                    .font(.flushes(.body, .bold))
                    .foregroundStyle(Palette.ink3)
                    .accessibilityHidden(true)
                TextField("flushing", text: $typed)
                    .font(.flushes(.body, .semibold))
                    .foregroundStyle(Palette.ink)
                    .textInputAutocapitalization(.never)
                    .submitLabel(.done)
                    .disabled(disabled)
                    .accessibilityLabel("Customize your status, after the word is")
                    .onChange(of: typed) { _, value in
                        // The field's own cap, in UTF-16 units as the website's
                        // maxLength counts them, never splitting a character.
                        guard value.utf16.count > fieldLimit else { return }
                        var cut = ""
                        for character in value {
                            if cut.utf16.count + String(character).utf16.count > fieldLimit { break }
                            cut.append(character)
                        }
                        typed = cut
                    }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .background(
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(Palette.panel)
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Palette.skySoft, lineWidth: 2))
            )
        }
    }
}

/// The palette as a grid of round buttons, for wide screens.
struct EmojiGrid: View {
    let emojis: [String]
    let labels: [String: String]
    @Binding var selection: String

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 48), spacing: 8)], spacing: 8) {
            ForEach(emojis, id: \.self) { emoji in
                let selected = emoji == selection
                Button {
                    Haptics.tick()
                    selection = emoji
                } label: {
                    Text(emoji)
                        .font(.system(size: 24))
                        .frame(width: 48, height: 48)
                        .background(Circle().fill(selected ? Palette.sky : Palette.panel))
                        .overlay(Gloss(strength: selected ? 1 : 0.4).clipShape(Circle()))
                        .overlay(Circle().stroke(selected ? Palette.skyShadow : Palette.skySoft, lineWidth: 2))
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(labels[emoji] ?? emoji)
                .accessibilityAddTraits(selected ? [.isSelected] : [])
            }
        }
    }
}

/// The round close control in every sheet's header.
/// The close button in a sheet's header: a Liquid Glass circle on iOS 26,
/// as the system's own sheets have, and the website's pale circle before it.
struct CloseButton: View {
    var action: () -> Void

    var body: some View {
        if #available(iOS 26.0, *) {
            Button(role: .close, action: tap) {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.ink)
                    .frame(width: 30, height: 30)
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .accessibilityLabel("Close")
        } else {
            Button(action: tap) {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Palette.ink2)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Palette.skySofter))
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("Close")
        }
    }

    private func tap() {
        SoundPlayer.shared.play(.tapSoft)
        action()
    }
}

/// A button that has to be held for 700ms, from `src/components/HoldToFlush.tsx`.
/// Water rises behind the label while it is held; letting go early drains it
/// and the label asks again. VoiceOver's double-tap completes it outright.
struct HoldToFlushButton: View {
    static let holdDuration: Duration = .milliseconds(700)

    let title: String
    var busy = false
    var busyLabel = "Flushing…"
    var disabled = false
    var onComplete: () -> Void

    @State private var fill: CGFloat = 0
    @State private var holding = false
    /// A finger is down; one press is one hold, however many moves it makes.
    @State private var pressed = false
    @State private var nudge = false
    @State private var holdTask: Task<Void, Never>?
    @State private var nudgeTask: Task<Void, Never>?
    @State private var bubbles = 0
    @Environment(\.isEnabled) private var isEnabled

    private var inert: Bool { disabled || busy || !isEnabled }

    var body: some View {
        let label = busy ? busyLabel : (nudge ? "Hold it down" : title)
        ZStack {
            Capsule().fill(inert ? Palette.buttonDisabled : Palette.sky)
            GeometryReader { geometry in
                VStack(spacing: 0) {
                    Spacer(minLength: 0)
                    ZStack(alignment: .top) {
                        Rectangle().fill(Palette.emA3.opacity(0.85))
                        Rectangle().fill(Palette.waterlineCrest).frame(height: 3)
                    }
                    .frame(height: geometry.size.height * fill)
                }
            }
            .clipShape(Capsule())
            .opacity(holding || fill > 0 ? 1 : 0)
            Gloss(strength: inert ? 0 : 1).clipShape(Capsule())
            Text(label)
                .font(.flushes(.headline, .bold))
                .foregroundStyle(inert ? Palette.buttonDisabledText : Palette.onSky)
        }
        .frame(maxWidth: .infinity, minHeight: 56)
        .background(Capsule().fill(inert ? .clear : Palette.skyShadow).offset(y: holding ? 0 : 3))
        .offset(y: holding ? 3 : 0)
        .overlay { SoapBubbles(trigger: bubbles, count: 10, rise: 110...150, size: 8...22) }
        .contentShape(Capsule())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard !pressed else { return }
                    pressed = true
                    begin()
                }
                .onEnded { _ in
                    pressed = false
                    end()
                }
        )
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(inert ? "" : "Double-tap to flush.")
        .accessibilityAction {
            guard !inert else { return }
            complete()
        }
        .onDisappear {
            holdTask?.cancel()
            nudgeTask?.cancel()
        }
    }

    private func begin() {
        guard !inert, !holding else { return }
        nudge = false
        holding = true
        SoundPlayer.shared.play(.clunk)
        Haptics.tick()
        withAnimation(.linear(duration: 0.7)) { fill = 1 }
        holdTask = Task {
            try? await Task.sleep(for: Self.holdDuration)
            guard !Task.isCancelled else { return }
            complete()
        }
    }

    private func end() {
        guard holding else { return }
        holdTask?.cancel()
        holdTask = nil
        holding = false
        withAnimation(.easeOut(duration: 0.2)) { fill = 0 }
        nudge = true
        nudgeTask?.cancel()
        nudgeTask = Task {
            try? await Task.sleep(for: .milliseconds(1600))
            guard !Task.isCancelled else { return }
            nudge = false
        }
    }

    private func complete() {
        holdTask = nil
        holding = false
        fill = 1
        Haptics.flush()
        SoundPlayer.shared.play(.flush)
        bubbles += 1
        onComplete()
        Task {
            try? await Task.sleep(for: .milliseconds(420))
            withAnimation(.easeOut(duration: 0.3)) { fill = 0 }
        }
    }
}
