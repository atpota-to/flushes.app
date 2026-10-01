import FlushesKit
import SwiftUI

/// Who is marked as a fundraiser donor, and the two things that can be done
/// about it, from `src/app/admin/DonorPanel.tsx`.
///
/// Every row is a public statement in the site's repo that a named account
/// gave money. An account can only get here by being picked out of the
/// directory, so the record always carries a real DID, and the panel says
/// every time that only somebody who asked should be added.
@MainActor
struct AdminDonorPanel: View {
    @Environment(AppModel.self) private var app

    /// The records as they stand in the repo, newest first.
    @State private var donors: [DonorVerification] = []
    @State private var reading = true
    @State private var readError: String?
    @State private var readFor: String?

    /// The account picked out of the directory, waiting to be recorded.
    @State private var chosen: ActorProfile?

    @State private var saving = false
    @State private var error: String?
    @State private var scopeMissing = false
    @State private var saved: String?

    /// Which row has asked "are you sure", and which is being removed.
    @State private var confirming: String?
    @State private var removing: String?

    /// Already recorded? Asked of the list held here, by DID.
    private var existing: DonorVerification? {
        guard let chosen else { return nil }
        return donors.first { $0.record.subject == chosen.did }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            AdminPanelTitle("Fundraiser donors")

            AdminText(
                "Each of these is a record in @\(Fundraiser.adminHandle)’s Atmosphere account saying that an account gave to the fundraiser, and it puts a \(Donors.emoji) sticker on their flushes and a badge on their profile. Flushes never learns who donated, so only add somebody who has asked to be marked.",
                .help
            )

            AdminActorPicker(label: "Find an account", placeholder: "Search a handle", disabled: saving) { actor in
                chosen = actor
                error = nil
                scopeMissing = false
                saved = nil
            }

            if let chosen {
                chosenCard(chosen)
            }

            if scopeMissing {
                Notice(
                    tone: .bad,
                    text: "This session predates the donor record and cannot write it. Sign out, sign back in, and try again; the new grant only arrives with a fresh authorization."
                )
            } else if let error {
                Notice(tone: .bad, text: error)
            }

            if let saved {
                Notice(tone: .ok, text: "\(saved) Everybody else reads a cached copy, so it can take up to five minutes to appear for them.")
            }

            list
        }
        .adminPanel()
        .task(id: app.auth.did) { await read() }
    }

    /// The chosen account with its DID showing, because the DID is what the
    /// record carries and this is the last place two similar handles are cheap
    /// to tell apart.
    private func chosenCard(_ actor: ActorProfile) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(name(of: actor))
                    .font(.flushes(.title3, .bold))
                    .foregroundStyle(Palette.ink)
                Text(actor.did)
                    .font(.system(.caption2, design: .monospaced))
                    .foregroundStyle(Palette.ink3)
                    .textSelection(.enabled)
            }

            if let existing {
                AdminText(alreadyMarked(existing))
            } else {
                Button {
                    Task { await record(actor) }
                } label: {
                    Text(saving ? "Recording…" : "Mark as a donor").frame(minWidth: 160)
                }
                .buttonStyle(SkyButtonStyle(fullWidth: false))
                .disabled(saving)
            }
        }
        .adminInset()
    }

    @ViewBuilder private var list: some View {
        if reading {
            AdminText("Reading the records…")
        } else if let readError {
            Notice(tone: .bad, text: "Could not read the donor records: \(readError)")
        } else if donors.isEmpty {
            AdminText("Nobody is marked as a donor yet.")
        } else {
            AdminText(donors.count == 1 ? "1 donor, newest first." : "\(donors.count) donors, newest first.")
            VStack(spacing: 8) {
                ForEach(donors) { donor in
                    row(donor)
                }
            }
        }
    }

    private func row(_ donor: DonorVerification) -> some View {
        let isConfirming = confirming == donor.uri
        let isRemoving = removing == donor.uri
        let verifiedAt = Fundraiser.formatAsOf(donor.record.createdAt)

        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                who(donor, verifiedAt: verifiedAt)
                Spacer(minLength: 8)
                controls(donor, isConfirming: isConfirming, isRemoving: isRemoving)
            }
            VStack(alignment: .leading, spacing: 12) {
                who(donor, verifiedAt: verifiedAt)
                controls(donor, isConfirming: isConfirming, isRemoving: isRemoving)
            }
        }
        .adminInset(padding: 14)
    }

    private func who(_ donor: DonorVerification, verifiedAt: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if let handle = donor.record.handle {
                Button {
                    app.router.open(.profile(handle))
                } label: {
                    Text("@\(handle)")
                        .font(.flushes(.body, .bold))
                        .foregroundStyle(Palette.skyText)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.borderless)
            } else {
                // Written without a label, or with one this build could not
                // read. The DID below is the record either way.
                Text("No handle recorded")
                    .font(.flushes(.body, .bold))
                    .foregroundStyle(Palette.skyText)
            }
            Text(donor.record.subject)
                .font(.system(.caption2, design: .monospaced))
                .foregroundStyle(Palette.ink3)
                .textSelection(.enabled)
            if let verifiedAt {
                Text("Marked \(verifiedAt)")
                    .font(.flushes(.caption, .medium))
                    .foregroundStyle(Palette.ink3)
            }
        }
    }

    /// Quiet until it is needed; the confirmation is the step that removes.
    @ViewBuilder
    private func controls(_ donor: DonorVerification, isConfirming: Bool, isRemoving: Bool) -> some View {
        if isConfirming {
            HStack(spacing: 8) {
                Button("Cancel") { confirming = nil }
                    .buttonStyle(AdminQuietPillStyle())
                    .disabled(isRemoving)
                Button(isRemoving ? "Removing…" : "Remove") {
                    Task { await remove(donor) }
                }
                .buttonStyle(AdminQuietPillStyle(danger: true))
                .disabled(isRemoving)
            }
        } else {
            Button("Remove") { confirming = donor.uri }
                .buttonStyle(AdminQuietPillStyle())
                .accessibilityLabel(
                    donor.record.handle.map { "Remove @\($0) from the donor list" }
                        ?? "Remove \(donor.record.subject) from the donor list"
                )
        }
    }

    private func name(of actor: ActorProfile) -> String {
        actor.handle.map { "@\($0)" } ?? actor.did
    }

    private func alreadyMarked(_ donor: DonorVerification) -> String {
        if let on = Fundraiser.formatAsOf(donor.record.createdAt) { return "Already marked on \(on)." }
        return "Already marked."
    }

    // MARK: Read and write

    private func read() async {
        guard app.auth.isAdmin, let writer = app.auth.writer, readFor != writer.did else { return }
        do {
            let list = try await writer.listDonorVerifications()
            guard !Task.isCancelled else { return }
            donors = list
            readError = nil
            readFor = writer.did
        } catch {
            guard !Task.isCancelled else { return }
            // Said rather than shown as an empty list: "nobody is recorded"
            // and "could not read" look the same otherwise.
            readError = error.displayMessage
        }
        reading = false
    }

    private func record(_ actor: ActorProfile) async {
        guard existing == nil, let writer = app.auth.writer else { return }
        error = nil
        scopeMissing = false
        saved = nil
        saving = true
        defer { saving = false }

        do {
            let donor = try await writer.createDonorVerification(subject: actor.did, handle: actor.handle)
            // Prepended rather than re-read: it is the newest, and the list is
            // newest first.
            donors.insert(donor, at: 0)
            saved = "\(name(of: actor)) is marked as a donor."
            chosen = nil
            // The badge everywhere else is served from a cache; this asks past it.
            Task { await app.donors.load(fresh: true) }
        } catch {
            fail(error)
        }
    }

    private func remove(_ donor: DonorVerification) async {
        guard let writer = app.auth.writer else { return }
        error = nil
        scopeMissing = false
        saved = nil
        removing = donor.uri
        defer {
            removing = nil
            confirming = nil
        }

        do {
            try await writer.deleteDonorVerification(uri: donor.uri)
            donors.removeAll { $0.uri == donor.uri }
            saved = donor.record.handle.map { "@\($0) is no longer marked as a donor." } ?? "That verification has been removed."
            Task { await app.donors.load(fresh: true) }
        } catch {
            fail(error)
        }
    }

    private func fail(_ failure: Error) {
        if failure.isScopeUpgrade {
            scopeMissing = true
        } else {
            error = failure.displayMessage
        }
        if failure.isSessionExpired { app.auth.sessionExpired() }
    }
}

