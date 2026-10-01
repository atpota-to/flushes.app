import Foundation

/// The OAuth scope the app asks for, mirrored from `src/lib/oauth/scopes.ts`.
///
/// Exactly what the website asks for: create, update and delete on the
/// collections the app writes, named one by one, and nothing in `app.bsky.*`.
/// A session issued under this scope cannot post, like, follow or block on
/// somebody's Bluesky account. The iOS client metadata document on flushes.app
/// advertises the same string, and the authorization server requires the
/// requested scope to be a subset of it.
public enum Scopes {
    public static let feedbackPermissionSet = "app.userinput.authBasic"
    public static let feedbackOwnerCollections = [Userinput.space, Userinput.status]

    public static let scope: String = (
        ["atproto"]
            + [NSID.flush, NSID.reaction, NSID.reply, NSID.fundraiser, NSID.donor, NSID.preferences].map { "repo:\($0)" }
            + ["include:\(feedbackPermissionSet)"]
            + feedbackOwnerCollections.map { "repo:\($0)" }
    ).joined(separator: " ")

    /// Does a granted scope string cover writes to `collection`? Matches the
    /// bare `repo:<nsid>` or that followed by `?`, never a longer NSID. Cannot
    /// see through an `include:` permission set, by design.
    public static func grantsCollection(_ granted: String, _ collection: String) -> Bool {
        let prefix = "repo:\(collection)"
        return granted.split(whereSeparator: { $0 == " " || $0 == "\n" || $0 == "\t" || $0 == "\r" })
            .contains { $0 == prefix || $0.hasPrefix("\(prefix)?") }
    }
}

/// Where the app's OAuth client is described, and where the authorization
/// server sends the person back.
public struct OAuthClientConfig: Sendable, Equatable {
    /// The client id is the URL of the metadata document, served by
    /// `src/app/oauth-client-metadata-ios.json/route.ts`.
    public let clientID: String
    /// `app.flushes:/oauth/callback`: the client id's hostname reversed, then a
    /// single slash, as RFC 8252 and the atproto profile require.
    public let redirectURI: String
    public let callbackScheme: String
    public let scope: String

    public init(origin: URL = FlushesAPI.productionOrigin, scope: String = Scopes.scope) {
        let host = origin.host ?? "flushes.app"
        clientID = origin.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/oauth-client-metadata-ios.json"
        callbackScheme = host.lowercased().split(separator: ".").reversed().joined(separator: ".")
        redirectURI = "\(callbackScheme):/oauth/callback"
        self.scope = scope
    }

    /// A client described entirely by its parts, for the atproto loopback
    /// client id used in development and in the live tests.
    public init(clientID: String, redirectURI: String, scope: String = Scopes.scope) {
        self.clientID = clientID
        self.redirectURI = redirectURI
        self.callbackScheme = redirectURI.split(separator: ":").first.map(String.init) ?? "http"
        self.scope = scope
    }

    public static let production = OAuthClientConfig()
}
