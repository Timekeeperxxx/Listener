// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { createApp, h, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AlbumGrid from '../src/components/AlbumGrid.vue'
import PlaylistGrid from '../src/components/PlaylistGrid.vue'
import { api } from '../src/lib/api'
import { useCollectionPlaybackStore } from '../src/stores/collection-playback'
import { useLibraryStore } from '../src/stores/library'
import { usePlayerStore } from '../src/stores/player'
import type { AlbumDetail, Playlist, PlaylistPage, Track } from '../src/types'

const song = (mid: string): Track => ({
  id: 1, mid, mediaMid: mid, title: mid, artist: '', album: '', cover: '', duration: 60, vip: false,
})
const playlist: Playlist = { id: 'list-id', name: '歌单 A', kind: 'created', cover: '', count: 2 }
const album: AlbumDetail = {
  album: { mid: 'album-mid', name: '专辑 B', credit: '', artists: [], cover: '', publishDate: '', albumType: '' },
  tracks: [song('b-1'), song('b-2')], description: '', language: '', genre: '', company: '',
}
function page(tracks: Track[], nextOffset = tracks.length, hasMore = false): PlaylistPage {
  return { tracks, total: 20, nextOffset, hasMore }
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (cause: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { resolve, reject, promise }
}
const profile = { uin: 'a', nickname: 'A', avatar: '' }

beforeEach(() => {
  setActivePinia(createPinia())
  useLibraryStore().profile = profile
})
afterEach(() => vi.restoreAllMocks())

describe('collection cover playback', () => {
  it('keeps detail navigation independent, marks only the pending card busy and ignores repeat clicks', async () => {
    const pinia = createPinia()
    useLibraryStore(pinia).profile = profile
    const play = vi.spyOn(usePlayerStore(pinia), 'play').mockResolvedValue()
    const second = deferred<PlaylistPage>()
    const load = vi.spyOn(api, 'playlist').mockResolvedValueOnce(page([song('a-1')], 12, true)).mockReturnValueOnce(second.promise)
    const open = vi.fn()
    const app = createApp({ render: () => [h(PlaylistGrid, { playlists: [playlist], onOpen: open }), h(AlbumGrid, { albums: [album.album] })] })
    const root = document.createElement('div')
    app.use(pinia).mount(root)
    try {
      root.querySelector<HTMLButtonElement>('.record-sleeve')!.click()
      root.querySelector<HTMLButtonElement>('.record-caption button')!.click()
      expect(open.mock.calls).toEqual([[playlist], [playlist]])
      const button = root.querySelector<HTMLButtonElement>('[aria-label="播放歌单 歌单 A"]')!
      button.click(); button.click()
      await nextTick()
      expect(button.getAttribute('aria-busy')).toBe('true')
      expect(root.querySelector('[aria-label="播放专辑 专辑 B"]')?.getAttribute('aria-busy')).toBe('false')
      expect(load.mock.calls).toEqual([['list-id', 0], ['list-id', 12]])
      expect(play).not.toHaveBeenCalled()
      second.resolve(page([song('a-2')]))
      await vi.waitFor(() => expect(button.getAttribute('aria-busy')).toBe('false'))
      expect(play).toHaveBeenCalledExactlyOnceWith(song('a-1'), [song('a-1'), song('a-2')])
      expect(open).toHaveBeenCalledTimes(2)
    } finally { app.unmount() }
  })

  it('plays the latest album even if an earlier playlist request fails later', async () => {
    const slow = deferred<PlaylistPage>()
    vi.spyOn(api, 'playlist').mockReturnValue(slow.promise)
    const readAlbum = vi.spyOn(api, 'albumDetail').mockResolvedValue(album)
    const player = usePlayerStore()
    const play = vi.spyOn(player, 'play').mockResolvedValue()
    const cards = useCollectionPlaybackStore()
    const first = cards.play('playlist', playlist.id, playlist.name)
    await cards.play('album', album.album.mid, album.album.name)
    slow.reject(new Error('过时的错误'))
    await first
    expect(readAlbum).toHaveBeenCalledExactlyOnceWith(album.album.mid)
    expect(play).toHaveBeenCalledExactlyOnceWith(album.tracks[0], album.tracks)
    expect(player.noticeError).toBe('')
    expect(cards.pending).toBeNull()
  })

  it('keeps a newer direct playback choice even when the pending lookup succeeds', async () => {
    const slow = deferred<AlbumDetail>()
    vi.spyOn(api, 'albumDetail').mockReturnValue(slow.promise)
    const player = usePlayerStore()
    const cards = useCollectionPlaybackStore()
    // Keep the real Pinia playback action and leave source resolution pending.
    vi.spyOn(api, 'source').mockReturnValue(new Promise(() => {}))
    vi.spyOn(api, 'lyrics').mockReturnValue(new Promise(() => {}))
    vi.spyOn(api, 'lyricOffset').mockResolvedValue(0)
    const pending = cards.play('album', album.album.mid, album.album.name)
    void player.play(song('direct'))
    slow.resolve(album)
    await pending
    expect(player.current?.mid).toBe('direct')
    expect(player.queue.map(track => track.mid)).toEqual(['direct'])
    expect(cards.pending).toBeNull()
  })

  it('drops old account pages even after the same account signs in again', async () => {
    const slow = deferred<PlaylistPage>()
    const load = vi.spyOn(api, 'playlist').mockReturnValue(slow.promise)
    const player = usePlayerStore()
    const play = vi.spyOn(player, 'play').mockResolvedValue()
    const library = useLibraryStore()
    const pending = useCollectionPlaybackStore().play('playlist', playlist.id, playlist.name)
    library.profile = null
    library.profile = { ...profile }
    slow.resolve(page([song('old')], 5, true))
    await pending
    expect(load).toHaveBeenCalledTimes(1)
    expect(play).not.toHaveBeenCalled()
    expect(player.noticeError).toBe('')
  })

  it('reports a real later-page error without playing a partial playlist', async () => {
    vi.spyOn(api, 'playlist').mockResolvedValueOnce(page([song('first')], 7, true)).mockRejectedValueOnce(new Error('第二页读取失败'))
    const player = usePlayerStore()
    const play = vi.spyOn(player, 'play').mockResolvedValue()
    const cards = useCollectionPlaybackStore()
    await cards.play('playlist', playlist.id, playlist.name)
    expect(player.noticeError).toContain('第二页读取失败')
    expect(play).not.toHaveBeenCalled()
    expect(cards.pending).toBeNull()
  })
})
