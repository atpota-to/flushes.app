import XCTest
@testable import FlushesKit

/// The Swift port against the website's own modules.
///
/// `Fixtures/oracle.json` is what `Scripts/oracle.ts` printed when it ran the
/// site's `src/lib` code over a fixed set of inputs, at a fixed clock, in UTC.
/// Each test below feeds the same inputs to the port and expects the same
/// answer, so a drift on either side fails here rather than on a phone.
final class WebsiteParityTests: XCTestCase {
    static var oracle: JSONValue = {
        let url = Bundle.module.url(forResource: "oracle", withExtension: "json", subdirectory: "Fixtures")!
        return JSONValue.parse(try! Data(contentsOf: url))!
    }()

    var oracle: JSONValue { Self.oracle }
    var now: Date { Date(timeIntervalSince1970: (oracle["now"]?.doubleValue ?? 0) / 1000) }
    var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    func s(_ value: JSONValue?) -> String? { value?.stringValue }

    // MARK: Text

    func testFlushText() {
        let text = oracle["text"]!
        for row in text["linkableHandle"]!.arrayValue! {
            XCTAssertEqual(FlushText.linkableHandle(s(row[0])), s(row[1]), "linkableHandle(\(row[0]!))")
        }
        for row in text["shortenDid"]!.arrayValue! {
            XCTAssertEqual(FlushText.shortenDid(s(row[0])), s(row[1]))
        }
        for row in text["authorName"]!.arrayValue! {
            XCTAssertEqual(FlushText.authorName(handle: s(row[0]), did: s(row[1])), s(row[2]))
        }
        for row in text["flushBody"]!.arrayValue! {
            XCTAssertEqual(FlushText.body(s(row[0]), handle: s(row[1])), s(row[2]), "flushBody(\(row[0]!), \(row[1]!))")
        }
        for row in text["truncate"]!.arrayValue! {
            XCTAssertEqual(FlushText.truncate(s(row[0])!), s(row[1]))
        }
        for row in text["isCustom"]!.arrayValue! {
            XCTAssertEqual(Achievements.isCustomFlushText(s(row[0])), row[1]?.boolValue, "isCustom(\(row[0]!))")
        }
    }

    func testTimeFormatting() {
        let time = oracle["time"]!
        for row in time["relative"]!.arrayValue! {
            XCTAssertEqual(TimeFormat.relative(s(row[0]), now: now), s(row[1]), "relative(\(row[0]!))")
        }
        for row in time["absolute"]!.arrayValue! {
            XCTAssertEqual(TimeFormat.flushDate(s(row[0])), s(row[1]), "absolute(\(row[0]!))")
        }
        let nowMs = oracle["now"]!.doubleValue!
        for row in time["sortTime"]!.arrayValue! {
            XCTAssertEqual(FlushOrder.sortTime(createdAt: s(row[0]), seenAtMs: nowMs), row[1]?.doubleValue, "sortTime(\(row[0]!))")
        }
    }

    // MARK: Ordering and threads

    func entry(_ uri: String, _ createdAt: String, _ sortAt: String? = nil) -> FlushEntry {
        FlushEntry(id: uri, uri: uri, cid: "c", authorDid: "did:plc:x", authorHandle: nil, text: "t", emoji: "🚽", createdAt: createdAt, sortAt: sortAt)
    }

    func testFlushOrder() {
        let nowMs = oracle["now"]!.doubleValue!
        let sorted = [
            entry("at://a/c/1", "2026-09-15T11:00:00Z", "2026-09-15T11:00:00Z"),
            entry("at://a/c/2", "2026-09-15T09:00:00Z", "2026-09-15T09:00:00Z"),
            entry("at://a/c/3", "2026-09-14T09:00:00Z", "2026-09-14T09:00:00Z"),
        ]
        let arrivals = [
            entry("at://a/c/new", "2026-09-15T11:59:00Z"),
            entry("at://a/c/back", "2026-09-15T10:00:00Z"),
            entry("at://a/c/old", "2019-01-01T00:00:00Z"),
            entry("at://a/c/future", "2099-01-01T00:00:00Z"),
        ]
        for (arrival, expected) in zip(arrivals, oracle["order"]!["insert"]!.arrayValue!) {
            let want = expected[1]!.arrayValue!.compactMap(\.stringValue)
            XCTAssertEqual(FlushOrder.insertByRecency(sorted, arrival, nowMs: nowMs).map(\.uri), want, arrival.uri)
        }
        let merged = FlushOrder.mergeByRecency(sorted, [arrivals[1], sorted[0], arrivals[2]], nowMs: nowMs).map(\.uri)
        XCTAssertEqual(merged, oracle["order"]!["merge"]!.arrayValue!.compactMap(\.stringValue))
    }

