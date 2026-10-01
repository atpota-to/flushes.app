import FlushesKit
import SwiftUI

/// The progress card for the fundraiser, from `src/components/FundraiserBar.tsx`.
struct FundraiserBar: View {
    /// Where the call to action goes; nil leaves it off (the donate page itself).
    var onDonate: (() -> Void)? = nil
    var cta = Fundraiser.askCTA
    var lead = Fundraiser.shortAsk
    var flat = false
    /// Show the donor strip at the foot, linking to the full list.
    var onDonors: (() -> Void)? = nil

    @Environment(AppModel.self) private var app

    private var store: FundraiserStore { app.fundraiser }
    private var loading: Bool { !store.loaded }
    private var total: FundraiserTotal? { store.total }

    var body: some View {
        let goal = Fundraiser.formatUsd(total?.goalUsd ?? Fundraiser.fallbackGoalUsd)
        let raised = total.map { Fundraiser.formatUsd($0.raisedUsd) }
        let asOf = Fundraiser.formatAsOf(total?.updatedAt)

        VStack(alignment: .leading, spacing: 10) {
            // The lead and the figures share a line when they fit, and the
            // figures go under the lead when they do not, rather than cutting
            // the lead short.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    leadText.fixedSize()
                    Spacer(minLength: 8)
                    amounts(raised: raised, goal: goal)
                }
                VStack(alignment: .leading, spacing: 4) {
                    leadText.fixedSize(horizontal: false, vertical: true)
                    amounts(raised: raised, goal: goal)
                }
            }

            if loading {
                SkeletonBlock(height: 14)
            } else if let total, let percent = total.progressPercent, let raised {
                track(percent: percent, checkpoints: total.checkpoints)
                    .accessibilityElement()
                    .accessibilityLabel("Fundraiser progress")
                    .accessibilityValue("\(percent)%, \(raised) of \(goal) raised for \(Fundraiser.orgName)")
            }

            if let note = total?.checkpointNote {
                Text(note)
                    .font(.flushes(.footnote, .semibold))
                    .foregroundStyle(Palette.ink3)
            }

            if onDonate != nil || asOf != nil {
                HStack(alignment: .center, spacing: 12) {
                    if let onDonate {
                        Button(action: onDonate) {
                            Text("\(cta)\u{00A0}\(Fundraiser.transFlag)")
                        }
                        .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
                    }
                    if let asOf {
                        Text("Updated \(asOf)")
                            .font(.flushes(.caption, .semibold))
                            .foregroundStyle(Palette.ink3)
                    }
                }
                .frame(maxWidth: .infinity)
            }

            if let onDonors {
                DonorThanks(limit: Donors.stripLimit, label: Donors.thanksLead, onMore: onDonors, centred: true)
                    .frame(maxWidth: .infinity)
            }
        }
        .modifier(SurfaceModifier(flat: flat))
    }

    private var leadText: some View {
        Text(lead)
            .font(.flushes(.subheadline, .bold))
            .foregroundStyle(Palette.ink2)
    }

    @ViewBuilder
    private func amounts(raised: String?, goal: String) -> some View {
        if loading {
            SkeletonBlock(width: 110, height: 18)
        } else if let raised {
            (Text(raised).font(.flushes(.title3, .heavy)).foregroundColor(Palette.ink)
                + Text(" of \(goal)").font(.flushes(.subheadline, .semibold)).foregroundColor(Palette.ink3))
                .monospacedDigit()
                .fixedSize()
        } else {
            Text("\(goal) goal")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink3)
                .fixedSize()
        }
    }

    private func track(percent: Int, checkpoints: [FundraiserTotal.Checkpoint]) -> some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.skySofter)
                Capsule()
                    .fill(LinearGradient(colors: [Palette.emA1, Palette.sky], startPoint: .leading, endPoint: .trailing))
                    .overlay(Gloss(strength: 0.8).clipShape(Capsule()))
                    .frame(width: max(percent > 0 ? 14 : 0, geometry.size.width * CGFloat(percent) / 100))
                ForEach(checkpoints, id: \.amountUsd) { checkpoint in
                    Rectangle()
                        .fill(checkpoint.passed ? Palette.panel : Palette.ink3)
                        .frame(width: 2)
                        .offset(x: geometry.size.width * CGFloat(checkpoint.percent) / 100 - 1)
                }
            }
        }
        .frame(height: 14)
        .clipShape(Capsule())
    }

    private struct SurfaceModifier: ViewModifier {
        let flat: Bool
        func body(content: Content) -> some View {
            if flat {
                content
            } else {
                content.card(radius: Radius.xl, padding: 16)
            }
        }
    }
}

