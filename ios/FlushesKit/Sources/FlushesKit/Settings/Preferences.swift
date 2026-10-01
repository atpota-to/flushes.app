import Foundation

/// The two palettes the app can be drawn in. Light is the default, as on the
/// website.
public enum Theme: String, Codable, Sendable, CaseIterable {
    case light, dark
}

/// What a person has decided about how the app behaves, mirrored from
/// `src/lib/preferences.ts`.
///
/// The palette settings store what to *hide* rather than what to show, so an
/// emoji added to the palette later arrives switched on. Every field is
/// optional in the lexicon; an absent field means "no opinion", which is the
/// default, not `false`.
public struct Preferences: Hashable, Sendable {
    public var hiddenFlushEmojis: [String]
    public var hiddenReactionEmojis: [String]
    public var randomizeFlushEmoji: Bool
    public var randomizeReactionEmoji: Bool
    public var swipeLeftEmoji: String
    public var swipeRightEmoji: String
    public var theme: Theme
    public var sound: Bool
    /// ISO datetime of the last change, or "" for settings nobody touched. The
    /// empty string loses every conflict against a real record, on purpose.
    public var updatedAt: String

    public static let rkey = "self"
    public static let defaultSwipeLeft = "🧻"
    public static let defaultSwipeRight = "🪠"

    /// Today's behaviour written down: changing nothing changes nothing.
    public static let `default` = Preferences(
        hiddenFlushEmojis: [],
        hiddenReactionEmojis: [],
        randomizeFlushEmoji: true,
        randomizeReactionEmoji: false,
        swipeLeftEmoji: defaultSwipeLeft,
        swipeRightEmoji: defaultSwipeRight,
        theme: .light,
        // Off until somebody turns it on, as on the website.
        sound: false,
        updatedAt: ""
    )

    public init(
        hiddenFlushEmojis: [String],
        hiddenReactionEmojis: [String],
        randomizeFlushEmoji: Bool,
        randomizeReactionEmoji: Bool,
        swipeLeftEmoji: String,
        swipeRightEmoji: String,
        theme: Theme,
        sound: Bool,
        updatedAt: String
    ) {
        self.hiddenFlushEmojis = hiddenFlushEmojis
        self.hiddenReactionEmojis = hiddenReactionEmojis
        self.randomizeFlushEmoji = randomizeFlushEmoji
        self.randomizeReactionEmoji = randomizeReactionEmoji
        self.swipeLeftEmoji = swipeLeftEmoji
        self.swipeRightEmoji = swipeRightEmoji
        self.theme = theme
        self.sound = sound
        self.updatedAt = updatedAt
    }

    /// Narrow anything into a usable set of preferences, field by field. A bad
    /// field falls back to its default rather than condemning the record.
    public init(parsing value: JSONValue?) {
        guard let value, value.objectValue != nil else {
            self = .default
            return
        }
        hiddenFlushEmojis = Self.readHidden(value["hiddenFlushEmojis"], allowed: FlushEmoji.all)
        hiddenReactionEmojis = Self.readHidden(value["hiddenReactionEmojis"], allowed: ReactionEmoji.offered)
        randomizeFlushEmoji = value["randomizeFlushEmoji"]?.boolValue ?? Self.default.randomizeFlushEmoji
        randomizeReactionEmoji = value["randomizeReactionEmoji"]?.boolValue ?? Self.default.randomizeReactionEmoji
        // Narrowed against the *offered* set: a swipe posts a new reaction, so
        // a retired glyph here would keep minting more of it.
        swipeLeftEmoji = Self.readReaction(value["swipeLeftEmoji"], fallback: Self.defaultSwipeLeft)
        swipeRightEmoji = Self.readReaction(value["swipeRightEmoji"], fallback: Self.defaultSwipeRight)
        theme = value["theme"]?.stringValue.flatMap(Theme.init(rawValue:)) ?? .light
        sound = value["sound"]?.boolValue ?? Self.default.sound
        updatedAt = Self.readUpdatedAt(value["updatedAt"])
    }

    static func readHidden(_ value: JSONValue?, allowed: [String]) -> [String] {
        guard let items = value?.arrayValue else { return [] }
        var seen: [String] = []
        for item in items {
            guard let glyph = item.stringValue,
                  let canonical = allowed.first(where: { FlushEmoji.scalarKey($0) == FlushEmoji.scalarKey(glyph) }),
                  !seen.contains(where: { FlushEmoji.scalarKey($0) == FlushEmoji.scalarKey(canonical) })
            else { continue }
            seen.append(canonical)
        }
        return seen
    }

