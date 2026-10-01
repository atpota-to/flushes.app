import FlushesKit
import Observation
import SwiftUI

/// Handle suggestions from Bluesky's public directory, from
/// `src/lib/useActorTypeahead.ts`. The sign-in field and the profile search
/// both use it, as both use the hook on the website.
///
/// It owns the lookup and whether the list is showing. Which row is
/// highlighted is a keyboard concern the website keeps beside its input, and
/// there is no counterpart here.
@MainActor
@Observable
final class ActorTypeahead {
    /// Under two characters the query matches most of the network.
    static let minQuery = 2
    static let debounce: Duration = .milliseconds(300)
    static let limit = 5

    private(set) var suggestions: [ActorProfile] = []
    private(set) var loading = false
    /// Whether the list has been put away. A flag rather than "the query it was
    /// put away for": choosing a suggestion also changes the query, and only a
    /// real edit (`reopen()`) should bring the list back.
    private(set) var dismissed = false
    private(set) var term = ""

    @ObservationIgnored private var lookup: Task<Void, Never>?

    /// People type the @ out of habit; the directory does not want it.
    static func normalize(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed
    }

    var active: Bool { term.utf16.count >= Self.minQuery }
    var open: Bool { active && !dismissed }
    /// Never the previous query's hits once the query is too short.
    var visible: [ActorProfile] { active ? suggestions : [] }

    /// Call with the field's value whenever it changes.
    func update(_ query: String, appView: AppViewClient) {
        let next = Self.normalize(query)
        guard next != term else { return }
        term = next
        lookup?.cancel()
        guard active else {
            suggestions = []
            loading = false
            return
        }
        // Debounced, and cancelled by the next keystroke rather than only
        // delayed, so a slow answer for "da" cannot land after the one for
        // "dame".
        lookup = Task { [weak self] in
            try? await Task.sleep(for: ActorTypeahead.debounce)
            guard !Task.isCancelled else { return }
            self?.loading = true
            let found = try? await appView.searchTypeahead(next, limit: ActorTypeahead.limit)
            guard !Task.isCancelled, let self else { return }
            // A directory that is briefly unreachable is not a failure: the
            // field still takes a typed handle, so the last list stays.
            if let found {
                suggestions = found.filter { $0.handle != nil }
            }
            loading = false
        }
    }

    func dismiss() { dismissed = true }
    func reopen() { dismissed = false }
}

/// The list under a typeahead field: dots while it looks, the matches, or a
/// line saying there are none yet. From the suggestion panels in
/// `src/app/login/page.tsx` and `src/components/ProfileSearch.tsx`, which
/// differ only in their wording and avatar size.
struct TypeaheadPanel: View {
    let typeahead: ActorTypeahead
    /// The list's accessibility label.
    let listLabel: String
    let emptyText: String
    var avatarSize: CGFloat = 36
    let onChoose: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if typeahead.loading {
                TypeaheadDots()
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .accessibilityElement()
                    .accessibilityLabel("Searching")
            } else {
                ForEach(Array(typeahead.visible.enumerated()), id: \.element.did) { index, actor in
                    if let handle = actor.handle {
                        row(handle: handle, avatar: actor.avatar, index: index)
                    }
                }
                if typeahead.visible.isEmpty {
                    Text(emptyText)
                        .font(.flushes(.subheadline, .semibold))
                        .foregroundStyle(Palette.ink2)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 14)
                }
            }
        }
        .padding(6)
        .background(
            RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
                .fill(Palette.panel)
                .shadow(color: Palette.shadowTint, radius: 14, x: 0, y: 6)
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel(listLabel)
    }

    private func row(handle: String, avatar: URL?, index: Int) -> some View {
        Button {
            onChoose(handle)
        } label: {
            HStack(spacing: 12) {
                Avatar(url: avatar, size: avatarSize, tone: index)
                Text("@\(handle)")
                    .font(.flushes(.body, .semibold))
                    .foregroundStyle(Palette.skyText)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Three dots pulsing in turn while the directory is asked.
private struct TypeaheadDots: View {
    @State private var lit = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<3, id: \.self) { index in
                Circle()
                    .fill(Palette.sky)
                    .frame(width: 8, height: 8)
                    .opacity(lit ? 1 : 0.3)
                    .animation(
                        reduceMotion ? nil : Animation.easeInOut(duration: 0.6).repeatForever(autoreverses: true).delay(Double(index) * 0.2),
                        value: lit
                    )
            }
        }
        .onAppear { lit = true }
        .accessibilityHidden(true)
    }
}
