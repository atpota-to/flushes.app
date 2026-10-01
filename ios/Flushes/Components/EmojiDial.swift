import FlushesKit
import Observation
import QuartzCore
import SwiftUI

/// The rotary picker, from `src/components/EmojiDial.tsx`.
///
/// A disc most of the way off the bottom of its box, spun the way a rotary
/// phone is: the drag is measured as an angle about the hub, so grabbing near
/// the rim gives more leverage than grabbing near the middle. What lands under
/// the lens at twelve o'clock is the selection.
///
/// It does not coast. Letting go picks the detent it will land on, bounded to
/// three emoji for a flick, and the frames after that ease onto it.
struct EmojiDial: View {
    let emojis: [String]
    let labels: [String: String]
    @Binding var value: String
    /// Tapping the lens. The composer's dial is the selection itself; the
    /// reaction dial aims and then needs a press to mean "this one".
    var onCommit: ((String) -> Void)? = nil
    /// The viewer's existing reaction, ringed as it passes under the lens.
    var activeEmoji: String? = nil
    let label: String
    var disabled = false

    @State private var engine = DialEngine()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let height: CGFloat = 140

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let hub = CGPoint(x: width / 2, y: DialEngine.crown + DialEngine.radius)
            ZStack(alignment: .topLeading) {
                face(hub: hub)
                notches(hub: hub)
                stop(hub: hub)
                lens(hub: hub)
                pips(hub: hub)
            }
            .frame(width: width, height: Self.height, alignment: .topLeading)
            .onAppear { engine.width = width }
            .onChange(of: width) { _, newWidth in engine.width = newWidth }
        }
        .frame(height: Self.height)
        .clipped()
        .contentShape(Rectangle())
        .opacity(disabled ? 0.6 : 1)
        .gesture(drag, including: disabled ? .none : .all)
        .onAppear(perform: configure)
        .onChange(of: emojis) { _, _ in configure() }
        .onChange(of: value) { _, newValue in engine.seat(on: newValue) }
        .onChange(of: reduceMotion) { _, reduced in engine.reduceMotion = reduced }
        .onDisappear { engine.stop() }
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityValue(labels[value] ?? value)
        .accessibilityHint(onCommit == nil ? "Swipe up or down to choose." : "Swipe up or down to choose, double-tap to use it.")
        .accessibilityAdjustableAction { direction in
            guard !disabled else { return }
            switch direction {
            case .increment: engine.step(by: 1)
            case .decrement: engine.step(by: -1)
            @unknown default: break
            }
        }
        .accessibilityAction {
            guard !disabled else { return }
            onCommit?(value)
        }
    }

    private func configure() {
        engine.emojis = emojis
        engine.reduceMotion = reduceMotion
        engine.onDetent = { glyph, audible in
            if audible {
                Haptics.tick()
                SoundPlayer.shared.play(.detent)
            }
            if value != glyph { value = glyph }
        }
        engine.onTap = {
            guard !disabled, let glyph = engine.glyphUnderLens else { return }
            onCommit?(glyph)
        }
        engine.seat(on: value, force: true)
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { engine.dragChanged(to: $0.location) }
            .onEnded { _ in engine.dragEnded() }
    }

    // MARK: Pieces

    private func face(hub: CGPoint) -> some View {
        Circle()
            .fill(Palette.skySofter)
            .overlay(Circle().strokeBorder(Palette.skySoft, lineWidth: 3))
            .overlay(
                Circle()
                    .stroke(Palette.shadowTint, lineWidth: 8)
                    .blur(radius: 2)
                    .offset(y: 4)
                    .mask(Circle())
            )
            .shadow(color: Palette.shadowTint, radius: 6, y: 3)
            .frame(width: DialEngine.radius * 2, height: DialEngine.radius * 2)
            .position(hub)
    }

    private func notches(hub: CGPoint) -> some View {
        ForEach(Array(emojis.enumerated()), id: \.element) { i, _ in
            let delta = engine.ringDelta(i)
            let away = abs(delta)
            if away <= 6 {
                let angle: Double = -Double.pi / 2 + delta * DialEngine.step
                let r: CGFloat = DialEngine.radius - DialEngine.notchInset
                let x: CGFloat = hub.x + r * CGFloat(cos(angle))
                let y: CGFloat = hub.y + r * CGFloat(sin(angle))
                let strength: Double = 0.3 * max(0, 1 - away / 6)
                RoundedRectangle(cornerRadius: 2)
                    .fill(Palette.ink3)
                    .frame(width: 3, height: 9)
                    .rotationEffect(.radians(angle + .pi / 2))
                    .opacity(strength)
                    .position(x: x, y: y)
            }
        }
    }

    private func stop(hub: CGPoint) -> some View {
        Triangle()
            .fill(Palette.sky)
            .frame(width: 12, height: 9)
            .position(x: hub.x, y: DialEngine.crown + 38 + 4.5)
    }

    private func lens(hub: CGPoint) -> some View {
        Circle()
            .fill(Palette.sky)
            .overlay(Gloss(strength: 0.8).clipShape(Circle()))
            .background(Circle().fill(Palette.skyShadow).offset(y: 3))
            .frame(width: 64, height: 64)
            .scaleEffect(engine.lensTick ? 1.07 : 1)
            .animation(.spring(duration: 0.18), value: engine.lensTick)
            .position(x: hub.x, y: DialEngine.crown)
            .zIndex(20)
    }

    private func pips(hub: CGPoint) -> some View {
        ForEach(Array(emojis.enumerated()), id: \.element) { i, emoji in
            let delta: Double = engine.ringDelta(i)
            let away: Double = abs(delta)
            if away <= DialEngine.fadeTo {
                let angle: Double = -Double.pi / 2 + delta * DialEngine.step
                let x: CGFloat = hub.x + DialEngine.radius * CGFloat(cos(angle))
                let y: CGFloat = hub.y + DialEngine.radius * CGFloat(sin(angle))
                let scale = CGFloat(DialEngine.focusScale / (1 + away * DialEngine.scaleFalloff))
                let fade: Double = max(0, away - DialEngine.fadeFrom) / (DialEngine.fadeTo - DialEngine.fadeFrom)
                let focused: Bool = away < 0.5
                let layer: Double = focused ? 21 : Double(10 - Int(away.rounded()))
                DialPip(emoji: emoji, focused: focused, active: emoji == activeEmoji)
                    .scaleEffect(scale)
                    .opacity(max(0, 1 - fade))
                    .position(x: x, y: y)
                    .zIndex(layer)
                    .allowsHitTesting(false)
            }
        }
    }
}

