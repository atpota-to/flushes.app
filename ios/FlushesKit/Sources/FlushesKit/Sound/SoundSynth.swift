import Foundation

/// The app's sounds, synthesised the way `src/lib/sound.ts` synthesises them
/// with WebAudio, but rendered to a buffer of samples that the app hands to
/// AVAudioEngine. There are no audio files: every sound is a few oscillators,
/// some noise and a band-pass filter, with WebAudio's exponential ramps.
public enum SoundName: String, CaseIterable, Sendable {
    case flush, drop, clunk, pop, swipe, sparkle, detent, tap, tapBright, tapSoft
}

public struct SoundSynth: Sendable {
    public let sampleRate: Double

    public init(sampleRate: Double = 44_100) {
        self.sampleRate = sampleRate
    }

    /// A parameter automation: a value set at a time, then exponential ramps.
    struct Envelope {
        var points: [(time: Double, value: Double, ramp: Bool)] = []

        mutating func set(_ value: Double, at time: Double) { points.append((time, value, false)) }
        mutating func ramp(to value: Double, at time: Double) { points.append((time, value, true)) }

        /// The value at `t`, as AudioParam computes it.
        func value(at t: Double) -> Double {
            guard var previous = points.first else { return 0 }
            if t <= previous.time { return previous.value }
            for point in points.dropFirst() {
                if t < point.time {
                    guard point.ramp, previous.value > 0, point.value > 0, point.time > previous.time else { return previous.value }
                    let progress = (t - previous.time) / (point.time - previous.time)
                    return previous.value * pow(point.value / previous.value, progress)
                }
                previous = point
            }
            return previous.value
        }
    }

    enum Wave { case sine, triangle }

    struct Voice {
        var start: Double
        var stop: Double
        var gain: Envelope
        var frequency: Envelope
        var wave: Wave = .sine
        /// Band-passed noise instead of an oscillator.
        var noiseQ: Double? = nil
    }

    static func rand(_ a: Double, _ b: Double) -> Double { a + Double.random(in: 0..<1) * (b - a) }

    func dropVoice(_ t: Double, level: Double = 1) -> Voice {
        var f = Envelope()
        f.set(Self.rand(420, 640), at: t)
        f.ramp(to: Self.rand(1100, 1900), at: t + 0.055)
        var g = Envelope()
        g.set(0.0001, at: t)
        g.ramp(to: 0.09 * level, at: t + 0.008)
        g.ramp(to: 0.0001, at: t + 0.12)
        return Voice(start: t, stop: t + 0.14, gain: g, frequency: f)
    }

    func bubbleVoices(_ t: Double, bright: Double, level: Double = 1) -> [Voice] {
        let base = (250 + bright * 430) * (0.94 + Double.random(in: 0..<1) * 0.12)
        var f = Envelope()
        f.set(base, at: t)
        f.ramp(to: base * 2, at: t + 0.055)
        var g = Envelope()
        g.set(0.0001, at: t)
        g.ramp(to: 0.075 * level, at: t + 0.006)
        g.ramp(to: 0.0001, at: t + 0.135)
        var hf = Envelope()
        hf.set(base * 2.4, at: t)
        hf.ramp(to: base * 3.3, at: t + 0.03)
        var hg = Envelope()
        hg.set(0.0001, at: t)
        hg.ramp(to: 0.012 * level, at: t + 0.004)
        hg.ramp(to: 0.0001, at: t + 0.045)
        return [Voice(start: t, stop: t + 0.15, gain: g, frequency: f), Voice(start: t, stop: t + 0.06, gain: hg, frequency: hf)]
    }

