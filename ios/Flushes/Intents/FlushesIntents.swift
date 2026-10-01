import AppIntents
import FlushesKit
import Foundation

// Shortcuts and Siri.
//
// The website's answer to "post without opening anything" is an iCloud
// shortcut that an NFC tag by the toilet can fire. In the app the same job is
// done by App Intents, which run in the app's own process with the signed-in
// session, so they need no token copied anywhere. Every check the composer
// makes (length, the content filter, the two-in-half-an-hour limit) is made
// here too.

// MARK: Errors

enum FlushesIntentError: Error, CustomLocalizedStringResourceConvertible {
    case notSignedIn
    case refused(String)

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .notSignedIn:
            return "Sign in to Flushes in the app first."
        case .refused(let message):
            return "\(message)"
        }
    }
}

// MARK: Emoji

/// One of the flush palette's emoji, for a Shortcuts parameter or a Siri
/// phrase ("Post a 💩 flush").
struct FlushEmojiEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Flush Emoji"
    static var defaultQuery = FlushEmojiQuery()

    let id: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(id) \(FlushEmoji.label(for: id))")
    }
}

struct FlushEmojiQuery: EnumerableEntityQuery {
    func allEntities() async throws -> [FlushEmojiEntity] {
        FlushEmoji.all.map { FlushEmojiEntity(id: $0) }
    }

    func entities(for identifiers: [String]) async throws -> [FlushEmojiEntity] {
        identifiers.filter(FlushEmoji.isAllowed).map { FlushEmojiEntity(id: $0) }
    }

    func suggestedEntities() async throws -> [FlushEmojiEntity] {
        try await allEntities()
    }
}

// MARK: Post a flush

struct PostFlushIntent: AppIntent {
    static var title: LocalizedStringResource = "Post a Flush"
    static var description = IntentDescription(
        "Posts a flush to your Atmosphere account, the same as holding the Flush button in the app.",
        categoryName: "Flushing"
    )
    /// Posting is public, so a locked phone asks for Face ID, Touch ID or the
    /// passcode before Siri can do it.
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(
        title: "Status",
        description: "What comes after “is”. Leave it empty to post “is flushing”.",
        requestValueDialog: "What are you up to?"
    )
    var status: String?

    @Parameter(title: "Emoji", description: "Leave it empty to use your usual starting emoji from Settings.")
    var emoji: FlushEmojiEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Post \(\.$emoji) flush \(\.$status)")
    }

    init() {}

    init(status: String?, emoji: FlushEmojiEntity?) {
        self.status = status
        self.emoji = emoji
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let app = AppModel.shared
        await app.start()
        guard let writer = app.auth.writer else { throw FlushesIntentError.notSignedIn }

        let typed = (status ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let text = FlushText.composedText(typed)
        guard text.utf16.count <= FlushText.maxFlushLength else {
            throw FlushesIntentError.refused("That flush runs long. The limit is \(FlushText.maxFlushLength) characters, counting the \"is\".")
        }

        let pool = app.preferences.flushEmojis
        let chosen = emoji?.id
            ?? (app.preferences.value.randomizeFlushEmoji
                ? FlushEmoji.random(from: pool)
                : (pool.contains(FlushEmoji.default) ? FlushEmoji.default : (pool.first ?? FlushEmoji.default)))

        // The rate limit counts the person's own rows in the feed, as the
        // website does, so the feed has to have been read at least once.
        await app.feed.loadIfNeeded()
        if let blocked = app.feed.checkBeforePost(text: text, did: app.auth.did) {
            throw FlushesIntentError.refused(blocked)
        }

        let entry: FlushEntry
        do {
            entry = try await app.feed.post(typed: text, emoji: chosen, writer: writer, handle: app.auth.handle)
        } catch {
            if error.isSessionExpired { app.auth.sessionExpired() }
            throw FlushesIntentError.refused(error.displayMessage)
        }
        SoundPlayer.shared.play(.flush)

        let link: String
        if let handle = FlushText.linkableHandle(entry.authorHandle), let rkey = entry.rkey {
            link = app.api.flushPermalink(handle: handle, rkey: rkey).absoluteString
        } else {
            link = entry.uri
        }
        return .result(value: link, dialog: "Flushed: \(chosen) \(entry.text)")
    }
}

/// Opens the composer, for anybody who wants the dial and the hold.
struct OpenComposerIntent: AppIntent {
    static var title: LocalizedStringResource = "Open the Composer"
    static var description = IntentDescription("Opens Flushes with the composer up.", categoryName: "Flushing")
    static var openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        let router = AppModel.shared.router
        router.show(.feed)
        router.composeRequested = true
        return .result()
    }
}

// MARK: Reading

/// The signed-in person's own numbers, from `/api/stats/profile`.
struct MyStatsIntent: AppIntent {
    static var title: LocalizedStringResource = "Get My Flush Stats"
    static var description = IntentDescription(
        "Your total number of flushes and your current streak.",
        categoryName: "Stats"
    )

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<Int> & ProvidesDialog {
        let app = AppModel.shared
        await app.start()
        guard let did = app.auth.did else { throw FlushesIntentError.notSignedIn }
        let stats: ProfileStats
        do {
            stats = try await app.api.profileStats(did: did)
        } catch {
            throw FlushesIntentError.refused(error.displayMessage)
        }
        let total = "\(NumberFormat.grouped(stats.totalCount)) \(stats.totalCount == 1 ? "flush" : "flushes")"
        let streak = stats.currentStreak == 1 ? "1 day" : "\(NumberFormat.grouped(stats.currentStreak)) days"
        return .result(
            value: stats.totalCount,
            dialog: "You have posted \(total). Your current streak is \(streak), and your longest is \(NumberFormat.grouped(stats.longestStreak))."
        )
    }
}

