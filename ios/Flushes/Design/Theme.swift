import FlushesKit
import SwiftUI
import UIKit

/// The website's design tokens (`src/app/globals.css`), light and dark.
///
/// Every colour is dynamic, so it follows the app's own theme setting: the
/// root view applies `.preferredColorScheme` from preferences, which is the
/// equivalent of the site's `data-theme` attribute. There is no "follow the
/// system" option, because the website has none.
enum Palette {
    static func dynamic(_ light: UInt32, _ dark: UInt32, lightAlpha: CGFloat = 1, darkAlpha: CGFloat = 1) -> Color {
        Color(UIColor { traits in
            traits.userInterfaceStyle == .dark ? UIColor(hex: dark, alpha: darkAlpha) : UIColor(hex: light, alpha: lightAlpha)
        })
    }

    static let sky = Color(UIColor(hex: 0x5BADF0))
    static let skySoft = dynamic(0xDCEEFB, 0x0E1C28)
    static let skySofter = dynamic(0xEEF7FE, 0x1A2C3D)
    static let skyShadow = dynamic(0x3B8CCB, 0x0A1620)
    static let onSky = dynamic(0x0E3555, 0x0A2437)
    static let skyText = dynamic(0x1F6FA8, 0x7CC3F5)
    static let skyTextHover = dynamic(0x17567F, 0xA3D6F9)
    static let ink = dynamic(0x1B4F7A, 0xE4F1FB)
    static let ink2 = dynamic(0x2F5F7D, 0xA8C4D8)
    static let ink3 = dynamic(0x4B6E82, 0x8AA8BE)
    static let panel = dynamic(0xFFFFFF, 0x17293A)
    static let panel2 = dynamic(0xF6FBFF, 0x1D3346)
    static let shadowTint = dynamic(0x1B4F7A, 0x020810, lightAlpha: 0.15, darkAlpha: 0.82)
    static let shadowTintStrong = dynamic(0x1B4F7A, 0x01050A, lightAlpha: 0.22, darkAlpha: 0.92)
    static let ok = dynamic(0x1F7A5C, 0x57C39B)
    static let okSoft = dynamic(0xD8F5EA, 0x57C39B, darkAlpha: 0.16)
    static let warn = dynamic(0x8A5A12, 0xE0A83E)
    static let warnSoft = dynamic(0xFFEED0, 0xE0A83E, darkAlpha: 0.16)
    static let bad = dynamic(0xB23B3B, 0xF08878)
    static let badSoft = dynamic(0xFFE4E4, 0xF08878, darkAlpha: 0.16)
    static let skeleton = dynamic(0xDCEAF5, 0x21374B)
    static let skeletonHighlight = dynamic(0xEEF6FC, 0x2B465E)
    static let scrim = dynamic(0x10304A, 0x040C13, lightAlpha: 0.5, darkAlpha: 0.72)
    static let buttonDisabled = dynamic(0xE8EEF3, 0x1E3145)
    static let buttonDisabledText = dynamic(0x556F80, 0x809AAC)
    static let bevel = dynamic(0xFFFFFF, 0xFFFFFF, lightAlpha: 0.9, darkAlpha: 0.16)
    static let waterlineTop = dynamic(0x5BADF0, 0x7CC3F5, lightAlpha: 0.17, darkAlpha: 0.16)
    static let waterlineDeep = dynamic(0x3E90D2, 0x5BADF0, lightAlpha: 0.10, darkAlpha: 0.08)
    static let waterlineCrest = dynamic(0xFFFFFF, 0xC8E6FC, lightAlpha: 0.55, darkAlpha: 0.42)
    static let glint = dynamic(0x8FC4EA, 0xA8CFEC)
    static let glintCore = dynamic(0xFFFFFF, 0xEAF5FE)

    // The bathroom wall.
    static let wallBase = dynamic(0xD6E9F7, 0x0D1924)
    static let wallTileTop = dynamic(0xE4F2FC, 0x1C2A35)
    static let wallTileBottom = dynamic(0xDFEFFB, 0x12202C)
    static let wallCorner = dynamic(0xDDEEFB, 0x101D29)

    // Emoji well fills: three sky shades, three coral.
    static let emA1 = Color(UIColor(hex: 0x7FC4F5))
    static let emA2 = Color(UIColor(hex: 0x5BADF0))
    static let emA3 = Color(UIColor(hex: 0x3E90D2))
    static let emB1 = Color(UIColor(hex: 0xFFB99F))
    static let emB2 = Color(UIColor(hex: 0xFF9877))
    static let emB3 = Color(UIColor(hex: 0xE5714E))

    /// `toneFor` index to fill: `--em-a-2, --em-b-2, --em-a-1, --em-b-1, --em-a-3, --em-b-3`.
    static func tone(_ index: Int) -> Color {
        [emA2, emB2, emA1, emB1, emA3, emB3][((index % 6) + 6) % 6]
    }

    /// Contribution graph levels 0...4.
    static func level(_ level: Int) -> Color {
        switch level {
        case 1: return sky.opacity(0.45)
        case 2: return sky
        case 3: return Color(UIColor(hex: 0x3E90D2))
        case 4: return Color(UIColor(hex: 0x2B6A9E))
        default: return skeleton
        }
    }
}

extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }
}

/// Type: rounded system faces standing in for the site's licensed "decoy".
/// Text styles rather than point sizes, so Dynamic Type still works.
extension Font {
    static func flushes(_ style: Font.TextStyle, _ weight: Font.Weight = .semibold) -> Font {
        .system(style, design: .rounded, weight: weight)
    }

    static let display = Font.system(.largeTitle, design: .rounded, weight: .bold)
    static let headline2 = Font.system(.title2, design: .rounded, weight: .bold)
    static let headline3 = Font.system(.title3, design: .rounded, weight: .bold)
}

enum Radius {
    static let sm: CGFloat = 12
    static let md: CGFloat = 16
    static let lg: CGFloat = 22
    static let xl: CGFloat = 28
}

/// The gloss on pills and panels: a soft white cap across the top half.
struct Gloss: View {
    var strength: Double = 1

    var body: some View {
        LinearGradient(
            stops: [
                .init(color: .white.opacity(0.42 * strength), location: 0),
                .init(color: .white.opacity(0.18 * strength), location: 0.45),
                .init(color: .white.opacity(0), location: 0.47),
            ],
            startPoint: .top,
            endPoint: .bottom
        )
        .allowsHitTesting(false)
    }
}

/// The site's "squish" button: a glossy pill sitting on a hard offset shadow,
/// which it sinks into when pressed.
struct SkyButtonStyle: ButtonStyle {
    var fullWidth = true
    var minHeight: CGFloat = 52
    var sound: SoundName? = .tap
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed
        return configuration.label
            .font(.flushes(.headline, .bold))
            .foregroundStyle(isEnabled ? Palette.onSky : Palette.buttonDisabledText)
            .padding(.horizontal, 20)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: minHeight)
            .background {
                Capsule().fill(isEnabled ? Palette.sky : Palette.buttonDisabled)
                    .overlay(Gloss(strength: isEnabled ? 1 : 0).clipShape(Capsule()))
            }
            .background {
                Capsule().fill(isEnabled ? Palette.skyShadow : .clear).offset(y: pressed ? 0 : 3)
            }
            .offset(y: pressed && isEnabled ? 3 : 0)
            .animation(.spring(response: 0.18, dampingFraction: 0.6), value: pressed)
            .contentShape(Capsule())
            .pressSound(configuration.isPressed, sound)
    }
}

/// A quieter pill on the recessed sky fill.
struct QuietButtonStyle: ButtonStyle {
    var fullWidth = false
    var minHeight: CGFloat = 44
    var selected = false
    var sound: SoundName? = .tap
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.flushes(.subheadline, .bold))
            .foregroundStyle(selected ? Palette.onSky : (isEnabled ? Palette.skyText : Palette.buttonDisabledText))
            .padding(.horizontal, 16)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: minHeight)
            .background(Capsule().fill(selected ? Palette.sky : Palette.skySofter))
            .overlay(Gloss(strength: selected ? 1 : 0.4).clipShape(Capsule()))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(response: 0.2, dampingFraction: 0.6), value: configuration.isPressed)
            .contentShape(Capsule())
            .pressSound(configuration.isPressed, sound)
    }
}

/// A white pill on the page, like "Load older flushes".
struct PanelButtonStyle: ButtonStyle {
    var fullWidth = true
    var sound: SoundName? = .tap
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.flushes(.headline, .bold))
            .foregroundStyle(isEnabled ? Palette.skyText : Palette.buttonDisabledText)
            .padding(.horizontal, 20)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 52)
            .background(Capsule().fill(Palette.panel))
            .background(Capsule().fill(Palette.shadowTint).offset(y: configuration.isPressed ? 0 : 3))
            .offset(y: configuration.isPressed ? 3 : 0)
            .animation(.spring(response: 0.18, dampingFraction: 0.6), value: configuration.isPressed)
            .contentShape(Capsule())
            .pressSound(configuration.isPressed, sound)
    }
}

/// The destructive pill: filled `--bad` with panel-coloured text.
struct DangerButtonStyle: ButtonStyle {
    var fullWidth = false
    var sound: SoundName? = .tap

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.flushes(.subheadline, .bold))
            .foregroundStyle(Palette.panel)
            .padding(.horizontal, 16)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 44)
            .background(Capsule().fill(Palette.bad))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .contentShape(Capsule())
            .pressSound(configuration.isPressed, sound)
    }
}

extension View {
    /// A panel card: white (or the dark panel), rounded, on a hard offset
    /// shadow with a bevel of light along the top edge.
    func card(radius: CGFloat = Radius.xl, padding: CGFloat = 16, fill: Color = Palette.panel, lift: CGFloat = 4) -> some View {
        self
            .padding(padding)
            .background(
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .fill(fill)
                    .overlay(alignment: .top) {
                        RoundedRectangle(cornerRadius: radius, style: .continuous)
                            .stroke(Palette.bevel, lineWidth: 1)
                            .mask(LinearGradient(colors: [.white, .clear], startPoint: .top, endPoint: .center))
                    }
            )
            .background(
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .fill(Palette.shadowTint)
                    .offset(y: lift)
            )
    }

