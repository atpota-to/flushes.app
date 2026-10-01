import FlushesKit
import SwiftUI

/// Everything about the app that is a matter of taste, from
/// `src/app/settings/page.tsx`. No Save button: every control writes through
/// at once, to this device and then, after a moment, to the person's repo.
///
/// The copy is the website's, with "browser" and "website" changed to
/// "device" and "app" where the sentence is about where things are kept.
struct SettingsScreen: View {
    @Environment(AppModel.self) private var app
    @State private var confirmingReset = false
    @State private var reconnecting = false
    @State private var reconnectError: String?
    @State private var signingOut = false

    private var prefs: PreferencesModel { app.preferences }
    private var signedIn: Bool { app.auth.isSignedIn }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                header
                appearance
                flushEmoji
                reactionEmoji
                swipe
                if signedIn { account }
                reset
                footnotes
            }
            .padding(16)
            .readableWidth()
        }
        .screenBackground()
        .navigationTitle("Settings")
    }

    // MARK: Header

    private enum SyncAction { case signIn, reconnect }

    private var sync: (tone: Notice.Tone, text: String, action: SyncAction?) {
        let localText = "Your preferences are stored locally on this device. You can enable cross-device sync below, which stores your settings in your Atmosphere account."
        let state = signedIn ? prefs.syncState : .local
        switch state {
        case .local:
            return (.quiet, localText, .signIn)
        case .syncing:
            return (.quiet, "Checking your account…", nil)
        case .synced:
            return (.ok, "Your preferences are synced to your Atmosphere account. Log in on another device and your settings go with you.", nil)
        case .upgrade:
            return (.quiet, localText, .reconnect)
        case .error:
            return (.warn, "Your preferences are stored locally on this device. Saving them to your Atmosphere account failed; Flushes tries again the next time you change something.", nil)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(sync.text)
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(sync.tone == .ok ? Palette.ok : sync.tone == .warn ? Palette.warn : Palette.ink2)
                .accessibilityAddTraits(.updatesFrequently)
            if let action = sync.action {
                Button {
                    if action == .signIn {
                        app.router.signIn()
                    } else {
                        Task { await reconnect() }
                    }
                } label: {
                    Label(reconnecting ? "Taking you there…" : "Enable sync", systemImage: "icloud.and.arrow.up")
                }
                .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
                .disabled(reconnecting)
                if action == .reconnect {
                    Text("Takes you to your server to approve one more kind of record, then brings you back here. Your settings are kept either way.")
                        .font(.flushes(.footnote, .medium))
                        .foregroundStyle(Palette.ink3)
                }
            }
            if let reconnectError {
                Text(reconnectError)
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.warn)
            }
        }
    }

    private func reconnect() async {
        reconnecting = true
        reconnectError = nil
        defer { reconnecting = false }
        do {
            try await app.auth.reauthorize()
        } catch {
            reconnectError = AuthModel.message(for: error)
        }
    }

    // MARK: Sections

    private var appearance: some View {
        SettingsSection(title: "Appearance", blurb: "How the app looks and whether it makes any noise.") {
            SettingsRow(label: "Theme", hint: "Light or dark. Takes effect as you pick it.") {
                Picker("Theme", selection: Binding(
                    get: { prefs.value.theme },
                    set: { theme in prefs.update { $0.theme = theme } }
                )) {
                    Text("Light").tag(Theme.light)
                    Text("Dark").tag(Theme.dark)
                }
                .pickerStyle(.segmented)
                .frame(width: 150)
            }
            Toggle(isOn: Binding(get: { prefs.value.sound }, set: { sound in prefs.update { $0.sound = sound } })) {
                SettingsLabel(label: "Sound", hint: "Taps, detents, and the flush itself. Off unless you turn it on; nobody asked an app to make noise.")
            }
            .tint(Palette.sky)
        }
    }

    private var flushEmoji: some View {
        SettingsSection(title: "Flush emoji", blurb: "The palette the composer offers when you post a flush.") {
            Toggle(isOn: Binding(get: { prefs.value.randomizeFlushEmoji }, set: { on in prefs.update { $0.randomizeFlushEmoji = on } })) {
                SettingsLabel(label: "Start somewhere different each time", hint: "On, the picker opens on a random emoji. Off, it always opens on 🚽.")
            }
            .tint(Palette.sky)
            EmojiToggleGrid(
                legend: "Emoji to offer",
                palette: FlushEmoji.all,
                labels: FlushEmoji.labels,
                hidden: prefs.value.hiddenFlushEmojis
            ) { hidden in prefs.update { $0.hiddenFlushEmojis = hidden } }
        }
    }

    private var reactionEmoji: some View {
        SettingsSection(
            title: "Reaction emoji",
            blurb: "What you can react with on somebody else's flush. A separate list from the one above, so pruning your own composer leaves your reactions alone."
        ) {
            Toggle(isOn: Binding(get: { prefs.value.randomizeReactionEmoji }, set: { on in prefs.update { $0.randomizeReactionEmoji = on } })) {
                SettingsLabel(label: "Start somewhere different each time", hint: "Applies to the dial on a phone, and only before you have reacted. Once you have, it opens on your own reaction, so pressing again takes it back.")
            }
            .tint(Palette.sky)
            EmojiToggleGrid(
                legend: "Emoji to offer",
                palette: ReactionEmoji.offered,
                labels: ReactionEmoji.labels,
                hidden: prefs.value.hiddenReactionEmojis
            ) { hidden in prefs.update { $0.hiddenReactionEmojis = hidden } }
            Text("An emoji you switch off still shows on a flush that already has it, and on your own reaction. Without those two exceptions the tally would count reactions that have no button under them, and one of your own could be left with no button to press to take it back.")
                .font(.flushes(.footnote, .medium))
                .foregroundStyle(Palette.ink3)
        }
    }

    private var swipe: some View {
        SettingsSection(
            title: "Swipe",
            blurb: "Dragging a row in the feed sideways reacts to it. Left and right leave different emoji; these are the two."
        ) {
            SwipePicker(label: "Swipe left", value: prefs.value.swipeLeftEmoji) { emoji in prefs.update { $0.swipeLeftEmoji = emoji } }
            SwipePicker(label: "Swipe right", value: prefs.value.swipeRightEmoji) { emoji in prefs.update { $0.swipeRightEmoji = emoji } }
        }
    }

    private var account: some View {
        SettingsSection(title: "Account", blurb: "The Bluesky account this device is signed in to.") {
            VStack(alignment: .leading, spacing: 10) {
                SettingsLabel(
                    label: app.auth.handle.map { "Signed in as @\($0)" } ?? "Signed in",
                    hint: "Signing out ends this session and forgets it. Your flushes and the settings above stay in your Atmosphere account; sign back in any time to pick them up."
                )
                Button(signingOut ? "Signing out…" : "Sign out") {
                    signingOut = true
                    Task {
                        await app.auth.signOut()
                        signingOut = false
                    }
                }
                .buttonStyle(QuietButtonStyle())
                .disabled(signingOut)
            }
        }
    }

    private var reset: some View {
        VStack(alignment: .leading, spacing: 12) {
            if confirmingReset {
                Text("Put every setting on this page back to how it ships?")
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.ink)
                HStack(spacing: 12) {
                    Button("Reset everything") {
                        prefs.reset()
                        confirmingReset = false
                    }
                    .buttonStyle(DangerButtonStyle())
                    Button("Keep my settings") { confirmingReset = false }
                        .buttonStyle(QuietButtonStyle())
                }
            } else {
                Button("Reset to defaults") { confirmingReset = true }
                    .buttonStyle(QuietButtonStyle())
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
    }

    private var footnotes: some View {
        VStack(alignment: .leading, spacing: 12) {
            (Text("Synced settings are stored as an ")
                + Text("im.flushing.preferences").font(.system(.footnote, design: .monospaced))
                + Text(" record in your Atmosphere account. Anyone can read it, the way anyone can read your flushes, so it holds what is on this page and nothing more."))
            (Text("If a switch you want is not on this page, ask for it on the ")
                + Text("feedback board").foregroundColor(Palette.skyText).underline()
                + Text("."))
                .onTapGesture { app.router.open(.feedback) }
                .accessibilityAddTraits(.isButton)
        }
        .font(.flushes(.footnote, .medium))
        .foregroundStyle(Palette.ink3)
    }
}

