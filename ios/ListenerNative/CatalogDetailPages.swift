import SwiftUI

private struct Header: View {
    let title: String
    let subtitle: String
    let cover: String
    var releaseYear: String?

    var body: some View {
        VStack(spacing: 12) {
            Cover(url: cover, radius: 20)
                .aspectRatio(1, contentMode: .fit)
                .frame(maxWidth: 190)
                .overlay(alignment: .topTrailing) { releaseYearBadge(releaseYear) }
            VStack(spacing: 4) {
                Text(title).font(.title2.bold()).lineLimit(3).accessibilityAddTraits(.isHeader)
                if !subtitle.isEmpty { Text(subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }.padding(.vertical, 6)
    }
}

@MainActor
private func playPagedCollection(
    _ initial: [Track], next: UInt64?, shuffled: Bool, player: Player,
    fetch: (UInt64) async throws -> (tracks: [Track], next: UInt64?)
) async throws {
    if !shuffled { player.playCollection(initial, shuffled: false) }
    let intent = player.reserveCollectionPlayback()
    let revision = player.queueRevision
    var all = initial
    var offset = next
    func current() -> Bool {
        shuffled ? player.collectionPlaybackIsCurrent(intent) : player.queueRevision == revision
    }
    while let start = offset, current() {
        let page = try await fetch(start)
        try Task.checkCancellation()
        guard current() else { return }
        if shuffled { all.append(contentsOf: page.tracks) }
        else if !player.appendPlaylistPage(page.tracks, revision: revision) { return }
        if let next = page.next, next <= start {
            throw CoreError(code: "COLLECTION_PAGE", message: "QQ 音乐未返回下一页歌曲，请稍后重试。")
        }
        offset = page.next
    }
    if shuffled && player.collectionPlaybackIsCurrent(intent) { player.playCollection(all, shuffled: true) }
}

struct PlaylistDetail: View {
    let playlist: Playlist
    @Environment(Player.self) private var player
    @Environment(ListenerModel.self) private var model
    @State private var tracks: [Track] = []
    @State private var dates: [String: PlaylistTrackDate] = [:]
    @State private var query = ""
    @State private var order = CollectionOrder.source
    @State private var nextOffset: UInt64?
    @State private var loading = false
    @State private var loaded = false
    @State private var preparingShuffle = false
    @State private var error: String?

    private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var needsCompletePlaylist: Bool { !term.isEmpty || order != .source }
    private var displayed: [Track] {
        order.sort(tracks.filter { matches(term, $0.title, $0.artist, $0.album) }, name: \.title,
                   date: { dates[$0.mid]?.addedAt }, release: { releaseNumber(dates[$0.mid]?.publishedOn) })
    }
    private var sortOptions: [CollectionOrder] {
        CollectionOrder.basic
            + (dates.values.contains { $0.addedAt != nil } ? CollectionOrder.dates : [])
            + (dates.values.contains { $0.publishedOn != nil } ? CollectionOrder.release : [])
    }

    var body: some View {
        let shown = displayed
        let completing = needsCompletePlaylist && nextOffset != nil
        List {
            Header(title: playlist.name, subtitle: playlist.creator ?? "", cover: playlist.cover)
                .listRowSeparator(.hidden)
            if !shown.isEmpty {
                CollectionPlaybackButtons(onPlay: { shuffled in
                    if needsCompletePlaylist { player.playCollection(shown, shuffled: shuffled) }
                    else {
                        if shuffled { preparingShuffle = true }
                        Task { await playAll(shuffled: shuffled) }
                    }
                }, preparingShuffle: preparingShuffle)
                .disabled(completing)
            }
            ForEach(shown) { track in
                TrackRow(track: track, tracks: shown)
                    .disabled(completing)
                    .swipeActions {
                    if playlist.kind == "liked" || playlist.kind == "created" {
                        Button("移出歌单", systemImage: "minus.circle", role: .destructive) {
                            Task {
                                if playlist.kind == "liked" {
                                    await model.changeLike(track, to: false)
                                } else {
                                    await model.playlistChange("remove", id: playlist.id, track: track)
                                    await load(reset: true)
                                }
                            }
                        }
                    }
                }
            }
            if let error { LoadError(message: error) { Task { await load(reset: !loaded) } } }
            else if loading || completing { ProgressView(completing ? "正在读取完整歌单" : "正在加载") }
            else if loaded && shown.isEmpty {
                ContentUnavailableView(term.isEmpty ? "暂无歌曲" : "没有匹配的歌曲", systemImage: "music.note")
            }
            if nextOffset != nil && error == nil && !completing {
                Button("加载更多") { Task { await load(reset: false) } }.disabled(loading)
            }
        }
        .listStyle(.plain)
        .navigationTitle(playlist.name)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "查找歌名、歌手或专辑")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                sortMenu($order, options: sortOptions, original: "QQ 音乐歌单顺序")
            }
            if ["public", "collected"].contains(playlist.kind) {
                ToolbarItem(placement: .topBarTrailing) {
                    let saved = model.library?.playlists.contains { $0.id == playlist.id && $0.kind == "collected" } ?? (playlist.kind == "collected")
                    Button(saved ? "取消收藏" : "收藏歌单", systemImage: saved ? "heart.fill" : "heart") {
                        Task { await model.playlistChange(saved ? "uncollect" : "collect", id: playlist.id) }
                    }
                }
            }
        }
        .task {
            if !loaded { await load(reset: true) }
            else if needsCompletePlaylist && nextOffset != nil { await load(reset: false) }
        }
        .onChange(of: needsCompletePlaylist) { _, complete in
            if complete && nextOffset != nil { Task { await load(reset: false) } }
        }
        .onChange(of: model.likedRevision) { _, _ in
            if playlist.kind == "liked" && loaded { Task { await load(reset: true) } }
        }
        .refreshable { await load(reset: true) }
    }

