import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Handles, DIDs and the servers behind them, mirrored from the resolution half
/// of `src/lib/pds.ts`.
///
/// The website does this on its server because browsers cannot read every DID
/// document (CORS, and plc.directory does not serve did:web). An app has no
/// such limit, so it resolves directly, with the same rules: the PDS comes from
/// the `#atproto_pds` service entry, the handle a DID document claims is only
/// believed once it resolves back to the same DID, and no address that is not
/// a public https host is ever contacted.
public struct IdentityResolver: Sendable {
    public static let plcDirectory = "https://plc.directory"
    public static let appView = "https://public.api.bsky.app"

    let http: HTTPClient

    public init(http: HTTPClient = HTTPClient()) {
        self.http = http
    }

    public enum ResolutionError: Error, LocalizedError, Equatable {
        case notFound(String)
        case noPDS(String)
        case unsupported(String)

        public var errorDescription: String? {
            switch self {
            case .notFound(let input): return "\(input) does not resolve to an account."
            case .noPDS(let did): return "No personal data server found for \(did)."
            case .unsupported(let did): return "\(did) is not a DID method Flushes can read."
            }
        }
    }

    // MARK: Address safety

    static let nonPublicSuffixes = ["localhost", "local", "internal", "svc", "arpa", "onion", "alt", "test", "invalid", "example"]

    static func isSafePublicHostname(_ hostname: String) -> Bool {
        var host = hostname.lowercased()
        while host.hasSuffix(".") { host.removeLast() }
        guard !host.isEmpty, host.contains(".") else { return false }
        for suffix in nonPublicSuffixes where host == suffix || host.hasSuffix(".\(suffix)") {
            return false
        }
        let ipv4 = host.split(separator: ".").allSatisfy { !$0.isEmpty && $0.allSatisfy(\.isNumber) }
        if ipv4 { return false }
        if host.hasPrefix("[") || host.contains(":") { return false }
        return true
    }

    public static func isSafeHTTPSURL(_ string: String) -> Bool {
        guard let url = URL(string: string), url.scheme?.lowercased() == "https", let host = url.host else { return false }
        if url.user != nil || url.password != nil { return false }
        return isSafePublicHostname(host)
    }

    // MARK: Handles

    /// Normalise what somebody typed into a handle: trim, drop a leading `@`,
    /// lowercase.
    public static func normaliseHandle(_ input: String) -> String {
        var trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("@") { trimmed.removeFirst() }
        return trimmed.lowercased()
    }

    /// Handle to DID, through the public AppView, with the handle's own
    /// `/.well-known/atproto-did` as a fallback.
    public func resolveHandle(_ handle: String) async throws -> String {
        let normalised = Self.normaliseHandle(handle)
        do {
            let json = try await http.getJSON(Query.url("\(Self.appView)/xrpc/com.atproto.identity.resolveHandle", [("handle", normalised)]))
            if let did = json["did"]?.stringValue, did.hasPrefix("did:") { return did }
        } catch let error as HTTPError where error.status == 400 || error.status == 404 {
            // Fall through to the well-known file; the AppView answers 400 for
            // a handle it cannot resolve.
        }
        guard Self.isSafePublicHostname(normalised), let url = URL(string: "https://\(normalised)/.well-known/atproto-did") else {
            throw ResolutionError.notFound("@\(normalised)")
        }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.setValue(http.userAgent, forHTTPHeaderField: "User-Agent")
        if let (data, response) = try? await http.transport.send(request), (200..<300).contains(response.statusCode) {
            let did = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            if did.hasPrefix("did:"), did.count <= 256 { return did }
        }
        throw ResolutionError.notFound("@\(normalised)")
    }

    // MARK: DID documents

