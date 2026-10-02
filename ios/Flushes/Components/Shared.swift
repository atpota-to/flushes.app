import FlushesKit
import SwiftUI

/// "5m ago", kept current: re-rendered once a minute while on screen.
struct RelativeTime: View {
    let iso: String?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            Text(TimeFormat.relative(iso, now: context.date))
        }
    }
}

/// `@handle` as a link to the profile, or the shortened DID as plain text
/// when the handle cannot be linked (as `linkableHandle` decides).
struct AuthorLink: View {
    let handle: String?
    let did: String?
    var selfLabel: String? = nil
    var font: Font = .flushes(.subheadline, .bold)

    @Environment(AppModel.self) private var app

    var body: some View {
        if let linkable = FlushText.linkableHandle(handle) {
            Button {
                app.router.open(.profile(linkable))
            } label: {
                Text("@\(linkable)")
                    .font(font)
                    .foregroundStyle(Palette.skyText)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("@\(linkable)")
            .accessibilityHint("Opens their profile")
        } else {
            Text(selfLabel ?? FlushText.authorName(handle: handle, did: did))
                .font(font)
                .foregroundStyle(Palette.ink2)
                .lineLimit(1)
        }
    }
}

/// The notice for a session that predates a permission, with the one fix.
struct ScopeUpgradeNotice: View {
    let title: String
    let message: String

    @Environment(AppModel.self) private var app
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("🔑 \(title)")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.warn)
            Text(message)
                .font(.flushes(.footnote, .medium))
                .foregroundStyle(Palette.ink2)
            Button(busy ? "Taking you there…" : "Sign in again") {
                Task { await reconnect() }
            }
            .buttonStyle(QuietButtonStyle())
            .disabled(busy)
            if let error {
                Text(error).font(.flushes(.footnote, .semibold)).foregroundStyle(Palette.bad)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Palette.warnSoft))
    }

    private func reconnect() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await app.auth.reauthorize()
        } catch {
            self.error = AuthModel.message(for: error)
        }
    }
}

/// A round reaction chip: the glyph, and its tally when there is one.
struct ReactionChip: View {
    let emoji: String
    var count: Int = 0
    var showCount = true
    var pressed = false
    var action: () -> Void

    var body: some View {
        Button {
            SoundPlayer.shared.play(.tap)
            action()
        } label: {
            HStack(spacing: 4) {
                Text(emoji).font(.system(size: 22))
                if showCount, count > 0 {
                    Text(NumberFormat.grouped(count))
                        .font(.flushes(.footnote, .bold))
                        .foregroundStyle(pressed ? Palette.onSky : Palette.ink2)
                        .monospacedDigit()
                }
            }
            .padding(.horizontal, showCount && count > 0 ? 12 : 0)
            .frame(minWidth: 46, minHeight: 46)
            .background(Capsule().fill(pressed ? Palette.sky : Palette.panel))
            .overlay(Gloss(strength: pressed ? 1 : 0.5).clipShape(Capsule()))
            .background(Capsule().fill(pressed ? Palette.skyShadow : Palette.shadowTint).offset(y: 2))
            .contentShape(Capsule())
        }
        .buttonStyle(.borderless)
        .accessibilityAddTraits(pressed ? .isSelected : [])
    }
}

/// The empty, error and not-found screens share one shape, as the website's
/// status screens do.
struct StatusScreen<Actions: View>: View {
    let emoji: String
    let title: String
    let message: String
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(spacing: 14) {
            Text(emoji).font(.system(size: 56)).accessibilityHidden(true)
            Text(title).font(.headline2).foregroundStyle(Palette.ink).multilineTextAlignment(.center)
            Text(message)
                .font(.flushes(.body, .medium))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
            actions
        }
        .padding(24)
        .frame(maxWidth: 460)
        .frame(maxWidth: .infinity)
    }
}

extension View {
    /// Readable width on iPad and in landscape; full width on a phone.
    func readableWidth(_ width: CGFloat = 640) -> some View {
        frame(maxWidth: width).frame(maxWidth: .infinity)
    }
}

extension View {
    /// How every sheet in the app is presented.
    ///
    /// On iOS 26 the system draws the sheet's shape. A sheet that can rest at
    /// part height also takes the system's Liquid Glass background, inset from
    /// the screen edges, which turns opaque as it is pulled to full height.
    /// Sheets that only ever open at full height would get an opaque system
    /// background, so they keep the panel colour instead, which matches the
    /// app's own dark theme where the system's would not.
    ///
    /// Before iOS 26 every sheet keeps the panel colour and the website's
    /// rounder corners.
    @ViewBuilder
    func sheetChrome(_ detents: Set<PresentationDetent>) -> some View {
        if #available(iOS 26.0, *) {
            if detents == [.large] {
                background(Palette.panel2.ignoresSafeArea())
                    .presentationDetents(detents)
                    .presentationDragIndicator(.visible)
            } else {
                presentationDetents(detents)
                    .presentationDragIndicator(.visible)
            }
        } else {
            background(Palette.panel2.ignoresSafeArea())
                .presentationDetents(detents)
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(Radius.xl)
        }
    }
}
