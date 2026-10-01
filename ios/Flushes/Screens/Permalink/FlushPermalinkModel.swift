import FlushesKit
import Foundation
import Observation

/// One flush, as its page shows it.
struct PermalinkFlush: Equatable {
    /// What the engagement panel and the editor work from. Its text is the
    /// record's, after the content filter.
    var entry: FlushEntry
    /// The handle when one verified, else the DID: what the page prints,
    /// links to and copies.
    var identity: String
    /// The record's timestamp, or nil when it is not one this app could have
    /// written.
    var createdAt: String?

    /// `@handle`, or the DID with no `@`, cut to 40 code points.
    var authorLabel: String { PermalinkLookup.identityLabel(identity) }
    /// The whole of what it says, untruncated: this is the page you open to
    /// read all of it.
    var bodyText: String { FlushText.body(entry.text, handle: identity) }
}

enum PermalinkPhase {
    case loading
    case loaded(PermalinkFlush)
    /// No such address, no such account, no such record, or a record the
    /// content filter hides: the website answers all of these with its 404.
    case notFound
    /// The lookup itself failed (offline, a server error).
    case failed
}

/// The state behind `FlushPermalinkScreen`.
@MainActor
@Observable
final class FlushPermalinkModel {
    private(set) var phase: PermalinkPhase = .loading
    @ObservationIgnored private var loadedKey: String?

    var flush: PermalinkFlush? {
        if case .loaded(let flush) = phase { return flush }
        return nil
    }

    /// Look the flush up, once per address unless `force` is set. A forced
    /// reload that fails keeps what is already on screen.
    func load(handle: String, rkey: String, identity: IdentityResolver, repo: PublicRepoClient, force: Bool = false) async {
        let key = "\(handle)\n\(rkey)"
        guard force || loadedKey != key else { return }
        loadedKey = key
        if flush == nil { phase = .loading }
        let result = await PermalinkLookup.fetch(handle: handle, rkey: rkey, identity: identity, repo: repo)
        if Task.isCancelled {
            // Left before it finished; the next appearance asks again.
            if flush == nil { loadedKey = nil }
            return
        }
        if case .failed = result, flush != nil { return }
        phase = result
    }

    /// An edit saved from this page.
    func applyEdit(text: String, emoji: String) {
        guard case .loaded(var flush) = phase else { return }
        flush.entry.text = text
        flush.entry.emoji = emoji
        phase = .loaded(flush)
    }
}

/// The lookup behind a flush's page, done the way `getFlushForOg` in
/// `src/lib/og-data.ts` does it for `src/app/flush/[handle]/[rkey]/page.tsx`:
/// check the address, resolve the author, read the record from their own
/// server, and treat a flush the content filter hides as one that is not
/// there.
///
/// The website asks its index first and the author's server second, because
/// the index can repair an implausible timestamp. The app has no read of that
/// index for a single flush, so it goes to the author's server, which holds
/// the record itself.
enum PermalinkLookup {
    static func fetch(handle: String, rkey: String, identity: IdentityResolver, repo: PublicRepoClient) async -> PermalinkPhase {
        guard let identifier = normaliseIdentifier(handle), matches(rkey, rkeyPattern) else { return .notFound }
        do {
            let resolved = try await identity.resolve(identifier)
            // A handle is printed once it has resolved to this DID; a DID is
            // printed with its handle only when that verifies both ways.
            let shown = identifier.hasPrefix("did:") ? (resolved.handle ?? resolved.did) : identifier
            guard let endpoint = IdentityResolver.pdsEndpoint(fromDocument: resolved.document),
                  IdentityResolver.isSafeHTTPSURL(endpoint),
                  let pds = URL(string: endpoint)
            else { return .notFound }

            let record = try await repo.getRecord(pds: pds, repo: resolved.did, collection: NSID.flush, rkey: rkey)
            // A record whose text is not a string is not a flush this page can
            // show. Empty text is legal, and reads as "is flushing".
            guard let parsed = FlushRecord(json: record.value), record.value["text"]?.stringValue != nil else { return .notFound }
            // Hidden-tier content makes the whole flush a 404; profanity comes
            // back asterisked.
            guard let text = ContentFilter.moderate(parsed.text) else { return .notFound }

            let uri = AtURI(repo: resolved.did, collection: NSID.flush, rkey: rkey).description
            let entry = FlushEntry(
                id: uri,
                uri: uri,
                cid: record.cid,
                authorDid: resolved.did,
                authorHandle: shown.hasPrefix("did:") ? nil : shown,
                text: text,
                emoji: FlushEmoji.narrow(parsed.emoji),
                // As stored, so an edit keeps the original timestamp.
                createdAt: parsed.createdAt
            )
            return .loaded(PermalinkFlush(entry: entry, identity: shown, createdAt: usableTimestamp(parsed.createdAt)))
        } catch {
            return isNotFound(error) ? .notFound : .failed
        }
    }

