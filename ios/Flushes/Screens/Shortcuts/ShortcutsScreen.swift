import AppIntents
import FlushesKit
import SwiftUI

/// The website's `/shortcut` page, with what the app adds: the same jobs as
/// built-in actions in the Shortcuts app and as Siri phrases. The website's
/// lead says "without opening the site"; here it says "the app".
struct ShortcutsScreen: View {
    @Environment(AppModel.self) private var app

    /// The iCloud shortcut the website links to.
    static let webShortcutURL = URL(string: "https://www.icloud.com/shortcuts/f4e386916d554300997c003c7ef69244")!

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Apple Shortcut")
                        .font(.display)
                        .foregroundStyle(Palette.ink)
                        .accessibilityAddTraits(.isHeader)
                    Text("Post a flush without opening the app. Stick an NFC tag by the toilet and it fires on tap.")
                        .font(.flushes(.body, .medium))
                        .foregroundStyle(Palette.ink2)
                }

                inApp
                siri
                webShortcut
                help
            }
            .padding(16)
            .readableWidth()
        }
        .screenBackground()
        .navigationTitle("Shortcuts & Siri")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var inApp: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeading(title: "Built into the app", emoji: "🧩")
            Text("Flushes adds these actions to the Shortcuts app. They post with the account you are signed in to here, and make the same checks the Flush button does.")
                .font(.flushes(.subheadline, .medium))
                .foregroundStyle(Palette.ink2)
            VStack(alignment: .leading, spacing: 10) {
                action("Post a Flush", "Optional status and emoji. Empty status posts “is flushing”.", systemImage: "drop.fill")
                action("Open the Composer", "Opens the app with the composer up.", systemImage: "square.and.pencil")
                action("Get My Flush Stats", "Your total and your streak.", systemImage: "person.crop.circle")
                action("Get Flushes Stats", "Everybody’s total and the daily rate.", systemImage: "chart.bar.fill")
                action("Get Latest Flushes", "The newest flushes in the feed, as text.", systemImage: "list.bullet")
                action("Open Flushes", "Straight to the feed, stats, your profile, settings and more.", systemImage: "arrow.up.forward.app")
            }
            ShortcutsLink()
                .shortcutsLinkStyle(.automaticOutline)
                .frame(maxWidth: .infinity)
            Text("For an NFC tag: in the Shortcuts app, make a personal automation for the tag, and add Post a Flush as its action.")
                .font(.flushes(.footnote, .medium))
                .foregroundStyle(Palette.ink3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
    }

    private func action(_ title: String, _ detail: String, systemImage: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: systemImage)
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Palette.skyText)
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.flushes(.subheadline, .bold)).foregroundStyle(Palette.ink)
                Text(detail).font(.flushes(.footnote, .medium)).foregroundStyle(Palette.ink3)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var siri: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeading(title: "Siri", emoji: "🗣️")
            Text("No setup needed. Try saying:")
                .font(.flushes(.subheadline, .medium))
                .foregroundStyle(Palette.ink2)
            VStack(alignment: .leading, spacing: 6) {
                phrase("Flush in Flushes")
                phrase("Post a 💩 flush in Flushes")
                phrase("My Flushes stats")
                phrase("Who is flushing on Flushes")
            }
            SiriTipView(intent: PostFlushIntent())
            if !app.auth.isSignedIn {
                Button("Sign in") { app.router.signIn() }
                    .buttonStyle(SkyButtonStyle(fullWidth: false, minHeight: 44))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
    }

    private func phrase(_ text: String) -> some View {
        Text("“\(text)”")
            .font(.flushes(.subheadline, .semibold))
            .foregroundStyle(Palette.ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Capsule().fill(Palette.skySofter))
    }

    private var webShortcut: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeading(title: "The website’s shortcut", emoji: "📲")
            Link(destination: Self.webShortcutURL) {
                Text("Download Shortcut")
            }
            .buttonStyle(PanelButtonStyle())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
    }

    private var help: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Have questions?")
                .font(.headline3)
                .foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            (Text("The ")
                + Text("About page").foregroundColor(Palette.skyText).underline()
                + Text(" has some answers, anything else you can DM to @flushes.app on Bluesky."))
                .onTapGesture { app.router.open(.about) }
                .accessibilityAddTraits(.isButton)
            Link("@flushes.app on Bluesky", destination: URL(string: "https://bsky.app/profile/flushes.app")!)
                .foregroundStyle(Palette.skyText)
            (Text("If it stops working, or you want it to do something it doesn’t, say so on the ")
                + Text("feedback board").foregroundColor(Palette.skyText).underline()
                + Text("."))
                .onTapGesture { app.router.open(.feedback) }
                .accessibilityAddTraits(.isButton)
        }
        .font(.flushes(.subheadline, .medium))
        .foregroundStyle(Palette.ink2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: 16)
    }
}
