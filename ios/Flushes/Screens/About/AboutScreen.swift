import FlushesKit
import SwiftUI

/// The About page, from `src/app/about/page.tsx`: the live flush count under
/// the title, the credit line, then the prose cards in the website's order.
struct AboutScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL

    init() {}

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                header
                credit
                whatFlushesIs
                howItStarted
                whyRaising
                donors
                press
                whereFlushesLive
                whoMakesIt
                bugsAndIdeas
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 40)
            .readableWidth(680)
        }
        .screenBackground()
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
        .infoPageLinks(app.router)
    }

    // MARK: Header

    private var header: some View {
        VStack(spacing: 20) {
            InfoPageHeader(title: "About Flushes", subtitle: "The Internet’s Bathroom.")
            AboutFlushTicker()
        }
        .padding(.bottom, 4)
    }

    /// The colophon chip, on the ground rather than in a card.
    private var credit: some View {
        InfoPageText(
            [
                .text("Made by "),
                .link("@dame.is", URL(string: "https://bsky.app/profile/dame.is")!),
                .text(" and "),
                .link("@atpota.to", URL(string: "https://bsky.app/profile/atpota.to")!),
            ],
            font: .flushes(.caption, .semibold),
            color: Palette.ink3,
            alignment: .center
        )
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .background(Capsule().fill(Palette.panel))
        .background(Capsule().fill(Palette.shadowTint).offset(y: 2))
    }

    // MARK: Sections

    private var whatFlushesIs: some View {
        InfoPageSection(title: "What Flushes is") {
            InfoPageText("A social network with one status update: you’re in the bathroom. Pick an emoji, finish the sentence that starts “is…”, and hold the flush button. You get 59 characters, counting the “is”. Your line lands in the feed beside everyone else who is in there right now.")
            InfoPageText([
                .text("Signing in uses your Bluesky account, which turns out not to be a Bluesky account. Your handle, your followers and your posts live in an account on the "),
                .link("AT Protocol", URL(string: "https://atproto.com")!),
                .text(", the open network Bluesky is built on. Bluesky is one app reading that account. Flushes is another. That whole set of apps is called the Atmosphere."),
            ])
            InfoPageText("None of it leaves you with a Flushes account. There is nothing to sign up for and nothing to close, and a flush lands in the account you already had before you got here.")
        }
    }

    private var howItStarted: some View {
        InfoPageSection(title: "How Flushes started") {
            InfoPageText([
                .text("It was built in a weekend, as a bit. The bit kept going, and the people who kept it going call themselves flushers. "),
                .link(
                    "Creating a Decentralized Bathroom",
                    URL(string: "https://dame.is/blog/creating-a-decentralized-bathroom-at-protocol")!
                ),
                .text(", on @dame.is’s blog, is the write-up of why."),
            ])
        }
    }

    private var whyRaising: some View {
        InfoPageSection(title: "Why we’re raising money") {
            InfoPageText("\(Fundraiser.statementLead) \(Fundraiser.statementWhy)")
            InfoPageText([
                .text("Flushes is raising money for \(Fundraiser.orgName), a suicide prevention and crisis intervention nonprofit for LGBTQ+ young people. "),
                .link("Read more", InfoPageLink.donate),
                .text("."),
            ])
        }
    }

    /// Everybody, uncapped: this page has no ask on it, so there is no "+N more".
    private var donors: some View {
        InfoPageSection(title: Donors.wallHeading) {
            InfoPageText(Donors.wallLead)
            DonorThanks()
        }
    }

    private var press: some View {
        InfoPageSection(title: "Press") {
            InfoPageText("Mike Masnick & Bluesky CEO Jay Graber mentioned Flushes at SXSW 2025.")
            InfoPageList(
                items: [
                    [
                        .link(
                            "Mashable: Mentioned in Bluesky’s SXSW 2025 keynote session",
                            URL(string: "https://mashable.com/article/bluesky-jay-graber-keynote-session-sxsw-2025")!
                        ),
                    ],
                ],
                marker: .pill
            )
            AboutPressVideo()
                .aspectRatio(16.0 / 9.0, contentMode: .fit)
                .frame(maxWidth: .infinity)
                .background(Palette.skySofter)
                .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .background(
                    RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                        .fill(Palette.shadowTint)
                        .offset(y: 4)
                )
                .padding(.top, 4)
        }
    }

    private var whereFlushesLive: some View {
        InfoPageSection(title: "Where your flushes live") {
            InfoPageText("A flush is a record of type im.flushing.right.now, a custom lexicon on the AT Protocol. Posting one writes three fields:")
            InfoPageList(items: [
                [.text("A line of text (always starting with “is…”)")],
                [.text("A bathroom-related emoji")],
                [.text("A timestamp")],
            ])
            InfoPageText([
                .text("The record is written to your own Atmosphere account, the same place your Bluesky posts sit, and not to a database here. Flushes reads it; you own it. Delete one whenever you like with a record browser like "),
                .link("Aturi", URL(string: "https://aturi.to")!),
                .text(", and it stops appearing here too."),
            ])
        }
    }

    private var whoMakesIt: some View {
        InfoPageSection(title: "Who makes it") {
            InfoPageText([
                .link("Dame", URL(string: "https://bsky.app/profile/dame.is")!),
                .text(" created the first version to find out what a custom record type on the AT Protocol could do. "),
                .link("atpotato", URL(string: "https://atpota.to/")!),
                .text(" runs it now, and it has grown reactions, replies, profiles and a fundraiser since."),
            ])
        }
    }

    private var bugsAndIdeas: some View {
        InfoPageSection(title: "Bugs and ideas") {
            InfoPageText([
                .link("The feedback board", InfoPageLink.feedback),
                .text(" takes both. A suggestion there is a record in your own repository, other people can vote it up, and the answer it gets back is a record too: planned, being built, shipped, not doing this."),
            ])
            InfoPageText([
                .text("The board runs on "),
                .link("userinput.app", URL(string: "https://userinput.app")!),
                .text("’s lexicon rather than one of ours, so anything filed on either site appears on both with the same votes and replies. If you would rather not use it, reply or DM to "),
                .link("@flushes.app", URL(string: "https://bsky.app/profile/flushes.app")!),
                .text(" on Bluesky."),
            ])
            // The board and the code first, then the ways onward.
            FlowLayout(spacing: 12) {
                actionLink("Feedback board") { app.router.open(.feedback) }
                actionLink("Code") { openURL(URL(string: "https://tangled.org/atpota.to/flushes.app")!) }
                actionLink("Get the shortcut") { app.router.open(.shortcuts) }
                actionLink("Flush stats") { app.router.open(.stats) }
                actionLink("Back to the feed") { app.router.show(.feed) }
            }
            .padding(.top, 4)
        }
    }

    private func actionLink(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
    }
}
