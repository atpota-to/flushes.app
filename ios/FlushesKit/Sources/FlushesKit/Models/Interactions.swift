import Foundation

/// Counts for one flush, as `/api/flush/interactions` serves them.
public struct InteractionCounts: Hashable, Sendable {
    public var reactions: Int
    public var reactors: Int
    public var replies: Int
    public var byEmoji: [EmojiCount]

    public init(reactions: Int = 0, reactors: Int = 0, replies: Int = 0, byEmoji: [EmojiCount] = []) {
        self.reactions = reactions
        self.reactors = reactors
        self.replies = replies
        self.byEmoji = byEmoji
    }

    public static let zero = InteractionCounts()

    public init(json: JSONValue) {
        reactions = FlushInteractions.safeCount(json["reactions"])
        reactors = FlushInteractions.safeCount(json["reactors"])
        replies = FlushInteractions.safeCount(json["replies"])
        byEmoji = (json["byEmoji"]?.arrayValue ?? []).compactMap(EmojiCount.init(json:))
            .filter { ReactionEmoji.isRenderable($0.emoji) }
    }
}

public struct EmojiCount: Hashable, Sendable, Identifiable {
    public var emoji: String
    public var count: Int
    public var id: String { emoji }

    public init(emoji: String, count: Int) {
        self.emoji = emoji
        self.count = count
    }

    public init?(json: JSONValue) {
        guard let emoji = json["emoji"]?.nonEmptyString else { return nil }
        self.emoji = emoji
        self.count = FlushInteractions.safeCount(json["count"])
    }
}

/// A reaction as the API serves it. `createdAt` is when the record entered
/// the network, not the date it claims.
public struct HydratedReaction: Hashable, Sendable, Identifiable {
    public var uri: String
    public var authorDid: String
    public var authorHandle: String?
    public var emoji: String
    public var subjectUri: String
    public var createdAt: String
    public var id: String { uri }

    public init(uri: String, authorDid: String, authorHandle: String?, emoji: String, subjectUri: String, createdAt: String) {
        self.uri = uri
        self.authorDid = authorDid
        self.authorHandle = authorHandle
        self.emoji = emoji
        self.subjectUri = subjectUri
        self.createdAt = createdAt
    }

    public init?(json: JSONValue) {
        guard let uri = json["uri"]?.nonEmptyString,
              let did = json["authorDid"]?.nonEmptyString,
              let emoji = json["emoji"]?.nonEmptyString, ReactionEmoji.isRenderable(emoji),
              let subject = json["subjectUri"]?.nonEmptyString
        else { return nil }
        self.init(
            uri: uri,
            authorDid: did,
            authorHandle: json["authorHandle"]?.nonEmptyString,
            emoji: emoji,
            subjectUri: subject,
            createdAt: json["createdAt"]?.stringValue ?? ""
        )
    }
}

/// A reply as the API serves it: already in thread order, with a depth.
public struct HydratedReply: Hashable, Sendable, Identifiable, Threadable {
    public var uri: String
    public var cid: String
    public var authorDid: String
    public var authorHandle: String?
    public var text: String
    public var emoji: String?
    public var rootUri: String
    public var parentUri: String
    public var createdAt: String
    public var depth: Int
    public var id: String { uri }

    public init(
        uri: String,
        cid: String,
        authorDid: String,
        authorHandle: String?,
        text: String,
        emoji: String?,
        rootUri: String,
        parentUri: String,
        createdAt: String,
        depth: Int
    ) {
        self.uri = uri
        self.cid = cid
        self.authorDid = authorDid
        self.authorHandle = authorHandle
        self.text = text
        self.emoji = emoji
        self.rootUri = rootUri
        self.parentUri = parentUri
        self.createdAt = createdAt
        self.depth = depth
    }

    public init?(json: JSONValue) {
        guard let uri = json["uri"]?.nonEmptyString,
              let did = json["authorDid"]?.nonEmptyString,
              let root = json["rootUri"]?.nonEmptyString,
              let parent = json["parentUri"]?.nonEmptyString
        else { return nil }
        let emoji = json["emoji"]?.nonEmptyString
        self.init(
            uri: uri,
            cid: json["cid"]?.stringValue ?? "",
            authorDid: did,
            authorHandle: json["authorHandle"]?.nonEmptyString,
            text: json["text"]?.stringValue ?? "",
            emoji: emoji.flatMap { FlushEmoji.isAllowed($0) || ReactionEmoji.isRenderable($0) ? $0 : nil },
            rootUri: root,
            parentUri: parent,
            createdAt: json["createdAt"]?.stringValue ?? "",
            depth: FlushInteractions.depth(json["depth"])
        )
    }

    public var strongRef: StrongRef { StrongRef(uri: uri, cid: cid) }
}
