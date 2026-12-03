// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App as VueApp } from 'vue'
import { createPinia } from 'pinia'
import App from '../src/App.vue'
import { api } from '../src/lib/api'
import { useLibraryStore } from '../src/stores/library'
import { usePlayerStore } from '../src/stores/player'
import { useTrackSelectionStore } from '../src/stores/track-selection'
import type { Playlist, Track } from '../src/types'

vi.mock('../src/components/HomeView.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({
    props: ['navigation', 'category'],
    setup: props => () => h('div', { 'data-home': `${props.navigation}:${props.category}` }),
  }) }
})

const playlist = (id: string, name: string, kind: Playlist['kind']): Playlist => ({ id, name, kind, cover: '', count: 2 })
const liked = playlist('liked-id', '我喜欢', 'liked')
const created = playlist('created-id', '自建歌单', 'created')
const collected = playlist('collected-id', '收藏歌单', 'collected')
const songs: Track[] = ['one', 'two'].map((mid, id) => ({ id, mid, mediaMid: mid, title: mid, artist: '歌手', album: '专辑', cover: '', duration: 120, vip: false }))
let app: VueApp, root: HTMLDivElement
let library: ReturnType<typeof useLibraryStore>, player: ReturnType<typeof usePlayerStore>
const flush = async () => { await Promise.resolve(); await nextTick(); await Promise.resolve(); await nextTick() }

beforeEach(async () => {
  const pinia = createPinia()
  library = useLibraryStore(pinia)
  player = usePlayerStore(pinia)
  library.profile = { uin: 'account-a', nickname: 'A', avatar: '' }
  library.playlists = [liked, created, collected, playlist('public-id', '公共歌单', 'public')]
  library.libraryState = 'ready'
  vi.spyOn(api, 'playlist').mockResolvedValue({ tracks: songs, total: 2, nextOffset: 2, hasMore: false })
  root = document.createElement('div')
  document.body.append(root)
  app = createApp(App, { demo: true })
  app.use(pinia).mount(root)
  await flush()
})
afterEach(() => { app.unmount(); root.remove(); vi.restoreAllMocks(); localStorage.clear() })

const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!

