import FlushesKit
import SwiftUI

// Pieces the About and Donate screens share. On the website the two pages are
// built the same way (`about.module.css`, `donate.module.css`): a bare header on
// the ground, then a stack of panel cards of prose with links inside it.

/// One run of a paragraph: plain text, or a link.
enum InfoInline {
    case text(String)
    case link(String, URL)
}

/// Links to other screens of the app, carried as URLs so they can sit inside a
/// run of text. `infoPageLinks(_:)` turns them back into routes.
enum InfoPageLink {
    static let scheme = "flushes-page"

    static let donate = make("donate")
    static let feedback = make("feedback")

    private static func make(_ name: String) -> URL {
        URL(string: "\(scheme)://\(name)")!
    }

    static func route(for url: URL) -> Route? {
        guard url.scheme == scheme else { return nil }
        switch url.host {
        case "donate": return .donate
        case "feedback": return .feedback
        default: return nil
        }
    }
}

/// A paragraph with links in it. Links are bold and in the text blue, as
/// `.section a` sets them.
struct InfoPageText: View {
    let parts: [InfoInline]
    var font: Font
    var color: Color
    var alignment: TextAlignment

    init(
        _ parts: [InfoInline],
        font: Font = .flushes(.body, .medium),
        color: Color = Palette.ink2,
        alignment: TextAlignment = .leading
    ) {
        self.parts = parts
        self.font = font
        self.color = color
        self.alignment = alignment
    }

    init(
        _ text: String,
        font: Font = .flushes(.body, .medium),
        color: Color = Palette.ink2,
        alignment: TextAlignment = .leading
    ) {
        self.init([.text(text)], font: font, color: color, alignment: alignment)
    }

    var body: some View {
        Text(Self.attributed(parts))
            .font(font)
            .foregroundStyle(color)
            .tint(Palette.skyText)
            .lineSpacing(5)
            .multilineTextAlignment(alignment)
    }

    static func attributed(_ parts: [InfoInline]) -> AttributedString {
        var result = AttributedString()
        for part in parts {
            switch part {
            case .text(let text):
                result.append(AttributedString(text))
            case .link(let text, let url):
                var run = AttributedString(text)
                run.link = url
                run.inlinePresentationIntent = .stronglyEmphasized
                result.append(run)
            }
        }
        return result
    }
}

/// The page's title and the line under it, centred on the ground.
struct InfoPageHeader: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(spacing: 8) {
            Text(title)
                .font(.display)
                .foregroundStyle(Palette.skyText)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(subtitle)
                .font(.flushes(.title3, .semibold))
                .foregroundStyle(Palette.ink2)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }
}

/// A prose card: a heading, then whatever the section holds.
struct InfoPageSection<Content: View>: View {
    let title: String
    let content: Content

    init(title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SectionHeading(title: title)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 20)
    }
}

/// A list with solid sky markers: a dot for a plain fact, a longer pill for a
/// citation.
struct InfoPageList: View {
    enum Marker { case dot, pill }

    let items: [[InfoInline]]
    var marker: Marker = .dot

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    Capsule()
                        .fill(Palette.sky)
                        .frame(width: marker == .dot ? 12 : 20, height: 12)
                        .frame(width: 32, alignment: .leading)
                        .accessibilityHidden(true)
                    InfoPageText(item)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }
}

extension View {
    /// Sends the in-app links of an `InfoPageText` through the router, and lets
    /// every other link open as it normally would.
    @MainActor
    func infoPageLinks(_ router: Router) -> some View {
        environment(\.openURL, OpenURLAction { url in
            guard let route = InfoPageLink.route(for: url) else { return .systemAction }
            router.open(route)
            return .handled
        })
    }
}
