import FlushesKit
import SwiftUI

/// The fundraiser's running total, who has been marked as a donor, the
/// feedback board, and the text of the next update post, from
/// `src/app/admin/page.tsx`.
///
/// The gate is the website's: nothing while the session is being restored,
/// a way in when signed out, a pointer elsewhere when signed in as anybody
/// but the site's own account. It is a UI gate only. Every write goes to the
/// signer's own repo, and the site only ever reads `Fundraiser.adminDid`'s.
@MainActor
struct AdminScreen: View {
    @Environment(AppModel.self) private var app

    init() {}

    var body: some View {
        content
            .navigationTitle("Admin")
            .navigationBarTitleDisplayMode(.inline)
            // Links in the panels' prose that point into the app push here
            // rather than leaving the page.
            .environment(\.openURL, OpenURLAction { url in route(url) })
    }

    @ViewBuilder private var content: some View {
        if app.auth.isRestoring {
            // Nothing rather than a spinner: "you are not allowed here"
            // flashed at the account that is allowed is the one wrong answer.
            Color.clear
                .screenBackground()
                .accessibilityHidden(true)
        } else if !app.auth.isSignedIn {
            gate(
                subtitle: "Sign in as @\(Fundraiser.adminHandle) to publish the fundraiser total.",
                action: "Sign in"
            ) { app.router.signIn() }
        } else if !app.auth.isAdmin {
            gate(
                subtitle: "This page publishes the fundraiser total, and only @\(Fundraiser.adminHandle) can do that.",
                action: "Go to the fundraiser"
            ) { app.router.open(.donate) }
        } else {
            ScrollView {
                VStack(spacing: 20) {
                    header(
                        subtitle: "What the fundraiser has raised for \(Fundraiser.orgName), where the site is reading it from, and what to post about it."
                    )
                    AdminLivePanel()
                    AdminFallbackPanel()
                    AdminDonorPanel()
                    AdminFeedbackPanel()
                    AdminUpdatePanel()
                }
                .padding(16)
                .readableWidth(672)
            }
            .scrollDismissesKeyboard(.interactively)
            .screenBackground()
        }
    }

    private func header(subtitle: String) -> some View {
        VStack(spacing: 8) {
            Text("Admin")
                .font(.display)
                .foregroundStyle(Palette.skyText)
                .accessibilityAddTraits(.isHeader)
            Text(subtitle)
                .font(.flushes(.title3, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 8)
    }

    private func gate(subtitle: String, action: String, perform: @escaping () -> Void) -> some View {
        ScrollView {
            VStack(spacing: 20) {
                header(subtitle: subtitle)
                Button(action, action: perform)
                    .buttonStyle(SkyButtonStyle(fullWidth: false))
                    .frame(maxWidth: .infinity)
                    .adminPanel()
            }
            .padding(16)
            .readableWidth(672)
        }
        .screenBackground()
    }

    private func route(_ url: URL) -> OpenURLAction.Result {
        guard url.scheme == "flushes" else { return .systemAction }
        switch url.host {
        case "feedback": app.router.open(.feedback)
        case "settings": app.router.open(.settings)
        case "stats": app.router.open(.stats)
        default: return .systemAction
        }
        return .handled
    }
}

/// Which source the site is reading the total from, which is the one thing
/// on this page worth checking day to day, and the bar as everybody sees it.
@MainActor
struct AdminLivePanel: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            AdminPanelTitle("Showing on the site now")

            if !app.fundraiser.loaded {
                AdminText("Checking…")
            } else if let total = app.fundraiser.total {
                (Text(Fundraiser.formatUsd(total.raisedUsd))
                    .font(.headline2)
                    .foregroundColor(Palette.skyText)
                    + Text(" of \(Fundraiser.formatUsd(total.goalUsd))")
                    .font(.flushes(.title3, .semibold))
                    .foregroundColor(Palette.ink2))
                    .monospacedDigit()

                if total.source == .live {
                    Notice(
                        tone: .ok,
                        text: "Read automatically from GoFundMe Pro. Nothing below needs touching; this updates itself within five minutes of a donation."
                    )
                } else {
                    Notice(
                        tone: .warn,
                        text: "The automatic read is not answering, so this is the published record. Keep it current below until it recovers."
                    )
                }
            } else {
                AdminText("Neither source answered, so the bar is showing the goal and the ask with no progress on it. Publishing below will fix that even if the automatic read stays down.")
            }

            // The actual component, reading the same shared store.
            FundraiserBar()
                .adminInset()
        }
        .adminPanel()
        .task { await app.fundraiser.load() }
    }
}