    func reply(_ uri: String, _ parent: String, _ createdAt: String, _ depth: Int = 0) -> HydratedReply {
        HydratedReply(uri: uri, cid: "c", authorDid: "did:plc:x", authorHandle: nil, text: "t", emoji: nil, rootUri: "root", parentUri: parent, createdAt: createdAt, depth: depth)
    }

    func testThreads() {
        let flat = [
            reply("r3", "r1", "2026-09-15T03:00:00Z"),
            reply("r1", "root", "2026-09-15T01:00:00Z"),
            reply("r2", "root", "2026-09-15T02:00:00Z"),
            reply("r4", "r3", "2026-09-15T04:00:00Z"),
            reply("orphan", "gone", "2026-09-15T00:30:00Z"),
            reply("cycleA", "cycleB", "2026-09-15T05:00:00Z"),
            reply("cycleB", "cycleA", "2026-09-15T06:00:00Z"),
            reply("self", "self", "2026-09-15T07:00:00Z"),
            reply("r5", "r1", "bad date"),
        ]
        let depths = ThreadOrder.assignDepths(flat, rootUri: "root")
        let stamped = flat.map { r -> HydratedReply in
            var copy = r
            copy.depth = depths[r.uri] ?? 0
            return copy
        }
        let built = ThreadOrder.orderThread(stamped, depthOf: \.depth, rootUri: "root")
        let threads = oracle["threads"]!
        XCTAssertEqual(built.map { "\($0.uri):\($0.depth)" }, threads["built"]!.arrayValue!.map { "\($0[0]!.stringValue!):\($0[1]!.intValue!)" })
        XCTAssertEqual(
            FlushInteractions.insertReply(built, reply("new", "r1", "2026-09-15T08:00:00Z", 1)).map(\.uri),
            threads["insertNested"]!.arrayValue!.compactMap(\.stringValue)
        )
        XCTAssertEqual(
            FlushInteractions.insertReply(built, reply("new", "root", "2026-09-15T08:00:00Z", 0)).map(\.uri),
            threads["insertTop"]!.arrayValue!.compactMap(\.stringValue)
        )
        let inputs: [JSONValue?] = [3, 3.7, -1, 0, .number(.nan), .number(.infinity), "4", .null]
        for (input, row) in zip(inputs, threads["safeCount"]!.arrayValue!) {
            XCTAssertEqual(FlushInteractions.safeCount(input), row[1]!.intValue)
        }
    }

    // MARK: Hashes and milestones

    func testTonesAndStickersMatchTheWebsite() {
        for row in oracle["hashes"]!.arrayValue! {
            let key = row["key"]!.stringValue!
            XCTAssertEqual(EmojiTone.tone(for: key), row["tone"]!.intValue, "tone(\(key))")
            let first = StickerPlacement.forKey(key)
            XCTAssertEqual(first.slot, row["first"]!["slot"]!.intValue)
            XCTAssertEqual(first.rotation, row["first"]!["rotation"]!.intValue)
            let second = StickerPlacement.second(forKey: key, first: first)
            XCTAssertEqual(second.slot, row["second"]!["slot"]!.intValue)
            XCTAssertEqual(second.rotation, row["second"]!["rotation"]!.intValue)
            let alone = StickerPlacement.second(forKey: key, first: nil)
            XCTAssertEqual(alone.slot, row["secondAlone"]!["slot"]!.intValue)
        }
    }

    func testMilestones() {
        for row in oracle["milestones"]!.arrayValue! {
            let n = row[0]!.doubleValue!
            let milestone = n == n.rounded() ? Milestone.forOrdinal(Int(n)) : nil
            XCTAssertEqual(milestone?.label, row[1]?["label"]?.stringValue, "milestone(\(n))")
            XCTAssertEqual(milestone?.emoji, row[1]?["emoji"]?.stringValue)
        }
    }