    /// A recessed well: the soft sky fill with an inner shadow along the top.
    func well(radius: CGFloat = Radius.lg, padding: CGFloat = 16, fill: Color = Palette.skySofter) -> some View {
        self
            .padding(padding)
            .background(
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .fill(fill)
                    .overlay(
                        RoundedRectangle(cornerRadius: radius, style: .continuous)
                            .stroke(Palette.shadowTint, lineWidth: 2)
                            .blur(radius: 1.5)
                            .offset(y: 1.5)
                            .mask(RoundedRectangle(cornerRadius: radius, style: .continuous))
                    )
            )
    }

    func screenBackground() -> some View {
        background(TileWall().ignoresSafeArea())
    }
}

/// A circular emoji well, filled by tone, with a glossy cap.
struct EmojiWell: View {
    let emoji: String
    var tone: Int? = nil
    var fill: Color? = nil
    var size: CGFloat = 44
    var emojiScale: CGFloat = 0.5

    var body: some View {
        Text(emoji)
            .font(.system(size: size * emojiScale))
            .frame(width: size, height: size)
            .background(
                Circle()
                    .fill(fill ?? tone.map(Palette.tone) ?? Palette.skySofter)
                    .overlay(
                        Circle().fill(
                            RadialGradient(
                                colors: [.white.opacity(0.55), .white.opacity(0)],
                                center: UnitPoint(x: 0.3, y: 0.2),
                                startRadius: 0,
                                endRadius: size * 0.6
                            )
                        )
                    )
                    .shadow(color: Palette.shadowTint, radius: 0, x: 0, y: 2)
            )
            .accessibilityHidden(true)
    }
}

/// A status box: ok, warn, bad, or quiet.
struct Notice: View {
    enum Tone { case ok, warn, bad, quiet }

    let tone: Tone
    let text: String
    var title: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let title {
                Text(title).font(.flushes(.subheadline, .bold))
            }
            Text(text).font(.flushes(.subheadline, .semibold))
        }
        .foregroundStyle(foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(background))
    }

    var foreground: Color {
        switch tone {
        case .ok: return Palette.ok
        case .warn: return Palette.warn
        case .bad: return Palette.bad
        case .quiet: return Palette.ink2
        }
    }

    var background: Color {
        switch tone {
        case .ok: return Palette.okSoft
        case .warn: return Palette.warnSoft
        case .bad: return Palette.badSoft
        case .quiet: return Palette.skySofter
        }
    }
}

/// The pulsing skeleton block every loading state is drawn with.
struct SkeletonBlock: View {
    var width: CGFloat? = nil
    var height: CGFloat = 14
    @State private var dim = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Capsule()
            .fill(Palette.skeleton)
            .frame(width: width, height: height)
            .opacity(dim ? 0.55 : 1)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { dim = true }
            }
            .accessibilityHidden(true)
    }
}

/// A round avatar from the AppView, or a coloured initial.
struct Avatar: View {
    let url: URL?
    var fallback: String = ""
    var size: CGFloat = 36
    var tone: Int = 0

    var body: some View {
        Group {
            if let url {
                AsyncImage(url: url) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFill()
                    } else {
                        initial
                    }
                }
            } else {
                initial
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(Circle().stroke(Palette.panel, lineWidth: size > 50 ? 3 : 2))
        .accessibilityHidden(true)
    }

    var initial: some View {
        ZStack {
            Circle().fill(Palette.tone(tone))
            Text(String(fallback.prefix(1)).uppercased())
                .font(.system(size: size * 0.42, weight: .bold, design: .rounded))
                .foregroundStyle(.white)
        }
    }
}

/// A section heading in the site's display weight.
struct SectionHeading: View {
    let title: String
    var emoji: String? = nil

    var body: some View {
        HStack(spacing: 8) {
            if let emoji { Text(emoji).accessibilityHidden(true) }
            Text(title).font(.headline2).foregroundStyle(Palette.ink)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityAddTraits(.isHeader)
    }
}

/// A small pill label, used for stickers, chips and badges.
struct Chip: View {
    let text: String
    var foreground: Color = Palette.ink2
    var background: Color = Palette.skySofter

    var body: some View {
        Text(text)
            .font(.flushes(.caption, .bold))
            .foregroundStyle(foreground)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Capsule().fill(background))
    }
}

/// The website's `ButtonSounds`: every button bubbles when pressed, unless it
/// makes its own noise. Played as the finger lifts, which is when a tap
/// becomes a press. Silent unless Sound is on in Settings.
private struct PressSound: ViewModifier {
    let isPressed: Bool
    let sound: SoundName?

    func body(content: Content) -> some View {
        content.onChange(of: isPressed) { wasPressed, pressed in
            guard wasPressed, !pressed, let sound else { return }
            SoundPlayer.shared.play(sound)
        }
    }
}

extension View {
    func pressSound(_ isPressed: Bool, _ sound: SoundName?) -> some View {
        modifier(PressSound(isPressed: isPressed, sound: sound))
    }
}
