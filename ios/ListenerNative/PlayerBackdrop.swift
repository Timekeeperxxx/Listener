import SwiftUI
import UIKit

struct CoverBackdrop: View {
    let image: UIImage?
    let tone: CoverTone

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                LinearGradient(colors: [tone.shade(0.35), tone.shade(0.20)], startPoint: .top, endPoint: .bottom)
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                        .frame(width: geometry.size.width + 110, height: geometry.size.height + 110)
                        .clipped()
                        .blur(radius: 60)
                        .opacity(0.60)
                        .mask(LinearGradient(stops: [
                            .init(color: .black, location: 0),
                            .init(color: .black.opacity(0.68), location: 0.49),
                            .init(color: .clear, location: 0.83),
                        ], startPoint: .top, endPoint: .bottom))
                }
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
            .clipped()
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

struct CoverTone {
    let hue: CGFloat
    let saturation: CGFloat

    static let neutral = CoverTone(hue: 0, saturation: 0)
    var ink: Color { Color(hue: hue, saturation: min(0.095, saturation * 0.25), brightness: 1) }
    func shade(_ brightness: CGFloat) -> Color { Color(hue: hue, saturation: saturation, brightness: brightness) }

    static func sample(_ image: UIImage) -> Self {
        guard let source = image.cgImage else { return .neutral }
        let crop = CGRect(x: 0, y: source.height * 11 / 20, width: source.width, height: source.height * 9 / 20)
        guard let edge = source.cropping(to: crop),
              let context = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let data = context.data else { return .neutral }
        context.interpolationQuality = .high
        context.draw(edge, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        let rgb = data.assumingMemoryBound(to: UInt8.self)
        let color = UIColor(red: CGFloat(rgb[0]) / 255, green: CGFloat(rgb[1]) / 255,
                            blue: CGFloat(rgb[2]) / 255, alpha: 1)
        var hue: CGFloat = 0
        var saturation: CGFloat = 0
        color.getHue(&hue, saturation: &saturation, brightness: nil, alpha: nil)
        return CoverTone(hue: hue, saturation: min(0.60, saturation * 0.9))
    }
}

struct PlayerBackdrop: View {
    let track: Track
    let tone: CoverTone
    let animated: Bool

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                LinearGradient(colors: [tone.shade(0.33), tone.shade(0.22)], startPoint: .top, endPoint: .bottom)
                AsyncImage(url: URL(string: track.cover)) { image in
                    let artwork = image.resizable().scaledToFill()
                        .frame(width: geometry.size.width + 190, height: geometry.size.height + 190)
                        .clipped()
                        .blur(radius: 54)
                        .saturation(1.5)
                        .drawingGroup()
                    Group {
                        if animated {
                            artwork.phaseAnimator([false, true]) { view, shifted in
                                view.scaleEffect(shifted ? 1.12 : 1.02)
                                    .offset(x: shifted ? 58 : -48, y: shifted ? -48 : 40)
                            } animation: { _ in .easeInOut(duration: 12) }
                        } else {
                            artwork
                        }
                    }
                    .opacity(0.75)
                } placeholder: { Color.clear }
                .id(track.cover)
                .transition(.opacity)
                Rectangle().fill(.linearGradient(
                    stops: [
                        .init(color: .black.opacity(0.34), location: 0),
                        .init(color: .black.opacity(0.40), location: 0.5),
                        .init(color: .black.opacity(0.76), location: 1),
                    ], startPoint: .top, endPoint: .bottom
                ))
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
            .clipped()
            .animation(animated ? .easeInOut(duration: 0.45) : nil, value: track.cover)
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
