import XCTest
@testable import FlushesKit

final class EngagementAndSoundTests: XCTestCase {
    func entry(_ uri: String, _ did: String, _ createdAt: String) -> FlushEntry {
        FlushEntry(id: uri, uri: uri, cid: "", authorDid: did, authorHandle: nil, text: "", emoji: "🚽", createdAt: createdAt)
    }

    func testRateLimitAllowsTwoPerHalfHour() {
        let now = ISODate.parseMillis("2026-09-15T12:00:00Z")!
        let one = [entry("a", "did:me", "2026-09-15T11:50:00Z")]
        XCTAssertEqual(RateLimit.flushWaitMs([one], did: "did:me", nowMs: now), 0)
        let two = one + [entry("b", "did:me", "2026-09-15T11:40:00Z"), entry("c", "did:other", "2026-09-15T11:59:00Z")]
        // The older of the two recent flushes unblocks at 12:10.
        XCTAssertEqual(RateLimit.flushWaitMs([two, one], did: "did:me", nowMs: now), 10 * 60 * 1000)
        XCTAssertEqual(RateLimit.formatWait(10 * 60 * 1000), "10 minutes")
        XCTAssertEqual(RateLimit.formatWait(1), "1 minute")
        XCTAssertEqual(RateLimit.formatWait(0), "less than a minute")
        let stale = [entry("d", "did:me", "2026-09-15T11:00:00Z"), entry("e", "did:me", "2026-09-15T11:20:00Z")]
        XCTAssertEqual(RateLimit.flushWaitMs([stale], did: "did:me", nowMs: now), 0)
    }

    func reaction(_ did: String, _ handle: String?, _ emoji: String) -> HydratedReaction {
        HydratedReaction(uri: "at://\(did)/im.flushing.reaction/1", authorDid: did, authorHandle: handle, emoji: emoji, subjectUri: "at://x/im.flushing.right.now/1", createdAt: "")
    }

    func testReactorSentence() {
        let counts = InteractionCounts(reactions: 7, reactors: 6, replies: 0, byEmoji: [EmojiCount(emoji: "💩", count: 4), EmojiCount(emoji: "🚽", count: 2), EmojiCount(emoji: "🎉", count: 1)])
        let reactors = [
            reaction("did:plc:me", nil, "🚽"),
            reaction("did:plc:dame", "dame.is", "💩"),
            reaction("did:plc:bad", "gone.invalid", "💩"),
            reaction("did:plc:third", "third.example", "💩"),
        ]
        let summary = ReactionSummary(counts: counts, reactors: reactors, viewerDid: "did:plc:me", viewerReacted: true, myEmoji: "🚽")
        XCTAssertEqual(summary.glyphs, ["💩", "🚽", "🎉"])
        XCTAssertEqual(summary.sentence, "you, @dame.is, did:plc:bad and 3 others")
        XCTAssertEqual(ReactionSummary.readout(total: 7, people: 6, signedIn: true), "7 reactions from 6 people")
        XCTAssertEqual(ReactionSummary.readout(total: 0, people: 0, signedIn: false), "No reactions yet.")
        XCTAssertEqual(ReactionSummary.join(["a", "b"]), "a and b")
        let nobody = ReactionSummary(counts: nil, reactors: [], viewerDid: nil, viewerReacted: false, myEmoji: nil)
        XCTAssertNil(nobody.sentence)
    }

    func testEngagementLabel() {
        XCTAssertEqual(
            EngagementLabel.text(handle: "dame.is", reactions: 2, replies: 1, myEmoji: "🚽"),
            "Reactions and replies on @dame.is’s flush: 2 reactions, 1 reply, you reacted with toilet"
        )
        XCTAssertEqual(EngagementLabel.text(handle: nil, reactions: 0, replies: 0, myEmoji: nil), "Reactions and replies on this flush: none yet")
    }

    func testEverySoundRendersAudibleAndBounded() {
        let synth = SoundSynth(sampleRate: 22_050)
        for name in SoundName.allCases {
            let samples = synth.render(name)
            XCTAssertFalse(samples.isEmpty, name.rawValue)
            let peak = samples.map(abs).max() ?? 0
            XCTAssertGreaterThan(peak, 0.001, "\(name.rawValue) is silent")
            XCTAssertLessThan(peak, 1, "\(name.rawValue) clips")
        }
        XCTAssertEqual(Double(synth.render(.flush).count) / 22_050, 1.6, accuracy: 0.05)
    }
}
