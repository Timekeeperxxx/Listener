import SwiftUI

struct MiniPlayer: View {
    @Environment(ListenerModel.self) private var model
    @Environment(Player.self) private var player
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement

    var body: some View {
        if let track = player.current {
            HStack(spacing: 8) {
                Button {
                    model.showingPlayer = true
                } label: {
                    HStack(spacing: 9) {
                        Cover(url: track.cover, radius: 7).frame(width: 34, height: 34)
                        VStack(alignment: .leading, spacing: 2) {
                            TrackTitle(track: track, font: .subheadline.weight(.semibold), lineLimit: 1)
                            if placement != .inline {
                                Text(track.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(track.vip ? "打开正在播放，\(track.title)，VIP 歌曲" : "打开正在播放，\(track.title)")
                transportButton(player.playing || player.loading ? "暂停" : "播放",
                                player.playing || player.loading ? "pause.fill" : "play.fill") { player.toggle() }
                if placement != .inline {
                    transportButton("下一首", "forward.fill") { player.advance() }
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 6)
        }
    }
}

struct SongMetadata: View {
    let track: Track
    var compact = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            TrackTitle(track: track, font: compact ? .headline : .title2.bold(), lineLimit: compact ? 1 : 2)
                .accessibilityAddTraits(.isHeader)
            Text(track.artist).font(compact ? .caption : .subheadline).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct Scrubber: View {
    @Environment(Player.self) private var player
    var onInteraction: (Bool) -> Void = { _ in }
    @State private var draft: Double?
    @GestureState private var touching = false

    var body: some View {
        let duration = player.duration
        let time = draft ?? player.position
        VStack(spacing: 0) {
            GeometryReader { geometry in
                let radius = 7.0
                let width = max(1, geometry.size.width - 2 * radius)
                let fraction = duration > 0 ? min(1, max(0, time / duration)) : 0
                ZStack(alignment: .leading) {
                    Capsule().fill(.primary.opacity(0.18)).frame(height: 4)
                        .overlay(alignment: .leading) {
                            Capsule().fill(.tint).frame(width: width * fraction)
                        }
                        .padding(.horizontal, radius)
                    Circle().fill(.primary)
                        .frame(width: 2 * radius, height: 2 * radius)
                        .offset(x: width * fraction)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                .contentShape(.rect)
                .gesture(DragGesture(minimumDistance: 0)
                    .updating($touching) { _, active, _ in active = true }
                    .onChanged { value in
                        if draft == nil { onInteraction(true) }
                        draft = duration * min(1, max(0, (value.location.x - radius) / width))
                    }
                    .onEnded { value in
                        commit(duration * min(1, max(0, (value.location.x - radius) / width)))
                    })
                .allowsHitTesting(duration > 0)
            }
            .frame(height: 44)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("播放进度")
            .accessibilityIdentifier("playback-scrubber")
            .accessibilityValue(clockText(time))
            .accessibilityAdjustableAction { direction in
                guard duration > 0 else { return }
                switch direction {
                case .increment: commit(min(duration, time + 5))
                case .decrement: commit(max(0, time - 5))
                @unknown default: break
                }
            }
            HStack {
                Text(clockText(time))
                Spacer()
                Text("−" + clockText(max(0, duration - time)))
            }
            .font(.caption.monospacedDigit())
            .foregroundStyle(.secondary)
        }
        .onChange(of: touching) { _, active in
            if !active && draft != nil {
                draft = nil
                onInteraction(false)
            }
        }
    }

    private func commit(_ value: Double) {
        player.seek(value)
        draft = nil
        onInteraction(false)
    }
}

private func clockText(_ time: Double) -> String {
    let seconds = Int(max(0, time))
    return "\(seconds / 60):" + String(format: "%02d", seconds % 60)
}

func transportButton(_ label: String, _ icon: String, active: Bool = false, action: @escaping () -> Void) -> some View {
    Button(action: action) {
        Image(systemName: icon)
            .font(.body.weight(.semibold))
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
            .foregroundStyle(active ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
            .background {
                if active { Capsule().fill(.primary.opacity(0.12)).frame(width: 32, height: 28) }
            }
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
    .accessibilityAddTraits(active ? .isSelected : [])
}
