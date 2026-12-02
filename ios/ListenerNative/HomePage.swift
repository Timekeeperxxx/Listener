import SwiftUI
import Observation

struct HomePage: View {
    @Environment(ListenerModel.self) private var model
    @Environment(Player.self) private var player
    private var feed: HomeFeed { model.home }
    private let previewCount = 4

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 26) {
                if model.profile?.offline == true {
                    Label("当前离线", systemImage: "wifi.slash").foregroundStyle(.secondary)
                    NavigationLink("打开下载与离线", value: Destination.downloads)
                } else {
                    dailySection
                    section("为你推荐", value: feed.radio) { tracks in
                        ForEach(tracks.prefix(previewCount)) { track in TrackRow(track: track, tracks: tracks) }
                        if tracks.isEmpty { empty("暂无推荐歌曲") }
                        else {
                            NavigationLink("查看全部", value: Destination.recommendedSongs(tracks))
                                .font(.subheadline.weight(.semibold))
                                .frame(minHeight: 44)
                        }
                    } placeholder: {
                        ForEach(0..<previewCount, id: \.self) { _ in
                            HomeRowPlaceholder(coverSide: 34, spacing: 9)
                                .frame(minHeight: 44)
                        }
                        HomeGlassPlaceholder(radius: 10).frame(width: 66, height: 26)
                            .frame(minHeight: 44)
                    }
                    section("推荐歌单", value: feed.playlists) { values in
                        if values.isEmpty { empty("暂无推荐歌单") }
                        recordShelf(values) { playlist, side in
                            NavigationLink(value: Destination.playlist(playlist)) {
                                RecordTile(title: playlist.name, subtitle: nil, cover: playlist.cover, coverSide: side)
                            }
                            .buttonStyle(.plain)
                        }
                    } placeholder: {
                        recordShelf {
                            ForEach(0..<3, id: \.self) { _ in
                                VStack(alignment: .leading, spacing: 5) {
                                    HomeGlassPlaceholder(radius: 12).frame(width: recordShelfSide, height: recordShelfSide)
                                    Text(" ").font(.subheadline.weight(.semibold))
                                        .lineLimit(2, reservesSpace: true)
                                        .overlay(alignment: .topLeading) {
                                            VStack(alignment: .leading, spacing: 7) {
                                                HomeGlassPlaceholder(radius: 4).frame(width: 112, height: 8)
                                                HomeGlassPlaceholder(radius: 4).frame(width: 72, height: 7)
                                            }
                                            .padding(.top, 5)
                                        }
                                }
                            }
                        }
                    }
                    section("排行榜", value: feed.charts) { values in
                        if values.isEmpty { empty("暂无排行榜") }
                        ForEach(values) { chart in PlaylistLink(playlist: chart.playlist) }
                    } placeholder: {
                        ForEach(0..<3, id: \.self) { _ in HomeRowPlaceholder(coverSide: 48, spacing: 12) }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        }
        .navigationTitle("推荐")
        .toolbar { if !model.checkingSession { AccountToolbar() } }
        .task(id: model.checkingSession) { await load(refresh: false) }
        .refreshable { await load(refresh: true) }
    }

    @ViewBuilder private var dailySection: some View {
        switch feed.daily {
        case let .success(value):
            NavigationLink(value: Destination.playlist(value.playlist)) {
                dailyCard {
                    Cover(url: value.tracks.first?.cover ?? value.playlist.cover, radius: 16)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("daily-card")
            .overlay(alignment: .bottomLeading) {
                if !value.tracks.isEmpty {
                    HStack(spacing: 8) {
                        Button { player.playCollection(value.tracks, shuffled: false) } label: {
                            Label("播放", systemImage: "play.fill")
                        }
                        .buttonStyle(.glassProminent)
                        Button { player.playCollection(value.tracks, shuffled: true) } label: {
                            Image(systemName: "shuffle").frame(minWidth: 28)
                        }
                        .buttonStyle(.glass)
                        .accessibilityLabel("随机播放每日 30 首")
                    }
                    .padding(20)
                }
            }
        case let .failure(error):
            VStack(alignment: .leading, spacing: 10) {
                Text("每日 30 首").font(.title2.bold())
                empty(error.localizedDescription)
                Button("重试") { Task { await load(refresh: true) } }
            }
        case nil:
            dailyCard { HomeGlassPlaceholder(radius: 16) }
                .overlay(alignment: .bottomLeading) {
                    HStack(spacing: 8) {
                        HomeGlassPlaceholder(radius: 18).frame(width: 78, height: 36)
                        HomeGlassPlaceholder(radius: 18).frame(width: 48, height: 36)
                    }
                    .padding(20)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("正在加载每日 30 首")
        }
    }

    private func dailyCard<Artwork: View>(@ViewBuilder artwork: () -> Artwork) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 20) {
                dailyTitle
                artwork().frame(width: 106, height: 106)
            }
            dailyTitle
        }
        .padding(20)
        .frame(maxWidth: .infinity, minHeight: 146, alignment: .leading)
        .contentShape(.rect(cornerRadius: 24))
        .background(.tint.opacity(0.10), in: .rect(cornerRadius: 24))
    }

    private var dailyTitle: some View {
        Text("每日 30 首").font(.title2.bold()).foregroundStyle(.primary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.bottom, 52)
    }

    private func section<Value, Content: View, Placeholder: View>(
        _ title: String, value: Result<Value, Error>?,
        @ViewBuilder content: (Value) -> Content,
        @ViewBuilder placeholder: () -> Placeholder
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.title3.bold())
                .accessibilityAddTraits(.isHeader)
            switch value {
            case let .success(value): content(value)
            case let .failure(error): empty(error.localizedDescription)
            case nil:
                VStack(alignment: .leading, spacing: 8, content: placeholder)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("正在加载\(title)")
            }
        }
    }

    private func empty(_ message: String) -> some View {
        Text(message).font(.subheadline).foregroundStyle(.secondary)
    }

    private func load(refresh: Bool) async {
        guard !model.checkingSession, model.profile?.offline == false else { return }
        await feed.load(refresh: refresh)
    }
}