/// `.remove`, `.cancel` and `.removeConfirm`: a panel-coloured pill, or the
/// bad-on-bad-soft pair with a ring for the step that actually removes.
struct AdminQuietPillStyle: ButtonStyle {
    var danger = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.flushes(.subheadline, .bold))
            .foregroundStyle(danger ? Palette.bad : Palette.ink2)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(Capsule().fill(danger ? Palette.badSoft : Palette.panel))
            .overlay(Capsule().strokeBorder(danger ? Palette.bad : Color.clear, lineWidth: 2))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .contentShape(Capsule())
    }
}

/// Pick an account out of Bluesky's public directory, from
/// `src/components/ActorPicker.tsx`. It returns a selection, never what was
/// typed: the record is keyed by DID, and only a directory hit carries one.
@MainActor
struct AdminActorPicker: View {
    let label: String
    var placeholder = "Search a handle"
    var disabled = false
    let onSelect: (ActorProfile) -> Void

    @Environment(AppModel.self) private var app

    @State private var query = ""
    @State private var suggestions: [ActorProfile] = []
    @State private var loading = false
    @State private var note: String?

    static let minQuery = 2
    static let debounce: UInt64 = 300_000_000
    static let limit = 5

    /// People type the @ out of habit; the directory does not want it.
    private var term: String {
        var trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("@") { trimmed.removeFirst() }
        return trimmed
    }

