import FlushesKit
import SwiftUI

/// A flusher's profile, from `src/app/profile/[handle]/page.tsx`: who they
/// are and when they flush, the streak, the year, the badges and the buddies
/// from the index, the statistics and the roll-up from their own repo, then
/// every flush they have posted.
///
/// `identifier` is a handle or a DID, as the website's path segment is.
struct ProfileScreen: View {
    let identifier: String

    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var model: ProfileModel
    @State private var open: OpenFlush?
    @State private var editing: OpenFlush?

    struct OpenFlush: Identifiable {
        let entry: FlushEntry
        var id: String { entry.uri }
    }

    init(identifier: String) {
        self.identifier = identifier
        _model = State(initialValue: ProfileModel(identifier: identifier))
    }

    private var regular: Bool { sizeClass == .regular }

    var body: some View {
        Group {
            if model.handleNotFound {
                notFound
            } else {
                content
            }
        }
        .navigationTitle(navigationTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: identifier) {
            if model.identifier != identifier {
                model = ProfileModel(identifier: identifier)
            }
            model.start(app)
        }
    }

    private var navigationTitle: String {
        if model.handleNotFound { return "Profile not found" }
        if let handle = model.profile?.handle { return "@\(handle)" }
        return model.fallbackTitle
    }

    private var canEdit: Bool {
        app.auth.isSignedIn && model.isOwnProfile(viewerDid: app.auth.did)
    }

    private var visibleUris: [String] { model.visibleEntries.map(\.uri) }

    // MARK: Layout

    private var content: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                header
                    .padding(.bottom, 24)

                if let error = model.error {
                    Notice(tone: .bad, text: error)
                        .padding(.bottom, 16)
                }

                if !model.statsUnavailable {
                    insights
                        .padding(.bottom, 24)
                }

                if !model.loading, model.error == nil {
                    statistics
                        .padding(.bottom, 24)
                }

                if !model.loading, model.error == nil, let rollUp = model.rollUp {
                    rollUpSection(rollUp)
                        .padding(.bottom, 24)
                }

