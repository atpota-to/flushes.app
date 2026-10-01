import FlushesKit
import SwiftUI

/// The bathroom wall behind every screen: the site's 80×80 tile, drawn once
/// per frame of layout rather than per tile view.
struct TileWall: View {
    var body: some View {
        Canvas { context, size in
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(Palette.wallBase))
            let tile: CGFloat = 40
            let square: CGFloat = 26
            var y: CGFloat = 0
            var row = 0
            while y < size.height + tile {
                var x: CGFloat = row % 2 == 0 ? 0 : tile / 2
                while x < size.width + tile {
                    var diamond = Path(roundedRect: CGRect(x: -square / 2, y: -square / 2, width: square, height: square), cornerRadius: 4.5)
                    diamond = diamond.applying(CGAffineTransform(rotationAngle: .pi / 4))
                    diamond = diamond.applying(CGAffineTransform(translationX: x, y: y))
                    let shading: GraphicsContext.Shading = row % 2 == 0
                        ? .linearGradient(
                            Gradient(colors: [Palette.wallTileTop, Palette.wallTileBottom]),
                            startPoint: CGPoint(x: x, y: y - square),
                            endPoint: CGPoint(x: x, y: y + square)
                        )
                        : .color(Palette.wallCorner)
                    context.fill(diamond, with: shading)
                    x += tile
                }
                y += tile / 2
                row += 1
            }
        }
        .overlay(Glints())
        .overlay(alignment: .bottom) { Waterline() }
        .accessibilityHidden(true)
    }
}

/// Nine four-point stars twinkling on the wall, at the site's positions.
struct Glints: View {
    struct Glint {
        let x: CGFloat
        let y: CGFloat
        let delay: Double
        let size: CGFloat
    }

    static let glints = [
        Glint(x: 0.05, y: 0.14, delay: 0, size: 30), Glint(x: 0.92, y: 0.09, delay: 1.1, size: 22),
        Glint(x: 0.08, y: 0.47, delay: 2.4, size: 18), Glint(x: 0.95, y: 0.38, delay: 0.5, size: 28),
        Glint(x: 0.03, y: 0.78, delay: 1.9, size: 24), Glint(x: 0.89, y: 0.71, delay: 3.1, size: 20),
        Glint(x: 0.48, y: 0.04, delay: 2.7, size: 16), Glint(x: 0.30, y: 0.92, delay: 0.9, size: 22),
        Glint(x: 0.73, y: 0.88, delay: 3.6, size: 17),
    ]

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if reduceMotion {
            EmptyView()
        } else {
            TimelineView(.periodic(from: .now, by: 1.0 / 20)) { timeline in
                Canvas { context, size in
                    let time = timeline.date.timeIntervalSinceReferenceDate
                    for glint in Self.glints {
                        let phase = ((time + 3.4 - glint.delay).truncatingRemainder(dividingBy: 3.4)) / 3.4
                        let (opacity, scale, rotation) = Self.twinkle(phase)
                        guard opacity > 0.01 else { continue }
                        let center = CGPoint(x: glint.x * size.width, y: glint.y * size.height)
                        var star = Self.star(size: glint.size * scale)
                        star = star.applying(CGAffineTransform(rotationAngle: rotation * .pi / 180))
                        star = star.applying(CGAffineTransform(translationX: center.x, y: center.y))
                        context.opacity = opacity
                        context.fill(
                            star,
                            with: .radialGradient(
                                Gradient(colors: [Palette.glintCore, Palette.glint]),
                                center: center,
                                startRadius: 0,
                                endRadius: glint.size * 0.4
                            )
                        )
                    }
                }
            }
            .allowsHitTesting(false)
        }
    }

    /// The `glintTwinkle` keyframes: dark until 58%, a peak at 70%, gone by 90%.
    static func twinkle(_ p: Double) -> (Double, CGFloat, Double) {
        func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
        let peak = 0.5
        switch p {
        case ..<0.58: return (0, 0.2, -35)
        case ..<0.70:
            let t = (p - 0.58) / 0.12
            return (lerp(0, peak, t), CGFloat(lerp(0.2, 1.02, t)), lerp(-35, 0, t))
        case ..<0.80:
            let t = (p - 0.70) / 0.10
            return (lerp(peak, peak * 0.85, t), CGFloat(lerp(1.02, 0.88, t)), lerp(0, 6, t))
        case ..<0.90:
            let t = (p - 0.80) / 0.10
            return (lerp(peak * 0.85, 0, t), CGFloat(lerp(0.88, 0.6, t)), lerp(6, 14, t))
        default: return (0, 0.2, -35)
        }
    }

    /// The concave four-point star of the site's clip-path.
    static func star(size: CGFloat) -> Path {
        let points: [(CGFloat, CGFloat)] = [(0.5, 0), (0.59, 0.41), (1, 0.5), (0.59, 0.59), (0.5, 1), (0.41, 0.59), (0, 0.5), (0.41, 0.41)]
        var path = Path()
        for (index, point) in points.enumerated() {
            let p = CGPoint(x: (point.0 - 0.5) * size, y: (point.1 - 0.5) * size)
            if index == 0 { path.move(to: p) } else { path.addLine(to: p) }
        }
        path.closeSubpath()
        return path
    }
}