/// The fallback record: Raised, Goal and Past goals, written to the site's
/// own repo, from the form in `src/app/admin/page.tsx`.
@MainActor
struct AdminFallbackPanel: View {
    @Environment(AppModel.self) private var app

    @State private var current: FundraiserRecord?
    @State private var reading = true
    @State private var readFor: String?

    // Held as strings, so an empty or half-typed field is representable.
    @State private var raised = ""
    @State private var goal = ""
    @State private var pastGoals = ""

    @State private var saving = false
    @State private var error: String?
    @State private var scopeMissing = false
    @State private var saved = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            AdminPanelTitle("Fallback record")

            AdminText(
                rich: adminProse([
                    .text("Raised and Goal are used only when the automatic read fails. Read them off "),
                    .link("the fundraiser page", Fundraiser.sourceURL),
                    .text(" and put them in as whole dollars. Saving writes one record to @\(Fundraiser.adminHandle)’s Atmosphere account, stamped with the time you saved. That stamp is what gets shown beside the total when this record is the one in use."),
                ]),
                .help
            )
            AdminText(
                "Past goals is different: it is used all the time, not only as a fallback. The fundraiser page only ever reports the goal it is on now, so raising the goal there would wipe out the one that was met. This list is what keeps it, and every figure in it below the current goal gets a mark on the bar.",
                .help
            )

            if reading {
                AdminText("Reading the record…")
            } else if let current {
                AdminText(currentLine(current))
            } else {
                AdminText("Nothing published yet. Worth doing once, so there is something to fall back to.")
            }

            VStack(alignment: .leading, spacing: 16) {
                field("Raised (USD)", text: $raised, placeholder: "0", numeric: true)
                field("Goal (USD)", text: $goal, placeholder: String(Fundraiser.fallbackGoalUsd), numeric: true)
                field("Past goals (USD)", text: $pastGoals, placeholder: "none yet", numeric: false)
            }

            // Says what Publish is about to file, before it files it.
            if let filed = goalWillBeFiled {
                AdminText("Publishing will record \(Fundraiser.formatUsd(filed)) as a past goal and mark it on the bar.")
            }

            Button {
                Task { await publish() }
            } label: {
                Text(saving ? "Publishing…" : "Publish").frame(minWidth: 160)
            }
            .buttonStyle(SkyButtonStyle(fullWidth: false))
            .disabled(saving || reading)

            if scopeMissing {
                Notice(
                    tone: .bad,
                    text: "This session predates the fundraiser record and cannot write it. Sign out, sign back in, and try again; the new grant only arrives with a fresh authorization."
                )
            } else if let error {
                Notice(tone: .bad, text: error)
            }

