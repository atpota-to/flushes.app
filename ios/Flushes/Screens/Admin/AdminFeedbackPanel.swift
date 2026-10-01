import FlushesKit
import SwiftUI

/// The feedback board: opening it, editing it, and answering what people
/// file, from `src/app/admin/FeedbackPanel.tsx`.
///
/// The space is edited like the fundraiser figures: a form prefilled with
/// what is published, which replaces it. A status is a public claim about
/// somebody else's suggestion, so the note sits next to the state every time.
/// Statuses are appended, never replaced; the newest one wins.
@MainActor
struct AdminFeedbackPanel: View {
    @Environment(AppModel.self) private var app

    @State private var space: BoardSpace?
    @State private var items: [BoardItem] = []
    @State private var reading = true
    @State private var readError: String?
    @State private var loadedFor: String?

    @State private var name = Feedback.defaultSpaceName
    @State private var description = Feedback.defaultSpaceDescription
    @State private var tagText = SpaceTag.formatLines(Feedback.defaultSpaceTags)

    @State private var savingSpace = false
    @State private var spaceError: Error?
    @State private var spaceSaved: String?

    /// Which suggestion the status form is open on, if any.
    @State private var answering: String?
    @State private var state: StatusState = .planned
    @State private var note = ""
    @State private var savingStatus = false
    @State private var statusError: Error?
    @State private var statusSaved: String?

