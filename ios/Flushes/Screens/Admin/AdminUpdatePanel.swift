import FlushesKit
import SwiftUI

/// A "Flushes update" post, built out of the figures the site already
/// publishes, from `src/app/admin/UpdatePanel.tsx`.
///
/// A writing surface only: nothing here writes a record or posts anything.
/// It produces a string, and the two things it does with it are copy it and
/// hand it to Bluesky's own composer, where a person still has to press post.
///
/// The ticks choose the sentences, the counter says whether the choice fits,
/// and the box is the draft. While the draft is untouched it follows the
/// ticks; once somebody types in it, the ticks stop writing into it.
@MainActor
struct AdminUpdatePanel: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL

    @State private var stats: GlobalStats?
    @State private var loading = true
    @State private var loadError: String?

    @State private var selected: Set<String> = FlushesUpdate.defaultLines
    @State private var link: String = FlushesUpdate.links[0].href

    @State private var draft = ""
    @State private var edited = false
    @State private var copied = false

    /// How long "Copied" stays on the button.
    static let copiedNanoseconds: UInt64 = 2_000_000_000

    /// Every sentence the figures support.
    private var lines: [FlushesUpdate.Line] {
        FlushesUpdate.lines(stats: stats, fundraiser: app.fundraiser.total)
    }

    /// What the ticks say, before any hand-editing.
    private var generated: String {
        FlushesUpdate.build(lines, selected: selected, link: link)
    }

    var body: some View {
        let measured = FlushesUpdate.measure(draft)
        let empty = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let stale = edited && draft != generated

        VStack(alignment: .leading, spacing: 16) {
            AdminPanelTitle("Flushes update")

            AdminText(
                rich: adminProse([
                    .text("A post about how the network is doing, built from the same figures "),
                    .route("/stats", "stats"),
                    .text(" shows everybody. Tick what is worth saying this week, edit it however you like, and send it to the Bluesky composer — nothing here posts anything by itself."),
                ]),
                .help
            )

            if loading {
                AdminText("Reading the stats…")
            } else if let loadError {
                Notice(tone: .bad, text: "Could not read the stats: \(loadError). The draft below can still be written by hand.")
            }

            ticks

            VStack(alignment: .leading, spacing: 8) {
                AdminFieldLabel("Link at the end")
                Picker("Link at the end", selection: $link) {
                    ForEach(FlushesUpdate.links) { option in
                        Text(linkLabel(option)).tag(option.href)
                    }
                }
                .pickerStyle(.menu)
                .tint(Palette.skyText)
                AdminText("Always production, never the testing copy, and always last in the post — a draft trimmed by hand should lose a statistic before it loses the way in.")
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    AdminFieldLabel("The post")
                    Spacer(minLength: 8)
                    Text(countLine(measured.used, overBy: measured.overBy))
                        .font(.flushes(.subheadline, .bold))
                        .foregroundStyle(measured.fits ? Palette.ink3 : Palette.bad)
                        .monospacedDigit()
                }

                TextEditor(text: draftBinding)
                    .font(.flushes(.body, .medium))
                    .foregroundStyle(Palette.ink)
                    .scrollContentBackground(.hidden)
                    .frame(minHeight: 200)
                    .adminFieldWell()
                    .accessibilityLabel("The post")
                    .accessibilityValue(countLine(measured.used, overBy: measured.overBy))

                AdminText("Bluesky’s limit, counted its way: an emoji is one character, and the link counts in full.")
            }

            // Only once the draft and the ticks disagree, which can only
            // happen after somebody has typed.
            if stale {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) {
                        staleText
                        rebuildButton
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        staleText
                        rebuildButton
                    }
                }
                .padding(.vertical, 12)
                .padding(.horizontal, 16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Palette.warnSoft))
            }

            FlowLayout(spacing: 12) {
                Button {
                    compose()
                } label: {
                    Text("Open in Bluesky").frame(minWidth: 160)
                }
                .buttonStyle(SkyButtonStyle(fullWidth: false))
                .disabled(empty || !measured.fits)

                Button(copied ? "Copied" : "Copy text") { copy() }
                    .buttonStyle(AdminQuietPillStyle())
                    .disabled(empty)
            }

            if !measured.fits && !empty {
                Notice(tone: .bad, text: tooLongLine(measured.overBy))
            }
        }
        .adminPanel()
        .task { await loadStats() }
        .onChange(of: generated, initial: true) { _, text in
            if !edited { draft = text }
        }
    }

    // MARK: Pieces

    @ViewBuilder private var ticks: some View {
        VStack(alignment: .leading, spacing: 12) {
            AdminFieldLabel("What goes in")
            if lines.isEmpty {
                AdminText("No figures to draw on yet. Write the post by hand below.")
            } else {
                VStack(spacing: 8) {
                    ForEach(lines) { line in
                        tick(line)
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("What goes in")
    }

    /// The whole row is the target, and it shows the sentence it would add
    /// rather than describing it.
    private func tick(_ line: FlushesUpdate.Line) -> some View {
        let on = selected.contains(line.id)
        return Button {
            if on {
                selected.remove(line.id)
            } else {
                selected.insert(line.id)
            }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: on ? "checkmark.square.fill" : "square")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(on ? Palette.sky : Palette.ink3)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(line.label)
                        .font(.flushes(.subheadline, .bold))
                        .foregroundStyle(Palette.ink)
                    Text(line.text)
                        .font(.flushes(.subheadline, .medium))
                        .foregroundStyle(Palette.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .adminInset(padding: 12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var staleText: some View {
        Text("You have edited the draft, so the ticks above have stopped writing into it.")
            .font(.flushes(.subheadline, .semibold))
            .foregroundStyle(Palette.warn)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var rebuildButton: some View {
        Button("Rebuild from the ticks") { rebuild() }
            .buttonStyle(AdminQuietPillStyle())
    }

    /// Typing is what marks the draft as edited; the ticks writing into it
    /// do not.
    private var draftBinding: Binding<String> {
        Binding(
            get: { draft },
            set: { typed in
                guard typed != draft else { return }
                draft = typed
                edited = true
                copied = false
            }
        )
    }

    private func linkLabel(_ option: FlushesUpdate.Link) -> String {
        let address = option.href.replacingOccurrences(of: "https://", with: "")
        return "\(option.label) — \(address)"
    }

    private func tooLongLine(_ overBy: Int) -> String {
        let noun = overBy == 1 ? "character" : "characters"
        return "\(overBy) \(noun) too long for a Bluesky post. Untick something, or cut it in the box."
    }

    private func countLine(_ used: Int, overBy: Int) -> String {
        let count = "\(used)/\(FlushesUpdate.maxPostGraphemes)"
        return overBy > 0 ? "\(count) — \(overBy) over" : count
    }

    // MARK: Actions

    /// The same aggregates every visitor to the stats page gets, cached and
    /// not asked for fresh.
    private func loadStats() async {
        guard stats == nil else { return }
        loading = true
        do {
            let result = try await app.api.globalStats()
            guard !Task.isCancelled else { return }
            stats = result
            loadError = nil
        } catch {
            guard !Task.isCancelled else { return }
            loadError = error.displayMessage
        }
        loading = false
    }

    private func rebuild() {
        draft = generated
        edited = false
        copied = false
    }

    private func copy() {
        Clipboard.copy(draft)
        copied = true
        Task {
            try? await Task.sleep(nanoseconds: Self.copiedNanoseconds)
            copied = false
        }
    }

    /// Bluesky's composer with the text in it. It posts nothing by itself.
    private func compose() {
        guard let url = URL(string: "https://bsky.app/intent/compose?text=\(encodeURIComponent(draft))") else { return }
        openURL(url)
    }
}
