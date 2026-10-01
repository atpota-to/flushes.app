import Foundation

/// Donor verifications, mirrored from `src/lib/donors.ts`.
///
/// An `im.flushing.donor` record is a statement by the account that runs the
/// site that a named account gave to the fundraiser. Flushes never learns who
/// donated; a record exists because a person said they gave and asked to be
/// credited.
public enum Donors {
    static let didPattern = try! NSRegularExpression(pattern: "^did:[a-z]+:[A-Za-z0-9._:%-]{1,2048}$")
    static let handlePattern = try! NSRegularExpression(
        pattern: "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$",
        options: [.caseInsensitive]
    )

    public static func isDid(_ value: String?) -> Bool {
        guard let value else { return false }
        return FlushText.matches(didPattern, value)
    }

    public static func isHandle(_ value: String?) -> Bool {
        guard let value, value.utf16.count <= 253 else { return false }
        return FlushText.matches(handlePattern, value)
    }

    public static let pageLimit = 100
    public static let maxPages = 10
    public static let emoji = "💜"
    public static let stickerLabel = "donor"
    public static let badgeLabel = "Fundraiser donor"
    public static let badgeTitle = "Flushes has recorded that this account gave to the fundraiser."
    public static let stripLimit = 4
    public static let thanksLead = "Thank you to our donors"
    public static let wallHeading = "Donors"
    public static let wallLead = "Thank you to everyone who has contributed to our fundraiser for The Trevor Project. Whether you gave publicly or anonymously, we appreciate your support!"

    public static func moreLabel(_ remaining: Int) -> String { "+\(NumberFormat.grouped(remaining)) more" }

    /// Fisher-Yates, once per load, so a capped strip does not always leave the
    /// same people off.
    public static func shuffled<T>(_ items: [T], using random: () -> Double = { Double.random(in: 0..<1) }) -> [T] {
        var out = items
        var i = out.count - 1
        while i > 0 {
            let j = Int((random() * Double(i + 1)).rounded(.down))
            out.swapAt(i, min(j, i))
            i -= 1
        }
        return out
    }
}

public struct DonorRecord: Hashable, Sendable {
    public var subject: String
    public var handle: String?
    public var createdAt: String

    public init(subject: String, handle: String?, createdAt: String) {
        self.subject = subject
        self.handle = handle
        self.createdAt = createdAt
    }

    public init?(parsing value: JSONValue?) {
        guard let value, let subject = value["subject"]?.stringValue, Donors.isDid(subject),
              let createdAt = value["createdAt"]?.stringValue, ISODate.parse(createdAt) != nil
        else { return nil }
        let handle = value["handle"]?.stringValue
        self.init(subject: subject, handle: Donors.isHandle(handle) ? handle : nil, createdAt: createdAt)
    }

    /// Newest first; DID ascending on a tie.
    public static func newestFirst(_ a: DonorRecord, _ b: DonorRecord) -> Bool {
        let at = ISODate.parseMillis(a.createdAt) ?? 0
        let bt = ISODate.parseMillis(b.createdAt) ?? 0
        if at != bt { return at > bt }
        return a.subject < b.subject
    }
}

/// A donor record with the URI it lives at, as /admin lists them.
public struct DonorVerification: Hashable, Sendable, Identifiable {
    public var record: DonorRecord
    public var uri: String
    public var id: String { uri }

    public init(record: DonorRecord, uri: String) {
        self.record = record
        self.uri = uri
    }
}

/// A donor as `/api/donors` names them.
public struct Donor: Hashable, Sendable, Identifiable {
    public var did: String
    public var handle: String?
    public var displayName: String?
    public var avatar: URL?
    public var id: String { did }

    public init(did: String, handle: String? = nil, displayName: String? = nil, avatar: URL? = nil) {
        self.did = did
        self.handle = handle
        self.displayName = displayName
        self.avatar = avatar
    }

    public var name: String {
        if let displayName, !displayName.isEmpty { return displayName }
        if let handle { return "@\(handle)" }
        let units = Array(did.utf16)
        if did.hasPrefix("did:plc:") {
            return String(decoding: units[8..<min(16, units.count)], as: UTF16.self) + "…"
        }
        return String(decoding: units[0..<min(8, units.count)], as: UTF16.self) + "…"
    }
}

/// The `/api/donors` body: the set behind the badge, and the named list.
public struct DonorDirectory: Hashable, Sendable {
    public var dids: Set<String>
    public var donors: [Donor]
    public var available: Bool

    public static let empty = DonorDirectory(dids: [], donors: [], available: false)

    public init(dids: Set<String>, donors: [Donor], available: Bool) {
        self.dids = dids
        self.donors = donors
        self.available = available
    }

    public init(parsing value: JSONValue?) {
        var dids = Set<String>()
        for entry in value?["dids"]?.arrayValue ?? [] {
            if let did = entry.stringValue, Donors.isDid(did) { dids.insert(did) }
        }
        var donors: [Donor] = []
        for entry in value?["donors"]?.arrayValue ?? [] {
            guard let did = entry["did"]?.stringValue, Donors.isDid(did) else { continue }
            let handle = entry["handle"]?.stringValue
            let avatar = entry["avatar"]?.stringValue.flatMap { $0.hasPrefix("https://") ? URL(string: $0) : nil }
            donors.append(
                Donor(
                    did: did,
                    handle: Donors.isHandle(handle) ? handle : nil,
                    displayName: entry["displayName"]?.nonEmptyString,
                    avatar: avatar
                )
            )
        }
        self.init(dids: dids, donors: donors, available: value?["available"]?.boolValue ?? false)
    }
}