describe('desktop window navigation', () => {
  it('shows the new account’s search history in the top bar with settings mounted', async () => {
    vi.spyOn(api, 'searchHistory').mockResolvedValue(['新账户的搜索'])
    library.profile = { uin: 'account-b', nickname: 'B', avatar: '' }
    await flush()
    root.querySelector<HTMLInputElement>('.search-box input')!.focus()
    await flush()
    expect(root.querySelector('[role=listbox] [role=option]')?.textContent).toContain('新账户的搜索')
  })

  it('opens real account playlists in one click and returns to the actual previous section', async () => {
    expect([...root.querySelectorAll('.sidebar-playlist')].map(item => item.textContent?.trim())).toEqual(['自建歌单', '收藏歌单'])
    button('[title="最近播放"]').click(); await flush()
    expect(root.querySelector('[data-home]')?.getAttribute('data-home')).toBe('favorites:recent')
    button('[title="收藏歌单"]').click(); await flush()
    expect(api.playlist).toHaveBeenCalledExactlyOnceWith('collected-id', 0)
    expect(library.selected?.id).toBe('collected-id')
    expect(button('[title="收藏歌单"]').getAttribute('aria-current')).toBe('page')
    expect(button('.topbar-back').textContent).toContain('返回最近播放')
    button('.topbar-back').click(); await flush()
    expect(library.view).toBe('library')
    expect(root.querySelector('[data-home]')?.getAttribute('data-home')).toBe('favorites:recent')
    expect(button('[title="最近播放"]').getAttribute('aria-current')).toBe('page')
  })

  it('opens the liked playlist by its real ID and keeps search clearing and quick jump available', async () => {
    button('[title="喜欢的歌曲"]').click(); await flush()
    expect(api.playlist).toHaveBeenCalledExactlyOnceWith('liked-id', 0)
    expect(library.selected?.id).toBe('liked-id')
    expect(button('[title="喜欢的歌曲"]').getAttribute('aria-current')).toBe('page')
    const input = root.querySelector<HTMLInputElement>('.search-box input')!
    input.value = '歌手'
    input.dispatchEvent(new Event('input', { bubbles: true })); await flush()
    expect(root.querySelector('[aria-label="打开快速跳转"]')).not.toBeNull()
    button('[aria-label="清除搜索内容"]').click(); await flush()
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
  })

  it('restores the previous scroll position and observes the content that can grow', async () => {
    const observe = vi.spyOn(ResizeObserver.prototype, 'observe')
    const scroll = root.querySelector<HTMLElement>('.content-scroll')!
    scroll.scrollTop = 420
    button('[title="自建歌单"]').click(); await flush()
    expect(scroll.scrollTop).toBe(0)
    button('.topbar-back').click(); await flush()
    expect(scroll.scrollTop).toBe(420)
    expect(observe).toHaveBeenCalledWith(root.querySelector('.content-frame'))
  })

  it('keeps playback errors, notices and batch actions visible while the queue is open', async () => {
    button('[title="自建歌单"]').click(); await flush()
    const selection = useTrackSelectionStore()
    const list = Symbol('test-list')
    selection.select(list, songs, songs[0].mid, created)
    selection.select(list, songs, songs[1].mid, created, true)
    player.playbackError = '播放失败'
    player.noticeError = '请求失败'
    button('.dock-positioner [aria-label="播放队列"]').click(); await flush()
    const region = root.querySelector('.overlay-region')!
    expect(region.querySelector('.playback-error')?.textContent).toContain('播放失败')
    expect(region.querySelector('.notice-toast')?.textContent).toContain('请求失败')
    expect(region.querySelector('.track-batch')?.textContent).toContain('已选 2 首')
    expect(region.querySelector('#playback-queue')).not.toBeNull()
    expect(button('.dock-positioner [aria-label="播放队列"]').getAttribute('aria-expanded')).toBe('true')
  })

  it.each([[false, 'smooth'], [true, 'auto']] as const)('returns to the top with reduced motion=%s', async (reduced, behavior) => {
    const scroller = root.querySelector<HTMLElement>('.content-scroll')!
    const scrollTo = vi.spyOn(scroller, 'scrollTo')
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...mediaQuery, matches: reduced } as MediaQueryList)
    scroller.scrollTop = 480
    scroller.dispatchEvent(new Event('scroll')); await flush()
    expect(root.querySelector('[aria-label="回到顶部"]')).toBeNull()
    scroller.scrollTop = 481
    scroller.dispatchEvent(new Event('scroll')); await flush()
    button('.dock-positioner [aria-label="播放队列"]').click(); await flush()
    button('.floating-feedback [aria-label="回到顶部"]').click()
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior })
  })

  it('locates an offscreen virtual row and briefly highlights it without changing playback', async () => {
    vi.useFakeTimers()
    try {
      const tracks = Array.from({ length: 200 }, (_, id) => ({ ...songs[0], id, mid: 'song-' + id }))
      vi.mocked(api.playlist).mockResolvedValue({ tracks, total: 200, nextOffset: 200, hasMore: false })
      const scroller = root.querySelector<HTMLElement>('.content-scroll')!
      Object.defineProperty(scroller, 'clientHeight', { value: 310 })
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return new DOMRect(0, this.matches('.track-table > [aria-hidden]') ? -scroller.scrollTop : 0, 900, 0)
      })
      const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
      player.current = songs[1] // A track outside this playlist.
      button('[title="自建歌单"]').click(); await flush()
      expect(root.querySelector('[aria-label="定位当前歌曲"]')).toBeNull()
      player.current = tracks[180]; await flush()
      expect(root.querySelector('[data-list-index="180"]')).toBeNull()
      button('[aria-label="定位当前歌曲"]').click(); await flush()
      const row = root.querySelector('[data-list-index="180"]')
      expect(row?.classList.contains('track-located')).toBe(true)
      expect(reveal.mock.contexts).toContain(row)
      expect(reveal).toHaveBeenCalledWith({ block: 'center' })
      expect(player.current.mid).toBe('song-180')
      expect(player.playing).toBe(false)
      vi.advanceTimersByTime(1500); await flush()
      expect(row?.classList.contains('track-located')).toBe(false)
    } finally { vi.useRealTimers() }
  })
})

