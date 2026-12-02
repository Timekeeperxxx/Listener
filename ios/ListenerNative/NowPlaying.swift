import SwiftUI
import UIKit

private let lyricFollowMotion = Animation.smooth(duration: 0.36)

struct NowPlaying: View {
    @Environment(ListenerModel.self) private var model
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var showLyrics = false
    @State private var lyricControlsVisible = false
    @State private var lyricBrowsing = false
    @State private var scrubbing = false
    @State private var showModes = false
    @State private var showQueue = false
    @State private var keepControlsUntil = ContinuousClock.now
    @State private var hideControlsTask: Task<Void, Never>?
    @State private var previousIdleTimer: Bool?
    @State private var router = CatalogRouter()

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.path) {
            GeometryReader { geometry in
                if let track = player.current {
                    Group {
                        if showLyrics {
                            lyricPage(track, width: geometry.size.width)
                        } else {
                            coverPage(track, size: geometry.size)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background {
                        if showLyrics {
                            PlayerBackdrop(track: track, tone: player.coverTone,
                                           animated: model.settings?.animatedBackground != false && !reduceMotion)
                        } else {
                            CoverBackdrop(image: player.coverArtwork, tone: player.coverTone)
                        }
                    }
                    .environment(\.colorScheme, .dark)
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .accessibilityAction(.escape) { dismiss() }
            .onChange(of: player.current?.mid) { _, _ in
                lyricBrowsing = false
                if showLyrics { holdControls() }
            }
            .catalogDestinations()
        }
        .environment(\.catalogRouter, router)
        .sheet(isPresented: $showQueue) { QueuePage() }
        .onChange(of: showQueue) { _, _ in holdControls() }
        .onChange(of: showModes) { _, _ in holdControls() }
        .onChange(of: showLyrics) { _, _ in updateIdleTimer() }
        .onChange(of: scenePhase) { _, _ in updateIdleTimer() }
        .onDisappear {
            hideControlsTask?.cancel()
            restoreIdleTimer()
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
    }

    private func lyricPage(_ track: Track, width: CGFloat) -> some View {
        let contentWidth = min(520, width - 48)
        return VStack(spacing: 6) {
            lyricHeader(track)
            LyricPanel(track: track, ink: player.coverTone.ink, browsingChanged: setLyricBrowsing)
                .id(track.mid)
                .overlay(alignment: .bottom) {
                    ZStack {
                        if lyricControlsVisible {
                            lyricControls(compact: contentWidth - 28 < 328)
                                .transition(reduceMotion ? .opacity : .offset(y: 12).combined(with: .opacity))
                        }
                    }
                    .animation(reduceMotion ? nil : lyricFollowMotion, value: lyricControlsVisible)
                }
        }
        .frame(maxWidth: 520)
        .padding(.horizontal, 24)
        .padding(.top, 20)
        .padding(.bottom, 8)
    }

    private func coverPage(_ track: Track, size: CGSize) -> some View {
        let coverHeight = min(size.width, max(size.width * 0.70, size.height - 312))
        return ScrollView {
            VStack(spacing: 0) {
                Button { setLyrics(true) } label: {
                    coverArt(track, width: size.width, height: coverHeight)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("打开歌词")
                VStack(spacing: 8) {
                    Spacer(minLength: 4)
                    CurrentLyricPreview()
                    Spacer(minLength: 4)
                    HStack(spacing: 2) {
                        SongMetadata(track: track)
                        TrackLikeButton(track: track)
                        trackMenu(track).tint(.white)
                    }
                    Scrubber().tint(.white)
                    controls(compact: size.width - 44 < 328).tint(.white)
                }
                .frame(maxWidth: 520)
                .padding(.horizontal, 22)
                .padding(.vertical, 12)
            }
            .frame(minHeight: size.height)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private func coverArt(_ track: Track, width: CGFloat, height: CGFloat) -> some View {
        let fade = LinearGradient(stops: [
            .init(color: .black, location: 0),
            .init(color: .black, location: 0.61),
            .init(color: .black.opacity(0.82), location: 0.73),
            .init(color: .black.opacity(0.32), location: 0.89),
            .init(color: .clear, location: 1),
        ], startPoint: .top, endPoint: .bottom)
        return Group {
            if let image = player.coverArtwork { Image(uiImage: image).resizable().scaledToFill() }
            else { Cover(url: track.cover, radius: 0) }
        }
        .frame(width: width, height: height)
        .clipped()
        .overlay(alignment: .top) {
            LinearGradient(colors: [.black.opacity(0.50), .clear], startPoint: .top, endPoint: .bottom)
                .frame(height: 36)
                .allowsHitTesting(false)
        }
        .mask(fade)
        .contentShape(.rect)
    }

    private func updateIdleTimer() {
        if showLyrics && scenePhase == .active {
            if previousIdleTimer == nil { previousIdleTimer = UIApplication.shared.isIdleTimerDisabled }
            UIApplication.shared.isIdleTimerDisabled = true
        } else {
            restoreIdleTimer()
        }
    }

    private func restoreIdleTimer() {
        if let previousIdleTimer {
            UIApplication.shared.isIdleTimerDisabled = previousIdleTimer
            self.previousIdleTimer = nil
        }
    }

    private func setLyrics(_ visible: Bool) {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.24)) {
            lyricControlsVisible = visible
            lyricBrowsing = false
            showLyrics = visible
        }
        if visible { holdControls(for: .milliseconds(1600)) }
        else { hideControlsTask?.cancel() }
    }

    private func setLyricBrowsing(_ browsing: Bool) {
        lyricBrowsing = browsing
        if browsing { lyricControlsVisible = true }
        scheduleControlsHide()
    }

    private func holdControls(for duration: Duration = .milliseconds(1400)) {
        guard showLyrics else { return }
        keepControlsUntil = .now.advanced(by: duration)
        lyricControlsVisible = true
        scheduleControlsHide()
    }

    private func scheduleControlsHide() {
        hideControlsTask?.cancel()
        guard showLyrics, !lyricBrowsing, !scrubbing, !showQueue, !showModes else { return }
        if keepControlsUntil <= .now {
            lyricControlsVisible = false
        } else {
            hideControlsTask = Task {
                do { try await Task.sleep(until: keepControlsUntil, clock: .continuous) }
                catch { return }
                lyricControlsVisible = false
            }
        }
    }

    private func performControl(_ action: () -> Void) {
        holdControls()
        action()
    }

    private func lyricHeader(_ track: Track) -> some View {
        Button { setLyrics(false) } label: {
            HStack(spacing: 10) {
                Cover(url: track.cover, radius: 8).frame(width: 40, height: 40)
                SongMetadata(track: track, compact: true)
            }
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint("返回播放控制")
        .accessibilityIdentifier("return-to-player")
    }

    private func trackMenu(_ track: Track) -> some View {
        Menu("更多", systemImage: "ellipsis") {
            if !track.albumMid.isEmpty {
                Button("查看专辑", systemImage: "square.stack") { router.open(.album(track.albumMid)) }
            }
            ForEach(track.artists) { artist in
                Button(artist.name, systemImage: "music.mic") { router.open(.artist(artist)) }
            }
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.glass)
        .frame(minWidth: 44, minHeight: 44)
    }

    private func lyricControls(compact: Bool) -> some View {
        VStack(spacing: 7) {
            Scrubber(onInteraction: { active in
                scrubbing = active
                holdControls()
            })
            controls(compact: compact)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.ultraThinMaterial, in: .rect(cornerRadius: 24))
        .tint(player.coverTone.ink)
    }

    private func controls(compact: Bool) -> some View {
        GlassEffectContainer(spacing: 10) {
            HStack(spacing: 0) {
                if compact {
                    Button { showModes = true } label: {
                        Image(systemName: "ellipsis").font(.body.weight(.semibold))
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("播放模式")
                    .buttonStyle(.plain)
                    .popover(isPresented: $showModes) {
                        VStack(alignment: .leading, spacing: 8) {
                            Button(player.shuffle ? "关闭随机播放" : "随机播放", systemImage: "shuffle") {
                                performControl { player.toggleShuffle() }
                            }
                            Button(player.repeatMode.title, systemImage: player.repeatMode == .one ? "repeat.1" : "repeat") {
                                performControl { player.cycleRepeat() }
                            }
                        }
                        .buttonStyle(.borderless)
                        .padding(16)
                        .presentationCompactAdaptation(.popover)
                    }
                } else {
                    transportButton("随机播放", "shuffle", active: player.shuffle) { performControl { player.toggleShuffle() } }
                    transportButton(player.repeatMode.title, player.repeatMode == .one ? "repeat.1" : "repeat",
                                    active: player.repeatMode != .off) { performControl { player.cycleRepeat() } }
                }
                Spacer(minLength: 0)
                transport
                Spacer(minLength: 0)
                queueButton.frame(width: compact ? 44 : 88, alignment: .trailing)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var queueButton: some View {
        transportButton("播放队列", "list.bullet") { showQueue = true }
            .glassEffect(.regular.interactive(), in: .circle)
    }

    private var transport: some View {
        HStack(spacing: 3) {
            transportButton("上一首", "backward.fill") { performControl { player.previous() } }
            Button {
                performControl { player.toggle() }
            } label: {
                Group {
                    if player.loading { ProgressView() }
                    else { Image(systemName: player.playing ? "pause.fill" : "play.fill").font(.title2.weight(.semibold)) }
                }
                .foregroundStyle(player.coverTone.ink)
                .frame(width: 52, height: 52)
                .contentShape(.circle)
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: .circle)
            .accessibilityLabel(player.playing || player.loading ? "暂停" : "播放")
            .accessibilityIdentifier("now-playing-toggle")
            transportButton("下一首", "forward.fill") { performControl { player.advance() } }
        }
    }
}

private struct CurrentLyricPreview: View {
    @Environment(Player.self) private var player
    @Environment(ListenerModel.self) private var model

    var body: some View {
        if let lyrics = player.lyrics, !lyrics.lines.isEmpty {
            TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !player.playing)) { _ in
                let index = lyrics.activeIndex(position: player.lyricPosition, userOffset: model.settings?.lyricOffset ?? 0)
                let next = lyrics.lines.indices.first { $0 > (index ?? -1) && !lyrics.lines[$0].isBg }
                VStack(spacing: 3) {
                    preview(index.map { lyrics.lines[$0].text }, current: true)
                    preview(next.map { lyrics.lines[$0].text }, current: false)
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func preview(_ line: String?, current: Bool) -> some View {
        Text(verbatim: line ?? "")
            .font(current ? .title3.weight(.semibold) : .body)
            .foregroundStyle(player.coverTone.ink.opacity(current ? 0.96 : 0.65))
            .lineLimit(1, reservesSpace: true)
            .multilineTextAlignment(.center)
            .minimumScaleFactor(0.82)
            .accessibilityHidden(line == nil)
    }
}