    // MARK: Preferences and accounts

    func testPreferences() {
        let inputs: [JSONValue?] = [
            nil,
            "nope",
            [:],
            ["hiddenFlushEmojis": ["🚽", "🚽", "nope", "💩"], "randomizeFlushEmoji": false, "swipeLeftEmoji": "🎉", "swipeRightEmoji": "💩", "theme": "dark", "sound": false, "updatedAt": "2026-01-01T00:00:00Z"],
            ["hiddenReactionEmojis": "🚽", "theme": "blue", "updatedAt": "garbage", "randomizeReactionEmoji": "yes"],
            ["hiddenFlushEmojis": ["🚽x", " 🧻", 42], "updatedAt": ""],
        ]
        let expected = oracle["preferences"]!
        let parsed = inputs.map { Preferences(parsing: $0) }
        for (prefs, want) in zip(parsed, expected["parsed"]!.arrayValue!) {
            XCTAssertEqual(prefs.hiddenFlushEmojis, want["hiddenFlushEmojis"]!.arrayValue!.compactMap(\.stringValue))
            XCTAssertEqual(prefs.hiddenReactionEmojis, want["hiddenReactionEmojis"]!.arrayValue!.compactMap(\.stringValue))
            XCTAssertEqual(prefs.randomizeFlushEmoji, want["randomizeFlushEmoji"]!.boolValue)
            XCTAssertEqual(prefs.randomizeReactionEmoji, want["randomizeReactionEmoji"]!.boolValue)
            XCTAssertEqual(prefs.swipeLeftEmoji, want["swipeLeftEmoji"]!.stringValue)
            XCTAssertEqual(prefs.swipeRightEmoji, want["swipeRightEmoji"]!.stringValue)
            XCTAssertEqual(prefs.theme.rawValue, want["theme"]!.stringValue)
            XCTAssertEqual(prefs.sound, want["sound"]!.boolValue)
            XCTAssertEqual(prefs.updatedAt, want["updatedAt"]!.stringValue)
        }
        XCTAssertEqual(parsed.map(\.visibleFlushEmojis.count), expected["visibleFlushCount"]!.arrayValue!.compactMap(\.intValue))
        XCTAssertEqual(parsed.map(\.visibleReactionEmojis.count), expected["visibleReactionCount"]!.arrayValue!.compactMap(\.intValue))
        let allHidden = Preferences(parsing: ["hiddenFlushEmojis": ["🚽", "🧻", "💩", "💨", "🚾", "🧼", "🪠", "🚻", "🫧"]])
        XCTAssertEqual(allHidden.visibleFlushEmojis, expected["allHiddenVisible"]!.arrayValue!.compactMap(\.stringValue))
        XCTAssertEqual(Preferences.newer(local: parsed[2], remote: parsed[3]).updatedAt, expected["newer"]!.stringValue)
        XCTAssertEqual([parsed[0].sameSettings(as: parsed[2]), parsed[0].sameSettings(as: parsed[3])], expected["equal"]!.arrayValue!.compactMap(\.boolValue))
    }

    func accountsJSON(_ accounts: [RecentAccount]) -> [String] {
        accounts.map { "\($0.did)|\($0.handle)|\($0.lastUsedAt)" }
    }

    func oracleAccounts(_ value: JSONValue?) -> [String] {
        (value?.arrayValue ?? []).map { "\($0["did"]!.stringValue!)|\($0["handle"]!.stringValue!)|\($0["lastUsedAt"]!.stringValue!)" }
    }

