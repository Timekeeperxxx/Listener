import SwiftUI

private struct LyricRowBounds: PreferenceKey {
    static var defaultValue: [Int: Anchor<CGRect>] { [:] }

    static func reduce(value: inout [Int: Anchor<CGRect>], nextValue: () -> [Int: Anchor<CGRect>]) {
        value.merge(nextValue(), uniquingKeysWith: { _, next in next })
    }
}

struct LyricPanel: View {
    let track: Track
    let ink: Color
    let browsingChanged: (Bool) -> Void
    @Environment(Player.self) private var player
    @Environment(ListenerModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .title2) private var lyricSize = 35.0
    @GestureState private var finger: CGPoint?
    @State private var browsing = false
    @State private var touching = false
    @State private var revealedIndex: Int?
    @State private var followAt: Int?
    @State private var readyToReturn = false
    @State private var followDeadlineReached = false
    @State private var timer: Task<Void, Never>?
    @State private var presentation = LyricPresentation()

    private var lines: [LyricLine] { player.lyrics?.lines ?? [] }
    private var offset: Double { Double((model.settings?.lyricOffset ?? 0) + (player.lyrics?.offset ?? 0)) }
    private func sample(anticipatesScroll: Bool) -> LyricPresentation {
        player.lyrics?.presentation(at: player.lyricPosition * 1000 + offset,
                                    anticipatesScroll: anticipatesScroll) ?? LyricPresentation()
    }