// MARK: Pieces

private struct SettingsSection<Content: View>: View {
    let title: String
    let blurb: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.headline3)
                    .foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
                Text(blurb)
                    .font(.flushes(.footnote, .medium))
                    .foregroundStyle(Palette.ink3)
            }
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
    }
}

private struct SettingsLabel: View {
    let label: String
    let hint: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink)
            Text(hint)
                .font(.flushes(.footnote, .medium))
                .foregroundStyle(Palette.ink3)
        }
    }
}

private struct SettingsRow<Control: View>: View {
    let label: String
    let hint: String
    @ViewBuilder var control: Control

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .center, spacing: 12) {
                SettingsLabel(label: label, hint: hint)
                Spacer(minLength: 8)
                control
            }
            VStack(alignment: .leading, spacing: 10) {
                SettingsLabel(label: label, hint: hint)
                control
            }
        }
    }
}

/// The palette as switches. On means offered, which is the inverse of what
/// is stored (the record holds what to hide). The last one standing cannot
/// be switched off: a picker with nothing in it is not a preference.
private struct EmojiToggleGrid: View {
    let legend: String
    let palette: [String]
    let labels: [String: String]
    let hidden: [String]
    var onChange: ([String]) -> Void

    var body: some View {
        let hiddenSet = Set(hidden)
        let shown = palette.count - palette.filter { hiddenSet.contains($0) }.count
        let lastOne = shown <= 1

        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(legend)
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.ink)
                Spacer()
                Text("\(shown) of \(palette.count) on")
                    .font(.flushes(.caption, .bold))
                    .foregroundStyle(Palette.ink3)
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 8)], spacing: 8) {
                ForEach(palette, id: \.self) { emoji in
                    let on = !hiddenSet.contains(emoji)
                    Button {
                        var next = hiddenSet
                        if next.contains(emoji) {
                            next.remove(emoji)
                        } else if !lastOne {
                            next.insert(emoji)
                        }
                        Haptics.tick()
                        onChange(palette.filter { next.contains($0) } + hidden.filter { !palette.contains($0) })
                    } label: {
                        Text(emoji)
                            .font(.system(size: 22))
                            .frame(width: 46, height: 46)
                            .background(Circle().fill(on ? Palette.skySoft : Palette.panel2))
                            .overlay(Circle().stroke(on ? Palette.sky : Palette.skySoft, lineWidth: 2))
                            .opacity(on ? 1 : 0.4)
                    }
                    .buttonStyle(.borderless)
                    .disabled(on && lastOne)
                    .accessibilityLabel(labels[emoji] ?? emoji)
                    .accessibilityValue(on ? "On" : "Off")
                    .accessibilityAddTraits(on ? [.isSelected] : [])
                }
            }
            Button("Turn all on") { onChange([]) }
                .buttonStyle(QuietButtonStyle(minHeight: 36))
                .disabled(hidden.isEmpty)
        }
    }
}

/// One reaction emoji for a swipe direction, from the whole reaction set.
private struct SwipePicker: View {
    let label: String
    let value: String
    var onChange: (String) -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(label)
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.ink)
                Text("Currently \(value) \(ReactionEmoji.labels[value] ?? value).")
                    .font(.flushes(.footnote, .medium))
                    .foregroundStyle(Palette.ink3)
            }
            Spacer(minLength: 8)
            Picker(label, selection: Binding(get: { value }, set: onChange)) {
                ForEach(ReactionEmoji.offered, id: \.self) { emoji in
                    Text("\(emoji)  \(ReactionEmoji.labels[emoji] ?? emoji)").tag(emoji)
                }
            }
            .pickerStyle(.menu)
            .labelsHidden()
        }
    }
}