/// Everybody's numbers, from `/api/stats`.
struct GlobalStatsIntent: AppIntent {
    static var title: LocalizedStringResource = "Get Flushes Stats"
    static var description = IntentDescription(
        "How many flushes have been posted on Flushes, and how many a day.",
        categoryName: "Stats"
    )

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<Int> & ProvidesDialog {
        let app = AppModel.shared
        let stats: GlobalStats
        do {
            stats = try await app.api.globalStats()
        } catch {
            throw FlushesIntentError.refused(error.displayMessage)
        }
        return .result(
            value: stats.totalCount,
            dialog: "\(NumberFormat.grouped(stats.totalCount)) flushes so far, about \(ShareIntent.formatPerDay(stats.flushesPerDay)) a day."
        )
    }
}

/// Who is flushing right now: the newest rows of the feed, as text.
struct LatestFlushesIntent: AppIntent {
    static var title: LocalizedStringResource = "Get Latest Flushes"
    static var description = IntentDescription("The newest flushes in the feed.", categoryName: "Stats")

    @Parameter(title: "How Many", default: 5, inclusiveRange: (1, 25))
    var count: Int

    static var parameterSummary: some ParameterSummary {
        Summary("Get the latest \(\.$count) flushes")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[String]> & ProvidesDialog {
        let app = AppModel.shared
        let page: FlushesAPI.FeedPage
        do {
            page = try await app.api.feed()
        } catch {
            throw FlushesIntentError.refused(error.displayMessage)
        }
        let lines = page.entries
            .filter { FlushEmoji.isAllowed($0.emoji) }
            .prefix(max(1, min(25, count)))
            .map { entry in
                "\(entry.emoji) \(FlushText.authorName(handle: entry.authorHandle, did: entry.authorDid)) \(FlushText.body(entry.text, handle: entry.authorHandle))"
            }
        guard !lines.isEmpty else {
            return .result(value: [], dialog: "The bowl is empty. Nobody has flushed recently.")
        }
        let spoken = lines.prefix(3).joined(separator: ". ")
        return .result(value: Array(lines), dialog: "\(spoken)")
    }
}

// MARK: Opening the app somewhere

enum FlushesDestination: String, AppEnum {
    case feed, stats, myProfile, search, settings, feedback, donate, about

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Flushes Screen"
    static var caseDisplayRepresentations: [FlushesDestination: DisplayRepresentation] = [
        .feed: "Feed",
        .stats: "Stats",
        .myProfile: "My Profile",
        .search: "Search",
        .settings: "Settings",
        .feedback: "Feedback",
        .donate: "Donate",
        .about: "About",
    ]
}

struct OpenFlushesIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Flushes"
    static var description = IntentDescription("Opens Flushes on the screen you pick.")
    static var openAppWhenRun = true

    @Parameter(title: "Screen", default: .feed)
    var destination: FlushesDestination

    static var parameterSummary: some ParameterSummary {
        Summary("Open \(\.$destination)")
    }

    init() {}

    init(destination: FlushesDestination) {
        self.destination = destination
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        let router = AppModel.shared.router
        switch destination {
        case .feed: router.show(.feed)
        case .stats: router.show(.stats)
        case .myProfile: router.show(.me)
        case .search: router.show(.search)
        case .settings: router.show(.more, .settings)
        case .feedback: router.show(.more, .feedback)
        case .donate: router.show(.more, .donate)
        case .about: router.show(.more, .about)
        }
        return .result()
    }
}

// MARK: Siri phrases

struct FlushesShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: PostFlushIntent(),
            phrases: [
                "Flush in \(.applicationName)",
                "Post a flush in \(.applicationName)",
                "Log a flush with \(.applicationName)",
                "I'm flushing in \(.applicationName)",
                "Post a \(\.$emoji) flush in \(.applicationName)",
                "Flush \(\.$emoji) in \(.applicationName)",
            ],
            shortTitle: "Post a Flush",
            systemImageName: "drop.fill"
        )
        AppShortcut(
            intent: OpenComposerIntent(),
            phrases: [
                "Compose a flush in \(.applicationName)",
                "Open the \(.applicationName) composer",
            ],
            shortTitle: "Compose",
            systemImageName: "square.and.pencil"
        )
        AppShortcut(
            intent: MyStatsIntent(),
            phrases: [
                "My \(.applicationName) stats",
                "How many times have I flushed in \(.applicationName)",
                "What's my \(.applicationName) streak",
            ],
            shortTitle: "My Stats",
            systemImageName: "person.crop.circle"
        )
        AppShortcut(
            intent: GlobalStatsIntent(),
            phrases: [
                "How many flushes on \(.applicationName)",
                "\(.applicationName) stats",
            ],
            shortTitle: "Flushes Stats",
            systemImageName: "chart.bar.fill"
        )
        AppShortcut(
            intent: LatestFlushesIntent(),
            phrases: [
                "Who is flushing on \(.applicationName)",
                "Latest \(.applicationName)",
            ],
            shortTitle: "Latest Flushes",
            systemImageName: "list.bullet"
        )
        AppShortcut(
            intent: OpenFlushesIntent(),
            phrases: [
                "Open \(\.$destination) in \(.applicationName)",
                "Show \(.applicationName) \(\.$destination)",
            ],
            shortTitle: "Open Flushes",
            systemImageName: "arrow.up.forward.app"
        )
    }

    static var shortcutTileColor: ShortcutTileColor = .lightBlue
}