    func didDocumentURL(_ did: String) throws -> URL {
        if did.hasPrefix("did:plc:") {
            return URL(string: "\(Self.plcDirectory)/\(encodeURIComponent(did))")!
        }
        if did.hasPrefix("did:web:") {
            let rest = String(did.dropFirst("did:web:".count))
            guard !rest.isEmpty, !rest.contains(":"),
                  let host = rest.removingPercentEncoding,
                  host.range(of: "^[A-Za-z0-9.-]+$", options: .regularExpression) != nil
            else { throw ResolutionError.unsupported(did) }
            let url = "https://\(host)/.well-known/did.json"
            guard Self.isSafeHTTPSURL(url) else { throw ResolutionError.unsupported(did) }
            return URL(string: url)!
        }
        throw ResolutionError.unsupported(did)
    }

    public func didDocument(_ did: String) async throws -> JSONValue {
        do {
            return try await http.getJSON(try didDocumentURL(did), timeout: 10)
        } catch let error as HTTPError where error.status == 404 || error.status == 410 {
            throw ResolutionError.notFound(did)
        }
    }

    public static func pdsEndpoint(fromDocument doc: JSONValue) -> String? {
        for entry in doc["service"]?.arrayValue ?? [] {
            guard let id = entry["id"]?.stringValue, id.hasSuffix("#atproto_pds"),
                  entry["type"]?.stringValue == "AtprotoPersonalDataServer",
                  let endpoint = entry["serviceEndpoint"]?.stringValue
            else { continue }
            return endpoint
        }
        return nil
    }

    public static func claimedHandle(fromDocument doc: JSONValue) -> String? {
        for aka in doc["alsoKnownAs"]?.arrayValue ?? [] {
            guard let value = aka.stringValue, value.hasPrefix("at://") else { continue }
            let handle = String(value.dropFirst(5)).trimmingCharacters(in: .whitespaces)
            if !handle.isEmpty { return handle }
        }
        return nil
    }

    /// The https origin of a DID's PDS.
    public func pdsEndpoint(for did: String) async throws -> URL {
        let doc = try await didDocument(did)
        guard let endpoint = Self.pdsEndpoint(fromDocument: doc), Self.isSafeHTTPSURL(endpoint), let url = URL(string: endpoint) else {
            throw ResolutionError.noPDS(did)
        }
        return url
    }

    /// DID to handle, believed only if the handle resolves back to the DID.
    public func verifiedHandle(for did: String) async -> String? {
        guard let doc = try? await didDocument(did), let handle = Self.claimedHandle(fromDocument: doc) else { return nil }
        guard let resolved = try? await resolveHandle(handle), resolved == did else { return nil }
        return handle
    }

    /// Resolve a handle or a DID to both.
    public func resolve(_ input: String) async throws -> (did: String, handle: String?, document: JSONValue) {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        let did = trimmed.hasPrefix("did:") ? trimmed : try await resolveHandle(trimmed)
        let doc = try await didDocument(did)
        var handle: String? = nil
        if let claimed = Self.claimedHandle(fromDocument: doc) {
            if !trimmed.hasPrefix("did:"), Self.normaliseHandle(trimmed) == claimed.lowercased() {
                handle = claimed
            } else if let back = try? await resolveHandle(claimed), back == did {
                handle = claimed
            }
        }
        return (did, handle, doc)
    }
}

/// A Bluesky profile, cut to what this app shows.
public struct ActorProfile: Hashable, Sendable, Identifiable {
    public var did: String
    public var handle: String?
    public var displayName: String?
    public var description: String?
    public var pronouns: String?
    public var avatar: URL?
    public var id: String { did }

    public init(did: String, handle: String? = nil, displayName: String? = nil, description: String? = nil, pronouns: String? = nil, avatar: URL? = nil) {
        self.did = did
        self.handle = handle
        self.displayName = displayName
        self.description = description
        self.pronouns = pronouns
        self.avatar = avatar
    }

    /// `handle.invalid` is the AppView saying a handle failed verification;
    /// avatars are only ever https.
    public init?(json: JSONValue) {
        guard let did = json["did"]?.nonEmptyString else { return nil }
        self.did = did
        let handle = json["handle"]?.nonEmptyString
        self.handle = handle == "handle.invalid" ? nil : handle
        displayName = json["displayName"]?.stringValue.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.flatMap { $0.isEmpty ? nil : $0 }
        description = json["description"]?.nonEmptyString
        pronouns = json["pronouns"]?.nonEmptyString
        avatar = json["avatar"]?.stringValue.flatMap { $0.hasPrefix("https://") ? URL(string: $0) : nil }
    }
}