/// Water at the foot of the screen, with the site's swell and chop.
///
/// The website raises it as the page scrolls and ripples it under the pointer.
/// Here it stays at its resting level and does not ripple. A background layer
/// has no cheap way to read the scroll position of whichever screen is in
/// front of it, and ripples under a thumb would compete with the swipe and
/// hold gestures on the rows above it.
struct Waterline: View {
    static let restLevel: CGFloat = 0.15
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        GeometryReader { proxy in
            if reduceMotion || scenePhase != .active {
                surface(size: proxy.size, time: 0)
            } else {
                TimelineView(.periodic(from: .now, by: 1.0 / 30)) { timeline in
                    surface(size: proxy.size, time: timeline.date.timeIntervalSinceReferenceDate)
                }
            }
        }
        .allowsHitTesting(false)
    }

    func surface(size: CGSize, time: Double) -> some View {
        Canvas { context, canvasSize in
            let base = canvasSize.height * (1 - Self.restLevel)
            var path = Path()
            path.move(to: CGPoint(x: 0, y: canvasSize.height))
            var x: CGFloat = 0
            let step = canvasSize.width / 90
            var crest = Path()
            while x <= canvasSize.width + step {
                let y = base + sin(x * 0.014 + time * 0.9) * 7 + sin(x * 0.031 - time * 1.5) * 3.5
                path.addLine(to: CGPoint(x: x, y: y))
                if x == 0 { crest.move(to: CGPoint(x: x, y: y)) } else { crest.addLine(to: CGPoint(x: x, y: y)) }
                x += step
            }
            path.addLine(to: CGPoint(x: canvasSize.width, y: canvasSize.height))
            path.closeSubpath()
            context.fill(
                path,
                with: .linearGradient(
                    Gradient(colors: [Palette.waterlineTop, Palette.waterlineDeep]),
                    startPoint: CGPoint(x: 0, y: base - 20),
                    endPoint: CGPoint(x: 0, y: canvasSize.height)
                )
            )
            context.stroke(crest, with: .color(Palette.waterlineCrest), lineWidth: 2)
        }
    }
}

/// The full-screen wave that runs once after a flush is posted, ported from
/// `src/components/FlushCascade.tsx`: rivulets lead, the body follows, drops
/// slide down behind it.
struct FlushCascade: View {
    let startedAt: Date
    var onFinished: () -> Void = {}

    static let duration = 1.5
    static let overshoot: CGFloat = 90

    struct Streak {
        let x: CGFloat
        let length: CGFloat
        let width: CGFloat
    }

    struct Drop {
        let x: CGFloat
        let y: CGFloat
        let radius: CGFloat
        let slide: CGFloat
    }