    private var scopeMissing: Bool {
        spaceError?.isScopeUpgrade == true || statusError?.isScopeUpgrade == true
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            spaceForm

            if scopeMissing {
                AdminText(
                    rich: adminProse([
                        .text("This session was issued before the feedback collections were in the scope Flushes asks for, so your server is refusing to store the record. Sign out and back in, or approve the wider grant from "),
                        .route("Settings", "settings"),
                        .text(". Nothing already published changes."),
                    ]),
                    .bad
                )
                .padding(16)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.badSoft))
            }

            if space != nil {
                answeringSection
            }
        }
        .task(id: app.auth.did) {
            guard app.auth.isAdmin, loadedFor != app.auth.did else { return }
            await load()
            if !Task.isCancelled { loadedFor = app.auth.did }
        }
    }

    // MARK: The space

    private var spaceForm: some View {
        VStack(alignment: .leading, spacing: 16) {
            AdminPanelTitle(Feedback.title)

            if space != nil {
                AdminText(
                    rich: adminProse([
                        .text("The board is open at "),
                        .route("/feedback", "feedback"),
                        .text(". It is an "),
                        .code(Userinput.space),
                        .text(" record in this account’s repo, which means the same board is readable on "),
                        .link("userinput.app", URL(string: "https://userinput.app")!),
                        .text(" and a suggestion filed there shows up here."),
                    ])
                )
            } else {
                AdminText(
                    rich: adminProse([
                        .text("There is no board yet, so "),
                        .route("/feedback", "feedback"),
                        .text(" says it is not open. Writing the record below opens it. Nothing else has to happen: the page finds the space by listing this account’s repo."),
                    ])
                )
            }

            VStack(alignment: .leading, spacing: 8) {
                AdminFieldLabel("Name")
                TextField("", text: $name)
                    .font(.flushes(.body, .semibold))
                    .foregroundStyle(Palette.ink)
                    .disabled(savingSpace)
                    .adminFieldWell()
                    .accessibilityLabel("Name")
            }

            VStack(alignment: .leading, spacing: 8) {
                AdminFieldLabel("Description")
                TextField("", text: $description)
                    .font(.flushes(.body, .semibold))
                    .foregroundStyle(Palette.ink)
                    .disabled(savingSpace)
                    .adminFieldWell()
                    .accessibilityLabel("Description")
            }

            VStack(alignment: .leading, spacing: 8) {
                AdminFieldLabel("Tags, one per line")
                TextField("", text: $tagText, axis: .vertical)
                    .lineLimit(6...24)
                    .font(.flushes(.body, .medium))
                    .foregroundStyle(Palette.ink)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(savingSpace)
                    .adminFieldWell()
                    .accessibilityLabel("Tags, one per line")
            }

            AdminText(
                rich: adminProse([
                    .text("One tag per line. "),
                    .code("bug"),
                    .text(" on its own is a tag called “bug”; "),
                    .code("a11y:Accessibility"),
                    .text(" stores "),
                    .code("a11y"),
                    .text(" on the record and shows “Accessibility”. Removing a tag from this list does not touch the suggestions already filed under it. They keep their tag and stay filterable."),
                ])
            )

            Button {
                Task { await saveSpace() }
            } label: {
                Text(spaceButtonTitle).frame(minWidth: 160)
            }
            .buttonStyle(SkyButtonStyle(fullWidth: false))
            .disabled(savingSpace || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

            if let spaceError, !scopeMissing {
                Notice(tone: .bad, text: spaceError.displayMessage)
            }
            if let spaceSaved {
                Notice(tone: .ok, text: spaceSaved)
            }
        }
        .adminPanel()
    }

    private var spaceButtonTitle: String {
        if savingSpace { return "Saving…" }
        return space == nil ? "Open the board" : "Update the board"
    }

    // MARK: Answering

    private var answeringSection: some View {
        VStack(alignment: .leading, spacing: 16) {
            AdminPanelTitle("Answering")

            AdminText("The newest status wins and the older ones stay in the repo, so this writes history rather than replacing it. Fill in the note: it is what the person who filed the suggestion reads, and a state on its own is an answer with the reason taken out.")

            if reading {
                AdminText("Reading the board…")
            } else if let readError {
                Notice(tone: .bad, text: readError)
            } else if items.isEmpty {
                AdminText("Nothing has been filed yet.")
            } else {
                VStack(spacing: 12) {
                    ForEach(items) { item in
                        row(item)
                    }
                }
            }

            if let statusError, !scopeMissing {
                Notice(tone: .bad, text: statusError.displayMessage)
            }
            if let statusSaved {
                Notice(tone: .ok, text: statusSaved)
            }
        }
        .adminPanel()
    }

    private func row(_ item: BoardItem) -> some View {
        let open = answering == item.uri

        return VStack(alignment: .leading, spacing: 8) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    title(item)
                    Spacer(minLength: 8)
                    meta(item)
                }
                VStack(alignment: .leading, spacing: 4) {
                    title(item)
                    meta(item)
                }
            }

            Button(answerButtonTitle(item, open: open)) {
                answering = open ? nil : item.uri
                // Prefilled from what is published, so editing a note starts
                // from what it says now.
                state = item.status?.state ?? .planned
                note = item.status?.note ?? ""
                statusError = nil
            }
            .buttonStyle(AdminQuietPillStyle())
            .accessibilityAddTraits(open ? .isSelected : [])

            if open {
                form(item)
            }
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.panel2))
    }

    @ViewBuilder
    private func title(_ item: BoardItem) -> some View {
        if let parts = AtURI(item.uri) {
            Button {
                app.router.open(.feedbackThread(handle: item.author.handle ?? parts.repo, rkey: parts.rkey))
            } label: {
                Text(item.title)
                    .font(.flushes(.body, .bold))
                    .foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.leading)
            }
            .buttonStyle(.borderless)
        } else {
            Text(item.title)
                .font(.flushes(.body, .bold))
                .foregroundStyle(Palette.ink)
        }
    }

    private func meta(_ item: BoardItem) -> some View {
        let score = item.upvotes - item.downvotes
        let sign: String = score > 0 ? "+" : ""
        let answer: String = item.status.map { " · \($0.state.label)" } ?? " · no answer"
        return Text(sign + String(score) + answer)
            .font(.flushes(.subheadline, .semibold))
            .foregroundStyle(Palette.ink3)
            .monospacedDigit()
            .lineLimit(1)
    }

    private func answerButtonTitle(_ item: BoardItem, open: Bool) -> String {
        if open { return "Cancel" }
        return item.status == nil ? "Answer" : "Change the answer"
    }

    private func form(_ item: BoardItem) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 8) {
                AdminFieldLabel("State")
                Picker("State", selection: $state) {
                    ForEach(StatusState.allCases, id: \.self) { option in
                        Text(option.label).tag(option)
                    }
                }
                .pickerStyle(.menu)
                .tint(Palette.skyText)
                .disabled(savingStatus)
            }

            VStack(alignment: .leading, spacing: 8) {
                AdminFieldLabel("Why")
                TextField("What you are doing about it, or why not.", text: $note, axis: .vertical)
                    .lineLimit(3...10)
                    .font(.flushes(.body, .medium))
                    .foregroundStyle(Palette.ink)
                    .disabled(savingStatus)
                    .adminFieldWell()
                    .accessibilityLabel("Why")
            }

            Button {
                Task { await saveStatus(item) }
            } label: {
                Text(savingStatus ? "Saving…" : "Publish the answer").frame(minWidth: 160)
            }
            .buttonStyle(SkyButtonStyle(fullWidth: false))
            .disabled(savingStatus)
        }
        .padding(.top, 8)
    }

    // MARK: Read and write

    /// Through the public route, past its cache, so this screen shows exactly
    /// what the site shows: its content filter, its ceiling and its counts.
    private func load() async {
        reading = true
        readError = nil
        do {
            let response = try await app.api.feedbackBoard(limit: 60, fresh: true)
            guard !Task.isCancelled else { return }
            space = response.space
            items = response.items
            if let published = response.space {
                name = published.name
                description = published.description ?? ""
                tagText = SpaceTag.formatLines(published.tags)
            }
            if !response.indexAvailable {
                readError = "The index did not answer, so this list may be short or empty."
            }
        } catch {
            guard !Task.isCancelled else { return }
            readError = error.displayMessage
        }
        reading = false
    }

    private func saveSpace() async {
        guard let writer = app.auth.writer else { return }
        savingSpace = true
        spaceError = nil
        spaceSaved = nil
        defer { savingSpace = false }

        do {
            // The existing record's key, so this replaces it. Absent only when
            // there is no board yet, which is the one path that creates one.
            _ = try await writer.putSpace(
                rkey: space?.rkey,
                name: name,
                description: description,
                tags: SpaceTag.parseLines(tagText)
            )
            spaceSaved = space == nil ? "Board opened." : "Board updated."
            await load()
        } catch {
            spaceError = error
            if error.isSessionExpired { app.auth.sessionExpired() }
        }
    }

    private func saveStatus(_ item: BoardItem) async {
        guard let writer = app.auth.writer else { return }
        savingStatus = true
        statusError = nil
        statusSaved = nil
        defer { savingStatus = false }

        do {
            _ = try await writer.setStatus(subject: item.ref, state: state, note: note)
            statusSaved = "Marked “\(item.title)” as \(state.label.lowercased())."
            answering = nil
            note = ""
            await load()
        } catch {
            statusError = error
            if error.isSessionExpired { app.auth.sessionExpired() }
        }
    }
}
