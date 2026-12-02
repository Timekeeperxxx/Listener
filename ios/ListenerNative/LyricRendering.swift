import SwiftUI

// The dots follow the elapsed media time within the original gap, including after a seek.
struct InterludePerformance {
    struct Frame {
        let opacity: Double
        let scale: Double
        let dots: [Double]
    }

    private static let trailing = 600.0
    private static let fadeDuration = 400.0
    private static let exitDuration = 1000.0
    private static let enterFade = CubicEase(x1: 0.59, y1: 0.02, x2: 0.07, y2: 1)
    private static let light = CubicEase(x1: 0.56, y1: 0.01, x2: 0.45, y2: 1)
    private static let exitGrow = CubicEase(x1: 0.14, y1: 0.06, x2: 0.25, y2: 1)
    private static let exitShrink = CubicEase(x1: 0.29, y1: 0.03, x2: 1, y2: 0.38)
    private static let exitFade = CubicEase(x1: 0.43, y1: 0.08, x2: 0.83, y2: 0.31)

    private let start: Double
    private let end: Double
    private let bodyDuration: Double
    private let period: Double
    private let segment: Double
    private let thirdDuration: Double
    private let thirdTarget: Double

    init(gap: LyricInterlude) {
        let start = Double(gap.start)
        let end = Double(gap.end)
        let body = end - start - Self.exitDuration
        self.start = start
        self.end = end
        bodyDuration = body
        period = body / max(1, floor(body / 4000))
        segment = ((body + Self.trailing) / 3).rounded()
        thirdDuration = body - segment * 2
        thirdTarget = body < 3000 ? 1 : thirdDuration / segment
    }

    func frame(at time: Double, reduceMotion: Bool) -> Frame {
        let elapsed = time - start
        guard elapsed >= 0, time < end else { return Frame(opacity: 0, scale: 1, dots: [0, 0, 0]) }
        var opacity = Self.enterFade(elapsed / 160)
        let scale: Double
        let fractions: [Double]
        if elapsed >= bodyDuration {
            let closing = elapsed - bodyDuration
            opacity *= 1 - Self.exitFade((closing - Self.trailing) / Self.fadeDuration)
            scale = closing < Self.trailing
                ? 1 + 0.25 * Self.exitGrow(closing / Self.trailing)
                : 1.25 - 0.85 * Self.exitShrink((closing - Self.trailing) / Self.fadeDuration)
            fractions = [1, 1, thirdTarget + (1 - thirdTarget) * min(1, closing / Self.trailing)]
        } else if bodyDuration < 3000 {
            scale = 1
            fractions = [1, 1, 1]
        } else {
            let phase = elapsed.truncatingRemainder(dividingBy: period) / period
            let angle = 4 * Double.pi * phase
            let s = sin(angle), c = cos(angle)
            let breath = phase - 0.084 * s + 0.008 * (1 - c) + 0.0046 * s * (c - s)
            scale = 1 + 0.5 * min(breath, 1 - breath)
            fractions = [Self.light(elapsed / segment), Self.light((elapsed - segment) / segment),
                         Self.light((elapsed - 2 * segment) / thirdDuration) * thirdTarget]
        }
        let dots = fractions.enumerated().map { index, fraction in
            let enter = min(1, max(0, (elapsed - Double(index) * 60) / 400))
            return (0.2 + 0.7 * fraction) * enter * enter
        }
        return Frame(opacity: opacity, scale: reduceMotion ? 1 : scale, dots: dots)
    }

    private struct CubicEase {
        let x1, y1, x2, y2: Double

        func callAsFunction(_ x: Double) -> Double {
            guard x > 0, x < 1 else { return min(1, max(0, x)) }
            func coordinate(_ t: Double, _ a: Double, _ b: Double) -> Double {
                let u = 1 - t
                return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t
            }
            var low = 0.0, high = 1.0
            for _ in 0..<14 {
                let t = (low + high) / 2
                if coordinate(t, x1, x2) < x { low = t } else { high = t }
            }
            return coordinate((low + high) / 2, y1, y2)
        }
    }
}

