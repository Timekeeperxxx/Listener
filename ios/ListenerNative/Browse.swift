import SwiftUI
import Observation

enum Destination: Hashable {
    case playlist(Playlist)
    case artist(Artist)
    case album(String)
    case albums
    case artists
    case recent
    case downloads
    case savedAlbums
    case savedArtists
    case recommendedSongs([Track])
}

extension EnvironmentValues {
    @Entry var catalogRouter: CatalogRouter?
}

@MainActor @Observable
final class CatalogRouter {
    var path: [Destination] = []

    func open(_ destination: Destination) { path.append(destination) }
}

struct CatalogNavigation<Content: View>: View {
    @State private var router = CatalogRouter()
    @ViewBuilder var content: () -> Content

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.path) { content().catalogDestinations() }
            .environment(\.catalogRouter, router)
    }
}

extension View {
    func catalogDestinations() -> some View {
        navigationDestination(for: Destination.self) { route in
            switch route {
            case let .playlist(playlist): PlaylistDetail(playlist: playlist)
            case let .artist(artist): ArtistPage(artist: artist)
            case let .album(mid): AlbumPage(mid: mid)
            case .albums: DirectoryPage(artists: false)
            case .artists: DirectoryPage(artists: true)
            case .recent: LocalTracks(title: "最近播放", downloaded: false)
            case .downloads: LocalTracks(title: "下载与离线", downloaded: true)
            case .savedAlbums: SavedPage(artists: false)
            case .savedArtists: SavedPage(artists: true)
            case let .recommendedSongs(tracks): RecommendedSongs(initial: tracks)
            }
        }
    }
}