    @State private var streaks: [Streak] = (0..<9).map { _ in
        Streak(x: .random(in: 0..<1), length: 40 + .random(in: 0..<1) * 130, width: 5 + .random(in: 0..<1) * 16)
    }
    @State private var drops: [Drop] = (0..<14).map { _ in
        Drop(x: .random(in: 0..<1), y: .random(in: 0..<1), radius: 2 + .random(in: 0..<1) * 5, slide: 10 + .random(in: 0..<1) * 40)
    }

    var body: some View {
        TimelineView(.animation) { timeline in
            let elapsed = timeline.date.timeIntervalSince(startedAt)
            Canvas { context, size in
                draw(&context, size: size, progress: min(1, elapsed / Self.duration))
            }
            .onChange(of: elapsed >= Self.duration) { _, done in
                if done { onFinished() }
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    func draw(_ context: inout GraphicsContext, size: CGSize, progress p: Double) {
        let width = size.width, height = size.height
        let leadP = min(1, p / 0.55)
        let tailP = max(0, (p - 0.28) / 0.72)
        let lead = -Self.overshoot + CGFloat(leadP * leadP) * (height + Self.overshoot * 2)
        let tail = -Self.overshoot * 1.6 + CGFloat(tailP * tailP) * (height + Self.overshoot * 2.6)
        let phase = CGFloat(p * 9)
        let step = width / 60

        func edge(_ x: CGFloat, _ base: CGFloat, _ amp: CGFloat, _ ph: CGFloat) -> CGFloat {
            base + sin(x * 0.016 + ph) * amp + sin(x * 0.037 - ph * 1.4) * amp * 0.4
        }

        let top = Palette.sky.opacity(0.42)
        let deep = Color(UIColor(hex: 0x3E90D2)).opacity(0.26)

        for streak in streaks {
            let x = streak.x * width
            let rect = CGRect(x: x - streak.width / 2, y: edge(x, lead, 12, phase), width: streak.width, height: streak.length)
            context.fill(
                Path(roundedRect: rect, cornerRadius: streak.width / 2),
                with: .linearGradient(Gradient(colors: [top, .clear]), startPoint: CGPoint(x: x, y: rect.minY), endPoint: CGPoint(x: x, y: rect.maxY))
            )
        }

        var water = Path()
        var x: CGFloat = 0
        water.move(to: CGPoint(x: 0, y: edge(0, tail, 8, -phase)))
        while x <= width {
            water.addLine(to: CGPoint(x: x, y: edge(x, tail, 8, -phase)))
            x += step
        }
        x = width
        var crest = Path()
        crest.move(to: CGPoint(x: width, y: edge(width, lead, 12, phase)))
        while x >= 0 {
            let point = CGPoint(x: x, y: edge(x, lead, 12, phase))
            water.addLine(to: point)
            crest.addLine(to: point)
            x -= step
        }
        water.closeSubpath()
        context.fill(water, with: .linearGradient(Gradient(colors: [deep, top]), startPoint: CGPoint(x: 0, y: tail), endPoint: CGPoint(x: 0, y: lead)))
        context.stroke(crest, with: .color(.white.opacity(0.6)), lineWidth: 2.5)

        for drop in drops where drop.y * height <= tail {
            let since = min(1, (tail - drop.y * height) / 260)
            let center = CGPoint(x: drop.x * width, y: drop.y * height + since * drop.slide)
            context.opacity = Double(1 - since)
            context.fill(Path(ellipseIn: CGRect(x: center.x - drop.radius, y: center.y - drop.radius, width: drop.radius * 2, height: drop.radius * 2)), with: .color(top))
            context.opacity = 1
        }
    }
}

/// Soap bubbles rising off a control, from `src/lib/soap.ts`. Decorative.
struct SoapBubbles: View {
    let trigger: Int
    var count: Int = 7
    var rise: ClosedRange<CGFloat> = 90...150
    var size: ClosedRange<CGFloat> = 8...20

    struct Bubble: Identifiable {
        let id = UUID()
        let x: CGFloat
        let size: CGFloat
        let rise: CGFloat
        let drift: CGFloat
        let duration: Double
        let delay: Double
    }

    @State private var bubbles: [Bubble] = []
    @State private var launched: [UUID: Bool] = [:]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .bottomLeading) {
                ForEach(bubbles) { bubble in
                    let up = launched[bubble.id] ?? false
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [.white.opacity(0.95), Palette.sky.opacity(0.12), Color(UIColor(hex: 0xFF9877)).opacity(0.2), Palette.sky.opacity(0.34)],
                                center: UnitPoint(x: 0.32, y: 0.26),
                                startRadius: 0,
                                endRadius: bubble.size * 0.7
                            )
                        )
                        .overlay(Circle().stroke(.white.opacity(0.5), lineWidth: 1))
                        .frame(width: bubble.size, height: bubble.size)
                        .scaleEffect(up ? 1.35 : 0.4)
                        .opacity(up ? 0 : 1)
                        .offset(x: bubble.x * proxy.size.width + (up ? bubble.drift : 0), y: up ? -bubble.rise : 0)
                        .animation(.easeOut(duration: bubble.duration).delay(bubble.delay), value: up)
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height, alignment: .bottomLeading)
        }
        .allowsHitTesting(false)
        .onChange(of: trigger) { _, _ in launch() }
        .accessibilityHidden(true)
    }

    func launch() {
        guard !reduceMotion else { return }
        let fresh = (0..<min(14, max(1, count))).map { index in
            Bubble(
                x: .random(in: 0.1...0.9),
                size: .random(in: size),
                rise: .random(in: rise) * .random(in: 0.7...1.15),
                drift: (Bool.random() ? 1 : -1) * .random(in: 8...26),
                duration: .random(in: 1.4...2.4),
                delay: Double(index) * .random(in: 0.02...0.07)
            )
        }
        bubbles.append(contentsOf: fresh)
        DispatchQueue.main.async {
            for bubble in fresh { launched[bubble.id] = true }
        }
        let ids = Set(fresh.map(\.id))
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            bubbles.removeAll { ids.contains($0.id) }
            for id in ids { launched.removeValue(forKey: id) }
        }
    }
}

