import Foundation

/// Every write this app makes, ported from `src/lib/api-client.ts` and
/// `src/lib/feedback-client.ts`. All of them go to the signed-in person's own
/// PDS with their own credentials; there is no write endpoint on flushes.app.
public struct RepoWriter: Sendable {
    public let session: ATProtoSession
    let publicRepo: PublicRepoClient
    let identity: IdentityResolver

    public init(session: ATProtoSession, http: HTTPClient = HTTPClient()) {
        self.session = session
        self.publicRepo = PublicRepoClient(http: http)
        self.identity = IdentityResolver(http: http)
    }

    public var did: String { session.did }

    // MARK: Plumbing

    /// Run a write, turning a scope refusal into the error the UI explains.
    @discardableResult
    func write<T>(_ body: () async throws -> T) async throws -> T {
        do {
            return try await body()
        } catch let error as XRPCError where error.looksLikeScopeRefusal {
            throw FlushesError.scopeUpgradeRequired
        }
    }

    func createRecord(_ collection: String, _ record: JSONValue) async throws -> StrongRef {
        let json = try await session.procedure(
            "com.atproto.repo.createRecord",
            ["repo": .string(did), "collection": .string(collection), "record": record]
        )
        guard let uri = json["uri"]?.nonEmptyString, let cid = json["cid"]?.nonEmptyString else {
            throw FlushesError.invalid("The server did not say where it put the record.")
        }
        return StrongRef(uri: uri, cid: cid)
    }

    @discardableResult
    func putRecord(_ collection: String, rkey: String, _ record: JSONValue, repo: String? = nil) async throws -> StrongRef {
        let json = try await session.procedure(
            "com.atproto.repo.putRecord",
            ["repo": .string(repo ?? did), "collection": .string(collection), "rkey": .string(rkey), "record": record]
        )
        return StrongRef(uri: json["uri"]?.stringValue ?? "", cid: json["cid"]?.stringValue ?? "")
    }

    func deleteRecord(repo: String, collection: String, rkey: String) async throws {
        _ = try await session.procedure(
            "com.atproto.repo.deleteRecord",
            ["repo": .string(repo), "collection": .string(collection), "rkey": .string(rkey)]
        )
    }

    func getOwnRecord(_ collection: String, rkey: String) async throws -> RepoRecord {
        let json = try await session.query("com.atproto.repo.getRecord", [("repo", did), ("collection", collection), ("rkey", rkey)])
        guard let uri = json["uri"]?.nonEmptyString, let value = json["value"] else {
            throw FlushesError.invalid("That record could not be read.")
        }
        return RepoRecord(uri: uri, cid: json["cid"]?.stringValue ?? "", value: value)
    }

    func listOwnRecords(_ collection: String, limit: Int = 100, cursor: String?) async throws -> (records: [RepoRecord], cursor: String?) {
        var params = [("repo", did), ("collection", collection), ("limit", String(limit))]
        if let cursor { params.append(("cursor", cursor)) }
        let json = try await session.query("com.atproto.repo.listRecords", params)
        return ((json["records"]?.arrayValue ?? []).compactMap(RepoRecord.init(json:)), json["cursor"]?.nonEmptyString)
    }

    /// Split an at:// URI, asserting its collection, so a mixed-up variable
    /// cannot point a delete at the wrong kind of record.
    func target(_ uri: String, expecting collection: String? = nil) throws -> AtURI {
        guard let parsed = AtURI(uri) else { throw FlushesError.invalid("Invalid record URI format") }
        if let collection, parsed.collection != collection {
            throw FlushesError.invalid("Expected an \(collection) record, got \(parsed.collection)")
        }
        return parsed
    }

    /// A strongRef with its cid filled in. Live rows can arrive without one,
    /// so it is looked up from the record's own repo rather than refused.
    func resolvedRef(_ ref: StrongRef, label: String, allowed: [String]) async throws -> StrongRef {
        guard let parsed = AtURI(ref.uri), allowed.contains(parsed.collection) else {
            throw FlushesError.invalid("\(label) must be an at:// URI in \(allowed.joined(separator: " or "))")
        }
        if !ref.cid.isEmpty { return ref }
        if let pds = try? await identity.pdsEndpoint(for: parsed.repo),
           let record = try? await publicRepo.getRecord(pds: pds, repo: parsed.repo, collection: parsed.collection, rkey: parsed.rkey),
           !record.cid.isEmpty
        {
            return StrongRef(uri: ref.uri, cid: record.cid)
        }
        throw FlushesError.invalid("\(label) is missing a cid")
    }