    private func load(reset: Bool) async {
        guard !loading else { return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            var offset = reset ? 0 : nextOffset ?? 0
            repeat {
                let response: PlaylistPage = try await Core.call("playlist", ["id": playlist.id, "offset": offset])
                try Task.checkCancellation()
                if offset == 0 {
                    tracks = response.tracks
                    dates = response.dates ?? [:]
                } else {
                    tracks += response.tracks
                    dates.merge(response.dates ?? [:], uniquingKeysWith: { first, _ in first })
                }
                nextOffset = response.hasMore ? response.nextOffset : nil
                loaded = true
                offset = response.nextOffset
            } while needsCompletePlaylist && nextOffset != nil
        } catch is CancellationError {}
        catch { self.error = error.localizedDescription }
    }

    private func playAll(shuffled: Bool) async {
        defer { if shuffled { preparingShuffle = false } }
        do {
            try await playPagedCollection(tracks, next: nextOffset, shuffled: shuffled, player: player) { start in
                let response: PlaylistPage = try await Core.call("playlist", ["id": playlist.id, "offset": start])
                return (response.tracks, response.hasMore ? response.nextOffset : nil)
            }
        } catch is CancellationError {}
        catch { model.error = error.localizedDescription }
    }
}

struct AlbumPage: View {
    let mid: String
    @Environment(Player.self) private var player
    @Environment(ListenerModel.self) private var model
    @State private var detail: AlbumDetail?
    @State private var error: String?
    @State private var showDescription = false

    var body: some View {
        List {
            if let detail {
                Header(title: detail.album.name, subtitle: detail.album.credit, cover: detail.album.cover,
                       releaseYear: detail.album.releaseYear)
                    .listRowSeparator(.hidden)
                if !detail.tracks.isEmpty {
                    CollectionPlaybackButtons(tracks: detail.tracks, player: player)
                }
                ForEach(detail.tracks) { TrackRow(track: $0, tracks: detail.tracks) }
                if detail.tracks.isEmpty { ContentUnavailableView("暂无曲目", systemImage: "music.note") }
                if !detail.description.isEmpty {
                    DisclosureGroup("专辑介绍", isExpanded: $showDescription) {
                        Text(detail.description).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            } else if let error { LoadError(message: error) { Task { await load() } } }
            else { ProgressView("正在加载专辑") }
        }
        .listStyle(.plain)
        .navigationTitle(detail?.album.name ?? "专辑")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let detail {
                ToolbarItem(placement: .topBarTrailing) {
                    let saved = model.saved?.albums.contains { $0.mid == mid } == true
                    Button(saved ? "取消收藏" : "收藏专辑", systemImage: saved ? "heart.fill" : "heart") {
                        Task { await model.save(detail.album) }
                    }
                    .disabled(model.saved == nil)
                }
            }
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            let value: AlbumDetail = try await Core.call("album", ["mid": mid])
            try Task.checkCancellation()
            detail = value
            if model.saved == nil { try await model.reloadSaved() }
        } catch is CancellationError {}
        catch {
            if detail == nil { self.error = error.localizedDescription }
            else { model.error = error.localizedDescription }
        }
    }
}

struct ArtistPage: View {
    enum Section: String, CaseIterable {
        case songs = "歌曲", albums = "专辑", about = "简介"
    }
    let artist: Artist
    @Environment(ListenerModel.self) private var model
    @Environment(Player.self) private var player
    @State private var detail: ArtistDetail?
    @State private var section = Section.songs
    @State private var order = "popular"
    @State private var tracks: [Track] = []
    @State private var albums: [Album] = []
    @State private var nextOffset: UInt64?
    @State private var loading = true
    @State private var error: String?
    @State private var revision = 0
    @State private var preparingShuffle = false

