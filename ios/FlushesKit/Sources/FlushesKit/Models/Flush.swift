import Foundation

/// The collections this app reads and writes, mirrored from
/// `src/lib/oauth/scopes.ts`.
public enum NSID {
    public static let flush = "im.flushing.right.now"
    public static let reaction = "im.flushing.reaction"
    public static let reply = "im.flushing.reply"
    public static let fundraiser = "im.flushing.fundraiser"
    public static let donor = "im.flushing.donor"
    public static let preferences = "im.flushing.preferences"
}

/// An `at://repo/collection/rkey` URI, split. Rejects empty segments, which a
/// length check alone would let through.
public struct AtURI: Hashable, Sendable, CustomStringConvertible {
    public let repo: String
    public let collection: String
    public let rkey: String

    public init(repo: String, collection: String, rkey: String) {
        self.repo = repo
        self.collection = collection
        self.rkey = rkey
    }

    public init?(_ uri: String) {
        guard uri.hasPrefix("at://") else { return nil }
        let parts = uri.dropFirst(5).split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 3, parts.allSatisfy({ !$0.isEmpty }) else { return nil }
        repo = String(parts[0])
        collection = String(parts[1])
        rkey = String(parts[2])
    }

    public var description: String { "at://\(repo)/\(collection)/\(rkey)" }
}

/// `com.atproto.repo.strongRef`.
public struct StrongRef: Hashable, Codable, Sendable {
    public var uri: String
    public var cid: String

    public init(uri: String, cid: String) {
        self.uri = uri
        self.cid = cid
    }

    var json: JSONValue { ["uri": .string(uri), "cid": .string(cid)] }
}

/// A flush as the feed and every other surface render it.
public struct FlushEntry: Identifiable, Hashable, Sendable {
    /// The index row id, or the URI for a row that has none yet.
    public var id: String
    public var uri: String
    public var cid: String
    public var authorDid: String
    /// Nil when the index could not resolve one. Render through
    /// `FlushText.authorName`.
    public var authorHandle: String?
    public var text: String
    public var emoji: String
    public var createdAt: String
    /// The key the index sorted on; absent for rows this device just created.
    public var sortAt: String?

    public init(
        id: String,
        uri: String,
        cid: String,
        authorDid: String,
        authorHandle: String?,
        text: String,
        emoji: String,
        createdAt: String,
        sortAt: String? = nil
    ) {
        self.id = id
        self.uri = uri
        self.cid = cid
        self.authorDid = authorDid
        self.authorHandle = authorHandle
        self.text = text
        self.emoji = emoji
        self.createdAt = createdAt
        self.sortAt = sortAt
    }

    public var atURI: AtURI? { AtURI(uri) }
    public var rkey: String? { atURI?.rkey }
    public var strongRef: StrongRef { StrongRef(uri: uri, cid: cid) }

    /// Read one entry off `/api/bluesky/feed-simple`. The id there is a number
    /// or a string depending on the row; both are accepted.
    public init?(json: JSONValue) {
        guard let uri = json["uri"]?.nonEmptyString, AtURI(uri) != nil,
              let did = json["authorDid"]?.nonEmptyString
        else { return nil }
        let id: String
        if let number = json["id"]?.doubleValue {
            id = String(Int(number))
        } else if let string = json["id"]?.nonEmptyString {
            id = string
        } else {
            id = uri
        }
        self.init(
            id: id,
            uri: uri,
            cid: json["cid"]?.stringValue ?? "",
            authorDid: did,
            authorHandle: json["authorHandle"]?.nonEmptyString,
            text: json["text"]?.stringValue ?? "",
            emoji: json["emoji"]?.stringValue ?? FlushEmoji.default,
            createdAt: json["createdAt"]?.stringValue ?? "",
            sortAt: json["sortAt"]?.nonEmptyString
        )
    }
}

/// The body of an `im.flushing.right.now` record.
public struct FlushRecord: Hashable, Sendable {
    public var text: String
    public var emoji: String
    public var createdAt: String

    public init(text: String, emoji: String, createdAt: String) {
        self.text = text
        self.emoji = emoji
        self.createdAt = createdAt
    }

    public var json: JSONValue {
        [
            "$type": .string(NSID.flush),
            "text": .string(text),
            "emoji": .string(emoji),
            "createdAt": .string(createdAt),
        ]
    }

    /// Read a record body from somebody's repo, checking each field.
    public init?(json: JSONValue?) {
        guard let json, json.objectValue != nil else { return nil }
        text = json["text"]?.stringValue ?? ""
        emoji = json["emoji"]?.stringValue ?? ""
        createdAt = json["createdAt"]?.stringValue ?? ""
    }
}