describe('playlist filtering across pages', () => {
  const page = (items: Track[], nextOffset: number, hasMore = true) => ({ tracks: items, total: 7, nextOffset, hasMore })
  const typeFilter = async (value: string) => {
    const input = root.querySelector<HTMLInputElement>('.track-filter input')!
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
  }
  it('filters current rows immediately, waits for typing to settle, and stops after clearing a pending filter', async () => {
    vi.useFakeTimers()
    try {
      let finish!: (value: ReturnType<typeof page>) => void
      const request = vi.mocked(api.playlist)
        .mockResolvedValueOnce(page(songs, 2))
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      await library.openPlaylist(created); await flush()
      await typeFilter('one')
      expect([...root.querySelectorAll('.track-title')].map(el => el.textContent?.trim())).toEqual(['one'])
      await vi.advanceTimersByTimeAsync(140)
      await typeFilter('two')
      await vi.advanceTimersByTimeAsync(179)
      expect(request).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(request).toHaveBeenLastCalledWith(created.id, 2)
      expect(root.querySelector('.filter-count')?.textContent).toContain('正在读取完整歌单 2 / 7')
      await typeFilter('')
      finish(page([{ ...songs[0], mid: 'three' }], 3))
      await flush()
      await vi.advanceTimersByTimeAsync(500)
      expect(request).toHaveBeenCalledTimes(2)
      expect(root.querySelectorAll('.track-title')).toHaveLength(3)
    } finally { vi.useRealTimers() }
  })
  it('pauses a failed full-playlist read and retries the failed offset explicitly', async () => {
    vi.useFakeTimers()
    try {
      const match = { ...songs[0], mid: 'late', title: 'late match' }
      const request = vi.mocked(api.playlist).mockResolvedValueOnce(page(songs, 2))
        .mockRejectedValueOnce(new Error('下一页请求失败'))
        .mockResolvedValueOnce(page([match], 3))
        .mockResolvedValueOnce(page([], 7, false))
      await library.openPlaylist(liked); await flush()
      await typeFilter('late')
      await vi.advanceTimersByTimeAsync(800); await flush()
      expect(root.querySelector('.catalog-pager [role="alert"]')?.textContent).toContain('下一页请求失败')
      expect(request).toHaveBeenCalledTimes(2)
      button('.catalog-pager button').click(); await flush()
      expect(request.mock.calls).toEqual([[liked.id, 0], [liked.id, 2], [liked.id, 2], [liked.id, 3]])
      expect(root.querySelector('.track-title')?.textContent).toContain('late match')
    } finally { vi.useRealTimers() }
  })
  it.each(['change playlist', 'sign out'])('discards a pending filter page on %s and starts no further reads', async action => {
    vi.useFakeTimers()
    try {
      let finish!: (value: ReturnType<typeof page>) => void
      const otherSong = { ...songs[0], mid: 'other-list', title: '新歌单中的曲目' }
      const request = vi.mocked(api.playlist).mockResolvedValueOnce(page(songs, 2))
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      await library.openPlaylist(created); await flush()
      await typeFilter('late')
      await vi.advanceTimersByTimeAsync(180)
      expect(request).toHaveBeenLastCalledWith(created.id, 2)
      if (action === 'change playlist') {
        request.mockResolvedValueOnce({ tracks: [otherSong], total: 1, nextOffset: 1, hasMore: false })
        await library.openPlaylist(collected)
      } else {
        vi.spyOn(api, 'logout').mockResolvedValue(undefined)
        await library.logout()
      }
      await flush()
      finish(page([{ ...songs[0], mid: 'late', title: 'late' }], 3))
      await flush()
      await vi.advanceTimersByTimeAsync(500)
      expect(request.mock.calls.filter(([id]) => id === created.id)).toEqual([[created.id, 0], [created.id, 2]])
      expect(library.tracks.map(song => song.mid)).toEqual(action === 'change playlist' ? [otherSong.mid] : [])
      expect(root.querySelector('.filter-count')?.textContent ?? '').not.toContain('正在读取完整歌单')
    } finally { vi.useRealTimers() }
  })
})