                feed
            }
            .padding(16)
            .padding(.bottom, 24)
            .readableWidth(760)
        }
        .screenBackground()
        .refreshable {
            await model.reload(app)
            app.interactions.refresh(model.visibleEntries)
        }
        .overlay(alignment: .top) { successToast }
        .animation(.spring(response: 0.35, dampingFraction: 0.8), value: model.actionSuccess)
        .task(id: visibleUris) {
            app.interactions.queue(model.visibleEntries)
        }
        .sheet(item: $open) { item in
            FlushSheet(entry: sheetEntry(for: item.entry))
        }
        .sheet(item: $editing) { item in
            EditFlushSheet(
                entry: item.entry,
                onSave: { text, emoji in
                    guard let writer = app.auth.writer else { throw OAuthError.notSignedIn }
                    try await writer.updateFlush(uri: item.entry.uri, text: text, emoji: emoji, originalCreatedAt: item.entry.createdAt)
                    model.applyEdit(uri: item.entry.uri, text: text, emoji: emoji)
                    app.feed.update(item.entry.uri) { entry in
                        entry.text = text
                        entry.emoji = emoji
                    }
                },
                onDelete: {
                    guard let writer = app.auth.writer else { throw OAuthError.notSignedIn }
                    try await writer.deleteFlush(uri: item.entry.uri)
                    model.applyDelete(uri: item.entry.uri)
                    app.feed.remove(item.entry.uri)
                    app.interactions.forget(item.entry.uri)
                }
            )
        }
    }

    /// The flush behind the sheet, from the same list the rows come from, with
    /// the resolved handle as its author so a DID address does not print as one.
    private func sheetEntry(for entry: FlushEntry) -> FlushEntry {
        var current = model.entry(entry.uri) ?? entry
        current.authorHandle = model.permalinkHandle
        return current
    }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 16) {
            if regular {
                profileInfo.card(radius: Radius.xl, padding: 24, lift: 6)
            } else {
                profileInfo
            }
            // Not drawn when the crawl failed: it would say "None yet" about
            // somebody whose flushes simply could not be read.
            if model.error == nil {
                ProfileDailyRhythm(rhythm: model.rhythm, loading: model.loading)
            }
        }
    }

    private var profileInfo: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .center, spacing: regular ? 20 : 16) {
                avatar
                VStack(alignment: .leading, spacing: 6) {
                    Text(model.profileTitle)
                        .font(.system(regular ? .largeTitle : .title, design: .rounded, weight: .bold))
                        .foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    identityMeta
                    // Keyed to the resolved DID, so the badge follows the
                    // person rather than the name in the address.
                    if let did = model.did, app.donors.isDonor(did) {
                        ProfileDonorBadge()
                            .padding(.top, 2)
                    }
                }
            }

            if model.profileError != nil {
                Text("Unable to load profile details")
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink3)
            }

            if let description = model.profile?.description {
                Text(description)
                    .font(.flushes(.body, .semibold))
                    .foregroundStyle(Palette.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }

            externalLinks
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var avatar: some View {
        let size: CGFloat = regular ? 96 : 64
        if model.profileLoading {
            SkeletonBlock(width: size, height: size)
                .profileLoadingStatus("Loading profile")
        } else {
            Avatar(url: model.profile?.avatar, fallback: model.avatarInitial, size: size, tone: 0)
                .background(Circle().fill(Palette.shadowTint).offset(y: 6))
        }
    }

    /// The handle (when the heading is a display name) and the pronouns, on
    /// one row that wraps.
    @ViewBuilder private var identityMeta: some View {
        if let profile = model.profile, profile.displayName != nil || profile.pronouns != nil {
            FlowLayout(spacing: 8) {
                if profile.displayName != nil {
                    Text(FlushText.authorName(handle: profile.handle, did: profile.did))
                        .font(.flushes(.body, .bold))
                        .foregroundStyle(Palette.skyText)
                        .lineLimit(1)
                }
                if let pronouns = profile.pronouns {
                    Text(pronouns)
                        .font(.flushes(.footnote, .semibold))
                        .foregroundStyle(Palette.ink3)
                        .lineLimit(1)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(regular ? Palette.skySofter : Palette.panel))
                        .accessibilityLabel("Pronouns: \(pronouns)")
                }
            }
        }
    }

    /// "View account on Anisota or Bluesky", the footer of the identity.
    private var externalLinks: some View {
        FlowLayout(spacing: 8) {
            Text("View account on")
                .frame(minHeight: 44)
            externalLink("Anisota", base: "https://anisota.net/profile/")
            Text("or")
                .frame(minHeight: 44)
            externalLink("Bluesky", base: "https://bsky.app/profile/")
        }
        .font(.flushes(.subheadline, .semibold))
        .foregroundStyle(Palette.ink2)
    }

    @ViewBuilder private func externalLink(_ title: String, base: String) -> some View {
        let actor = model.externalActor
        if let url = URL(string: base + actor) ?? URL(string: base + encodeURIComponent(actor)) {
            Link(destination: url) {
                Text(title)
                    .font(.flushes(.subheadline, .bold))
                    .foregroundStyle(Palette.skyText)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .background(Capsule().fill(regular ? Palette.skySofter : Palette.panel))
                    .background(Capsule().fill(Palette.shadowTint).offset(y: 3))
                    .contentShape(Capsule())
            }
        }
    }

    // MARK: Index insights

    /// The streak, the year grid, the badges and the buddies: the parts of the
    /// page that come from the index rather than the crawl.
    private var insights: some View {
        VStack(alignment: .leading, spacing: 24) {
            if model.showIndexDrift, let indexTotal = model.indexTotal {
                Text(indexNote(indexTotal))
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }

            VStack(alignment: .leading, spacing: 16) {
                Text("Streak and activity")
                    .font(.headline2)
                    .foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
                ProfileStreakCard(
                    currentStreak: model.stats?.currentStreak ?? 0,
                    longestStreak: model.stats?.longestStreak ?? 0,
                    activeToday: model.stats?.streakActiveToday ?? false,
                    loading: model.statsLoading
                )
                ProfileContributionGraph(
                    days: model.stats?.days ?? [],
                    today: model.graphToday,
                    loading: model.statsLoading
                )
            }

            ProfileAchievementGrid(achievements: model.achievements, loading: model.statsLoading)

            ProfileFlushBuddies(buddies: model.stats?.buddies ?? [], loading: model.statsLoading)
        }
    }

    private func indexNote(_ indexTotal: Int) -> String {
        "Counted from the flushes.app index, which has \(NumberFormat.grouped(indexTotal)) flushes for this account against \(NumberFormat.grouped(model.totalCount)) in their Atmosphere account."
    }

    // MARK: Statistics

    /// The page's one headline total, and it is the crawl's.
    private var statLine: String {
        let total = model.totalCount
        var line = "\(total) total \(total == 1 ? "flush" : "flushes")"
        if model.flushesPerDay > 0 {
            let unit = model.flushesPerDay == 1 ? "flush" : "flushes"
            line += ", averaging \(ShareIntent.formatPerDay(model.flushesPerDay)) \(unit) per active day"
        }
        return line
    }

    private var statistics: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Flushing Statistics")
                .font(.headline2)
                .foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            Text(statLine)
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink2)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 8)

            if let chart = model.activityChart {
                ProfileActivityChart(chart: chart)
                    .padding(.top, 20)
                Button("Share My Stats") {
                    let text = ShareIntent.profileStatsText(
                        totalCount: model.totalCount,
                        flushesPerDay: model.flushesPerDay,
                        handle: model.shareHandle
                    )
                    openURL(ShareIntent.blueskyCompose(text))
                }
                .buttonStyle(SkyButtonStyle(fullWidth: !regular))
                .padding(.top, 20)
            } else {
                Text("Not enough data to display activity chart")
                    .font(.flushes(.body, .semibold))
                    .foregroundStyle(Palette.ink2)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .well(radius: Radius.lg, padding: 16)
                    .padding(.top, 20)
            }

            if !model.emojiStats.isEmpty {
                favoriteEmoji
                    .padding(.top, 28)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.xl, padding: regular ? 24 : 20, lift: 6)
    }

    private var favoriteEmoji: some View {
        let columns = regular
            ? Array(repeating: GridItem(.flexible(), spacing: 12), count: 8)
            : [GridItem(.adaptive(minimum: 72), spacing: 12)]
        return VStack(alignment: .leading, spacing: 16) {
            Text("Favorite Emoji")
                .font(.headline3)
                .foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: columns, spacing: 12) {
                ForEach(Array(model.emojiStats.prefix(8))) { stat in
                    VStack(spacing: 8) {
                        EmojiWell(emoji: stat.emoji, tone: EmojiTone.tone(for: stat.emoji), size: 44)
                        Text(String(stat.count))
                            .font(.flushes(.body, .bold))
                            .foregroundStyle(Palette.ink)
                            .monospacedDigit()
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .padding(.horizontal, 8)
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Palette.skySofter))
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Palette.shadowTint).offset(y: 2))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(stat.emoji) \(String(stat.count))")
                    .profileSoapTap(4)
                }
            }
        }
    }

    // MARK: Roll Up

    private func rollUpSection(_ rollUp: RollUp) -> some View {
        let year = String(rollUp.year)
        let currentYear = Calendar.current.component(.year, from: Date())
        let subtitle = rollUp.year == currentYear
            ? "\(year) so far in the Internet’s Bathroom"
            : "\(year) in the Internet’s Bathroom"
        let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: regular ? 4 : 2)

        return VStack(alignment: .leading, spacing: 0) {
            Text("Flushes Roll Up \(year)")
                .font(.headline2)
                .foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            Text(subtitle)
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink2)
                .padding(.top, 4)

            LazyVGrid(columns: columns, spacing: 12) {
                rollUpCard(String(rollUp.totalFlushes), label: "Total flushes")
                rollUpCard(String(rollUp.daysActive), label: "Days active")
                rollUpEmojiCard(rollUp.topEmoji)
                rollUpCard(String(rollUp.mostFlushesInDay), label: "Most in a day")
                rollUpCard("\(rollUp.activeStreak) days", label: "Longest streak")
                rollUpCard(rollUp.mostActiveMonth, label: "Top month")
                rollUpCard("\(rollUp.avgStatusLength)/59", label: "Avg. characters")
                rollUpCard(rollUp.mostFrequentTime, label: "Peak flush hour", footnote: "your local time")
            }
            .padding(.top, 20)

            Button("Share My Roll Up") {
                openURL(ShareIntent.blueskyCompose(rollUp.shareText))
            }
            .buttonStyle(SkyButtonStyle(fullWidth: !regular))
            .padding(.top, 20)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .well(radius: Radius.xl, padding: regular ? 24 : 20)
    }

    private func rollUpCard(_ value: String, label: String, footnote: String? = nil) -> some View {
        VStack(spacing: 4) {
            Text(value)
                .font(.system(regular ? .largeTitle : .title, design: .rounded, weight: .bold))
                .foregroundStyle(Palette.skyText)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
            Text(label)
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink2)
            if let footnote {
                Text(footnote)
                    .font(.flushes(.caption2, .semibold))
                    .foregroundStyle(Palette.ink3)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.vertical, 16)
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, minHeight: 116)
        .card(radius: Radius.lg, padding: 0, lift: 4)
        .accessibilityElement(children: .combine)
        .profileSoapTap()
    }

    private func rollUpEmojiCard(_ emoji: String) -> some View {
        let size: CGFloat = regular ? 64 : 56
        return VStack(spacing: 4) {
            EmojiWell(emoji: emoji, fill: Palette.emB1, size: size, emojiScale: 0.5)
            Text("Top emoji")
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ink2)
        }
        .multilineTextAlignment(.center)
        .padding(.vertical, 16)
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, minHeight: 116)
        .card(radius: Radius.lg, padding: 0, lift: 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(emoji), Top emoji")
        .profileSoapTap()
    }

    // MARK: Flushes

    @ViewBuilder private var feed: some View {
        if model.showFeedSkeletons {
            VStack(spacing: 12) {
                ForEach(0..<5, id: \.self) { _ in
                    FlushRowSkeleton()
                }
            }
            .profileLoadingStatus("Loading flushes")
        } else if !model.entries.isEmpty {
            ForEach(model.visibleEntries) { entry in
                ProfileFlushRow(
                    entry: entry,
                    rowHandle: model.rowHandle,
                    permalinkHandle: model.permalinkHandle,
                    canEdit: canEdit,
                    onOpen: { open = OpenFlush(entry: entry) },
                    onEdit: { editing = OpenFlush(entry: entry) }
                )
                .padding(.vertical, 6)
                // A sticker that overhangs the next row stays on top of it.
                .zIndex(app.interactions.milestone(entry.uri) == nil ? 0 : 1)
            }

            if model.loading {
                Text("Still fetching older flushes…")
                    .font(.flushes(.subheadline, .semibold))
                    .foregroundStyle(Palette.ink3)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
            }

            if model.remainingCount > 0 {
                Button(loadMoreTitle) {
                    model.loadMore()
                }
                .buttonStyle(PanelButtonStyle())
                .padding(.top, 8)
            }
        } else if model.error == nil {
            Text("No flushes found for this user.")
                .font(.flushes(.body, .semibold))
                .foregroundStyle(Palette.ink)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
                .card(radius: Radius.xl, padding: 20)
        }
    }

    private var loadMoreTitle: String {
        let remaining = model.remainingCount
        return "Load more (\(remaining) older \(remaining == 1 ? "flush" : "flushes"))"
    }

    @ViewBuilder private var successToast: some View {
        if let message = model.actionSuccess {
            Text(message)
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ok)
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .background(Capsule().fill(Palette.okSoft))
                .padding(.top, 8)
                .transition(.move(edge: .top).combined(with: .opacity))
        }
    }

    // MARK: Not found

    /// No such handle: the app's own not-found treatment rather than the
    /// profile with a message threaded through it.
    private var notFound: some View {
        ScrollView {
            StatusScreen(
                emoji: "🚽",
                title: "Nobody by that name",
                message: model.isDidAddress
                    ? "That DID does not resolve to an account we can read."
                    : "@\(model.handle) does not resolve to an account. The handle may be mistyped, or its owner may have changed it."
            ) {
                Button("Back to the feed") { app.router.show(.feed) }
                    .buttonStyle(QuietButtonStyle(minHeight: 48))
            }
            .card(radius: Radius.xl, padding: 8)
            .padding(16)
            .padding(.top, 32)
            .readableWidth()
        }
        .screenBackground()
    }
}