/// Reads from the public Bluesky AppView. No authentication.
public struct AppViewClient: Sendable {
    let http: HTTPClient

    public init(http: HTTPClient = HTTPClient()) {
        self.http = http
    }

    public func profile(_ actor: String) async throws -> ActorProfile {
        let json = try await http.getJSON(Query.url("\(IdentityResolver.appView)/xrpc/app.bsky.actor.getProfile", [("actor", actor)]))
        guard let profile = ActorProfile(json: json) else { throw HTTPError(status: 200, message: "That profile could not be read.") }
        return profile
    }

    /// Up to 25 per call, batched.
    public func profiles(_ dids: [String]) async throws -> [String: ActorProfile] {
        var result: [String: ActorProfile] = [:]
        var start = 0
        while start < dids.count {
            let batch = Array(dids[start..<min(start + 25, dids.count)])
            start += 25
            let json = try await http.getJSON(Query.url("\(IdentityResolver.appView)/xrpc/app.bsky.actor.getProfiles", batch.map { ("actors", $0) }))
            for entry in json["profiles"]?.arrayValue ?? [] {
                if let profile = ActorProfile(json: entry) { result[profile.did] = profile }
            }
        }
        return result
    }

    /// The typeahead behind the profile search and the admin picker.
    public func searchTypeahead(_ query: String, limit: Int = 5) async throws -> [ActorProfile] {
        var term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if term.hasPrefix("@") { term.removeFirst() }
        guard term.count >= 2 else { return [] }
        let json = try await http.getJSON(
            Query.url("\(IdentityResolver.appView)/xrpc/app.bsky.actor.searchActorsTypeahead", [("q", term), ("limit", String(limit))])
        )
        return (json["actors"]?.arrayValue ?? []).compactMap(ActorProfile.init(json:))
    }
}

/// One record as `com.atproto.repo.getRecord` and `listRecords` return it.
public struct RepoRecord: Hashable, Sendable {
    public var uri: String
    public var cid: String
    public var value: JSONValue

    public init(uri: String, cid: String, value: JSONValue) {
        self.uri = uri
        self.cid = cid
        self.value = value
    }

    init?(json: JSONValue) {
        guard let uri = json["uri"]?.nonEmptyString, let value = json["value"] else { return nil }
        self.init(uri: uri, cid: json["cid"]?.stringValue ?? "", value: value)
    }
}

/// Unauthenticated reads straight from somebody's PDS. Repo records are
/// world-readable, which is why none of the app's reads need a grant.
public struct PublicRepoClient: Sendable {
    let http: HTTPClient

    public init(http: HTTPClient = HTTPClient()) {
        self.http = http
    }

    public func listRecords(pds: URL, repo: String, collection: String, limit: Int = 100, cursor: String? = nil) async throws -> (records: [RepoRecord], cursor: String?) {
        var params = [("repo", repo), ("collection", collection), ("limit", String(limit))]
        if let cursor { params.append(("cursor", cursor)) }
        let json = try await http.getJSON(Query.url(pds.appendingPathComponent("xrpc/com.atproto.repo.listRecords").absoluteString, params))
        let records = (json["records"]?.arrayValue ?? []).compactMap(RepoRecord.init(json:))
        return (records, json["cursor"]?.nonEmptyString)
    }

    public func getRecord(pds: URL, repo: String, collection: String, rkey: String) async throws -> RepoRecord {
        let json = try await http.getJSON(
            Query.url(pds.appendingPathComponent("xrpc/com.atproto.repo.getRecord").absoluteString, [("repo", repo), ("collection", collection), ("rkey", rkey)])
        )
        guard let record = RepoRecord(json: json) else { throw HTTPError(status: 200, message: "That record could not be read.") }
        return record
    }
}
