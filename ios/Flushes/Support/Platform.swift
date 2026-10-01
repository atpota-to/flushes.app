import AuthenticationServices
import AVFoundation
import FlushesKit
import Security
import SwiftUI
import UIKit

/// The signed-in session, in the Keychain.
///
/// After-first-unlock accessibility, so Shortcuts and Siri can post a flush
/// from the lock screen once the phone has been unlocked since it booted.
/// This-device-only, because a DPoP key is bound to the device that made it
/// and a backup restored elsewhere could not use it anyway.
final class KeychainSessionStore: SessionStore, @unchecked Sendable {
    static let shared = KeychainSessionStore()

    private let service = "app.flushes.session"
    private let account = "current"

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func load() -> OAuthSessionData? {
        var item = query
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(OAuthSessionData.self, from: data)
    }

    func save(_ session: OAuthSessionData) {
        guard let data = try? JSONEncoder().encode(session) else { return }
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item.merge(attributes) { _, new in new }
            SecItemAdd(item as CFDictionary, nil)
        }
    }

    func clear() {
        SecItemDelete(query as CFDictionary)
    }
}

/// `ASWebAuthenticationSession` as an async call.
///
/// The private-use scheme is not registered in Info.plist on purpose: the
/// authentication session catches its own callback, and leaving the scheme
/// unregistered means no other app can claim it as a launch URL either.
@MainActor
final class WebAuthenticator: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = WebAuthenticator()
    private var session: ASWebAuthenticationSession?

    func authenticate(url: URL, callbackScheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            let completion: (URL?, Error?) -> Void = { [weak self] callback, error in
                self?.session = nil
                if let callback {
                    continuation.resume(returning: callback)
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    continuation.resume(throwing: OAuthError.cancelled)
                } else {
                    continuation.resume(throwing: error ?? OAuthError.cancelled)
                }
            }
            let session: ASWebAuthenticationSession
            if #available(iOS 17.4, *) {
                session = ASWebAuthenticationSession(url: url, callback: .customScheme(callbackScheme), completionHandler: completion)
            } else {
                session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme, completionHandler: completion)
            }
            session.presentationContextProvider = self
            // Shared cookies, so somebody already signed in to their server in
            // Safari only has to approve.
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                continuation.resume(throwing: OAuthError.callback("Could not open the sign-in page."))
            }
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let windows = scenes.flatMap(\.windows)
            return windows.first(where: \.isKeyWindow) ?? windows.first ?? ASPresentationAnchor()
        }
    }
}

/// Taps under the finger, mapped from the website's `navigator.vibrate`
/// patterns. Skipped under Reduce Motion, as the site skips them.
@MainActor
enum Haptics {
    static var reduceMotion: Bool { UIAccessibility.isReduceMotionEnabled }

    /// `tick(8)`, `tick(6)`, `tick(10)`: a light detent.
    static func tick() {
        guard !reduceMotion else { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    /// `tick(16)`: a firmer confirmation.
    static func commit() {
        guard !reduceMotion else { return }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }

    /// `tick([12, 40, 24])`: the flush itself.
    static func flush() {
        guard !reduceMotion else { return }
        let generator = UIImpactFeedbackGenerator(style: .heavy)
        generator.impactOccurred(intensity: 0.7)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { generator.impactOccurred(intensity: 1) }
    }

    static func success() {
        guard !reduceMotion else { return }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }

    static func warning() {
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
    }
}

/// Plays the synthesised sounds. Off unless the person turns it on, and mixes
/// with whatever else is playing rather than interrupting it.
@MainActor
final class SoundPlayer {
    static let shared = SoundPlayer()

    var enabled = false {
        didSet {
            if enabled { start() } else { stop() }
        }
    }

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let synth = SoundSynth(sampleRate: 44_100)
    private var started = false
    private lazy var format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1)!

    private func start() {
        guard !started else { return }
        do {
            try AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: format)
            try engine.start()
            player.play()
            started = true
        } catch {
            started = false
        }
    }

    private func stop() {
        guard started else { return }
        player.stop()
        engine.stop()
        engine.detach(player)
        started = false
    }

    func play(_ name: SoundName) {
        guard enabled else { return }
        if !started { start() }
        guard started else { return }
        let samples = synth.render(name)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
              let channel = buffer.floatChannelData?[0]
        else { return }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { source in
            channel.update(from: source.baseAddress!, count: samples.count)
        }
        player.scheduleBuffer(buffer, completionHandler: nil)
        if !player.isPlaying { player.play() }
    }
}

/// Small per-device flags the website keeps in localStorage.
enum LocalFlags {
    static let swipeHintSeen = "flushes-swipe-hint"
    static let donateNoteSeen = "flushes-donate-note"
    static let preferences = "flushes-preferences"
    static let recentAccounts = "flushes-recent-accounts"

    static func isSet(_ key: String) -> Bool { UserDefaults.standard.string(forKey: key) == "1" }
    static func set(_ key: String) { UserDefaults.standard.set("1", forKey: key) }
}

/// Copy to the pasteboard.
@MainActor
enum Clipboard {
    static func copy(_ string: String) {
        UIPasteboard.general.string = string
    }
}