    func testRecentAccounts() {
        let input: JSONValue = [
            ["did": "did:plc:a", "handle": "Alice.Example", "lastUsedAt": "2026-01-01T00:00:00Z"],
            ["did": "did:plc:b", "handle": "bob.example", "lastUsedAt": "2026-03-01T00:00:00Z"],
            ["did": "did:plc:a", "handle": "dupe.example", "lastUsedAt": "2027-01-01T00:00:00Z"],
            ["did": "nope", "handle": "x.example"],
            ["did": "did:plc:c", "handle": "nodot"],
            ["did": "did:plc:d", "handle": "dee.example", "lastUsedAt": "garbage"],
            ["did": "did:plc:e", "handle": "e.example", "lastUsedAt": "2025-01-01T00:00:00Z"],
            ["did": "did:plc:f", "handle": "f.example", "lastUsedAt": "2025-06-01T00:00:00Z"],
            ["did": "did:plc:g", "handle": "g.example", "lastUsedAt": "2024-06-01T00:00:00Z"],
        ]
        let expected = oracle["accounts"]!
        XCTAssertEqual(RecentAccounts.parse(nil), [])
        let parsed = RecentAccounts.parse(input)
        XCTAssertEqual(accountsJSON(parsed), oracleAccounts(expected["parsed"]![1]))
        XCTAssertEqual(
            accountsJSON(RecentAccounts.add(parsed, did: "did:plc:g", handle: "G.Example", now: "2026-09-15T12:00:00.000Z")),
            oracleAccounts(expected["added"])
        )
        XCTAssertEqual(
            accountsJSON(RecentAccounts.add(parsed, did: "x", handle: "g.example", now: "2026-09-15T12:00:00.000Z")),
            oracleAccounts(expected["addedInvalid"])
        )
        XCTAssertEqual(
            accountsJSON(RecentAccounts.updateHandles(parsed, fresh: ["did:plc:b": "Robert.Example", "did:plc:a": "bad handle"])),
            oracleAccounts(expected["updated"])
        )
    }

    // MARK: Achievements

    func statsCases() -> [ProfileStats] {
        var big = ProfileStats(did: "did:plc:x")
        big.totalCount = 1158
        big.firstFlushAt = "2025-03-11T00:04:34Z"
        big.longestStreak = 235
        big.days = [
            DayCount(date: "2025-01-01", count: 2), DayCount(date: "2025-03-01", count: 11), DayCount(date: "2025-03-02", count: 1),
            DayCount(date: "2025-05-10", count: 3), DayCount(date: "2024-02-29", count: 1), DayCount(date: "bad", count: 4),
        ]
        big.hourHistogram = [60, 68, 71, 40, 2, 9, 7, 30, 20, 10, 10, 10, 10, 10, 10, 10, 10, 0, 1, 1, 1, 1, 1, 1]
        big.weekdayHistogram = [179, 174, 177, 160, 150, 140, 178]
        big.emojiStats = [EmojiCount(emoji: "🚽", count: 297), EmojiCount(emoji: "1️⃣", count: 124), EmojiCount(emoji: "2️⃣", count: 122), EmojiCount(emoji: "🏳️‍⚧️", count: 3), EmojiCount(emoji: "💩", count: 0)]
        big.buddies = (1...6).map { FlushBuddy(did: "did:plc:b\($0)", handle: nil, syncCount: 2, lastSyncAt: "") }

        var future = ProfileStats(did: "did:plc:x")
        future.totalCount = 7
        future.firstFlushAt = "2099-01-01T00:00:00Z"
        future.longestStreak = 3
        future.days = [DayCount(date: "2026-09-01", count: 7)]
        return [ProfileStats(did: "did:plc:x"), big, future]
    }

    func testAchievements() {
        for (index, (stats, expected)) in zip(statsCases(), oracle["achievements"]!.arrayValue!).enumerated() {
            let list = Achievements.compute(stats, now: now, authored: AuthoredText(custom: index * 7, counted: 100))
            let want = expected["list"]!.arrayValue!
            XCTAssertEqual(list.count, want.count)
            for (achievement, row) in zip(list, want) {
                XCTAssertEqual(achievement.id, row[0]!.stringValue)
                XCTAssertEqual(achievement.unlocked, row[1]!.boolValue, achievement.id)
                XCTAssertEqual(achievement.progress, row[2]!.doubleValue!, accuracy: 1e-6, achievement.id)
                XCTAssertEqual(achievement.detail, row[3]!.stringValue, achievement.id)
                XCTAssertEqual(achievement.description, row[4]!.stringValue, achievement.id)
            }
            let cards = Achievements.cards(list)
            let wantCards = expected["cards"]!.arrayValue!
            XCTAssertEqual(cards.count, wantCards.count)
            for (card, row) in zip(cards, wantCards) {
                XCTAssertEqual(card.id, row[0]!.stringValue)
                XCTAssertEqual(card.face.id, row[1]!.stringValue)
                XCTAssertEqual(card.reached, row[2]!.intValue)
                XCTAssertEqual(card.next?.id, row[3]?.stringValue)
                XCTAssertEqual(card.tiers.count, row[4]!.intValue)
            }
        }
    }

