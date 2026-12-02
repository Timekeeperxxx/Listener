import SwiftUI

struct LibraryPage: View {
    @Environment(ListenerModel.self) private var model
    @State private var error: String?
    @State private var newPlaylist = false
    @State private var name = ""
    @State private var query = ""
    @State private var order = CollectionOrder.source

    var body: some View {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        List {
            Section {
                if let liked = model.library?.playlists.first(where: { $0.kind == "liked" }),
                   matches(term, liked.name, "喜欢的歌曲") {
                    NavigationLink(value: Destination.playlist(liked)) { Label("喜欢的歌曲", systemImage: "heart.fill") }
                }
                if term.isEmpty {
                    NavigationLink(value: Destination.savedAlbums) { Label("专辑", systemImage: "square.stack") }
                    NavigationLink(value: Destination.savedArtists) { Label("歌手", systemImage: "music.mic") }
                    NavigationLink(value: Destination.recent) { Label("最近播放", systemImage: "clock") }
                    NavigationLink(value: Destination.downloads) { Label("下载与离线", systemImage: "arrow.down.circle") }
                }
            }
            if let library = model.library {
                Section("歌单") {
                    let playlists = order.sort(library.playlists.filter {
                        $0.kind != "liked" && matches(term, $0.name, $0.creator ?? "")
                    }, name: \.name, date: \.activityTime)
                    if playlists.isEmpty { Text(term.isEmpty ? "暂无歌单" : "没有匹配的歌单").foregroundStyle(.secondary) }
                    ForEach(playlists) { PlaylistLink(playlist: $0) }
                    ForEach(library.warnings, id: \.self) { Text($0).font(.footnote).foregroundStyle(.secondary) }
                }
            }
            if let error {
                LoadError(message: error) { Task { await load() } }
            } else if model.library == nil {
                ProgressView("正在读取收藏")
            }
        }
        .navigationTitle("我的收藏")
        .searchable(text: $query, prompt: "查找歌单")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                let hasDates = model.library?.playlists.contains { $0.activityTime != nil } == true
                sortMenu($order, options: CollectionOrder.basic + (hasDates ? CollectionOrder.dates : []),
                         original: "QQ 音乐歌单顺序")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("新建歌单", systemImage: "plus") { name = ""; newPlaylist = true }
            }
            AccountToolbar()
        }
        .alert("新建歌单", isPresented: $newPlaylist) {
            TextField("歌单名称", text: $name)
            Button("创建") { Task { await model.playlistChange("create", name: name) } }
                .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("取消", role: .cancel) {}
        }
        .task { if model.library == nil { await load() } }
        .refreshable {
            await load()
            await model.loadLikes(refresh: true)
        }
    }

    private func load() async {
        do { try await model.reloadLibrary(); error = nil }
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}

struct SavedPage: View {
    let artists: Bool
    @Environment(ListenerModel.self) private var model
    @State private var error: String?
    @State private var query = ""
    @State private var order = CollectionOrder.source
    private var sortOptions: [CollectionOrder] {
        let savedTimes = artists ? model.saved?.artistSavedAt : model.saved?.albumSavedAt
        return CollectionOrder.basic + (savedTimes?.isEmpty == false ? CollectionOrder.dates : [])
            + (artists ? [] : CollectionOrder.release)
    }

    var body: some View {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let saved = model.saved {
                    if artists {
                        let items = order.sort(saved.artists.filter { matches(term, $0.name) }, name: \.name,
                                               date: { saved.artistSavedAt?[$0.mid] })
                        if items.isEmpty { ContentUnavailableView(term.isEmpty ? "还没有关注的歌手" : "没有匹配的歌手", systemImage: "music.mic") }
                        ForEach(items) { ArtistLink(artist: $0) }
                    } else {
                        let items = order.sort(saved.albums.filter { matches(term, $0.name, $0.credit) },
                                               name: \.name, date: { saved.albumSavedAt?[$0.mid] },
                                               release: { releaseNumber($0.publishDate) })
                        if items.isEmpty { ContentUnavailableView(term.isEmpty ? "还没有收藏的专辑" : "没有匹配的专辑", systemImage: "square.stack") }
                        AlbumGrid(albums: items)
                    }
                }
                if let error { LoadError(message: error) { Task { await load() } } }
                else if model.saved == nil { ProgressView("正在同步收藏") }
            }.padding(20)
        }
        .navigationTitle(artists ? "关注的歌手" : "收藏的专辑")
        .searchable(text: $query, prompt: artists ? "查找歌手" : "查找专辑或歌手")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                sortMenu($order, options: sortOptions,
                         original: artists ? "QQ 音乐关注顺序" : "QQ 音乐收藏顺序")
            }
        }
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        error = nil
        do { try await model.reloadSaved() }
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}

struct LocalTracks: View {
    let title: String
    let downloaded: Bool
    @Environment(ListenerModel.self) private var model
    @Environment(Player.self) private var player
    @State private var tracks: [Track]?
    @State private var error: String?
    @State private var query = ""
    @State private var order = CollectionOrder.source

    var body: some View {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        List {
            if downloaded && !model.downloadTasks.isEmpty {
                Section("正在下载") {
                    ForEach(model.downloadTasks) { track in
                        HStack {
                            ProgressView()
                            TrackTitle(track: track, font: .body, lineLimit: 1)
                            Spacer()
                            Button("取消", systemImage: "xmark.circle") { Task { await model.cancelDownload(track) } }
                                .labelStyle(.iconOnly)
                        }
                    }
                }
            }
            if let error { LoadError(message: error) { Task { await load() } } }
            else if let tracks {
                let shown = order.sort(tracks.filter { matches(term, $0.title, $0.artist, $0.album) }, name: \.title)
                if !shown.isEmpty {
                    CollectionPlaybackButtons(tracks: shown, player: player)
                }
                ForEach(shown) { track in
                    TrackRow(track: track, tracks: shown)
                        .swipeActions {
                        if downloaded {
                            Button("移除下载", systemImage: "trash", role: .destructive) { Task { await model.removeDownload(track) } }
                        }
                    }
                }
                if shown.isEmpty && (!downloaded || model.downloadTasks.isEmpty || !term.isEmpty) {
                    ContentUnavailableView(term.isEmpty ? (downloaded ? "暂无下载" : "暂无播放记录") : "没有匹配的歌曲",
                                           systemImage: downloaded ? "arrow.down.circle" : "clock")
                }
            } else { ProgressView() }
        }
        .listStyle(.plain)
        .navigationTitle(title)
        .searchable(text: $query, prompt: "查找歌名、歌手或专辑")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                sortMenu($order, options: CollectionOrder.basic,
                         original: downloaded ? "最近下载优先" : "最近播放优先")
            }
        }
        .task(id: downloaded ? model.downloadsRevision : 0) { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        error = nil
        do {
            if downloaded {
                let records: [Download] = try await Core.call("downloads")
                tracks = records.map(\.track)
            } else {
                tracks = try await Core.call("history")
            }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