    // MARK: Flushes

    /// Post a flush. The emoji is passed separately and narrowed to the
    /// palette; it is never recovered from the text.
    public func createFlush(text: String, emoji: String, createdAt: String = ISODate.now()) async throws -> StrongRef {
        let record = FlushRecord(
            text: text.trimmingCharacters(in: .whitespacesAndNewlines),
            emoji: FlushEmoji.narrow(emoji),
            createdAt: createdAt
        )
        return try await write { try await createRecord(NSID.flush, record.json) }
    }

    /// Edit a flush in place, keeping its original timestamp.
    public func updateFlush(uri: String, text: String, emoji: String, originalCreatedAt: String?) async throws {
        let parts = try target(uri)
        let created = (originalCreatedAt?.isEmpty == false) ? originalCreatedAt! : ISODate.now()
        let record = FlushRecord(text: text, emoji: emoji, createdAt: created)
        try await write { try await putRecord(parts.collection, rkey: parts.rkey, record.json, repo: parts.repo) }
    }

    public func deleteFlush(uri: String) async throws {
        let parts = try target(uri)
        try await write { try await deleteRecord(repo: parts.repo, collection: parts.collection, rkey: parts.rkey) }
    }

    // MARK: Reactions and replies

    public func createReaction(subject: StrongRef, emoji: String) async throws -> StrongRef {
        let resolved = try await resolvedRef(subject, label: "subject", allowed: [NSID.flush])
        let record: JSONValue = [
            "$type": .string(NSID.reaction),
            "subject": resolved.json,
            "emoji": .string(ReactionEmoji.narrow(emoji)),
            "createdAt": .string(ISODate.now()),
        ]
        return try await write { try await createRecord(NSID.reaction, record) }
    }

    public func deleteReaction(uri: String) async throws {
        let parts = try target(uri, expecting: NSID.reaction)
        try await write { try await deleteRecord(repo: parts.repo, collection: NSID.reaction, rkey: parts.rkey) }
    }

    /// Reply to a flush or to another reply. `root` is always the flush. The
    /// content filter is deliberately not here: the read path is the gate.
    public func createReply(text rawText: String, emoji: String?, root: StrongRef, parent: StrongRef) async throws -> StrongRef {
        let text = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw FlushesError.invalid("Reply text is required") }
        guard ReplyLimits.countGraphemes(text) <= ReplyLimits.maxGraphemes else {
            throw FlushesError.invalid("Reply must be \(ReplyLimits.maxGraphemes) characters or fewer")
        }
        guard text.utf8.count <= ReplyLimits.maxBytes else { throw FlushesError.invalid("Reply is too long") }

        let resolvedRoot = try await resolvedRef(root, label: "root", allowed: [NSID.flush])
        let resolvedParent = parent.uri == resolvedRoot.uri
            ? resolvedRoot
            : try await resolvedRef(parent, label: "parent", allowed: [NSID.flush, NSID.reply])