    // MARK: Charts (UTC, as the oracle ran)

    let chartDates = [
        "2026-09-15T23:30:00Z", "2026-09-15T00:10:00Z", "2026-09-14T13:00:00Z", "2026-09-01T09:00:00Z",
        "2026-08-01T09:00:00Z", "2026-07-31T09:00:00Z", "2026-01-01T09:00:00Z", "2025-03-01T09:00:00Z",
    ].map { ISODate.parse($0)! }

    func assertChart(_ chart: ActivityChart, _ expected: JSONValue, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(chart.granularity.rawValue, expected["granularity"]!.stringValue, file: file, line: line)
        XCTAssertEqual(chart.total, expected["total"]!.intValue, file: file, line: line)
        XCTAssertEqual(chart.max, expected["max"]!.intValue, file: file, line: line)
        let want = expected["buckets"]!.arrayValue!.map { "\($0["key"]!.stringValue!)..\($0["endKey"]!.stringValue!)=\($0["count"]!.intValue!)" }
        XCTAssertEqual(chart.buckets.map { "\($0.key)..\($0.endKey)=\($0.count)" }, want, file: file, line: line)
    }

    func testDayRhythmAndActivityCharts() {
        let charts = oracle["charts"]!
        let rhythm = DayRhythm(dates: chartDates, calendar: utc)
        XCTAssertEqual(rhythm.hours, charts["rhythm"]!["hours"]!.arrayValue!.compactMap(\.intValue))
        XCTAssertEqual(rhythm.max, charts["rhythm"]!["max"]!.intValue)
        XCTAssertEqual(rhythm.total, charts["rhythm"]!["total"]!.intValue)
        XCTAssertEqual(rhythm.peakHour, charts["rhythm"]!["peakHour"]!.intValue)
        for row in charts["hourLabels"]!.arrayValue! {
            XCTAssertEqual(DayRhythm.hourLabel(row[0]!.intValue!), row[1]!.stringValue)
            XCTAssertEqual(DayRhythm.spokenHour(row[0]!.intValue!), row[2]!.stringValue)
        }
        assertChart(ActivityChart(dates: Array(chartDates.prefix(3)), today: now, calendar: utc), charts["chartDay"]!)
        assertChart(ActivityChart(dates: Array(chartDates.prefix(5)), today: now, calendar: utc), charts["chartWeek"]!)
        assertChart(ActivityChart(dates: chartDates, today: now, calendar: utc), charts["chartMonth"]!)
        assertChart(ActivityChart(dates: [], today: now, calendar: utc), charts["chartEmpty"]!)
    }

    func testContributionGraph() {
        let graph = ContributionGraph(
            days: [
                DayCount(date: "2026-09-15", count: 2), DayCount(date: "2026-09-14", count: 7), DayCount(date: "2026-01-01", count: 4),
                DayCount(date: "2026-01-01", count: 1), DayCount(date: "2025-09-16", count: 1), DayCount(date: "2025-09-15", count: 9),
            ],
            today: now
        )
        let expected = oracle["contribution"]!
        XCTAssertEqual(graph.totalInRange, expected["totalInRange"]!.intValue)
        XCTAssertEqual(graph.maxCount, expected["maxCount"]!.intValue)
        XCTAssertEqual(graph.rangeDays, expected["rangeDays"]!.intValue)
        XCTAssertEqual(
            graph.monthLabels.map { "\($0.weekIndex):\($0.label)" },
            expected["monthLabels"]!.arrayValue!.map { "\($0["weekIndex"]!.intValue!):\($0["label"]!.stringValue!)" }
        )
        let weeks = expected["weeks"]!.arrayValue!
        XCTAssertEqual(graph.weeks.count, weeks.count)
        for (week, want) in zip(graph.weeks, weeks) {
            let got = week.cells.map { $0.map { "\($0.date)/\($0.count)/\($0.level)" } ?? "-" }
            let exp = want.arrayValue!.map { $0.isNull ? "-" : "\($0[0]!.stringValue!)/\($0[1]!.intValue!)/\($0[2]!.intValue!)" }
            XCTAssertEqual(got, exp)
        }
        let window = ContributionGraph.daysInWindow(
            [DayCount(date: "2025-09-15", count: 1), DayCount(date: "2025-09-16", count: 1), DayCount(date: "2026-09-15", count: 1), DayCount(date: "2026-09-16", count: 1)],
            today: now
        ).map(\.date)
        XCTAssertEqual(window, expected["window"]!.arrayValue!.compactMap(\.stringValue))
    }