    func voices(_ name: SoundName) -> [Voice] {
        let t = 0.0
        switch name {
        case .flush:
            let duration = 1.6
            var f = Envelope()
            f.set(2200, at: t)
            f.ramp(to: 240, at: t + duration)
            var g = Envelope()
            g.set(0.0001, at: t)
            g.ramp(to: 0.14, at: t + 0.14)
            g.set(0.14, at: t + duration * 0.55)
            g.ramp(to: 0.0001, at: t + duration)
            var voices = [Voice(start: t, stop: t + duration, gain: g, frequency: f, noiseQ: 1.1)]
            for i in 0..<5 { voices.append(dropVoice(t + 0.5 + Double(i) * Self.rand(0.12, 0.24), level: 0.5)) }
            return voices
        case .drop:
            return [dropVoice(t)]
        case .clunk:
            var f = Envelope()
            f.set(180, at: t)
            f.ramp(to: 70, at: t + 0.1)
            var g = Envelope()
            g.set(0.0001, at: t)
            g.ramp(to: 0.18, at: t + 0.006)
            g.ramp(to: 0.0001, at: t + 0.16)
            return [Voice(start: t, stop: t + 0.18, gain: g, frequency: f, wave: .triangle)]
        case .pop:
            var f = Envelope()
            f.set(Self.rand(900, 1500), at: t)
            f.ramp(to: Self.rand(200, 380), at: t + 0.06)
            var g = Envelope()
            g.set(0.0001, at: t)
            g.ramp(to: 0.06, at: t + 0.005)
            g.ramp(to: 0.0001, at: t + 0.08)
            return [Voice(start: t, stop: t + 0.1, gain: g, frequency: f)]
        case .swipe:
            let duration = 0.22
            var f = Envelope()
            f.set(600, at: t)
            f.ramp(to: 2400, at: t + duration)
            var g = Envelope()
            g.set(0.0001, at: t)
            g.ramp(to: 0.07, at: t + 0.02)
            g.ramp(to: 0.0001, at: t + duration)
            return [Voice(start: t, stop: t + duration, gain: g, frequency: f, noiseQ: 2.6)]
        case .detent:
            var f = Envelope()
            f.set(2100 * (0.88 + Double.random(in: 0..<1) * 0.24), at: t)
            var g = Envelope()
            g.set(0.0001, at: t)
            g.ramp(to: 0.03, at: t + 0.001)
            g.ramp(to: 0.0001, at: t + 0.012)
            return [Voice(start: t, stop: t + 0.02, gain: g, frequency: f, noiseQ: 1.3)]
        case .tap:
            return bubbleVoices(t, bright: 0.45)
        case .tapBright:
            return bubbleVoices(t, bright: 0.88, level: 1.1)
        case .tapSoft:
            return bubbleVoices(t, bright: 0.16, level: 0.8)
        case .sparkle:
            return [880.0, 1320, 1760].enumerated().map { index, hz in
                let at = t + Double(index) * 0.07
                var f = Envelope()
                f.set(hz, at: at)
                var g = Envelope()
                g.set(0.0001, at: at)
                g.ramp(to: 0.05, at: at + 0.01)
                g.ramp(to: 0.0001, at: at + 0.18)
                return Voice(start: at, stop: at + 0.2, gain: g, frequency: f)
            }
        }
    }

    /// Mono samples in -1...1. A fresh render each time, because several
    /// voices are randomised, as they are on the website.
    public func render(_ name: SoundName) -> [Float] {
        let voices = voices(name)
        let end = voices.map(\.stop).max() ?? 0
        let count = Int((end * sampleRate).rounded(.up)) + 1
        var out = [Float](repeating: 0, count: count)
        for voice in voices { mix(voice, into: &out) }
        return out
    }

    func mix(_ voice: Voice, into out: inout [Float]) {
        let first = Int(voice.start * sampleRate)
        let last = min(out.count - 1, Int(voice.stop * sampleRate))
        guard first <= last else { return }
        var phase = 0.0
        // RBJ band-pass (constant 0 dB peak gain), which is WebAudio's.
        var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0
        var generator = SystemRandomNumberGenerator()
        for index in first...last {
            let t = Double(index) / sampleRate
            let frequency = voice.frequency.value(at: t)
            let sample: Double
            if let q = voice.noiseQ {
                let x0 = Double.random(in: -1...1, using: &generator)
                let w0 = 2 * Double.pi * min(frequency, sampleRate / 2 - 1) / sampleRate
                let alpha = sin(w0) / (2 * q)
                let a0 = 1 + alpha
                let b0 = alpha / a0, b2 = -alpha / a0
                let a1 = -2 * cos(w0) / a0, a2 = (1 - alpha) / a0
                let y0 = b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2
                x2 = x1
                x1 = x0
                y2 = y1
                y1 = y0
                sample = y0
            } else {
                phase += 2 * Double.pi * frequency / sampleRate
                if phase > 2 * Double.pi { phase -= 2 * Double.pi }
                switch voice.wave {
                case .sine: sample = sin(phase)
                case .triangle: sample = 2 / Double.pi * asin(sin(phase))
                }
            }
            out[index] += Float(sample * voice.gain.value(at: t))
        }
    }
}