    private var active: Bool { term.count >= Self.minQuery }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            AdminFieldLabel(label)

            TextField(placeholder, text: $query)
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.asciiCapable)
                .submitLabel(.done)
                .disabled(disabled)
                .adminFieldWell()
                .onChange(of: query) { _, _ in note = nil }
                .onSubmit { takeTyped() }
                .accessibilityLabel(label)

            if let note {
                Text(note)
                    .font(.flushes(.caption, .semibold))
                    .foregroundStyle(Palette.warn)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.warnSoft))
            }

            if active {
                results
            }
        }
        .task(id: term) { await search() }
    }

    @ViewBuilder private var results: some View {
        VStack(alignment: .leading, spacing: 4) {
            if loading {
                HStack(spacing: 6) {
                    ForEach(0..<3, id: \.self) { _ in
                        Circle().fill(Palette.ink3).frame(width: 6, height: 6)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityElement()
                .accessibilityLabel("Searching")
            } else if suggestions.isEmpty {
                Text("No account matches that.")
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink3)
                    .frame(maxWidth: .infinity, minHeight: 44)
            } else {
                ForEach(suggestions) { actor in
                    Button {
                        choose(actor)
                    } label: {
                        HStack(spacing: 10) {
                            Avatar(url: actor.avatar, fallback: actor.handle ?? actor.did, size: 36, tone: EmojiTone.tone(for: actor.did))
                            VStack(alignment: .leading, spacing: 1) {
                                if let displayName = actor.displayName {
                                    Text(displayName)
                                        .font(.flushes(.subheadline, .bold))
                                        .foregroundStyle(Palette.ink)
                                        .lineLimit(1)
                                }
                                Text(actor.handle.map { "@\($0)" } ?? actor.did)
                                    .font(.flushes(.footnote, .semibold))
                                    .foregroundStyle(Palette.ink3)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 10)
                        .frame(minHeight: 48)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(6)
        .card(radius: Radius.md, padding: 4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Matching accounts")
    }

    /// One request per settled query, cancelled when the query moves on.
    private func search() async {
        guard active else {
            suggestions = []
            loading = false
            return
        }
        let current = term
        loading = true
        do {
            try await Task.sleep(nanoseconds: Self.debounce)
        } catch {
            return
        }
        do {
            let found = try await app.appView.searchTypeahead(current, limit: Self.limit)
            guard !Task.isCancelled else { return }
            suggestions = found
        } catch {
            // A superseded keystroke or a directory that is briefly down: not
            // worth a message.
            guard !Task.isCancelled else { return }
        }
        loading = false
    }

    private func choose(_ actor: ActorProfile) {
        onSelect(actor)
        query = ""
        note = nil
        suggestions = []
    }

    /// Return takes an account only when it is exactly what was typed; there
    /// is no fallback to the text itself, and the first hit is not taken.
    private func takeTyped() {
        let typed = term
        guard !typed.isEmpty else { return }
        let onScreen = loading ? [] : suggestions
        if let match = onScreen.first(where: { ($0.handle ?? "").lowercased() == typed.lowercased() }) {
            choose(match)
            return
        }
        note = "Pick an account from the list — a donor is recorded against its DID."
    }
}