    static func readReaction(_ value: JSONValue?, fallback: String) -> String {
        guard let glyph = value?.stringValue, ReactionEmoji.isOffered(glyph) else { return fallback }
        return glyph
    }

    static func readUpdatedAt(_ value: JSONValue?) -> String {
        guard let string = value?.stringValue, !string.isEmpty, ISODate.parse(string) != nil else { return "" }
        return string
    }

    /// The record body to write, `$type` aside. Every field, every time, so
    /// "switched off" and "no opinion" are never the same bytes.
    public func recordBody(updatedAt: String) -> [String: JSONValue] {
        [
            "hiddenFlushEmojis": .array(hiddenFlushEmojis.map(JSONValue.string)),
            "hiddenReactionEmojis": .array(hiddenReactionEmojis.map(JSONValue.string)),
            "randomizeFlushEmoji": .bool(randomizeFlushEmoji),
            "randomizeReactionEmoji": .bool(randomizeReactionEmoji),
            "swipeLeftEmoji": .string(swipeLeftEmoji),
            "swipeRightEmoji": .string(swipeRightEmoji),
            "theme": .string(theme.rawValue),
            "sound": .bool(sound),
            "updatedAt": .string(updatedAt),
        ]
    }

    /// The composer's palette. Never empty: a record that hides everything
    /// falls back to the whole palette rather than locking the composer.
    public var visibleFlushEmojis: [String] {
        guard !hiddenFlushEmojis.isEmpty else { return FlushEmoji.all }
        let hidden = Set(hiddenFlushEmojis.map(FlushEmoji.scalarKey))
        let visible = FlushEmoji.all.filter { !hidden.contains(FlushEmoji.scalarKey($0)) }
        return visible.isEmpty ? FlushEmoji.all : visible
    }

    /// The reaction picker's palette. Never empty, same reason.
    public var visibleReactionEmojis: [String] {
        guard !hiddenReactionEmojis.isEmpty else { return ReactionEmoji.offered }
        let hidden = Set(hiddenReactionEmojis.map(FlushEmoji.scalarKey))
        let visible = ReactionEmoji.offered.filter { !hidden.contains(FlushEmoji.scalarKey($0)) }
        return visible.isEmpty ? ReactionEmoji.offered : visible
    }

    /// Last write wins, on `updatedAt`. Ties go to `local`.
    public static func newer(local: Preferences, remote: Preferences) -> Preferences {
        remote.updatedAt > local.updatedAt ? remote : local
    }

    /// Equal in everything worth writing a record for (`updatedAt` excluded,
    /// order of the hidden lists ignored).
    public func sameSettings(as other: Preferences) -> Bool {
        randomizeFlushEmoji == other.randomizeFlushEmoji
            && randomizeReactionEmoji == other.randomizeReactionEmoji
            && swipeLeftEmoji == other.swipeLeftEmoji
            && swipeRightEmoji == other.swipeRightEmoji
            && theme == other.theme
            && sound == other.sound
            && Set(hiddenFlushEmojis) == Set(other.hiddenFlushEmojis)
            && hiddenFlushEmojis.count == other.hiddenFlushEmojis.count
            && Set(hiddenReactionEmojis) == Set(other.hiddenReactionEmojis)
            && hiddenReactionEmojis.count == other.hiddenReactionEmojis.count
    }

    /// For local storage.
    public func encoded() -> Data {
        (try? JSONValue.object(recordBody(updatedAt: updatedAt)).encoded()) ?? Data()
    }

    public static func decode(_ data: Data?) -> Preferences {
        guard let data, let json = JSONValue.parse(data) else { return .default }
        return Preferences(parsing: json)
    }
}

/// Which accounts have signed in on this device, so signing back in is a tap.
/// Mirrored from `src/lib/recent-accounts.ts`. Not a credential: a DID and a
/// handle, and tapping one starts an ordinary sign-in.
public struct RecentAccount: Hashable, Sendable, Identifiable, Codable {
    public var did: String
    public var handle: String
    /// ISO datetime, or "" for an entry nobody can date.
    public var lastUsedAt: String
    public var id: String { did }

    public init(did: String, handle: String, lastUsedAt: String) {
        self.did = did
        self.handle = handle
        self.lastUsedAt = lastUsedAt
    }
}

