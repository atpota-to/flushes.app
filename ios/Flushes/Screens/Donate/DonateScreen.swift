import FlushesKit
import SwiftUI

/// The Donate page, from `src/app/donate/page.tsx`: the one screen that asks
/// for money and the only one that links out to where it is given. The appeal
/// comes first and nothing below it asks again. One column, because it is one
/// argument read in order.
///
/// The website's donation rows (`DonationRow`, behind `DONATIONS_ENABLED` in
/// `src/lib/donations.ts`) are not rendered on this page, so there is nothing
/// of them here.
struct DonateScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init() {}

    /// The `#donors` anchor the donor strip's "+N more" scrolls to.
    private static let donorsAnchor = "donors"

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 20) {
                    InfoPageHeader(title: "Donate", subtitle: "Flushes is raising money for \(Fundraiser.orgName).")
                        .padding(.bottom, 4)
                    appeal { scrollToDonors(proxy) }
                    bathroomBills
                    quickFacts
                    donors
                        .id(Self.donorsAnchor)
                    whyTrevor
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 40)
                .readableWidth(680)
            }
        }
        .screenBackground()
        .navigationTitle("Donate")
        .navigationBarTitleDisplayMode(.inline)
        .infoPageLinks(app.router)
    }

    private func scrollToDonors(_ proxy: ScrollViewProxy) {
        if reduceMotion {
            proxy.scrollTo(Self.donorsAnchor, anchor: .top)
        } else {
            withAnimation(.easeInOut(duration: 0.4)) {
                proxy.scrollTo(Self.donorsAnchor, anchor: .top)
            }
        }
    }

    // MARK: The appeal

    /// The statement, the button and the bar: the whole ask, in the order
    /// somebody reads it. The bar carries no button of its own here, since a
    /// page does not send you to itself; its donor row points down the page.
    private func appeal(onDonors: @escaping () -> Void) -> some View {
        VStack(spacing: 16) {
            InfoPageText(
                "\(Fundraiser.statementLead) \(Fundraiser.statementWhy) \(Fundraiser.ask)",
                color: Palette.ink
            )
            .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                openURL(Fundraiser.donateURL)
            } label: {
                Text(verbatim: "Donate to \(Fundraiser.orgName)\u{00A0}\(Fundraiser.transFlag)")
                    .multilineTextAlignment(.center)
            }
            .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 52))
            .accessibilityLabel(Text(verbatim: "Donate to \(Fundraiser.orgName)"))

            FundraiserBar(onDonors: onDonors)

            // How to end up in the donor row just above.
            InfoPageText(
                [
                    .text("Want the \(Donors.emoji) donor badge? Put your Bluesky handle in the donation comment, or send "),
                    .link(
                        "@\(Fundraiser.adminHandle)",
                        URL(string: "https://bsky.app/profile/\(Fundraiser.adminHandle)")!
                    ),
                    .text(" a DM, and we’ll add it to your profile and your flushes."),
                ],
                font: .flushes(.footnote, .medium),
                color: Palette.ink2,
                alignment: .center
            )
            .frame(maxWidth: .infinity)
        }
        .card(radius: Radius.xl, padding: 20, fill: Palette.skySofter)
    }

    // MARK: Sections

    private var bathroomBills: some View {
        InfoPageSection(title: "What bathroom bills do") {
            InfoPageText([
                .text("Bathroom bills are laws that dictate which public restroom a person is allowed to use, typically the one matching the sex on their birth certificate rather than the one matching who they are. "),
                .link(
                    "Twenty-one states",
                    URL(string: "https://www.mapresearch.org/equality-maps/nondiscrimination/bathroom_bans")!
                ),
                .text(" have one on the books. In four of them, using the wrong door is a criminal offense in some circumstances."),
            ])
        }
    }

    private struct Fact {
        let figure: String
        let text: String
        /// Which entry in the sources list this row cites.
        let source: Int
    }

    private static let facts: [Fact] = [
        Fact(
            figure: "None",
            text: "Two studies looked for evidence that letting transgender people use the bathroom matching their gender identity makes anyone else less safe. Neither found any.",
            source: 1
        ),
        Fact(
            figure: "11%",
            text: "of transgender men who regularly used women’s restrooms, which is the door a bathroom bill sends them to, were verbally harassed in one. Among the transgender men who used men’s restrooms instead, it was 7%.",
            source: 1
        ),
        Fact(
            figure: "55%",
            text: "of transgender adults surveyed did not use a restroom when they needed to go. 32% avoided eating and drinking so they would not have to, and 8% got a urinary tract or kidney problem out of it.",
            source: 1
        ),
        Fact(
            figure: "58%",
            text: "of transgender and nonbinary young people had been prevented or discouraged from using a bathroom that matched their gender identity. Their odds of a suicide attempt in the past year were 1.66 times those of the young people who had not been, after adjusting for the other discrimination they reported.",
            source: 2
        ),
        Fact(
            figure: "8%",
            text: "of transgender and nonbinary young people with a gender-neutral bathroom at school had attempted suicide in the past year. Of those without one, 13%.",
            source: 3
        ),
    ]

    /// Ordered by first use in the facts above; the markers count into this list.
    private static let sources: [[InfoInline]] = [
        [
            .text("Herman, Flores and Redfield, "),
            .link(
                "Safety and Privacy in Public Restrooms and Other Gendered Facilities",
                URL(string: "https://williamsinstitute.law.ucla.edu/publications/safety-in-restrooms-and-facilites/")!
            ),
            .text(", Williams Institute at UCLA School of Law, 2025."),
        ],
        [
            .text("Price-Feeney, Green and Dorison, "),
            .link("Journal of Adolescent Health", URL(string: "https://doi.org/10.1016/j.jadohealth.2020.11.001")!),
            .text(", 2021."),
        ],
        [
            .text("\(Fundraiser.orgName), "),
            .link("2025 national survey", URL(string: "https://www.thetrevorproject.org/survey-2025/")!),
            .text(" of more than 16,000 LGBTQ+ young people aged 13 to 24."),
        ],
    ]

    private var quickFacts: some View {
        InfoPageSection(title: "Quick facts") {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(Array(Self.facts.enumerated()), id: \.offset) { _, fact in
                    factRow(fact)
                }
            }
            .padding(.bottom, 4)

            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(Self.sources.enumerated()), id: \.offset) { index, parts in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(verbatim: "\(index + 1).")
                            .font(.flushes(.footnote, .medium))
                            .monospacedDigit()
                            .foregroundStyle(Palette.ink3)
                        InfoPageText(parts, font: .flushes(.footnote, .medium), color: Palette.ink3)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Sources")
        }
    }

    /// The figure in a fixed column so the five line up down the left edge,
    /// the sentence beside it, and the citation as a raised marker.
    private func factRow(_ fact: Fact) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(fact.figure)
                .font(.flushes(.title2, .bold))
                .foregroundStyle(Palette.skyText)
                .frame(minWidth: 56, alignment: .leading)
            (Text(fact.text)
                + Text(verbatim: "\(fact.source)")
                    .font(.flushes(.caption2, .semibold))
                    .baselineOffset(7)
                    .foregroundColor(Palette.ink3))
                .font(.flushes(.body, .medium))
                .foregroundStyle(Palette.ink2)
                .lineSpacing(5)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    /// Everybody the site has a donor record for, in full. Above the last two
    /// cards rather than below them, so the thank-you does not sit under the
    /// way out.
    private var donors: some View {
        InfoPageSection(title: Donors.wallHeading) {
            InfoPageText(Donors.wallLead)
            DonorThanks()
        }
    }

    private var whyTrevor: some View {
        InfoPageSection(title: "Why \(Fundraiser.orgName)") {
            InfoPageText("\(Fundraiser.orgName) runs free, confidential crisis support for LGBTQ young people by phone, by text and by chat, staffed by trained counselors at every hour of every day. Somebody picks up at three in the morning on a public holiday.")
            InfoPageText([
                .text("They are a US 501(c)(3) nonprofit. "),
                .link("CharityWatch", URL(string: "https://www.charitywatch.org/charities/trevor-project")!),
                .text(" rated them A- in April 2025 and lists them as a top-rated charity, with 80 cents of every dollar they spend going to programs rather than to overhead. You can read about their work and their finances on "),
                .link("their own site", Fundraiser.orgURL),
                .text(" before giving them anything."),
            ])
            // The way back out, and deliberately not another ask.
            FlowLayout(spacing: 12) {
                Button("Back to the feed") { app.router.show(.feed) }
                    .buttonStyle(DonateExitPillStyle())
                Button("About Flushes") { app.router.open(.about) }
                    .buttonStyle(DonateExitPillStyle())
            }
            .padding(.top, 4)
        }
    }
}

/// The quiet pills at the foot of the page (`.actionLink` in
/// `donate.module.css`): the soft sky fill and ink text, lifted by a shadow
/// rather than filled with the accent, so they never read as a second ask.
private struct DonateExitPillStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed && !reduceMotion
        return configuration.label
            .font(.flushes(.body, .bold))
            .foregroundStyle(Palette.ink)
            .padding(.horizontal, 20)
            .frame(minHeight: 44)
            .background(
                Capsule()
                    .fill(Palette.skySofter)
                    .overlay(Gloss(strength: 0.5).clipShape(Capsule()))
            )
            .background(Capsule().fill(Palette.shadowTint).offset(y: pressed ? 1 : 4))
            .offset(y: pressed ? 2 : 0)
            .animation(.spring(response: 0.18, dampingFraction: 0.6), value: pressed)
            .contentShape(Capsule())
    }
}
