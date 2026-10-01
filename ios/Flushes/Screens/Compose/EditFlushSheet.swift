import FlushesKit
import SwiftUI

/// "Edit your flush", from `src/components/EditFlushModal.tsx`: the same two
/// controls as the composer, then Delete (with a confirmation) and Save.
struct EditFlushSheet: View {
    let entry: FlushEntry
    var onSave: (_ text: String, _ emoji: String) async throws -> Void
    var onDelete: () async throws -> Void

    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var typed = ""
    @State private var emoji = FlushEmoji.default
    @State private var submitting = false
    @State private var error: String?
    @State private var confirmingDelete = false

    private var counted: Int { typed.utf16.count + 3 }

    /// Settings may have switched off the emoji this flush already has; it
    /// stays reachable here, or editing would silently change it.
    private var editableEmojis: [String] {
        let visible = app.preferences.flushEmojis
        guard !entry.emoji.isEmpty, !visible.contains(entry.emoji) else { return visible }
        let shown = Set(visible)
        return FlushEmoji.all.filter { shown.contains($0) || $0 == entry.emoji }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Edit your flush")
                    .font(.headline2)
                    .foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                CloseButton { dismiss() }.disabled(submitting)
            }
            .padding(.horizontal, 16)
            .padding(.top, 20)

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let error { Notice(tone: .bad, text: error) }
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Pick an emoji for your flush")
                            .font(.flushes(.subheadline, .bold))
                            .foregroundStyle(Palette.ink2)
                        if sizeClass == .regular {
                            EmojiGrid(emojis: editableEmojis, labels: FlushEmoji.labels, selection: $emoji)
                                .disabled(submitting)
                        } else {
                            EmojiDial(
                                emojis: editableEmojis,
                                labels: FlushEmoji.labels,
                                value: $emoji,
                                label: "Pick an emoji for your flush",
                                disabled: submitting
                            )
                            .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                        }
                    }
                    StatusField(typed: $typed, counted: counted, limit: FlushText.maxFlushLength, fieldLimit: FlushText.maxFlushLength - 3, disabled: submitting)
                    actions
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Palette.panel2.ignoresSafeArea())
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Radius.xl)
        .interactiveDismissDisabled(submitting)
        .onAppear {
            var text = entry.text
            if text.lowercased().hasPrefix("is ") { text = String(decoding: Array(text.utf16.dropFirst(3)), as: UTF16.self) }
            typed = text
            emoji = entry.emoji.isEmpty ? FlushEmoji.default : entry.emoji
        }
    }

    @ViewBuilder private var actions: some View {
        if confirmingDelete {
            VStack(alignment: .leading, spacing: 12) {
                Text("Are you sure you want to delete this flush? This cannot be undone.")
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink)
                HStack(spacing: 12) {
                    Button("Cancel") { confirmingDelete = false }
                        .buttonStyle(QuietButtonStyle(fullWidth: true))
                        .disabled(submitting)
                    Button(submitting ? "Deleting..." : "Yes, Delete") {
                        Task { await delete() }
                    }
                    .buttonStyle(DangerButtonStyle(fullWidth: true))
                    .disabled(submitting)
                }
            }
            .padding(14)
            .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Palette.badSoft))
        } else {
            HStack(spacing: 12) {
                Button("Delete") { confirmingDelete = true }
                    .buttonStyle(QuietButtonStyle(fullWidth: true))
                    .foregroundStyle(Palette.bad)
                    .disabled(submitting)
                Button(submitting ? "Saving…" : "Save") {
                    Task { await save() }
                }
                .buttonStyle(SkyButtonStyle(fullWidth: true, minHeight: 44))
                .disabled(submitting)
            }
        }
    }

    private func save() async {
        error = nil
        if let rejection = ContentFilter.postingRejection(typed) {
            error = rejection
            return
        }
        if typed.utf16.count > FlushText.maxFlushLength - 3 {
            error = "That flush runs long. The limit is \(FlushText.maxFlushLength) characters, counting the \"is\"."
            return
        }
        guard FlushEmoji.isAllowed(emoji) else {
            error = "Pick one of the emoji above."
            return
        }
        submitting = true
        defer { submitting = false }
        let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        let full = trimmed.isEmpty ? FlushText.defaultText : "is \(trimmed)"
        do {
            try await onSave(ContentFilter.sanitize(full), emoji)
            Haptics.success()
            dismiss()
        } catch {
            if error.isSessionExpired { app.auth.sessionExpired() }
            self.error = (error as? LocalizedError)?.errorDescription ?? "Could not save that edit. Try again."
        }
    }

    private func delete() async {
        submitting = true
        error = nil
        defer {
            submitting = false
            confirmingDelete = false
        }
        do {
            try await onDelete()
            dismiss()
        } catch {
            if error.isSessionExpired { app.auth.sessionExpired() }
            self.error = (error as? LocalizedError)?.errorDescription ?? "Could not delete that flush. Try again."
        }
    }
}