    // MARK: Fundraiser and donors

    func testFundraiser() {
        let inputs: [JSONValue?] = [
            nil,
            ["raisedUsd": 1219, "goalUsd": 2000, "pastGoalsUsd": [1000], "source": "live"],
            ["raisedUsd": "1219.75", "goalUsd": "5000.000", "pastGoalsUsd": [1000, 1000, "x", 0.5, 2500, 7000], "source": "record", "updatedAt": "2026-08-03T10:00:00Z"],
            ["raisedUsd": -1, "goalUsd": 100],
            ["raisedUsd": 2500, "goalUsd": 1000, "pastGoalsUsd": [500, 1000]],
        ]
        let fundraiser = oracle["fundraiser"]!
        for (input, want) in zip(inputs, fundraiser["totals"]!.arrayValue!) {
            let total = FundraiserTotal(parsing: input)
            XCTAssertEqual(total?.raisedUsd, want["parsed"]?["raisedUsd"]?.intValue)
            XCTAssertEqual(total?.goalUsd, want["parsed"]?["goalUsd"]?.intValue)
            XCTAssertEqual(total?.pastGoalsUsd ?? [], want["parsed"]?["pastGoalsUsd"]?.arrayValue?.compactMap(\.intValue) ?? [])
            XCTAssertEqual(total?.source.rawValue, want["parsed"]?["source"]?.stringValue)
            XCTAssertEqual(total?.updatedAt, want["parsed"]?["updatedAt"]?.stringValue)
            XCTAssertEqual(total?.progressPercent, want["progress"]?.intValue)
            XCTAssertEqual(total?.checkpoints.map { "\($0.amountUsd)/\($0.passed)" } ?? [], want["checkpoints"]!.arrayValue!.map { "\($0["amountUsd"]!.intValue!)/\($0["passed"]!.boolValue!)" })
            XCTAssertEqual(total?.checkpointNote, want["note"]?.stringValue)
        }
        let records: [JSONValue] = [
            ["raisedUsd": 12.9, "goalUsd": 1000, "updatedAt": "2026-08-03T10:00:00Z", "pastGoalsUsd": [500]],
            ["raisedUsd": 12, "goalUsd": 0, "updatedAt": "2026-08-03T10:00:00Z"],
            ["raisedUsd": 12, "goalUsd": 10, "updatedAt": "nope"],
        ]
        for (input, want) in zip(records, fundraiser["records"]!.arrayValue!) {
            let record = FundraiserRecord(parsing: input)
            XCTAssertEqual(record?.raisedUsd, want["raisedUsd"]?.intValue)
            XCTAssertEqual(record?.goalUsd, want["goalUsd"]?.intValue)
        }
        for row in fundraiser["usd"]!.arrayValue! {
            let n = row[0]!.doubleValue!
            XCTAssertEqual(Fundraiser.formatUsd(Int(jsRound(n))), row[1]!.stringValue, "formatUsd(\(n))")
        }
    }

    func testDonors() {
        let inputs: [JSONValue] = [
            ["subject": "did:plc:b", "handle": "Bee.Example", "createdAt": "2026-08-01T00:00:00Z"],
            ["subject": "did:plc:a", "createdAt": "2026-08-01T00:00:00Z"],
            ["subject": "did:plc:c", "handle": "not a handle", "createdAt": "2026-09-01T00:00:00Z"],
            ["subject": "nope", "createdAt": "2026-09-01T00:00:00Z"],
            ["subject": "did:plc:d", "createdAt": "garbage"],
        ]
        let donors = oracle["donors"]!
        let parsed = inputs.map { DonorRecord(parsing: $0) }
        for (record, want) in zip(parsed, donors["parsed"]!.arrayValue!) {
            XCTAssertEqual(record?.subject, want["subject"]?.stringValue)
            XCTAssertEqual(record?.handle, want["handle"]?.stringValue)
        }
        XCTAssertEqual(parsed.compactMap { $0 }.sorted(by: DonorRecord.newestFirst).map(\.subject), donors["sorted"]!.arrayValue!.compactMap(\.stringValue))
        for row in donors["isDid"]!.arrayValue! { XCTAssertEqual(Donors.isDid(row[0]!.stringValue), row[1]!.boolValue) }
        for row in donors["isHandle"]!.arrayValue! { XCTAssertEqual(Donors.isHandle(row[0]!.stringValue), row[1]!.boolValue) }
    }

