// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App as VueApp } from 'vue'
import { createPinia } from 'pinia'
import App from '../src/App.vue'
import { api } from '../src/lib/api'
import { useLibraryStore } from '../src/stores/library'
import { usePlayerStore } from '../src/stores/player'
import { useTrackSelectionStore } from '../src/stores/track-selection'
import type { Playlist, PlaylistPage, Track } from '../src/types'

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

describe('playlist queue completion', () => {
  const tracks = Array.from({ length: 250 }, (_, index) => ({
    ...songs[0]!, id: index + 1, mid: 'mid-' + (index + 1), title: '歌曲 ' + (index + 1),
  }))
  const page = (tracks: Track[], nextOffset: number, hasMore = true): PlaylistPage =>
    ({ tracks, nextOffset, hasMore, total: 250 })
  function pendingPage() {
    let resolve!: (result: PlaylistPage) => void, reject!: (cause: Error) => void
    const promise = new Promise<PlaylistPage>((done, fail) => { resolve = done; reject = fail })
    return { promise, resolve, reject }
  }
  const mids = () => player.queue.map(track => track.mid)
  beforeEach(() => {
    vi.spyOn(api, 'source').mockResolvedValue({ url: 'data:audio/mpeg;base64,', quality: 'MP3' })
    vi.spyOn(api, 'lyrics').mockImplementation(() => new Promise(() => {}))
    vi.spyOn(api, 'lyricOffset').mockResolvedValue(0)
    vi.spyOn(api, 'record').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('loadedmetadata'))
      this.dispatchEvent(new Event('playing'))
    })
    player.settings.preloadNext = false
  })
  it.each(['row', 'context menu'])('plays immediately from the %s, streams 100+100+50 songs, and continues away from the list', async entry => {
    const second = pendingPage(), third = pendingPage()
    const request = vi.mocked(api.playlist).mockResolvedValueOnce(page(tracks.slice(0, 100), 100))
      .mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise)
    button('[title="喜欢的歌曲"]').click(); await flush()
    const row = root.querySelector<HTMLElement>('[data-list-index="36"]')!
    if (entry === 'context menu') {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
      await flush()
      const play = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === '播放')
      play!.click()
    } else row.querySelector<HTMLButtonElement>('.track-number')!.click()
    expect(api.source).toHaveBeenCalledWith(tracks[36])
    expect(player.current?.mid).toBe(tracks[36]!.mid)
    expect(player.queue).toHaveLength(100)
    expect(request).toHaveBeenLastCalledWith(liked.id, 100)
    await flush()
    expect(player.playing).toBe(true)
    expect(library.loadingMore).toBe(false)
    library.showLibrary()
    second.resolve(page(tracks.slice(100, 200), 200)); await flush()
    expect(player.queue).toHaveLength(200)
    expect(request).toHaveBeenLastCalledWith(liked.id, 200)
    third.resolve(page(tracks.slice(200), 250, false)); await flush()
    expect(mids()).toEqual(tracks.map(track => track.mid))
    expect(library.tracks).toHaveLength(100)
    expect(request).toHaveBeenCalledTimes(3)
    expect(player.current?.mid).toBe(tracks[36]!.mid)
    expect(player.playing).toBe(true)
  })
  it.each(['new queue', 'clear', 'sign out'])('stops paging without polluting the active queue on %s', async action => {
    const second = pendingPage()
    const request = vi.mocked(api.playlist).mockResolvedValueOnce(page(songs, 2)).mockReturnValueOnce(second.promise)
    await library.openPlaylist(created); await flush()
    button('.track-number').click()
    if (action === 'new queue') await player.play(tracks[0]!, [tracks[0]!])
    else if (action === 'clear') player.clearQueue()
    else library.profile = null
    const active = action === 'sign out' ? [] : mids()
    second.resolve(page([tracks[2]!], 3)); await flush()
    expect(mids()).toEqual(active)
    expect(request.mock.calls).toEqual([[created.id, 0], [created.id, 2]])
  })
  it('invalidates a resolved page before batched account changes return to the same owner', async () => {
    const second = pendingPage()
    const request = vi.mocked(api.playlist).mockResolvedValueOnce(page(songs, 2)).mockReturnValueOnce(second.promise)
    vi.spyOn(api, 'playback').mockResolvedValue(null)
    vi.spyOn(api, 'searchHistory').mockResolvedValue([])
    vi.spyOn(api, 'downloads').mockResolvedValue([])
    vi.spyOn(api, 'savedCatalog').mockResolvedValue({ artists: [], albums: [] })
    await library.openPlaylist(created); await flush()
    button('.track-number').click(); await flush()
    const account = library.profile!
    second.resolve(page([tracks[0]!], 3))
    library.profile = { ...account, uin: 'account-b' }
    library.profile = account
    await flush()
    expect(request.mock.calls).toEqual([[created.id, 0], [created.id, 2]])
    expect(player.queue).toEqual([])
    expect(api.playback).toHaveBeenCalledExactlyOnceWith(account.uin)
  })
  it.each([false, true])('reports a failed page only for its active queue (stale=%s)', async stale => {
    const third = pendingPage()
    vi.mocked(api.playlist).mockResolvedValueOnce(page(songs, 2))
      .mockResolvedValueOnce(page([tracks[1]!], 3)).mockReturnValueOnce(third.promise)
    await library.openPlaylist(created); await flush()
    button('.track-number').click(); await flush()
    expect(mids()).toEqual(['one', 'two', tracks[1]!.mid])
    if (stale) player.clearQueue()
    third.reject(new Error('QQ 返回 503')); await flush()
    if (stale) expect(root.textContent).not.toContain('QQ 返回 503')
    else {
      expect(root.querySelector('.notice-toast[role="alert"]')?.textContent).toContain('歌单剩余歌曲加载失败：QQ 返回 503')
      expect(mids()).toEqual(['one', 'two', tracks[1]!.mid])
    }
  })
  it.each(['default', 'duration'])('applies the snapshotted filter and %s order across overlapping pages', async sort => {
    const second = pendingPage(), third = pendingPage()
    const [a,b,c,d] = tracks.slice(0,4).map((track, i) => ({ ...track, title: i === 1 ? '排除' : '匹配', duration: [20,10,40,30][i]! })) as [Track,Track,Track,Track]
    vi.mocked(api.playlist).mockResolvedValueOnce(page([a,b], 2)).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise)
    await library.openPlaylist(created); await flush()
    const filter = root.querySelector<HTMLInputElement>('.track-filter input')!
    filter.value = '匹配'; filter.dispatchEvent(new Event('input', { bubbles: true }))
    const order = root.querySelector<HTMLSelectElement>('[aria-label="歌曲排序"]')!
    order.value = sort; order.dispatchEvent(new Event('change', { bubbles: true })); await flush()
    if (sort === 'duration') { button('[aria-label="切换降序"]').click(); await flush() }
    button('.track-number').click()
    library.showLibrary(); await flush()
    second.resolve(page([a,b,c], 5)); await flush()
    expect(mids()).toEqual(sort === 'default' ? [a.mid,c.mid] : [a.mid])
    player.enqueue(songs[1]!, true)
    third.resolve(page([c,d], 7, false)); await flush()
    expect(mids()).toEqual(sort === 'default' ? [a.mid,'two',c.mid,d.mid] : [c.mid,d.mid,a.mid,'two'])
    expect(player.current?.mid).toBe(a.mid)
    expect(player.nextMid).toBe('two')
  })
  it.each(['empty', 'unchanged offset'])('stops visibly on an incomplete page with %s', async broken => {
    const request = vi.mocked(api.playlist).mockResolvedValueOnce(page(songs, 2))
      .mockResolvedValueOnce(broken === 'empty' ? page([], 3) : page([tracks[0]!], 2))
    await library.openPlaylist(created); await flush()
    button('.track-number').click(); await flush()
    expect(request).toHaveBeenCalledTimes(2)
    expect(root.querySelector('.notice-toast')?.textContent).toContain('歌单分页未返回有效的下一页')
  })
  it('rebuilds a paused short queue from its playlist row at the saved playback position', async () => {
    const second = pendingPage()
    vi.mocked(api.playlist).mockResolvedValueOnce(page(songs, 2)).mockReturnValueOnce(second.promise)
    await library.openPlaylist(created); await flush()
    player.current = songs[0]!
    player.queue = [songs[0]!]
    player.time = 32_000
    await flush()
    button('.track-number').click()
    expect(player.time).toBe(32_000)
    expect(mids()).toEqual(['one', 'two'])
    second.resolve(page([tracks[0]!], 3, false)); await flush()
    expect(mids()).toEqual(['one', 'two', tracks[0]!.mid])
    const pause = vi.spyOn(player, 'toggle')
    button('.track-number').click()
    expect(pause).toHaveBeenCalledOnce()
    expect(api.playlist).toHaveBeenCalledTimes(2)
  })
})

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