struct InterludeDots: View {
    let performance: InterludePerformance
    let offset: Double
    let size: CGFloat
    let ink: Color
    @Environment(Player.self) private var player
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(paused: !player.playing)) { _ in
            let frame = performance.frame(at: player.lyricPosition * 1000 + offset, reduceMotion: reduceMotion)
            HStack(spacing: size * 0.20) {
                ForEach(0..<3) { index in
                    Circle().fill(ink)
                        .frame(width: size * 0.30, height: size * 0.30)
                        .opacity(frame.dots[index])
                }
            }
            .scaleEffect(frame.scale, anchor: .leading)
            .opacity(frame.opacity)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("间奏")
        .accessibilityIdentifier("lyric-interlude-dots")
    }

}

struct LyricTiming: TextAttribute {
    let index: Int
    let start, end: UInt64
    let canEmphasize: Bool

    init(index: Int, word: LyricWord, canEmphasize: Bool) {
        self.index = index
        start = word.startTime
        end = word.endTime
        self.canEmphasize = canEmphasize
    }
}

struct LyricSweep: TextRenderer {
    let time: Double?
    let base: Double
    let fontSize: CGFloat
    let motionEnabled: Bool

    // Reserve room for vertical motion without letting the drawn text wrap wider than its measured layout.
    var displayPadding: EdgeInsets { EdgeInsets(top: 16, leading: 0, bottom: 12, trailing: 0) }

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        guard let time else {
            for row in layout { for run in row { context.draw(run) } }
            return
        }
        var widths: [Int: CGFloat] = [:]
        var consumed: [Int: CGFloat] = [:]
        for row in layout {
            for run in row {
                if let timing = run[LyricTiming.self] {
                    widths[timing.index, default: 0] += run.typographicBounds.width
                }
            }
        }

        for row in layout {
            for run in row {
                guard let timing = run[LyricTiming.self] else {
                    context.draw(run)
                    continue
                }
                let bounds = run.typographicBounds.rect
                let start = Double(timing.start)
                let duration = max(1, Double(timing.end) - start)
                let elapsed = time - start
                let progress = min(1, max(0, elapsed / duration))
                let previousWidth = consumed[timing.index, default: 0]
                consumed[timing.index] = previousWidth + bounds.width
                let distance = (widths[timing.index] ?? bounds.width) * progress - previousWidth
                let direction: CGFloat = run.layoutDirection == .rightToLeft ? -1 : 1
                var word = context
                var emphasis = 0.0
                if motionEnabled && elapsed > 0 {
                    let rise = min(1, elapsed / max(850, duration))
                    let easedRise = rise * (2 - rise)
                    if timing.canEmphasize && elapsed > 750 && elapsed < duration {
                        let swell = (elapsed - 750) / (duration - 750)
                        emphasis = pow(sin(swell * .pi), 2)
                    }
                    let lift = fontSize * (0.047 * easedRise + 0.020 * emphasis)
                    let pivot = direction > 0 ? bounds.minX : bounds.maxX
                    word.translateBy(x: pivot, y: bounds.maxY - lift)
                    word.scaleBy(x: 1 + emphasis * min(0.02, 2 / max(1, bounds.width)), y: 1 + emphasis * 0.03)
                    word.translateBy(x: -pivot, y: -bounds.maxY)
                }
                if progress >= 1 || distance >= bounds.width {
                    drawLit(run, in: word, halo: emphasis * 0.5)
                    continue
                }
                var dimmed = word
                dimmed.opacity *= base
                dimmed.draw(run)
                guard distance > 0 else { continue }

                // Mask a laid-out run, so the sweep follows the glyphs across wrapped lines.
                let edge = direction > 0 ? bounds.minX + distance : bounds.maxX - distance
                let feather = min(8, max(2, bounds.width * 0.12))
                var lit = word
                lit.clipToLayer { mask in
                    mask.fill(Path(bounds.insetBy(dx: -10, dy: -10)), with: .linearGradient(
                        Gradient(colors: [.white, .clear]),
                        startPoint: CGPoint(x: edge - feather * direction, y: bounds.midY),
                        endPoint: CGPoint(x: edge + feather * direction, y: bounds.midY)
                    ))
                }
                drawLit(run, in: lit, halo: max(sin(progress * .pi) * 0.64, emphasis * 0.5))
            }
        }
    }

    private func drawLit(_ run: Text.Layout.Run, in context: GraphicsContext, halo strength: Double) {
        if motionEnabled && strength > 0 {
            var halo = context
            halo.opacity *= strength
            halo.addFilter(.blur(radius: 3.5))
            halo.draw(run)
        }
        context.draw(run)
    }
}
