import Foundation

/// What the screens need to know about a failed call.
public extension Error {
    /// The session predates a grant this write needs; the remedy is to sign
    /// in again, so screens offer that rather than showing a message.
    var isScopeUpgrade: Bool {
        (self as? FlushesError) == .scopeUpgradeRequired
    }

    /// The refresh token was refused and the person has to sign in again.
    var isSessionExpired: Bool {
        (self as? OAuthError) == .sessionExpired
    }

    /// The sentence to show for any other failure.
    var displayMessage: String {
        if let local = self as? LocalizedError, let description = local.errorDescription { return description }
        return localizedDescription
    }
}