/// One emoji on the dial. The one under the lens drops its own well so the
/// lens shows through; the viewer's own reaction is ringed.
private struct DialPip: View {
    let emoji: String
    let focused: Bool
    let active: Bool

    var body: some View {
        Text(emoji)
            .font(.system(size: 22))
            .frame(width: 46, height: 46)
            .background {
                if !focused {
                    Circle()
                        .fill(Palette.panel)
                        .shadow(color: Palette.shadowTint, radius: 2, y: 1)
                }
            }
            .overlay {
                if active { Circle().strokeBorder(Palette.skyText, lineWidth: 2) }
            }
    }
}

private struct Triangle: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.closeSubpath()
        return path
    }
}

/// The dial's motion, driven by the display's own refresh rather than by
/// SwiftUI animation, so a crossing can be reported on the frame it happens.
@MainActor
@Observable
final class DialEngine {
    // Geometry, as on the website.
    static let radius: CGFloat = 340
    static let pitch: CGFloat = 62
    static let step = Double(pitch / radius)
    static let crown: CGFloat = 42
    static let notchInset: CGFloat = 58
    static let focusScale: Double = 1.39
    static let scaleFalloff: Double = 0.42
    static let fadeFrom: Double = 1.4
    static let fadeTo: Double = 3

    // The release.
    static let flickMin: Double = 0.12
    static let projection: Double = 6
    static let maxCoast: Double = 3
    static let approach: Double = 0.22
    static let tickSpeedLimit: Double = 0.35
    static let tapSlop: CGFloat = 6

    /// Where the disc points, as a float: the positions between two emoji are
    /// the point of the control.
    private(set) var index: Double = 0
    private(set) var lensTick = false

    @ObservationIgnored var emojis: [String] = []
    @ObservationIgnored var width: CGFloat = 0
    @ObservationIgnored var reduceMotion = false
    @ObservationIgnored var onDetent: ((String, Bool) -> Void)?
    @ObservationIgnored var onTap: (() -> Void)?

