import SwiftUI

struct TrackRow: View {
    let track: Track
    let tracks: [Track]
    @Environment(Player.self) private var player
    @Environment(ListenerModel.self) private var model

    var body: some View {
        HStack(spacing: 2) {
            playButton
            TrackLikeButton(track: track)
        }
        .listRowInsets(.init(top: 2, leading: 16, bottom: 2, trailing: 16))
        .contextMenu {
            TrackCatalogActions(track: track)
            Button("下一首播放", systemImage: "text.line.first.and.arrowtriangle.forward") { player.add(track, next: true) }
            Button("加入播放队列", systemImage: "text.append") { player.add(track, next: false) }
            Button("下载到 iPhone", systemImage: "arrow.down.circle") { Task { await model.startDownload(track) } }
            if let playlists = model.library?.playlists.filter({ $0.kind == "created" }), !playlists.isEmpty {
                Menu("添加到歌单", systemImage: "text.badge.plus") {
                    ForEach(playlists) { playlist in
                        Button(playlist.name) { Task { await model.playlistChange("add", id: playlist.id, track: track) } }
                    }
                }
            }
        }
    }

    private var playButton: some View {
        Button {
            if player.current?.mid == track.mid { player.toggle() }
            else { player.play(track, in: tracks) }
        } label: {
            HStack(spacing: 9) {
                Cover(url: track.cover, radius: 7).frame(width: 34, height: 34)
                VStack(alignment: .leading, spacing: 1) {
                    TrackTitle(track: track, font: .subheadline.weight(.medium), lineLimit: 1)
                    Text(track.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 6)
                TrackStorageBadge(mid: track.mid)
                if player.current?.mid == track.mid {
                    Image(systemName: player.playing ? "waveform" : "play.circle")
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(track.vip ? "\(track.title)，\(track.artist)，VIP 歌曲" : "\(track.title)，\(track.artist)")
        .accessibilityValue(model.cacheStatus?.badge(for: track.mid)?.text ?? "")
    }
}

struct TrackStorageBadge: View {
    let mid: String
    @Environment(ListenerModel.self) private var model

    var body: some View {
        if let badge = model.cacheStatus?.badge(for: mid) {
            Image(systemName: badge.icon)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
        }
    }
}

struct TrackCatalogActions: View {
    let track: Track
    @Environment(\.catalogRouter) private var router

    var body: some View {
        if let router, let artist = track.artists.first {
            if track.artists.count == 1 {
                Button("查看歌手", systemImage: "music.mic") { router.open(.artist(artist)) }
            } else {
                Menu("查看歌手", systemImage: "music.mic") {
                    ForEach(track.artists) { person in Button(person.name) { router.open(.artist(person)) } }
                }
            }
        }
        if let router, !track.albumMid.isEmpty {
            Button("查看专辑", systemImage: "square.stack") { router.open(.album(track.albumMid)) }
        }
    }
}

struct TrackLikeButton: View {
    let track: Track
    @Environment(ListenerModel.self) private var model

    var body: some View {
        let liked = model.likedMids?.contains(track.mid) == true
        let busy = model.changingLikes.contains(track.mid)
        Button { Task { await model.changeLike(track) } } label: {
            Group {
                if busy { ProgressView().controlSize(.small) }
                else {
                    Image(systemName: liked ? "heart.fill" : "heart")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(liked ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                }
            }
            .frame(width: 44, height: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.borderless)
        .disabled(busy || model.profile?.offline != false)
        .accessibilityLabel(liked ? "取消喜欢，\(track.title)" : "喜欢，\(track.title)")
        .accessibilityHint(model.likeError == nil ? "" : "喜欢状态未能读取，点按重试")
    }
}

struct TrackTitle: View {
    let track: Track
    let font: Font
    let lineLimit: Int
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack(spacing: 5) {
            Text(track.title).font(font).lineLimit(lineLimit)
            if track.vip {
                Text("VIP").font(.caption2.weight(.semibold))
                    .padding(.horizontal, 4)
                    .padding(.vertical, 1)
                    .foregroundStyle(scheme == .dark ? Color(red: 1, green: 0.82, blue: 0.46)
                                     : Color(red: 0.46, green: 0.31, blue: 0.09))
                    .background(.yellow.opacity(scheme == .dark ? 0.19 : 0.17), in: .rect(cornerRadius: 4))
                    .fixedSize()
                    .accessibilityLabel("VIP 歌曲")
            }
        }
        .accessibilityElement(children: .combine)
    }
}