    var body: some View {
        List {
            Header(title: artist.name, subtitle: detail.map { "\($0.totalSongs) 首歌曲 · \($0.totalAlbums) 张专辑" } ?? "", cover: artist.image)
                .listRowSeparator(.hidden)
            Picker("歌手内容", selection: $section) {
                ForEach(Section.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .listRowSeparator(.hidden)
            if section == .songs {
                Picker("排序", selection: $order) {
                    Text("按热度").tag("popular")
                    Text("按时间").tag("newest")
                }.listRowSeparator(.hidden)
                if !tracks.isEmpty {
                    CollectionPlaybackButtons(onPlay: { shuffled in
                        if shuffled { preparingShuffle = true }
                        Task { await playSongs(shuffled: shuffled) }
                    }, preparingShuffle: preparingShuffle)
                    .disabled(loading)
                }
                ForEach(tracks) { TrackRow(track: $0, tracks: tracks) }
            } else if section == .albums {
                ForEach(albums) { AlbumLink(album: $0) }
            } else if let detail {
                Text(detail.description.isEmpty ? "暂无介绍" : detail.description)
                    .font(.body).foregroundStyle(.secondary)
                    .listRowSeparator(.hidden)
            }
            if let error { LoadError(message: error) { Task { await load(reset: true) } } }
            else if loading { ProgressView() }
            else if (section == .songs && tracks.isEmpty) || (section == .albums && albums.isEmpty) {
                ContentUnavailableView("暂无内容", systemImage: "music.note")
            }
            if section != .about && nextOffset != nil {
                Button("加载更多") { Task { await load(reset: false) } }.disabled(loading)
            }
        }
        .listStyle(.plain)
        .navigationTitle(artist.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                let followed = model.saved?.artists.contains { $0.mid == artist.mid } == true
                Button(followed ? "取消关注" : "关注歌手", systemImage: followed ? "person.crop.circle.badge.checkmark" : "person.crop.circle.badge.plus") {
                    Task { await model.save(artist) }
                }.disabled(model.saved == nil)
            }
        }
        .task(id: section.rawValue + order) { await load(reset: true) }
    }

    private func playSongs(shuffled: Bool) async {
        let sort = order
        defer { if shuffled { preparingShuffle = false } }
        do {
            try await playPagedCollection(tracks, next: nextOffset, shuffled: shuffled, player: player) { offset in
                let page: Page<Track> = try await Core.call("artistSongs", ["mid": artist.mid, "offset": offset, "order": sort])
                return (page.items, page.hasMore ? page.nextOffset : nil)
            }
        } catch is CancellationError {}
        catch { model.error = error.localizedDescription }
    }

    private func load(reset: Bool) async {
        let selected = section
        let sort = order
        let offset = reset ? 0 : nextOffset ?? 0
        revision += 1
        let request = revision
        loading = true
        error = nil
        if reset { tracks = []; albums = []; nextOffset = nil }
        defer { if revision == request { loading = false } }
        func current() -> Bool { !Task.isCancelled && request == revision && section == selected && order == sort }
        do {
            if detail == nil {
                let value: ArtistDetail = try await Core.call("artist", ["mid": artist.mid])
                guard current() else { return }
                detail = value
            }
            switch selected {
            case .songs:
                let page: Page<Track> = try await Core.call("artistSongs", ["mid": artist.mid, "offset": offset, "order": sort])
                guard current() else { return }
                tracks.append(contentsOf: page.items)
                nextOffset = page.hasMore ? page.nextOffset : nil
            case .albums:
                let page: Page<Album> = try await Core.call("artistAlbums", ["mid": artist.mid, "offset": offset])
                guard current() else { return }
                albums.append(contentsOf: page.items)
                nextOffset = page.hasMore ? page.nextOffset : nil
            case .about: break
            }
            if model.saved == nil { try await model.reloadSaved() }
        } catch {
            if current() { self.error = error.localizedDescription }
        }
    }
}