    // MARK: Feedback, the update post, scopes

    func testFeedbackSort() {
        func item(_ uri: String, _ up: Int, _ down: Int, _ replies: Int, _ createdAt: String) -> BoardItem {
            BoardItem(uri: uri, cid: "c", author: FeedbackAuthor(did: "did:plc:x"), title: uri, body: nil, tags: [], createdAt: createdAt, imageCount: 0, upvotes: up, downvotes: down, replyCount: replies, status: nil)
        }
        let items = [
            item("at://x/d/1", 5, 1, 0, "2026-09-01T00:00:00Z"),
            item("at://x/d/2", 4, 0, 9, "2026-09-02T00:00:00Z"),
            item("at://x/d/3", 4, 0, 9, "2026-09-02T00:00:00Z"),
            item("at://x/d/4", 0, 3, 2, "bad"),
            item("at://x/d/5", 4, 0, 1, "2026-09-10T00:00:00Z"),
        ]
        let feedback = oracle["feedback"]!
        XCTAssertEqual(Feedback.sort(items, by: .top).map(\.uri), feedback["top"]!.arrayValue!.compactMap(\.stringValue))
        XCTAssertEqual(Feedback.sort(items, by: .new).map(\.uri), feedback["new"]!.arrayValue!.compactMap(\.stringValue))
        XCTAssertEqual(Feedback.sort(items, by: .discussed).map(\.uri), feedback["discussed"]!.arrayValue!.compactMap(\.stringValue))
    }

    func testFlushesUpdate() {
        var stats = GlobalStats(json: [
            "totalCount": 3324, "flushesPerDay": 6, "totalFlushers": 271, "monthlyActiveFlushers": 21, "dailyActiveFlushers": 4.1, "newFlushers": 9,
            "emojiStats": [["emoji": "🚽", "count": 859]],
            "emojiTrends": [["emoji": "💩", "count": 46, "prevCount": 67, "delta": -21, "pctChange": -31.3]],
            "leaderboard": [["did": "did:plc:a", "count": 1102, "handle": "xan.lol"]],
            "leaderboard30d": [["did": "did:plc:b", "count": 46, "handle": "zschamis.com"]],
        ])!
        stats.chartData = []
        let total = FundraiserTotal(raisedUsd: 1219, goalUsd: 2000, pastGoalsUsd: [1000], source: .live, updatedAt: nil)
        let lines = FlushesUpdate.lines(stats: stats, fundraiser: total)
        let update = oracle["update"]!
        XCTAssertEqual(lines.map { "\($0.id)|\($0.label)|\($0.text)" }, update["lines"]!.arrayValue!.map { "\($0["id"]!.stringValue!)|\($0["label"]!.stringValue!)|\($0["text"]!.stringValue!)" })
        XCTAssertEqual(FlushesUpdate.lines(stats: nil, fundraiser: nil).map(\.id), update["linesNoStats"]!.arrayValue!.map { $0["id"]!.stringValue! })
        let draft = FlushesUpdate.build(lines, selected: FlushesUpdate.defaultLines, link: "https://flushes.app")
        XCTAssertEqual(draft, update["draft"]!.stringValue)
        let measure = FlushesUpdate.measure(draft)
        XCTAssertEqual(measure.used, update["measure"]!["used"]!.intValue)
        XCTAssertEqual(measure.fits, update["measure"]!["fits"]!.boolValue)
    }

    func testScopes() {
        let scopes = oracle["scopes"]!
        XCTAssertEqual(Scopes.scope, scopes["scope"]!.stringValue)
        for row in scopes["grants"]!.arrayValue! {
            XCTAssertEqual(Scopes.grantsCollection(row[0]!.stringValue!, row[1]!.stringValue!), row[2]!.boolValue, row[1]!.stringValue!)
        }
    }
}
