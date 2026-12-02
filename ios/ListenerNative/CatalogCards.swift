import SwiftUI

struct PlaylistLink: View {
    let playlist: Playlist
    var body: some View {
        NavigationLink(value: Destination.playlist(playlist)) {
            HStack(spacing: 12) {
                Cover(url: playlist.cover).frame(width: 48, height: 48)
                VStack(alignment: .leading, spacing: 3) {
                    Text(playlist.name).lineLimit(2)
                    if playlist.count > 0 {
                        Text("\(playlist.count) 首").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }
}

struct ArtistLink: View {
    let artist: Artist
    var body: some View {
        NavigationLink(value: Destination.artist(artist)) {
            HStack(spacing: 12) {
                Cover(url: artist.image, radius: 24).frame(width: 48, height: 48)
                Text(artist.name).lineLimit(2)
            }
        }
    }
}

struct AlbumLink: View {
    let album: Album
    var body: some View {
        NavigationLink(value: Destination.album(album.mid)) {
            HStack(spacing: 12) {
                Cover(url: album.cover).frame(width: 48, height: 48)
                VStack(alignment: .leading, spacing: 3) {
                    Text(album.name).lineLimit(2)
                    Text(album.credit).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                if let year = album.releaseYear {
                    Spacer(minLength: 4)
                    Text(verbatim: year).font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                        .fixedSize()
                        .accessibilityLabel("发行年份 \(year)")
                }
            }
        }
    }
}

struct RecordTile: View {
    let title: String
    let subtitle: String?
    let cover: String
    var releaseYear: String?
    var coverSide: CGFloat?

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Color.clear.aspectRatio(1, contentMode: .fit)
                .frame(width: coverSide, height: coverSide)
                .overlay { Cover(url: cover, radius: 12) }
                .overlay(alignment: .topTrailing) { releaseYearBadge(releaseYear) }
            Text(title).font(.subheadline.weight(.semibold)).lineLimit(2, reservesSpace: true)
            if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
    }
}

@ViewBuilder func releaseYearBadge(_ year: String?) -> some View {
    if let year {
        Text(verbatim: year).font(.caption.weight(.semibold).monospacedDigit())
            .foregroundStyle(.white)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(.black.opacity(0.66), in: .capsule)
            .padding(8)
            .accessibilityLabel("发行年份 \(year)")
    }
}

let recordShelfSide: CGFloat = 140

func recordShelf<Item: Identifiable, Tile: View>(
    _ items: [Item], @ViewBuilder tile: @escaping (Item, CGFloat) -> Tile
) -> some View {
    recordShelf {
        ForEach(items) { item in tile(item, recordShelfSide).frame(width: recordShelfSide) }
    }
}

func recordShelf<Content: View>(@ViewBuilder content: () -> Content) -> some View {
    ScrollView(.horizontal) {
        LazyHStack(alignment: .top, spacing: 14) {
            content()
        }.scrollTargetLayout()
    }
    .scrollTargetBehavior(.viewAligned)
    .scrollIndicators(.hidden)
}

struct AlbumGrid: View {
    let albums: [Album]
    @ScaledMetric(relativeTo: .subheadline) private var columnWidth = 128.0

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: columnWidth), spacing: 16)], alignment: .leading, spacing: 20) {
            ForEach(albums) { album in
                NavigationLink(value: Destination.album(album.mid)) {
                    RecordTile(title: album.name, subtitle: album.credit, cover: album.cover, releaseYear: album.releaseYear)
                }
                .buttonStyle(.plain)
            }
        }
    }
}
