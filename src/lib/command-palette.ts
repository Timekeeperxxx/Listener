import type { Playlist, SavedCatalog } from '../types'

export type CommandTarget =
  | { kind: 'playlist' | 'artist' | 'album'; id: string }
  | { kind: 'search'; keyword: string }
  | { kind: 'recent' | 'downloads' | 'artists' | 'albums' | 'theme' | 'mini' | 'desktop-lyrics' | 'menubar' | 'settings' }

export interface PaletteCommand {
  label: string
  detail: string
  target: CommandTarget
}

interface PaletteContext {
  signedIn: boolean
  playlists: Playlist[]
  saved: SavedCatalog
  dark: boolean
  desktop: boolean
  menubarLyrics: boolean
}

export function paletteCommands(context: PaletteContext): PaletteCommand[] {
  const commands: PaletteCommand[] = []
  if (context.signedIn) {
    commands.push(
      { label: '最近播放', detail: '我的收藏', target: { kind: 'recent' } },
      { label: '下载与离线', detail: '资料库', target: { kind: 'downloads' } },
      { label: '关注歌手', detail: '我的收藏', target: { kind: 'artists' } },
      { label: '收藏专辑', detail: '我的收藏', target: { kind: 'albums' } },
    )
  }
  commands.push({ label: context.dark ? '切换到浅色模式' : '切换到深色模式', detail: '外观', target: { kind: 'theme' } })
  if (context.desktop) {
    commands.push(
      { label: '打开迷你播放器', detail: '桌面工具', target: { kind: 'mini' } },
      { label: '打开桌面歌词', detail: '桌面工具', target: { kind: 'desktop-lyrics' } },
      { label: context.menubarLyrics ? '关闭菜单栏歌词' : '开启菜单栏歌词', detail: '桌面工具', target: { kind: 'menubar' } },
    )
  }
  commands.push({ label: '打开设置', detail: '快捷操作', target: { kind: 'settings' } })

  if (context.signedIn) {
    for (const playlist of context.playlists) {
      if (playlist.kind !== 'created' && playlist.kind !== 'collected') continue
      commands.push({ label: playlist.name, detail: playlist.kind === 'created' ? '自建歌单' : '收藏歌单', target: { kind: 'playlist', id: playlist.id } })
    }
    for (const artist of context.saved.artists) {
      if (artist.mid) commands.push({ label: artist.name, detail: '关注歌手', target: { kind: 'artist', id: artist.mid } })
    }
    for (const album of context.saved.albums) {
      if (album.mid) commands.push({ label: album.name, detail: '收藏专辑', target: { kind: 'album', id: album.mid } })
    }
  }
  return commands
}

const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, '')

function matchScore(value: string, query: string) {
  if (value === query) return 0
  if (value.startsWith(query)) return 1
  if (value.includes(query)) return 2
  let offset = 0
  for (const char of query) {
    const next = value.indexOf(char, offset)
    if (next === -1) return Infinity
    offset = next + char.length
  }
  return 3
}

export function filterCommands(commands: PaletteCommand[], input: string) {
  const query = normalize(input)
  if (!query) return commands
  return commands.map(command => ({
    command,
    score: Math.min(matchScore(normalize(command.label), query), 4 + matchScore(normalize(command.detail), query)),
  })).filter(match => Number.isFinite(match.score)).sort((a, b) => a.score - b.score).map(match => match.command)
}
