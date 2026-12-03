// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import Listener from '../src/App.vue'
import { api } from '../src/lib/api'
import { useLibraryStore } from '../src/stores/library'
import { usePlayerStore } from '../src/stores/player'
import { useCatalogStore } from '../src/stores/catalog'
import type { Playlist, PlaylistPage, Track } from '../src/types'

vi.mock('../src/components/HomeView.vue', () => ({ default: { template: '<section />' } }))
const song = (id: number): Track => ({
  id, mid: 'song-' + id, mediaMid: 'media-' + id, title: '歌曲' + id,
  artist: '歌手', album: '专辑', cover: '', duration: 180, vip: false,
})
const target = song(7)
const playlist: Playlist = { id: 'test-list', name: '测试歌单', kind: 'public', count: 8, cover: '' }
const page = (tracks: Track[], nextOffset: number, hasMore: boolean): PlaylistPage => ({ tracks, total: 8, nextOffset, hasMore })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const flush = async () => { await Promise.resolve(); await nextTick(); await Promise.resolve(); await nextTick() }
let app: App, root: HTMLElement, library: ReturnType<typeof useLibraryStore>, player: ReturnType<typeof usePlayerStore>, catalog: ReturnType<typeof useCatalogStore>
function button(label: string) { return root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`) }
beforeEach(() => {
  const pinia = createPinia()
  library = useLibraryStore(pinia); player = usePlayerStore(pinia); catalog = useCatalogStore(pinia)
  library.profile = { uin: 'owner', nickname: 'Listener', avatar: '' }
  player.current = target
  root = document.createElement('div'); document.body.append(root)
  app = createApp(Listener, { demo: true }); app.use(pinia).mount(root)
})
afterEach(() => { app.unmount(); root.remove(); vi.restoreAllMocks() })

describe('locating the playing track beyond the loaded page', () => {
  it('waits for a pending manual page, finds the real MID and stops before requesting the rest', async () => {
    const second = deferred<PlaylistPage>(), third = deferred<PlaylistPage>()
    const request = vi.spyOn(api, 'playlist').mockResolvedValueOnce(page([song(1)], 1, true))
      .mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise)
    await library.openPlaylist(playlist); await flush()
    expect(request).toHaveBeenCalledTimes(1)
    const loading = library.loadMore(); await flush()
    button('查找当前歌曲')!.click(); await flush()
    expect(request).toHaveBeenCalledTimes(2)
    expect(button('正在查找当前歌曲')?.disabled).toBe(true)
    second.resolve(page([{ ...target, mid: 'same-title-different-mid' }], 2, true)); await loading; await flush()
    expect(request.mock.calls).toEqual([[playlist.id, 0], [playlist.id, 1], [playlist.id, 2]])
    third.resolve(page([target], 3, true)); await flush()
    expect(root.querySelector('.track-located .track-title')?.textContent).toContain(target.title)
    expect(button('定位当前歌曲')).not.toBeNull()
    expect(request).toHaveBeenCalledTimes(3)
    expect(player.playing).toBe(false)
  })

  it('shows a completed miss only after exhausting the real pages, then removes the action', async () => {
    const request = vi.spyOn(api, 'playlist').mockResolvedValueOnce(page([song(1)], 1, true))
      .mockResolvedValueOnce(page([song(2)], 2, false))
    await library.openPlaylist(playlist); await flush()
    expect(root.textContent).not.toContain('当前列表中未找到这首歌')
    button('查找当前歌曲')!.click(); await flush()
    expect(request).toHaveBeenCalledTimes(2)
    expect(root.querySelector('[role=status]')?.textContent).toContain('当前列表中未找到这首歌')
    expect(root.querySelector('.locate-track')).toBeNull()
  })

  it('hands pagination failure back to the existing retry control', async () => {
    const request = vi.spyOn(api, 'playlist').mockResolvedValueOnce(page([song(1)], 1, true))
      .mockRejectedValueOnce(new Error('读取下一页失败')).mockResolvedValueOnce(page([target], 2, false))
    await library.openPlaylist(playlist); await flush()
    button('查找当前歌曲')!.click(); await flush()
    expect(root.querySelector('.catalog-pager [role=alert]')?.textContent).toBe('读取下一页失败')
    expect(root.textContent).not.toContain('当前列表中未找到这首歌')
    expect(request).toHaveBeenCalledTimes(2)
    root.querySelector<HTMLButtonElement>('.catalog-pager button')!.click(); await flush()
    expect(request).toHaveBeenCalledTimes(3)
    button('定位当前歌曲')!.click(); await flush()
    expect(root.querySelector('.track-located')).not.toBeNull()
  })

  it.each(['song', 'filter', 'route', 'owner'] as const)('cancels further pages and highlighting after %s changes', async change => {
    const pending = deferred<PlaylistPage>()
    const request = vi.spyOn(api, 'playlist').mockResolvedValueOnce(page([song(1)], 1, true))
      .mockReturnValueOnce(pending.promise)
    await library.openPlaylist(playlist); await flush()
    button('查找当前歌曲')!.click(); await flush()
    if (change === 'song') player.current = song(8)
    if (change === 'filter') {
      const filter = root.querySelector<HTMLInputElement>('[aria-label="在歌单中查找"]')!
      filter.value = '不同的关键词'; filter.dispatchEvent(new Event('input', { bubbles: true }))
    }
    if (change === 'route') library.showLibrary()
    if (change === 'owner') library.profile = { uin: 'new-owner', nickname: '新账户', avatar: '' }
    await flush()
    pending.resolve(page([song(2)], 2, true)); await flush()
    expect(request.mock.calls).toEqual([[playlist.id, 0], [playlist.id, 1]])
    expect(root.querySelector('.track-located')).toBeNull()
    expect(button('正在查找当前歌曲')).toBeNull()
  })

  it('uses the selected artist song order and focuses the matching row in the full songs tab', async () => {
    const artist = { mid: 'artist-id', name: '歌手', image: '' }
    vi.spyOn(api, 'artistDetail').mockResolvedValue({ artist, description: '', totalAlbums: 0, totalSongs: 8 })
    vi.spyOn(api, 'artistAlbums').mockResolvedValue({ items: [], nextOffset: 0, total: 0, hasMore: false })
    const request = vi.spyOn(api, 'artistSongs').mockResolvedValueOnce({ items: [song(1)], nextOffset: 1, total: 8, hasMore: true })
      .mockResolvedValueOnce({ items: [song(2)], nextOffset: 1, total: 8, hasMore: true })
      .mockResolvedValueOnce({ items: [target], nextOffset: 2, total: 8, hasMore: true })
    library.showCatalog('artist', artist.mid); await flush()
    expect(button('查找当前歌曲')).toBeNull()
    catalog.artistTab = 'songs'; catalog.artistSongOrder = 'newest'; await flush()
    expect(request.mock.calls).toEqual([[artist.mid, 0, 'popular'], [artist.mid, 0, 'newest']])
    button('查找当前歌曲')!.click(); await flush()
    expect(request.mock.calls[2]).toEqual([artist.mid, 1, 'newest'])
    expect(root.querySelector('.artist-detail .track-located')).not.toBeNull()
    expect(request).toHaveBeenCalledTimes(3)
  })
})