    var body: some View {
        Group {
            if player.lyricsLoading {
                ProgressView("正在加载歌词")
            } else if let error = player.lyricError {
                LoadError(message: error) { player.fetchLyrics(for: track) }
            } else if lines.isEmpty {
                ContentUnavailableView("暂无同步歌词", systemImage: "music.note")
            } else {
                scroller
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onDisappear { timer?.cancel() }
    }

    private var scroller: some View {
        GeometryReader { geometry in
        ScrollViewReader { proxy in
            let textWidth = max(0, geometry.size.width - 14)
            ScrollView {
                lyricRows(textWidth: textWidth, proxy: proxy)
            }
            .contentMargins(.top, geometry.size.height * 0.36, for: .scrollContent)
            .contentMargins(.bottom, geometry.size.height * 0.60, for: .scrollContent)
            .frame(width: geometry.size.width)
            .scrollIndicators(.automatic)
            .accessibilityIdentifier("lyric-scroll")
            .overlayPreferenceValue(LyricRowBounds.self) { anchors in
                GeometryReader { hitTest in
                    let hit = touching ? finger.flatMap { point in
                        anchors.first { hitTest[$0.value].contains(point) }?.key
                    } : nil
                    Color.clear.onChange(of: hit, initial: true) { _, index in
                        if touching && finger != nil { revealedIndex = index }
                    }
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
            .coordinateSpace(.named("lyric-scroll"))
            .simultaneousGesture(DragGesture(minimumDistance: 0, coordinateSpace: .named("lyric-scroll"))
                .updating($finger) { value, location, _ in location = value.location })
            .mask {
                VStack(spacing: 0) {
                    LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
                        .frame(height: 32)
                    Rectangle()
                    LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                        .frame(height: 20)
                }
            }
            .defaultScrollAnchor(.top)
            .background {
                TimelineView(.animation(paused: !player.playing)) { _ in
                    // Sample playback each frame and update the scroll view only when a cue changes.
                    let next = sample(anticipatesScroll: player.playing && !browsing && !reduceMotion)
                    Color.clear.onChange(of: next, initial: true) { _, next in
                        presentation = next
                    }
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
            .onScrollPhaseChange { old, new in
                if new == .interacting {
                    timer?.cancel()
                    touching = true
                    revealedIndex = nil
                    readyToReturn = false
                    followDeadlineReached = false
                    beginBrowsing()
                } else if old == .interacting {
                    touching = false
                    revealedIndex = nil
                    scheduleReturn()
                }
            }
            .onChange(of: presentation.scrollTarget) { _, next in
                if !browsing, let next { center(next, proxy) }
                else { returnIfReady(proxy) }
            }
            .onChange(of: readyToReturn) { _, _ in returnIfReady(proxy) }
            .onChange(of: followDeadlineReached) { _, _ in returnIfReady(proxy) }
            .onChange(of: player.seekRevision) { _, _ in
                resetBrowsing()
                let next = sample(anticipatesScroll: false)
                if presentation.scrollTarget == next.scrollTarget, let target = next.focus {
                    center(target, proxy)
                }
                presentation = next
            }
            .onChange(of: player.playing) { _, _ in
                if browsing && !touching { scheduleReturn() }
            }
        }
        }
    }

    private func lyricRows(textWidth: CGFloat, proxy: ScrollViewProxy) -> some View {
        LazyVStack(alignment: .leading, spacing: 22) {
            ForEach(lines.indices, id: \.self) { index in
                if let gap = player.lyrics?.interludes[index] {
                    let showing = presentation.focus == .interlude(index)
                    Color.clear.frame(height: 44)
                        .overlay {
                            if showing {
                                InterludeDots(performance: InterludePerformance(gap: gap), offset: offset, size: lyricSize, ink: ink)
                            }
                        }
                        .id(LyricAnchor.interlude(index))
                }
                lyricRow(lines[index], sustained: player.lyrics?.sustainedWords[index] ?? [], focused: presentation.focus == .line(index),
                         revealed: index == revealedIndex, textWidth: textWidth) { center(.line(index), proxy) }
                    .id(LyricAnchor.line(index))
                    .anchorPreference(key: LyricRowBounds.self, value: .bounds) { [index: $0] }
            }
            if let warning = player.lyrics?.warnings.first {
                Text(warning).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.leading, 4)
        .padding(.trailing, 10)
    }

    private func lyricRow(_ line: LyricLine, sustained: Set<Int>, focused: Bool, revealed: Bool,
                          textWidth: CGFloat, selected: @escaping () -> Void) -> some View {
        let scale = Double(model.settings?.lyrics.fontScale ?? 100) / 100
        let fontSize = lyricSize * scale * (line.isBg ? 0.73 : 1)
        let spacing = max(0, (model.settings?.lyrics.lineHeight ?? 1.5) - 1) * 10
        let hasText: (LyricWord) -> Bool = { !$0.word.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let firstWord = line.words.firstIndex(where: hasText) ?? 0
        let lastWord = line.words.lastIndex(where: hasText) ?? -1
        let timed = line.words.indices.dropFirst(firstWord).prefix(while: { $0 <= lastWord }).reduce(Text(verbatim: "")) { text, index in
            let word = line.words[index]
            var value = word.word[...]
            if index == firstWord { value = value.drop(while: \.isWhitespace) }
            if index == lastWord { while value.last?.isWhitespace == true { value.removeLast() } }
            let piece = Text(verbatim: String(value))
                .customAttribute(LyricTiming(index: index, word: word, canEmphasize: sustained.contains(index)))
            return Text("\(text)\(piece)")
        }
        let translation = line.translatedLyric.trimmingCharacters(in: .whitespacesAndNewlines)
        let romanization = line.romanLyric.trimmingCharacters(in: .whitespacesAndNewlines)
        let sweeping = focused && (player.lyrics?.wordTimed ?? (line.words.count > 1))
        let blurred = !focused && !revealed && !browsing && !reduceMotion
        return Button {
            if blurred {
                beginBrowsing()
                scheduleReturn()
                return
            }
            resetBrowsing()
            player.seek((Double(line.startTime) - offset) / 1000)
            if line.isBg { selected() }
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                TimelineView(.animation(paused: !sweeping || !player.playing)) { _ in
                    timed.font(.system(size: fontSize, weight: .bold))
                        .lineSpacing(spacing)
                        .textRenderer(LyricSweep(time: sweeping ? player.lyricPosition * 1000 + offset : nil,
                                                 base: revealed ? 0.9 : 0.41, fontSize: fontSize, motionEnabled: !reduceMotion))
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(width: textWidth, alignment: .leading)
                }
                if model.settings?.lyrics.showTranslation != false, !translation.isEmpty {
                    Text(verbatim: translation).font(.callout.weight(.semibold)).foregroundStyle(ink.opacity(0.76))
                }
                if model.settings?.lyrics.showRomanization == true, !romanization.isEmpty {
                    Text(verbatim: romanization).font(.callout).foregroundStyle(ink.opacity(0.68))
                }
            }
            .foregroundStyle(ink)
            .lineLimit(nil)
            .multilineTextAlignment(.leading)
            // Keep the row's measured bounds and touch target stable while its text moves.
            .scaleEffect(reduceMotion || focused ? 1 : 0.966, anchor: .topLeading)
            .offset(y: focused && !reduceMotion ? -3.5 : 0)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: focused)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint(blurred ? "显示清晰歌词和播放控制" : "跳到这句的播放进度")
        .opacity(focused || revealed ? 1 : 0.43)
        .blur(radius: blurred ? 1.6 : 0)
    }

    private func beginBrowsing() {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) { browsing = true }
        browsingChanged(true)
    }

    private func resetBrowsing() {
        timer?.cancel()
        browsing = false
        touching = false
        revealedIndex = nil
        readyToReturn = false
        followDeadlineReached = false
        browsingChanged(false)
    }

    private func scheduleReturn() {
        timer?.cancel()
        readyToReturn = false
        followDeadlineReached = false
        guard player.playing else { return }
        let released = ContinuousClock.now
        timer = Task {
            do {
                try await Task.sleep(until: released.advanced(by: .milliseconds(2500)), clock: .continuous)
                followAt = lines.indices.first { $0 > (presentation.active ?? -1) && !lines[$0].isBg }
                readyToReturn = true
                try await Task.sleep(until: released.advanced(by: .seconds(5)), clock: .continuous)
                followDeadlineReached = true
            } catch {}
        }
    }

    private func returnIfReady(_ proxy: ScrollViewProxy) {
        guard browsing, !touching, readyToReturn, player.playing else { return }
        let target = presentation.focus ?? lines.indices.first { !lines[$0].isBg }.map(LyricAnchor.line)
        let arrivedAtNextLine = presentation.active.map { current in followAt.map { current >= $0 } ?? false } ?? false
        guard let target, followDeadlineReached || arrivedAtNextLine else { return }
        center(target, proxy, resumingFollow: true)
    }

    private func center(_ anchor: LyricAnchor, _ proxy: ScrollViewProxy, resumingFollow: Bool = false) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.30)) {
            if resumingFollow { resetBrowsing() }
            proxy.scrollTo(anchor, anchor: UnitPoint(x: 0.5, y: 0.38))
        }
    }

}