    @ObservationIgnored private var target: Double = 0
    @ObservationIgnored private var lastFrameIndex: Double = 0
    @ObservationIgnored private var velocity: Double = 0
    @ObservationIgnored private var dragging = false
    @ObservationIgnored private var lastPoint: CGPoint = .zero
    @ObservationIgnored private var travel: CGFloat = 0
    @ObservationIgnored private var detent = 0
    @ObservationIgnored private var link: CADisplayLink?
    @ObservationIgnored private var proxy: DisplayLinkProxy?

    private var count: Int { max(1, emojis.count) }

    var glyphUnderLens: String? {
        emojis.isEmpty ? nil : emojis[wrap(index)]
    }

    func ringDelta(_ i: Int) -> Double {
        let n = Double(count)
        let d = (Double(i) - index).truncatingRemainder(dividingBy: n)
        let positive = d < 0 ? d + n : d
        return positive > n / 2 ? positive - n : positive
    }

    private func wrap(_ value: Double) -> Int {
        let n = count
        return ((Int(value.rounded()) % n) + n) % n
    }

    /// The bound value, taken as an instruction to turn, but only when the two
    /// disagree: re-seating on every detent this dial reported itself would
    /// throw away the fractional position mid-spin.
    func seat(on emoji: String, force: Bool = false) {
        guard let position = emojis.firstIndex(of: emoji) else { return }
        if !force, dragging || wrap(index) == position { return }
        index = Double(position)
        target = Double(position)
        lastFrameIndex = index
        velocity = 0
        detent = position
    }

    func step(by delta: Int) {
        target = target.rounded() + Double(delta)
        velocity = 0
        run()
    }

    // MARK: Gesture

    func dragChanged(to point: CGPoint) {
        if !dragging {
            dragging = true
            velocity = 0
            travel = 0
            lastPoint = point
            run()
            return
        }
        let hub = CGPoint(x: width / 2, y: Self.crown + Self.radius)
        let before = atan2(lastPoint.y - hub.y, lastPoint.x - hub.x)
        let after = atan2(point.y - hub.y, point.x - hub.x)
        var swept = Double(after - before)
        if swept > .pi { swept -= 2 * .pi }
        if swept < -.pi { swept += 2 * .pi }
        travel += abs(point.x - lastPoint.x) + abs(point.y - lastPoint.y)
        lastPoint = point
        let step = -swept / Self.step
        index += step
        velocity = velocity * 0.6 + step * 0.4
    }

    func dragEnded() {
        guard dragging else { return }
        dragging = false
        let flicked = abs(velocity) >= Self.flickMin
        let glide = reduceMotion || !flicked ? 0 : velocity * Self.projection
        let from = index.rounded()
        target = max(from - Self.maxCoast, min(from + Self.maxCoast, (index + glide).rounded()))
        velocity = 0
        if travel < Self.tapSlop { onTap?() }
        run()
    }

    // MARK: Frames

    private func run() {
        guard link == nil else { return }
        let proxy = DisplayLinkProxy { [weak self] in self?.frame() }
        let link = CADisplayLink(target: proxy, selector: #selector(DisplayLinkProxy.tick))
        link.add(to: .main, forMode: .common)
        self.proxy = proxy
        self.link = link
    }

    func stop() {
        link?.invalidate()
        link = nil
        proxy = nil
    }

    private func frame() {
        if !dragging {
            let gap = target - index
            if abs(gap) < 0.0008 {
                index = target
            } else {
                index += gap * (reduceMotion ? 1 : Self.approach)
            }
        }
        let speed = abs(index - lastFrameIndex)
        lastFrameIndex = index

        let landed = wrap(index)
        if landed != detent, !emojis.isEmpty {
            detent = landed
            lensTick = true
            Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(90))
                self?.lensTick = false
            }
            onDetent?(emojis[landed], speed < Self.tickSpeedLimit)
        }
        if !dragging, index == target { stop() }
    }
}

/// CADisplayLink wants an Objective-C target; this keeps the engine out of it.
/// The link is added to the main run loop, so its callback is on the main
/// thread.
private final class DisplayLinkProxy: NSObject {
    let action: @MainActor () -> Void
    init(_ action: @escaping @MainActor () -> Void) { self.action = action }
    @objc func tick() { MainActor.assumeIsolated { action() } }
}
