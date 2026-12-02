import SwiftUI

struct DiscoverPage: View {
    enum Filter: String, CaseIterable {
        case songs = "歌曲", artists = "歌手", albums = "专辑", playlists = "歌单"
    }
    @State private var query = ""
    @State private var filter = Filter.songs
    @State private var tracks: [Track] = []
    @State private var artists: [Artist] = []
    @State private var albums: [Album] = []
    @State private var playlists: [Playlist] = []
    @State private var newAlbums: Result<[Album], Error>?
    @State private var loading = false
    @State private var error: String?
    @State private var nextOffset: UInt64?
    @State private var revision = 0

    var body: some View {
        List {
            if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                NavigationLink(value: Destination.artists) { Label("歌手", systemImage: "music.mic") }
                NavigationLink(value: Destination.albums) { Label("专辑", systemImage: "square.stack") }
                Section("新碟") {
                    switch newAlbums {
                    case let .success(albums):
                        if albums.isEmpty { Text("暂无新碟").foregroundStyle(.secondary) }
                        recordShelf(albums) { album, side in
                            NavigationLink(value: Destination.album(album.mid)) {
                                RecordTile(title: album.name, subtitle: album.credit, cover: album.cover,
                                           releaseYear: album.releaseYear, coverSide: side)
                            }.buttonStyle(.plain)
                        }
                    case let .failure(error):
                        Text(error.localizedDescription).foregroundStyle(.secondary)
                        Button("重试") { Task { await loadNewAlbums() } }
                    case nil: ProgressView()
                    }
                }
            } else {
                Picker("搜索类别", selection: $filter) {
                    ForEach(Filter.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                if let error {
                    LoadError(message: error) { Task { await search(reset: true) } }
                }
                if loading && resultsEmpty {
                    ProgressView("搜索中")
                } else if error == nil && !loading && resultsEmpty {
                    ContentUnavailableView.search(text: query)
                }
                ForEach(tracks) { TrackRow(track: $0, tracks: tracks) }
                ForEach(artists) { artist in ArtistLink(artist: artist) }
                ForEach(albums) { album in AlbumLink(album: album) }
                ForEach(playlists) { PlaylistLink(playlist: $0) }
                if nextOffset != nil { Button("加载更多") { Task { await search(reset: false) } }.disabled(loading) }
            }
        }
        .navigationTitle("发现")
        .toolbar { AccountToolbar() }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "歌曲、歌手、专辑、歌单")
        .task { if newAlbums == nil { await loadNewAlbums() } }
        .task(id: SearchKey(query: query, filter: filter)) {
            do {
                try await Task.sleep(for: .milliseconds(300))
                await search(reset: true)
            } catch is CancellationError {}
            catch { self.error = error.localizedDescription }
        }
    }

    private struct SearchKey: Hashable { let query: String; let filter: Filter }
    private var resultsEmpty: Bool { tracks.isEmpty && artists.isEmpty && albums.isEmpty && playlists.isEmpty }

    private func loadNewAlbums() async {
        do {
            let page: Page<Album> = try await Core.call("albums", ["query": "", "offset": 0])
            if !Task.isCancelled { newAlbums = .success(Array(page.items.prefix(8))) }
        } catch {
            if !Task.isCancelled { newAlbums = .failure(error) }
        }
    }

    private func search(reset: Bool) async {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let category = filter
        revision += 1
        let request = revision
        let offset = reset ? 0 : nextOffset ?? 0
        if reset { tracks = []; artists = []; albums = []; playlists = []; nextOffset = nil }
        guard !term.isEmpty else { loading = false; error = nil; return }
        loading = true
        error = nil
        defer { if revision == request { loading = false } }
        let arguments: [String: any Encodable] = ["query": term, "offset": offset]
        func current() -> Bool { request == revision && term == query.trimmingCharacters(in: .whitespacesAndNewlines) && category == filter && !Task.isCancelled }
        do {
            switch category {
            case .songs:
                let result: Page<Track> = try await Core.call("search", arguments)
                guard current() else { return }
                tracks.append(contentsOf: result.items)
                nextOffset = result.hasMore ? result.nextOffset : nil
            case .artists:
                let result: Page<Artist> = try await Core.call("artists", arguments)
                guard current() else { return }
                artists.append(contentsOf: result.items)
                nextOffset = result.hasMore ? result.nextOffset : nil
            case .albums:
                let result: Page<Album> = try await Core.call("albums", arguments)
                guard current() else { return }
                albums.append(contentsOf: result.items)
                nextOffset = result.hasMore ? result.nextOffset : nil
            case .playlists:
                let result: Page<Playlist> = try await Core.call("searchPlaylists", arguments)
                guard current() else { return }
                playlists.append(contentsOf: result.items)
                nextOffset = result.hasMore ? result.nextOffset : nil
            }
        } catch {
            if current() { self.error = error.localizedDescription }
        }
    }
}

struct DirectoryPage: View {
    let artists: Bool
    @State private var people: [Artist] = []
    @State private var records: [Album] = []
    @State private var nextOffset: UInt64?
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if artists {
                    ForEach(people) { ArtistLink(artist: $0) }
                } else {
                    AlbumGrid(albums: records)
                }
                if let error { LoadError(message: error) { Task { await load() } } }
                else if loading { ProgressView() }
                else if people.isEmpty && records.isEmpty { ContentUnavailableView("暂无内容", systemImage: "music.note") }
                if nextOffset != nil && error == nil {
                    Button("加载更多") { Task { await load() } }.disabled(loading)
                }
            }
            .padding(20)
        }
        .navigationTitle(artists ? "歌手" : "专辑")
        .task { if people.isEmpty && records.isEmpty { await load() } }
    }

    private func load() async {
        guard !loading else { return }
        loading = true
        error = nil
        defer { loading = false }
        let parameters: [String: any Encodable] = ["query": "", "offset": nextOffset ?? 0]
        do {
            if artists {
                let page: Page<Artist> = try await Core.call("artists", parameters)
                try Task.checkCancellation()
                people.append(contentsOf: page.items)
                nextOffset = page.hasMore ? page.nextOffset : nil
            } else {
                let page: Page<Album> = try await Core.call("albums", parameters)
                try Task.checkCancellation()
                records.append(contentsOf: page.items)
                nextOffset = page.hasMore ? page.nextOffset : nil
            }
        } catch is CancellationError {}
        catch { self.error = error.localizedDescription }
    }
}
