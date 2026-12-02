import SwiftUI

enum CollectionOrder: String, Hashable {
    case source = "原始顺序"
    case reversed = "反向排列"
    case newest = "时间：从新到旧"
    case oldest = "时间：从旧到新"
    case releaseNewest = "发行时间：从新到旧"
    case releaseOldest = "发行时间：从旧到新"
    case name = "名称 A–Z"
    case nameReverse = "名称 Z–A"

    static let basic: [Self] = [.source, .reversed, .name, .nameReverse]
    static let dates: [Self] = [.newest, .oldest]
    static let release: [Self] = [.releaseNewest, .releaseOldest]

    func sort<Item>(_ items: [Item], name: (Item) -> String,
                    date: (Item) -> UInt64? = { _ in nil },
                    release: (Item) -> UInt64? = { _ in nil }) -> [Item] {
        switch self {
        case .source: return items
        case .reversed: return Array(items.reversed())
        case .name, .nameReverse:
            return items.sorted {
                let comparison = name($0).localizedStandardCompare(name($1))
                return comparison == (self == .name ? .orderedAscending : .orderedDescending)
            }
        case .newest, .oldest, .releaseNewest, .releaseOldest:
            let field = (self == .newest || self == .oldest) ? date : release
            let descending = self == .newest || self == .releaseNewest
            return items.sorted {
                switch (field($0), field($1)) {
                case let (.some(a), .some(b)): return descending ? a > b : a < b
                case (.some, .none): return true
                default: return false
                }
            }
        }
    }
}

func releaseNumber(_ date: String?) -> UInt64? {
    guard let date, !date.isEmpty else { return nil }
    let parts = date.split(separator: "-")
    guard let year = parts.first.flatMap({ UInt64($0) }), (1000...9999).contains(year) else { return nil }
    let month = parts.count > 1 ? UInt64(parts[1]) ?? 0 : 0
    let day = parts.count > 2 ? UInt64(parts[2]) ?? 0 : 0
    guard month <= 12, day <= 31 else { return nil }
    return year * 10_000 + month * 100 + day
}

func matches(_ query: String, _ values: String...) -> Bool {
    query.isEmpty || values.contains { $0.localizedStandardContains(query) }
}

func sortMenu(_ order: Binding<CollectionOrder>, options: [CollectionOrder],
                      original: String = "原始顺序") -> some View {
    Menu("排序", systemImage: "arrow.up.arrow.down") {
        Picker("排序", selection: order) {
            ForEach(options, id: \.self) { option in
                Text(option == .source ? original : option.rawValue).tag(option)
            }
        }
    }
}

struct CollectionPlaybackButtons: View {
    let onPlay: (Bool) -> Void
    var preparingShuffle = false
    @Environment(\.dynamicTypeSize) private var typeSize

    init(onPlay: @escaping (Bool) -> Void, preparingShuffle: Bool = false) {
        self.onPlay = onPlay
        self.preparingShuffle = preparingShuffle
    }

    init(tracks: [Track], player: Player) {
        self.init { player.playCollection(tracks, shuffled: $0) }
    }

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        layout {
            Button { onPlay(false) } label: {
                Label("播放全部", systemImage: "play.fill").frame(maxWidth: .infinity, minHeight: 32)
            }
            .buttonStyle(.glassProminent)
            Button { onPlay(true) } label: {
                Label {
                    Text("随机播放")
                } icon: {
                    if preparingShuffle { ProgressView().controlSize(.small) }
                    else { Image(systemName: "shuffle") }
                }
                .frame(maxWidth: .infinity, minHeight: 32)
            }
            .buttonStyle(.glass)
        }
        .disabled(preparingShuffle)
        .listRowSeparator(.hidden)
    }
}