    /// Resolution failures, and a server that answers but has no such record
    /// (`RecordNotFound` is a 400), are a missing flush. The 200 is
    /// `getRecord` reporting an answer with no record in it.
    static func isNotFound(_ error: Error) -> Bool {
        if error is IdentityResolver.ResolutionError { return true }
        if let http = error as? HTTPError { return [200, 400, 404, 410].contains(http.status) }
        return false
    }

    /// Record keys are `[A-Za-z0-9._~:-]`; anything else cannot address one.
    static let rkeyPattern = "^[A-Za-z0-9._~:-]{1,512}$"

    /// A DID as given (DIDs are case-sensitive), a handle lowercased, or nil
    /// for anything that is neither. A leading `@` is habit and is dropped.
    static func normaliseIdentifier(_ raw: String) -> String? {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasPrefix("@") { trimmed.removeFirst() }
        guard !trimmed.isEmpty, trimmed.utf16.count <= 253 else { return nil }
        if trimmed.hasPrefix("did:") {
            return matches(trimmed, "^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$") ? trimmed : nil
        }
        let handle = trimmed.lowercased()
        return matches(handle, "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$") ? handle : nil
    }

    static func matches(_ value: String, _ pattern: String) -> Bool {
        value.range(of: pattern, options: .regularExpression) != nil
    }

    /// The floor for a believable flush timestamp, 1 January 2020 UTC.
    /// `createdAt` is whatever the author's client wrote, and one live record
    /// claims the year 1.
    static let earliestPlausible = Date(timeIntervalSince1970: 1_577_836_800)

    /// The timestamp if it parses and falls between the floor and a day from
    /// now (a day of slack for a clock that runs fast), else nil.
    static func usableTimestamp(_ value: String) -> String? {
        guard let date = ISODate.parse(value) else { return nil }
        let ceiling = Date().addingTimeInterval(24 * 60 * 60)
        guard date >= earliestPlausible, date <= ceiling else { return nil }
        return value
    }

    /// `ogIdentityLabel`: handles get their `@`, a DID does not, and both are
    /// cut so a 253-character handle cannot run away with the line.
    static func identityLabel(_ identity: String, limit: Int = 40) -> String {
        var bare = identity.trimmingCharacters(in: .whitespacesAndNewlines)
        while bare.hasPrefix("@") { bare.removeFirst() }
        let label = bare.hasPrefix("did:") ? bare : "@\(bare)"
        return truncate(label, limit: limit)
    }

    /// `truncateOgText`: collapse whitespace, cut to `limit` code points, and
    /// trim trailing dots, hyphens, underscores and spaces before the
    /// ellipsis, so a handle cut on a dot does not end in four of them.
    static func truncate(_ value: String, limit: Int) -> String {
        let collapsed = value.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        let points = Array(collapsed.unicodeScalars)
        guard points.count > limit else { return collapsed }
        var view = String.UnicodeScalarView()
        view.append(contentsOf: points.prefix(max(limit - 1, 1)))
        while let last = view.last, last.properties.isWhitespace || last == "." || last == "-" || last == "_" {
            view.removeLast()
        }
        if view.isEmpty, let first = points.first { view.append(first) }
        return String(view) + "…"
    }
}
