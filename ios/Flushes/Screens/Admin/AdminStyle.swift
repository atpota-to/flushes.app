import FlushesKit
import SwiftUI

/// The pieces every /admin panel is built from, after
/// `src/app/admin/admin.module.css`: a panel card, its title, the two weights
/// of explanatory text, and the recessed input.
extension View {
    /// `.panel`: a column on a panel card.
    func adminPanel() -> some View {
        self
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(radius: Radius.lg, padding: 20)
    }

    /// The recessed field globals.css draws for every input.
    func adminFieldWell() -> some View {
        self
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(Palette.skySofter)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                            .stroke(Palette.shadowTint, lineWidth: 2)
                            .blur(radius: 1.5)
                            .offset(y: 1.5)
                            .mask(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    )
            )
    }

    /// `.chosen`, `.donorRow`, `.tick` and `.preview`: a tinted well inside a
    /// panel, for a held state or a row rather than a section.
    func adminInset(fill: Color = Palette.skySoft, padding: CGFloat = 16) -> some View {
        self
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(fill)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                            .stroke(Palette.shadowTint, lineWidth: 2)
                            .blur(radius: 1)
                            .offset(y: 1)
                            .mask(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    )
            )
    }
}

struct AdminPanelTitle: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.headline2)
            .foregroundStyle(Palette.ink)
            .accessibilityAddTraits(.isHeader)
    }
}

/// `.muted` and `.help`: the same size, the help a step darker. `.bad` is
/// the error colour, for a message that carries a link.
struct AdminText: View {
    enum Weight { case muted, help, bad }

    let content: Text
    var weight: Weight = .muted

    init(_ string: String, _ weight: Weight = .muted) {
        content = Text(string)
        self.weight = weight
    }

    init(rich attributed: AttributedString, _ weight: Weight = .muted) {
        content = Text(attributed)
        self.weight = weight
    }

    private var color: Color {
        switch weight {
        case .muted: return Palette.ink3
        case .help: return Palette.ink2
        case .bad: return Palette.bad
        }
    }

    var body: some View {
        content
            .font(.flushes(.subheadline, .medium))
            .foregroundStyle(color)
            .lineSpacing(3)
            .tint(Palette.skyText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A field's label above its control, `.fieldLabel`.
struct AdminFieldLabel: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.flushes(.subheadline, .bold))
            .foregroundStyle(Palette.ink2)
    }
}

/// Prose with links and code in it, for the panels whose explanations point
/// somewhere. A link into the app uses a `flushes://` address, which
/// `AdminScreen` catches and pushes rather than leaving the page.
enum AdminRun {
    case text(String)
    case link(String, URL)
    case code(String)

    static func route(_ text: String, _ host: String) -> AdminRun {
        .link(text, URL(string: "flushes://\(host)")!)
    }
}

func adminProse(_ runs: [AdminRun]) -> AttributedString {
    var result = AttributedString()
    for run in runs {
        switch run {
        case .text(let string):
            result.append(AttributedString(string))
        case .link(let string, let url):
            var piece = AttributedString(string)
            piece.link = url
            piece.inlinePresentationIntent = .stronglyEmphasized
            result.append(piece)
        case .code(let string):
            var piece = AttributedString(string)
            piece.inlinePresentationIntent = .code
            result.append(piece)
        }
    }
    return result
}