private struct HomeGlassPlaceholder: View {
    let radius: CGFloat

    var body: some View {
        Color.clear
            .glassEffect(.regular.tint(.accentColor.opacity(0.10)), in: .rect(cornerRadius: radius))
            .accessibilityHidden(true)
            .allowsHitTesting(false)
    }
}

private struct HomeRowPlaceholder: View {
    let coverSide: CGFloat
    let spacing: CGFloat

    var body: some View {
        HStack(spacing: spacing) {
            HomeGlassPlaceholder(radius: 7).frame(width: coverSide, height: coverSide)
            VStack(alignment: .leading, spacing: 6) {
                HomeGlassPlaceholder(radius: 4).frame(width: 118, height: 10)
                HomeGlassPlaceholder(radius: 4).frame(width: 78, height: 8)
            }
            Spacer(minLength: 0)
        }
    }
}

@MainActor @Observable
final class HomeFeed {
    private(set) var daily: Result<Daily, Error>?
    private(set) var radio: Result<[Track], Error>?
    private(set) var playlists: Result<[Playlist], Error>?
    private(set) var charts: Result<[Chart], Error>?
    private(set) var moreRadio: [Track]?
    @ObservationIgnored private var loading: Task<Void, Never>?
    @ObservationIgnored private var revision = 0
    @ObservationIgnored private var dailyDay: Date?

    func load(refresh: Bool) async {
        if let loading { await loading.value; return }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!
        let day = calendar.startOfDay(for: .now)
        let dailyNeeded = refresh || daily == nil || day != dailyDay
        let radioNeeded = refresh || radio == nil
        let playlistsNeeded = refresh || playlists == nil
        let chartsNeeded = refresh || charts == nil
        guard dailyNeeded || radioNeeded || playlistsNeeded || chartsNeeded else { return }
        if refresh { revision += 1; moreRadio = nil }
        let task = Task {
            async let d: Void = fetchDaily(refresh, needed: dailyNeeded)
            async let r: Void = fetchRadio(radioNeeded)
            async let p: Void = fetchPlaylists(playlistsNeeded)
            async let c: Void = fetchCharts(chartsNeeded)
            _ = await (d, r, p, c)
            if !Task.isCancelled && dailyNeeded { dailyDay = day }
        }
        loading = task
        await task.value
        loading = nil
    }

    func cancel() { loading?.cancel() }

    func loadMoreRadio() async throws -> [Track] {
        if let moreRadio { return moreRadio }
        let request = revision
        let value: [Track] = try await Core.call("radioMore")
        try Task.checkCancellation()
        guard request == revision else { throw CancellationError() }
        moreRadio = value
        return value
    }

    private func fetchDaily(_ refresh: Bool, needed: Bool) async {
        guard needed else { return }
        do { let value: Daily = try await Core.call("daily", ["refresh": refresh]); if !Task.isCancelled { daily = .success(value) } }
        catch { if !Task.isCancelled { daily = .failure(error) } }
    }

    private func fetchRadio(_ needed: Bool) async {
        guard needed else { return }
        do { let value: [Track] = try await Core.call("radio", ["limit": 30]); if !Task.isCancelled { radio = .success(value) } }
        catch { if !Task.isCancelled { radio = .failure(error) } }
    }

    private func fetchPlaylists(_ needed: Bool) async {
        guard needed else { return }
        do { let value: [Playlist] = try await Core.call("recommendations"); if !Task.isCancelled { playlists = .success(value) } }
        catch { if !Task.isCancelled { playlists = .failure(error) } }
    }

    private func fetchCharts(_ needed: Bool) async {
        guard needed else { return }
        do { let value: [Chart] = try await Core.call("charts"); if !Task.isCancelled { charts = .success(value) } }
        catch { if !Task.isCancelled { charts = .failure(error) } }
    }
}

struct RecommendedSongs: View {
    let initial: [Track]
    @Environment(ListenerModel.self) private var model
    @Environment(Player.self) private var player
    @State private var more: [Track]?
    @State private var error: String?

    private var tracks: [Track] {
        var seen = Set<String>()
        return (initial + (more ?? [])).filter { seen.insert($0.mid).inserted }
    }

    var body: some View {
        List {
            let tracks = tracks
            if !tracks.isEmpty {
                CollectionPlaybackButtons(tracks: tracks, player: player)
                    .disabled(more == nil && initial.count < 30 && error == nil)
            }
            ForEach(tracks) { TrackRow(track: $0, tracks: tracks) }
            if let error { LoadError(message: error) { Task { await load() } } }
            else if more == nil && initial.count < 30 { ProgressView("正在加载更多推荐") }
        }
        .listStyle(.plain)
        .navigationTitle("为你推荐")
        .task { if more == nil && initial.count < 30 { await load() } }
    }

    private func load() async {
        error = nil
        do { more = try await model.home.loadMoreRadio() }
        catch is CancellationError {}
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