/// The people who gave, from `src/components/DonorThanks.tsx`. Renders nothing
/// at all until somebody has been marked.
struct DonorThanks: View {
    var limit: Int? = nil
    var label: String? = nil
    var onMore: (() -> Void)? = nil
    var centred = false

    @Environment(AppModel.self) private var app

    var body: some View {
        let list = app.donors.donors
        let shown = limit.map { Array(list.prefix($0)) } ?? list
        let remaining = list.count - shown.count

        if !app.donors.loaded {
            VStack(spacing: 8) {
                HStack(spacing: 8) {
                    ForEach(0..<min(limit ?? 3, 3), id: \.self) { _ in SkeletonBlock(width: 100, height: 32) }
                }
                if let label { caption(label) }
            }
            .accessibilityHidden(true)
        } else if !shown.isEmpty {
            VStack(alignment: centred ? .center : .leading, spacing: 8) {
                FlowLayout(spacing: 8) {
                    ForEach(shown) { donor in chip(donor) }
                    if remaining > 0 {
                        Button(Donors.moreLabel(remaining)) { onMore?() }
                            .font(.flushes(.footnote, .bold))
                            .foregroundStyle(Palette.skyText)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 36)
                            .background(Capsule().fill(Palette.skySofter))
                            .buttonStyle(.borderless)
                            .disabled(onMore == nil)
                    }
                }
                if let label { caption(label) }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(label ?? "Donors")
        }
    }

    private func caption(_ text: String) -> some View {
        Text(text)
            .font(.flushes(.caption, .semibold))
            .foregroundStyle(Palette.ink3)
    }

    @ViewBuilder private func chip(_ donor: Donor) -> some View {
        let content = HStack(spacing: 6) {
            Avatar(url: donor.avatar, fallback: donor.handle ?? donor.did, size: 28, tone: EmojiTone.tone(for: donor.did))
            Text(donor.name)
                .font(.flushes(.footnote, .bold))
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
        }
        .padding(.leading, 4)
        .padding(.trailing, 12)
        .frame(minHeight: 36)
        .background(Capsule().fill(Palette.panel))
        .overlay(Capsule().stroke(Palette.skySoft, lineWidth: 1))

        if let handle = donor.handle, FlushText.linkableHandle(handle) != nil {
            Button { app.router.open(.profile(handle)) } label: { content }
                .buttonStyle(.borderless)
                .accessibilityLabel(donor.name)
                .accessibilityHint("@\(handle)")
        } else {
            content.accessibilityElement(children: .combine)
        }
    }
}

/// The one-time line after somebody's first flush on this device, from
/// `src/components/FirstFlushNote.tsx`.
struct FirstFlushNote: View {
    let show: Bool
    var onReadWhy: () -> Void

    @State private var seen = LocalFlags.isSet(LocalFlags.donateNoteSeen)
    @State private var dismissed = false

    var body: some View {
        if show, !seen, !dismissed {
            HStack(alignment: .top, spacing: 10) {
                (Text("\(Fundraiser.flushNoteWhy) \(Fundraiser.flushNoteAsk) ")
                    + Text("Read why").foregroundColor(Palette.skyText).underline())
                    .font(.flushes(.subheadline, .medium))
                    .foregroundStyle(Palette.ink2)
                    .onTapGesture(perform: onReadWhy)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityHint("Opens the donate page")
                Button {
                    dismissed = true
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Palette.ink3)
                        .frame(width: 36, height: 36)
                }
                .accessibilityLabel("Dismiss")
            }
            .card(radius: Radius.lg, padding: 14)
            .onAppear { LocalFlags.set(LocalFlags.donateNoteSeen) }
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }
}