/// The pill sticker that hangs off a card's edge: a milestone or a donor.
struct Sticker: View {
    let text: String
    let placement: StickerPlacement
    var foreground: Color = Palette.warn
    var accessibilityText: String

    @State private var appeared = false

    var body: some View {
        Text(text)
            .font(.flushes(.caption2, .bold))
            .foregroundStyle(foreground)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Capsule().fill(Palette.skySofter).overlay(Gloss(strength: 0.7).clipShape(Capsule())))
            .overlay(Capsule().stroke(Palette.panel, lineWidth: 3))
            .rotationEffect(.degrees(Double(placement.rotation)))
            .scaleEffect(appeared ? 1 : 0.6)
            .onAppear {
                withAnimation(.spring(response: 0.34, dampingFraction: 0.5)) { appeared = true }
            }
            .accessibilityLabel(accessibilityText)
    }

    /// Where on the card the slot hangs: 0 top-right, 1 top-left,
    /// 2 bottom-right, 3 bottom-left, 4 top-centre.
    static func alignment(for slot: Int) -> Alignment {
        switch slot {
        case 0: return .topTrailing
        case 1: return .topLeading
        case 2: return .bottomTrailing
        case 3: return .bottomLeading
        default: return .top
        }
    }

    static func offset(for slot: Int) -> CGSize {
        switch slot {
        case 0: return CGSize(width: -20, height: -12)
        case 1: return CGSize(width: 20, height: -12)
        case 2: return CGSize(width: -24, height: 12)
        case 3: return CGSize(width: 24, height: 12)
        default: return CGSize(width: 0, height: -12)
        }
    }
}

extension View {
    /// Hang a sticker off this view's edge at the hashed slot.
    func sticker(_ sticker: Sticker?) -> some View {
        overlay(alignment: sticker.map { Sticker.alignment(for: $0.placement.slot) } ?? .top) {
            if let sticker {
                sticker.offset(Sticker.offset(for: sticker.placement.slot)).allowsHitTesting(false)
            }
        }
    }
}