public enum RecentAccounts {
    public static let max = 5
    static let maxDidLength = 256
    static let maxHandleLength = 253

    private static let handlePattern = try! NSRegularExpression(
        pattern: "^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$"
    )

    static func readDid(_ value: String?) -> String? {
        guard let value, value.hasPrefix("did:"), value.utf16.count <= maxDidLength else { return nil }
        return value
    }

    static func readHandle(_ value: String?) -> String? {
        guard let value else { return nil }
        let handle = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !handle.isEmpty, handle.utf16.count <= maxHandleLength, handle.contains(".") else { return nil }
        guard FlushText.matches(handlePattern, handle) else { return nil }
        return handle
    }

    static func readTimestamp(_ value: String?) -> String {
        guard let value, !value.isEmpty, ISODate.parse(value) != nil else { return "" }
        return value
    }

    static func byMostRecent(_ accounts: [RecentAccount]) -> [RecentAccount] {
        accounts.enumerated().sorted { a, b in
            if a.element.lastUsedAt == b.element.lastUsedAt { return a.offset < b.offset }
            return a.element.lastUsedAt > b.element.lastUsedAt
        }.map(\.element)
    }

    /// Narrow anything into a usable list. Duplicate DIDs collapse to the first.
    public static func parse(_ value: JSONValue?) -> [RecentAccount] {
        guard let items = value?.arrayValue else { return [] }
        var seen = Set<String>()
        var accounts: [RecentAccount] = []
        for item in items {
            guard let did = readDid(item["did"]?.stringValue),
                  let handle = readHandle(item["handle"]?.stringValue),
                  !seen.contains(did)
            else { continue }
            seen.insert(did)
            accounts.append(RecentAccount(did: did, handle: handle, lastUsedAt: readTimestamp(item["lastUsedAt"]?.stringValue)))
        }
        return Array(byMostRecent(accounts).prefix(max))
    }

    /// Put an account at the front, or move it there. Keyed on the DID.
    public static func add(_ accounts: [RecentAccount], did: String, handle: String, now: String) -> [RecentAccount] {
        guard let did = readDid(did), let handle = readHandle(handle) else { return accounts }
        let rest = accounts.filter { $0.did != did }
        return Array(([RecentAccount(did: did, handle: handle, lastUsedAt: readTimestamp(now))] + rest).prefix(max))
    }

    public static func remove(_ accounts: [RecentAccount], did: String) -> [RecentAccount] {
        accounts.filter { $0.did != did }
    }

    /// Take fresher handles without reordering anything.
    public static func updateHandles(_ accounts: [RecentAccount], fresh: [String: String]) -> [RecentAccount] {
        accounts.map { entry in
            guard let handle = readHandle(fresh[entry.did]), handle != entry.handle else { return entry }
            var updated = entry
            updated.handle = handle
            return updated
        }
    }

    public static func encode(_ accounts: [RecentAccount]) -> Data {
        (try? JSONEncoder().encode(accounts)) ?? Data()
    }

    public static func decode(_ data: Data?) -> [RecentAccount] {
        guard let data, let json = JSONValue.parse(data) else { return [] }
        return parse(json)
    }
}

/// The servers offered on the create-account flow, from `src/lib/pds-hosts.ts`.
/// Flushes cannot create an account; it hands the chosen server's URL to
/// sign-in, and the server runs its own registration.
public struct PDSHost: Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let host: String
    public let domain: String
    public let region: String
    /// An SF Symbol standing in for the website's lucide icon.
    public let symbol: String
    public let recommended: Bool

    public static let all: [PDSHost] = [
        PDSHost(id: "bluesky", name: "Bluesky", host: "https://bsky.social", domain: "bsky.social", region: "United States", symbol: "cloud", recommended: true),
        PDSHost(id: "blacksky", name: "Blacksky", host: "https://blacksky.app", domain: "blacksky.app", region: "United States", symbol: "person.3", recommended: false),
        PDSHost(id: "eurosky", name: "Eurosky", host: "https://eurosky.social", domain: "eurosky.social", region: "Germany", symbol: "globe.europe.africa", recommended: false),
        PDSHost(id: "selfhosted", name: "self-hosted.social", host: "https://selfhosted.social", domain: "selfhosted.social", region: "United States", symbol: "server.rack", recommended: false),
        PDSHost(id: "npmx", name: "npmx", host: "https://npmx.social", domain: "npmx.social", region: "Germany", symbol: "shippingbox", recommended: false),
    ]
}
