import FlushesKit
import SwiftUI

/// The home page, from `src/app/(feed)/page.tsx`: the masthead and the
/// fundraiser, the Flush button, then recent flushes, live.
struct FeedScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase

    @State private var composing = false
    @State private var open: OpenFlush?
    @State private var editing: OpenFlush?

    struct OpenFlush: Identifiable {
        let entry: FlushEntry
        var id: String { entry.uri }
    }

    private var feed: FeedModel { app.feed }
    private var signedIn: Bool { app.auth.isSignedIn }

    var body: some View {
        List {
            Group {
                masthead
                composerSlot
                FirstFlushNote(show: feed.hasFlushed) { app.router.open(.donate) }
                feedHeader
                if let error = feed.error {
                    Notice(tone: .bad, text: error)
                }
                rows
            }
            .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .screenBackground()
        .navigationTitle("Flushes")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Image("FlushesWordmark")
                    .resizable()
                    .scaledToFit()
                    .frame(height: 26)
                    .accessibilityLabel("Flushes")
            }
            // The item itself is conditional, not the button inside it: an
            // item with nothing in it still draws its glass capsule.
            if signedIn {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        composing = true
                    } label: {
                        Image(systemName: "square.and.pencil")
                    }
                    .accessibilityLabel("Post a flush")
                }
            }
        }
        .refreshable {
            await feed.fetchLatest()
            app.interactions.refresh(feed.rows.filter { !$0.pending }.map(\.entry))
        }
        .overlay(alignment: .top) { successToast }
        .sheet(isPresented: $composing) { ComposeSheet() }
        .sheet(item: $open) { item in
            FlushSheet(entry: feed.entry(item.entry.uri) ?? item.entry)
        }
        .sheet(item: $editing) { item in
            EditFlushSheet(
                entry: item.entry,
                onSave: { text, emoji in
                    guard let writer = app.auth.writer else { throw OAuthError.notSignedIn }
                    try await feed.edit(item.entry, text: text, emoji: emoji, writer: writer)
                },
                onDelete: {
                    guard let writer = app.auth.writer else { throw OAuthError.notSignedIn }
                    try await feed.delete(item.entry, writer: writer)
                    app.interactions.forget(item.entry.uri)
                }
            )
        }
        .task {
            await feed.loadIfNeeded()
            #if DEBUG
            // `-FlushesOpenFirstFlush YES` on the launch command line opens the
            // newest flush's sheet, for the simulator screenshots in CI.
            if UserDefaults.standard.bool(forKey: "FlushesOpenFirstFlush"), open == nil,
               let row = feed.rows.first(where: { !$0.pending }) {
                open = OpenFlush(entry: row.entry)
            }
            #endif
        }
        .task(id: confirmedUris) {
            app.interactions.queue(feed.rows.filter { !$0.pending }.map(\.entry))
        }
        .onAppear {
            feed.setLive(scenePhase == .active)
            handleComposeRequest()
        }
        .onDisappear { feed.setLive(false) }
        .onChange(of: scenePhase) { _, phase in feed.setLive(phase == .active) }
        .onChange(of: app.router.composeRequested) { _, _ in handleComposeRequest() }
        .onChange(of: app.auth.isRestoring) { _, _ in handleComposeRequest() }
        .onChange(of: app.auth.handle) { _, handle in
            if let handle, let did = app.auth.did { feed.viewerHandleResolved(did: did, handle: handle) }
        }
    }

    private var confirmedUris: [String] {
        feed.rows.filter { !$0.pending }.map(\.entry.uri)
    }

    /// `?compose`, a quick action, Siri or a Shortcut asked for the composer.
    /// Waits for the session to be restored, and sends somebody signed out to
    /// sign in rather than opening a sheet that cannot post.
    private func handleComposeRequest() {
        guard app.router.composeRequested, !app.auth.isRestoring else { return }
        app.router.composeRequested = false
        if signedIn { composing = true } else { app.router.signIn() }
    }

    // MARK: Masthead

    private var masthead: some View {
        VStack(spacing: 14) {
            VStack(spacing: 6) {
                Text("The Internet’s Bathroom")
                    .font(.display)
                    .foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Text("Currently flushing? Tell the world.")
                    .font(.flushes(.title3, .semibold))
                    .foregroundStyle(Palette.ink2)
                    .multilineTextAlignment(.center)
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { stanceChip; protocolChip }
                VStack(spacing: 8) { stanceChip; protocolChip }
            }
            FundraiserBar(
                onDonate: { app.router.open(.donate) },
                onDonors: { app.router.open(.donate) }
            )
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 8)
    }

    private var stanceChip: some View {
        HStack(spacing: 6) {
            Text(Fundraiser.transFlag).accessibilityLabel("Transgender flag")
            Text(Fundraiser.allGenderLine)
        }
        .font(.flushes(.footnote, .heavy))
        .foregroundStyle(Palette.ink2)
        .padding(.horizontal, 14)
        .frame(minHeight: 34)
        .background(Capsule().fill(Palette.panel))
        .overlay(Capsule().stroke(Palette.skySoft, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    private var protocolChip: some View {
        Button {
            app.router.open(.about)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "at").font(.system(size: 13, weight: .bold))
                Text("Built on the AT Protocol")
            }
            .font(.flushes(.footnote, .heavy))
            .foregroundStyle(Palette.skyText)
            .padding(.horizontal, 14)
            .frame(minHeight: 34)
            .background(Capsule().fill(Palette.skySofter))
        }
        .buttonStyle(.borderless)
    }

    // MARK: Composer

    @ViewBuilder private var composerSlot: some View {
        if app.auth.isRestoring {
            EmptyView()
        } else if signedIn {
            Button {
                composing = true
            } label: {
                HStack(spacing: 10) {
                    Text("🚽").font(.system(size: 26)).accessibilityHidden(true)
                    Text("Flush")
                }
            }
            .buttonStyle(SkyButtonStyle(minHeight: 60))
            .accessibilityHint("Opens the composer")
        } else {
            Button {
                app.router.signIn()
            } label: {
                Label("Sign in", systemImage: "person.crop.circle.badge.plus")
            }
            .buttonStyle(PanelButtonStyle())
        }
    }

    // MARK: Feed

    private var feedHeader: some View {
        HStack {
            Text("Recent Flushes")
                .font(.headline2)
                .foregroundStyle(Palette.ink)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            if feed.streamStatus == .live, feed.error == nil {
                HStack(spacing: 6) {
                    LiveDot()
                    Text("Live").font(.flushes(.footnote, .heavy)).foregroundStyle(Palette.ok)
                }
                .accessibilityElement(children: .combine)
            } else {
                Button {
                    Task { await feed.fetchLatest() }
                } label: {
                    HStack(spacing: 6) {
                        if feed.refreshing { ProgressView().controlSize(.small) }
                        Text(feed.refreshing ? "Refreshing..." : "Refresh")
                    }
                }
                .buttonStyle(QuietButtonStyle(minHeight: 36))
                .disabled(feed.loading || feed.refreshing)
            }
        }
        .padding(.top, 8)
    }

    @ViewBuilder private var rows: some View {
        if feed.loading {
            ForEach(0..<6, id: \.self) { _ in FlushRowSkeleton() }
        } else if feed.rows.isEmpty {
            if feed.error == nil { emptyState }
        } else {
            let hintUri = feed.rows.first(where: { !$0.pending })?.entry.uri
            ForEach(feed.rows) { row in
                FlushRow(
                    entry: row.entry,
                    pending: row.pending,
                    arrival: feed.arrivals.contains(row.entry.uri),
                    droplet: feed.droplets.contains(row.entry.uri),
                    hint: row.entry.uri == hintUri,
                    onOpen: { open = OpenFlush(entry: row.entry) },
                    onEdit: { editing = OpenFlush(entry: row.entry) }
                )
                .padding(.vertical, 6)
            }
            if !feed.entries.isEmpty, feed.nextCursor != nil {
                Button {
                    Task { await feed.loadOlder() }
                } label: {
                    HStack(spacing: 8) {
                        if feed.loadingMore { ProgressView().controlSize(.small) }
                        Text(feed.loadingMore ? "Loading older flushes..." : "Load older flushes")
                        if !feed.loadingMore { Image(systemName: "chevron.down.2") }
                    }
                }
                .buttonStyle(PanelButtonStyle())
                .disabled(feed.loadingMore || feed.refreshing)
                .padding(.vertical, 8)
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 8) {
            Text("The bowl is empty. Nobody has flushed recently.")
            if signedIn {
                Text("Be the first. Post a flush.")
            } else {
                Button("Sign in and be the first to flush.") { app.router.signIn() }
                    .buttonStyle(.borderless)
                    .foregroundStyle(Palette.skyText)
            }
        }
        .font(.flushes(.body, .semibold))
        .foregroundStyle(Palette.ink2)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .card(radius: Radius.xl, padding: 24)
    }

    @ViewBuilder private var successToast: some View {
        if let message = feed.actionSuccess {
            Text(message)
                .font(.flushes(.subheadline, .bold))
                .foregroundStyle(Palette.ok)
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .background(Capsule().fill(Palette.okSoft))
                .padding(.top, 8)
                .transition(.move(edge: .top).combined(with: .opacity))
                .accessibilityAddTraits(.isStaticText)
        }
    }
}

/// The pulsing green dot beside "Live".
struct LiveDot: View {
    @State private var pulse = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Circle()
            .fill(Palette.ok)
            .frame(width: 9, height: 9)
            .background(
                Circle()
                    .fill(Palette.ok.opacity(0.35))
                    .scaleEffect(pulse ? 2.2 : 1)
                    .opacity(pulse ? 0 : 1)
            )
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeOut(duration: 1.6).repeatForever(autoreverses: false)) { pulse = true }
            }
            .accessibilityHidden(true)
    }
}
