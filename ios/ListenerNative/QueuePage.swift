import SwiftUI

struct QueuePage: View {
    @Environment(Player.self) private var player
    @Environment(ListenerModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var editing = EditMode.inactive

    var body: some View {
        CatalogNavigation {
            List {
                ForEach(player.queue) { track in
                    Button {
                        if player.current?.mid == track.mid { player.toggle() }
                        else { player.play(track) }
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
                                Image(systemName: "waveform").foregroundStyle(.tint)
                            }
                        }
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(model.cacheStatus?.badge(for: track.mid)?.text ?? "")
                    .listRowInsets(.init(top: 2, leading: 16, bottom: 2, trailing: 16))
                    .contextMenu { TrackCatalogActions(track: track) }
                    .swipeActions {
                        if player.current?.mid != track.mid {
                            Button("移除", systemImage: "minus.circle", role: .destructive) { player.remove(track) }
                        }
                    }
                }
                .onMove(perform: player.move)
            }
            .navigationTitle("播放队列")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("关闭", systemImage: "xmark") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(editing.isEditing ? "完成" : "编辑") {
                        withAnimation { editing = editing.isEditing ? .inactive : .active }
                    }
                }
            }
            .environment(\.editMode, $editing)
        }
    }
}
