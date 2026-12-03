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
})