            if saved {
                Notice(
                    tone: .ok,
                    text: "Published. The site’s own pages read a cached copy, so it can take up to five minutes for the new figure to appear for everybody else."
                )
            }
        }
        .adminPanel()
        .task(id: app.auth.did) { await read() }
    }

    private func field(_ label: String, text: Binding<String>, placeholder: String, numeric: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            AdminFieldLabel(label)
            TextField(placeholder, text: text)
                .font(.flushes(.title3, .bold))
                .foregroundStyle(Palette.ink)
                .monospacedDigit()
                .keyboardType(numeric ? .numberPad : .numbersAndPunctuation)
                .autocorrectionDisabled()
                .disabled(saving || reading)
                .adminFieldWell()
        }
    }

    private func currentLine(_ record: FundraiserRecord) -> String {
        let figures = "Currently \(Fundraiser.formatUsd(record.raisedUsd)) of \(Fundraiser.formatUsd(record.goalUsd))"
        if let publishedAt = Fundraiser.formatAsOf(record.updatedAt) {
            return "\(figures), saved \(publishedAt)"
        }
        return figures
    }

    /// The goal Publish would file as a past one, read from the same two
    /// values the publish uses. Nil while the box holds something that is not
    /// a figure yet.
    private var goalWillBeFiled: Int? {
        guard let current else { return nil }
        let typed = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty, let amount = adminNumber(typed), amount.isFinite, amount >= 1 else { return nil }
        return Int(amount.rounded(.down)) != current.goalUsd ? current.goalUsd : nil
    }

    // MARK: Read and write

    /// Prefilled from the repo rather than the cached route: the one person
    /// who must not see a stale figure is the one about to overwrite it.
    private func read() async {
        guard app.auth.isAdmin, let writer = app.auth.writer, readFor != writer.did else { return }
        let record = await writer.readFundraiserRecord()
        guard !Task.isCancelled else { return }
        current = record
        raised = record.map { String($0.raisedUsd) } ?? ""
        goal = String(record?.goalUsd ?? Fundraiser.fallbackGoalUsd)
        pastGoals = adminGoalList(record?.pastGoalsUsd ?? [])
        reading = false
        readFor = writer.did
    }

    private func publish() async {
        guard let writer = app.auth.writer else { return }
        error = nil
        scopeMissing = false
        saved = false

        let raisedText = raised.trimmingCharacters(in: .whitespacesAndNewlines)
        let goalText = goal.trimmingCharacters(in: .whitespacesAndNewlines)

        guard !raisedText.isEmpty, let raisedUsd = adminNumber(raisedText), raisedUsd.isFinite, raisedUsd >= 0 else {
            error = "Raised has to be a whole number of dollars, 0 or more."
            return
        }
        guard !goalText.isEmpty, let goalUsd = adminNumber(goalText), goalUsd.isFinite, goalUsd >= 1 else {
            error = "Goal has to be a whole number of dollars, 1 or more."
            return
        }
        guard let typedPastGoals = adminParseGoalList(pastGoals) else {
            error = "Past goals has to be whole dollar figures separated by commas, like \"1000, 5000\" — no commas inside a figure."
            return
        }

        // Any change to the goal files the outgoing one, raised or lowered.
        var pastGoalsUsd = typedPastGoals
        if let current, Double(current.goalUsd) != goalUsd {
            pastGoalsUsd.append(Double(current.goalUsd))
        }

        saving = true
        defer { saving = false }
        do {
            let record = try await writer.writeFundraiserTotal(raisedUsd: raisedUsd, goalUsd: goalUsd, pastGoalsUsd: pastGoalsUsd)
            current = record
            // The write path dedupes, sorts and drops the current goal, so the
            // box is shown the list that now exists.
            pastGoals = adminGoalList(record.pastGoalsUsd)
            // Asked again past the cache, so this page does not misreport which
            // source the site is using.
            await app.fundraiser.load(fresh: true)
            saved = true
        } catch {
            if error.isScopeUpgrade {
                scopeMissing = true
            } else {
                self.error = error.displayMessage
            }
            if error.isSessionExpired { app.auth.sessionExpired() }
        }
    }
}

/// A figure as JavaScript's `Number()` reads a trimmed field, or nil where
/// it would be `NaN`.
func adminNumber(_ text: String) -> Double? {
    Double(text.trimmingCharacters(in: .whitespacesAndNewlines))
}

/// The past-goals list as one editable field.
func adminGoalList(_ goals: [Int]) -> String {
    goals.map(String.init).joined(separator: ", ")
}

/// That field back into figures, or nil if any part of it is not one. All or
/// nothing, so the record never holds a shorter history than the box shows.
/// "1,000" splits into "1" and "000", and the second is refused.
func adminParseGoalList(_ value: String) -> [Double]? {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return [] }

    var goals: [Double] = []
    for part in trimmed.split(separator: ",", omittingEmptySubsequences: false) {
        let piece = part.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !piece.isEmpty, let amount = adminNumber(piece), amount.isFinite, amount >= 1 else { return nil }
        goals.append(amount.rounded(.down))
    }
    return goals
}