        var record: [String: JSONValue] = [
            "$type": .string(NSID.reply),
            "text": .string(text),
            "reply": ["root": resolvedRoot.json, "parent": resolvedParent.json],
            "createdAt": .string(ISODate.now()),
        ]
        if let emoji, !emoji.isEmpty { record["emoji"] = .string(ReactionEmoji.narrow(emoji)) }
        return try await write { try await createRecord(NSID.reply, .object(record)) }
    }

    public func deleteReply(uri: String) async throws {
        let parts = try target(uri, expecting: NSID.reply)
        try await write { try await deleteRecord(repo: parts.repo, collection: NSID.reply, rkey: parts.rkey) }
    }

    /// The signed-in person's own reactions, newest record per subject, so the
    /// UI knows what it already reacted to before the index catches up.
    public func listMyReactions() async throws -> [HydratedReaction] {
        var reactions: [HydratedReaction] = []
        var cursor: String? = nil
        for _ in 0..<10 {
            do {
                let page = try await listOwnRecords(NSID.reaction, cursor: cursor)
                for record in page.records {
                    guard let subject = record.value["subject"]?["uri"]?.stringValue, AtURI(subject) != nil else { continue }
                    reactions.append(
                        HydratedReaction(
                            uri: record.uri,
                            authorDid: did,
                            authorHandle: nil,
                            emoji: ReactionEmoji.narrow(record.value["emoji"]?.stringValue),
                            subjectUri: subject,
                            createdAt: record.value["createdAt"]?.stringValue ?? ""
                        )
                    )
                }
                guard let next = page.cursor, next != cursor else { break }
                cursor = next
            } catch {
                if !reactions.isEmpty { return reactions }
                if let xrpc = error as? XRPCError, xrpc.looksLikeScopeRefusal { throw FlushesError.scopeUpgradeRequired }
                throw error
            }
        }
        return reactions
    }

    // MARK: Preferences

    /// The settings in the repo, or nil (the normal state until the first save,
    /// and what a session without the grant gets).
    public func readPreferences() async -> Preferences? {
        guard let record = try? await getOwnRecord(NSID.preferences, rkey: Preferences.rkey) else { return nil }
        return Preferences(parsing: record.value)
    }

    /// Publish settings; returns the `updatedAt` now in the repo, which the
    /// caller must adopt.
    public func writePreferences(_ prefs: Preferences) async throws -> String {
        let updatedAt = ISODate.now()
        var body = prefs.recordBody(updatedAt: updatedAt)
        body["$type"] = .string(NSID.preferences)
        try await write { try await putRecord(NSID.preferences, rkey: Preferences.rkey, .object(body)) }
        return updatedAt
    }

    // MARK: Fundraiser (the site's own account only)

    func assertAdmin(_ message: String) throws {
        guard did == Fundraiser.adminDid else { throw FlushesError.invalid(message) }
    }

    public func readFundraiserRecord() async -> FundraiserRecord? {
        guard let record = try? await getOwnRecord(NSID.fundraiser, rkey: Fundraiser.recordRkey) else { return nil }
        return FundraiserRecord(parsing: record.value)
    }

    public func writeFundraiserTotal(raisedUsd: Double, goalUsd: Double, pastGoalsUsd: [Double]) async throws -> FundraiserRecord {
        try assertAdmin("Only the Flushes account can publish the fundraiser total.")
        guard raisedUsd.isFinite, goalUsd.isFinite else { throw FlushesError.invalid("Both figures have to be whole numbers of dollars.") }
        let raised = max(0, Int(raisedUsd.rounded(.down)))
        let goal = max(1, Int(goalUsd.rounded(.down)))
        let past = Array(Set(pastGoalsUsd.filter { $0.isFinite && $0 >= 1 }.map { Int($0.rounded(.down)) }.filter { $0 != goal })).sorted()
        let updatedAt = ISODate.now()
        var record: [String: JSONValue] = [
            "$type": .string(NSID.fundraiser),
            "raisedUsd": .number(Double(raised)),
            "goalUsd": .number(Double(goal)),
            "updatedAt": .string(updatedAt),
            "source": .string(Fundraiser.sourceURL.absoluteString),
        ]
        if !past.isEmpty { record["pastGoalsUsd"] = .array(past.map { .number(Double($0)) }) }
        try await write { try await putRecord(NSID.fundraiser, rkey: Fundraiser.recordRkey, .object(record)) }
        return FundraiserRecord(raisedUsd: raised, goalUsd: goal, pastGoalsUsd: past, updatedAt: updatedAt)
    }

    // MARK: Donor verifications (the site's own account only)

    public func listDonorVerifications() async throws -> [DonorVerification] {
        try assertAdmin("Only the Flushes account can record fundraiser donors.")
        var donors: [DonorVerification] = []
        var cursor: String? = nil
        for _ in 0..<Donors.maxPages {
            let page = try await listOwnRecords(NSID.donor, limit: Donors.pageLimit, cursor: cursor)
            for record in page.records {
                if let parsed = DonorRecord(parsing: record.value) {
                    donors.append(DonorVerification(record: parsed, uri: record.uri))
                }
            }
            guard let next = page.cursor, next != cursor else { break }
            cursor = next
        }
        return donors.sorted { DonorRecord.newestFirst($0.record, $1.record) }
    }

    public func createDonorVerification(subject: String, handle: String?) async throws -> DonorVerification {
        try assertAdmin("Only the Flushes account can record fundraiser donors.")
        guard Donors.isDid(subject) else { throw FlushesError.invalid("A donor has to be recorded against a DID.") }
        let createdAt = ISODate.now()
        let label = Donors.isHandle(handle) ? handle : nil
        var record: [String: JSONValue] = [
            "$type": .string(NSID.donor),
            "subject": .string(subject),
            "createdAt": .string(createdAt),
        ]
        if let label { record["handle"] = .string(label) }
        let ref = try await write { try await createRecord(NSID.donor, .object(record)) }
        return DonorVerification(record: DonorRecord(subject: subject, handle: label, createdAt: createdAt), uri: ref.uri)
    }

    public func deleteDonorVerification(uri: String) async throws {
        try assertAdmin("Only the Flushes account can record fundraiser donors.")
        let parts = try target(uri, expecting: NSID.donor)
        try await write { try await deleteRecord(repo: parts.repo, collection: NSID.donor, rkey: parts.rkey) }
    }

    // MARK: Feedback board

    public func createDiscussion(space: StrongRef, title rawTitle: String, body rawBody: String, tags: [String], allowedTags: [SpaceTag]?) async throws -> StrongRef {
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw FlushesError.invalid("A suggestion needs a title.") }
        guard Userinput.withinLimit(title, Userinput.discussionTitle) else {
            throw FlushesError.invalid("Keep the title to \(Userinput.discussionTitle.graphemes) characters or fewer.")
        }
        let body = rawBody.trimmingCharacters(in: .whitespacesAndNewlines)
        if !body.isEmpty, !Userinput.withinLimit(body, Userinput.discussionBody) {
            throw FlushesError.invalid("That is longer than a record can hold. Try trimming it.")
        }
        let allowed = allowedTags?.map(\.value)
        var unique: [String] = []
        for tag in tags where !unique.contains(tag) && (allowed == nil || allowed!.contains(tag)) { unique.append(tag) }
        let kept = Array(unique.prefix(Userinput.discussionTags))

        var record: [String: JSONValue] = [
            "$type": .string(Userinput.discussion),
            "space": space.json,
            "title": .string(title),
            "createdAt": .string(ISODate.now()),
        ]
        if !body.isEmpty { record["body"] = .string(body) }
        if !kept.isEmpty { record["tags"] = .array(kept.map(JSONValue.string)) }
        return try await write { try await createRecord(Userinput.discussion, .object(record)) }
    }

    /// Vote, by writing the kept side first and then deleting the other, so a
    /// failure leaves two votes that cancel rather than none. Clearing deletes
    /// both. A vote's rkey is its subject's rkey, so voting twice overwrites.
    public func castVote(subject: StrongRef, direction: VoteDirection?) async throws -> VoteDirection? {
        guard let parts = AtURI(subject.uri), parts.collection == Userinput.discussion else {
            throw FlushesError.invalid("A vote has to name a suggestion.")
        }
        guard !subject.cid.isEmpty else { throw FlushesError.invalid("The suggestion is missing a cid.") }
        let keep: String? = direction == .up ? Userinput.upvote : direction == .down ? Userinput.downvote : nil
        let drop: [String] = direction == .up ? [Userinput.downvote] : direction == .down ? [Userinput.upvote] : [Userinput.upvote, Userinput.downvote]
        try await write {
            if let keep {
                try await putRecord(
                    keep,
                    rkey: parts.rkey,
                    ["$type": .string(keep), "subject": subject.json, "createdAt": .string(ISODate.now())]
                )
            }
            for collection in drop {
                try? await deleteRecord(repo: did, collection: collection, rkey: parts.rkey)
            }
        }
        return direction
    }

    /// The signed-in person's votes, keyed by subject URI.
    public func listMyVotes() async -> [String: VoteDirection] {
        var votes: [String: VoteDirection] = [:]
        for (collection, direction) in [(Userinput.upvote, VoteDirection.up), (Userinput.downvote, VoteDirection.down)] {
            var cursor: String? = nil
            for _ in 0..<10 {
                guard let page = try? await listOwnRecords(collection, cursor: cursor) else { break }
                for record in page.records {
                    if let uri = record.value["subject"]?["uri"]?.stringValue, AtURI(uri) != nil { votes[uri] = direction }
                }
                guard let next = page.cursor, next != cursor else { break }
                cursor = next
            }
        }
        return votes
    }

    public func createFeedbackReply(subject: StrongRef, parent: StrongRef?, body rawBody: String) async throws -> StrongRef {
        guard let parts = AtURI(subject.uri), parts.collection == Userinput.discussion else {
            throw FlushesError.invalid("A reply has to name a suggestion.")
        }
        _ = parts
        let body = rawBody.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { throw FlushesError.invalid("A reply needs something in it.") }
        guard Userinput.withinLimit(body, Userinput.replyBody) else {
            throw FlushesError.invalid("That is longer than a record can hold. Try trimming it.")
        }
        var record: [String: JSONValue] = [
            "$type": .string(Userinput.reply),
            "subject": subject.json,
            "body": .string(body),
            "createdAt": .string(ISODate.now()),
        ]
        if let parent, AtURI(parent.uri)?.collection == Userinput.reply, !parent.cid.isEmpty {
            record["parent"] = parent.json
        }
        return try await write { try await createRecord(Userinput.reply, .object(record)) }
    }

    func assertBoardOwner() throws {
        guard did == Feedback.boardOwnerDid else { throw FlushesError.invalid("Only the Flushes account can run the feedback board.") }
    }

    /// Open or edit the board. Editing keeps the record's original `createdAt`
    /// when it can be read back.
    public func putSpace(rkey: String?, name rawName: String, description rawDescription: String, tags: [SpaceTag]) async throws -> StrongRef {
        try assertBoardOwner()
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { throw FlushesError.invalid("The board needs a name.") }
        guard Userinput.withinLimit(name, Userinput.spaceName) else {
            throw FlushesError.invalid("Keep the name to \(Userinput.spaceName.graphemes) characters or fewer.")
        }
        let description = rawDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        if !description.isEmpty, !Userinput.withinLimit(description, Userinput.spaceDescription) {
            throw FlushesError.invalid("Keep the description to \(Userinput.spaceDescription.graphemes) characters or fewer.")
        }
        let cleaned = tags.map { tag -> SpaceTag in
            let value = tag.value.trimmingCharacters(in: .whitespacesAndNewlines)
            let label = tag.label.trimmingCharacters(in: .whitespacesAndNewlines)
            return SpaceTag(value: value, label: label.isEmpty ? value : label)
        }.filter { !$0.value.isEmpty }.prefix(Userinput.spaceTags)

        var createdAt = ISODate.now()
        if let rkey, let existing = try? await getOwnRecord(Userinput.space, rkey: rkey),
           let original = existing.value["createdAt"]?.nonEmptyString
        {
            createdAt = original
        }
        var record: [String: JSONValue] = [
            "$type": .string(Userinput.space),
            "name": .string(name),
            "createdAt": .string(createdAt),
        ]
        if !description.isEmpty { record["description"] = .string(description) }
        if !cleaned.isEmpty {
            record["tags"] = .array(cleaned.map { ["value": .string($0.value), "label": .string($0.label)] })
        }
        return try await write {
            if let rkey { return try await putRecord(Userinput.space, rkey: rkey, .object(record)) }
            return try await createRecord(Userinput.space, .object(record))
        }
    }

    /// Answer a suggestion. Appended, never replaced: the newest wins and the
    /// history stays in the repo.
    public func setStatus(subject: StrongRef, state: StatusState, note rawNote: String) async throws -> StrongRef {
        try assertBoardOwner()
        guard AtURI(subject.uri)?.collection == Userinput.discussion else {
            throw FlushesError.invalid("A status has to name a suggestion.")
        }
        let note = rawNote.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty, !Userinput.withinLimit(note, Userinput.statusNote) {
            throw FlushesError.invalid("Keep the note to \(Userinput.statusNote.graphemes) characters or fewer.")
        }
        var record: [String: JSONValue] = [
            "$type": .string(Userinput.status),
            "subject": subject.json,
            "state": .string(state.rawValue),
            "createdAt": .string(ISODate.now()),
        ]
        if !note.isEmpty { record["note"] = .string(note) }
        return try await write { try await createRecord(Userinput.status, .object(record)) }
    }
}
