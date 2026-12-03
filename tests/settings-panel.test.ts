// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import SettingsPanel from '../src/components/SettingsPanel.vue'
import { api } from '../src/lib/api'
import { defaultSettings, type Appearance } from '../src/lib/preferences'
import { useLibraryStore } from '../src/stores/library'
import { usePlayerStore } from '../src/stores/player'
import { useSearchStore } from '../src/stores/search'
import type { Library, Profile, StorageUsage, Track } from '../src/types'

vi.mock('../src/lib/api', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lib/api')>(), desktop: true, native: true,
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }))

const sections = ['账户', '通用与外观', '播放与音质', '歌词', '快捷键', '存储与更新']
const owner: Profile = { uin: 'account-a', nickname: '小林', avatar: '', renewable: true }
const song: Track = { id: 1, mid: 'track-1', mediaMid: 'track-1', title: '晚风', artist: '歌手', album: '专辑', cover: '', duration: 120, vip: false }
const mb = 1024 * 1024
const usage: StorageUsage = { cacheBytes: 8 * mb, cacheCount: 2, audioBytes: 10 * mb, audioCount: 1, databaseBytes: mb, downloadBytes: 4 * mb, downloadCount: 2 }
const emptyPage = { tracks: [song], nextOffset: 1, total: 1, hasMore: false }
const catalog: Library = { playlists: [{ id: 'liked', name: '我喜欢', count: 1, cover: '', kind: 'liked' }], warnings: [] }
let cleanup: () => Promise<void>

beforeEach(() => {
  vi.spyOn(api, 'storageUsage').mockResolvedValue(usage)
  vi.spyOn(api, 'searchHistory').mockResolvedValue(['搜索一', '搜索二'])
  vi.spyOn(api, 'clearSearchHistory').mockResolvedValue(undefined)
  vi.spyOn(api, 'clearPlaybackCache').mockResolvedValue(undefined)
  vi.spyOn(api, 'desktopStatus').mockResolvedValue({ shortcutError: '' })
  vi.spyOn(api, 'saveSettings').mockResolvedValue(undefined)
  vi.spyOn(api, 'saveLyricOffset').mockResolvedValue(undefined)
  vi.spyOn(api, 'playlist').mockResolvedValue(emptyPage)
  vi.spyOn(api, 'library').mockResolvedValue(catalog)
  vi.spyOn(api, 'logout').mockResolvedValue(undefined)
})
afterEach(async () => { await cleanup(); vi.restoreAllMocks() })

const flush = async () => { await new Promise(resolve => setTimeout(resolve, 0)); await nextTick() }
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
async function mount(profile: Profile | null = owner, demo = false) {
  const pinia = createPinia()
  const library = useLibraryStore(pinia), player = usePlayerStore(pinia), search = useSearchStore(pinia)
  library.profile = profile
  player.current = song
  player.settings.cacheLimitMb = 16
  const appearance = ref<Appearance>('system'), downloads = vi.fn()
  const app = createApp(defineComponent({ setup: () => () => h(SettingsPanel, {
    appearance: appearance.value, 'onUpdate:appearance': value => { appearance.value = value }, demo, onDownloads: downloads,
  }) }))
  const root = document.createElement('div')
  document.body.append(root)
  app.use(pinia).mount(root)
  cleanup = async () => { app.unmount(); await player.flushPlayback(); disposePinia(pinia); root.remove() }
  await flush()
  function button(label: string, parent: ParentNode = root) {
    const found = [...parent.querySelectorAll<HTMLButtonElement>('button')]
      .find(el => el.getAttribute('aria-label') === label || el.textContent?.trim() === label)
    if (!found) throw Error(`找不到按钮 ${label}`)
    return found
  }
  async function tab(label: string) { button(label, root.querySelector('nav')!).click(); await flush() }
  function input(label: string) { return root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)! }
  async function enter(label: string, value: string, event: 'input' | 'change') {
    const control = input(label)
    control.value = value
    control.dispatchEvent(new Event(event, { bubbles: true }))
    await flush()
  }
  return { root, tab, button, input, enter, player, library, search, appearance, downloads }
}

describe('macOS settings panel', () => {
  it('navigates six sections and exposes the controls in their new groups', async () => {
    const { root, tab, button, player, appearance } = await mount()
    expect([...root.querySelectorAll('nav button')].map(el => el.textContent?.trim())).toEqual(sections)
    const contents = ['刷新资料库', '关闭窗口后继续播放', '定时停止', '实时预览', '应用内快捷键', '本机资料文件']
    for (const [i, label] of sections.entries()) {
      await tab(label)
      expect(root.querySelector('nav [aria-current="page"]')?.textContent).toContain(label)
      expect(root.querySelector('h2')?.textContent).toBe(label)
      expect(root.querySelector('.settings-content')?.textContent).toContain(contents[i])
    }
    await tab('通用与外观')
    button('深色').click(); await flush()
    expect(appearance.value).toBe('dark')
    button('关闭窗口后继续播放').click(); await flush()
    expect(player.settings.closeToTray).toBe(false)
    await tab('播放与音质')
    const sleep = root.querySelector<HTMLSelectElement>('select[aria-label="定时停止"]')!
    sleep.value = 'track'; sleep.dispatchEvent(new Event('change')); await flush()
    expect(player.sleepAfterTrack).toBe(true)
    button('取消定时').click(); await flush()
    expect(player.sleepAfterTrack).toBe(false)
  })

  it('renders the live lyric preview from slider values, translation, romanization and ambient preferences', async () => {
    const { root, tab, button, enter, player } = await mount()
    await tab('歌词')
    const preview = root.querySelector<HTMLElement>('.settings-preview')!
    expect(button('恢复默认排版').disabled).toBe(true)
    await enter('歌词字号', '130', 'input'); await enter('歌词行距', '2.1', 'input')
    expect(player.settings.lyrics).toMatchObject({ fontScale: 130, lineHeight: 2.1 })
    expect(preview.style.getPropertyValue('--preview-scale')).toBe('1.3')
    expect(preview.style.getPropertyValue('--preview-line')).toBe('2.1')
    expect(preview.textContent).toMatch(/130%.*2\.1/s)
    expect(preview.querySelector('.settings-preview-translation')?.textContent?.trim()).toBeTruthy()
    expect(preview.querySelector('.settings-preview-romanization')).toBeNull()
    button('显示译文').click(); button('显示音译').click(); button('歌词流动背景').click(); await flush()
    expect(preview.querySelector('.settings-preview-translation')).toBeNull()
    expect(preview.querySelector('.settings-preview-romanization')?.textContent?.trim()).toBeTruthy()
    expect(preview.dataset.animated).toBe('false')
    button('歌词流动背景').click(); await flush()
    expect(preview.dataset.animated).toBe('true')
    button('恢复默认排版').click(); await flush()
    expect(player.settings.lyrics).toMatchObject({ fontScale: 100, lineHeight: 1.5, showTranslation: false, showRomanization: true })
    expect(button('恢复默认排版').disabled).toBe(true)
  })

  it('steps the global and track timelines separately, clamps typed offsets, and surfaces a failed track save', async () => {
    const { tab, button, enter, root, player } = await mount()
    await tab('歌词')
    button('全局歌词偏移减少 100 毫秒').click()
    button('本首歌词偏移增加 100 毫秒').click(); await flush()
    expect(player.settings.lyricOffset).toBe(-100)
    expect(player.trackOffset).toBe(100)
    expect(api.saveLyricOffset).toHaveBeenCalledWith(song.mid, 100)
    await enter('全局歌词偏移毫秒', '7300', 'change')
    await enter('本首歌词偏移毫秒', '-7100', 'change')
    expect(player.settings.lyricOffset).toBe(5000); expect(player.trackOffset).toBe(-5000)
    await enter('全局歌词偏移毫秒', '', 'change')
    expect(player.settings.lyricOffset).toBe(5000)
    vi.mocked(api.saveLyricOffset).mockRejectedValueOnce(new Error('偏移写入失败'))
    button('本首歌词偏移增加 100 毫秒').click(); await flush()
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('偏移写入失败')
    expect(player.trackOffset).toBe(-5000)
    button('重置全局歌词偏移').click(); await flush()
    expect(player.settings.lyricOffset).toBe(0)
  })

  it('keeps shortcut edits in a draft until saved, restores discarded edits, and lists the in-app keys', async () => {
    const { root, tab, input, button, player } = await mount()
    await tab('快捷键')
    const apply = button('应用快捷键')
    expect(apply.disabled).toBe(true)
    const edit = async () => {
      input('播放 / 暂停全局快捷键').dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, altKey: true, bubbles: true }))
      await flush()
    }
    await edit()
    expect(player.settings.shortcuts.toggle).toBe(defaultSettings().shortcuts.toggle)
    expect(apply.disabled).toBe(false)
    expect(root.querySelector('nav .settings-dirty-dot')).not.toBeNull()
    expect(root.textContent).toContain('有未保存修改')
    button('放弃修改').click(); await flush()
    expect(apply.disabled).toBe(true)
    expect(root.querySelector('nav .settings-dirty-dot')).toBeNull()
    expect(input('播放 / 暂停全局快捷键').value).toContain('Space')
    await edit()
    vi.mocked(api.saveSettings).mockRejectedValueOnce(new Error('此快捷键已被占用'))
    apply.click(); await flush()
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('此快捷键已被占用')
    expect(player.settings.shortcuts.toggle).toBe(defaultSettings().shortcuts.toggle)
    apply.click(); await flush()
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ shortcuts: expect.objectContaining({ toggle: 'Control+Alt+KeyP' }) }))
    expect(player.settings.shortcuts.toggle).toBe('Control+Alt+KeyP')
    expect(apply.disabled).toBe(true)
    expect(root.textContent).toContain('快捷键已保存')
    const keys = [...root.querySelectorAll('kbd')].map(el => el.textContent?.trim()).join(' ')
    for (const key of ['Space', '←', '→', '↑', '↓', 'M', 'L', 'Q', '⌘', 'K', 'F', '[', ',', 'Esc']) expect(keys).toContain(key)
  })

  it('shows the cache quota, keeps cleanup failures visible, and clears search history only after success', async () => {
    const { root, tab, button, search } = await mount()
    await tab('存储与更新')
    expect(api.storageUsage).toHaveBeenCalledWith(owner.uin)
    expect(api.searchHistory).toHaveBeenCalled()
    const quota = root.querySelector<HTMLElement>('.settings-quota')!
    expect(quota.textContent).toMatch(/18(?:\.0)? MB/)
    expect(quota.textContent).toContain('16 MB')
    expect(quota.dataset.warning).toBe('true')
    expect(quota.querySelector('progress')!.position).toBe(1)
    expect(root.querySelectorAll('.settings-storage-card')).toHaveLength(4)
    const clearCache = [...root.querySelectorAll('.settings-row')].find(el => el.textContent?.includes('清理播放缓存'))!.querySelector('button')!
    vi.mocked(api.clearPlaybackCache).mockRejectedValueOnce(new Error('缓存目录没有写权限'))
    clearCache.click(); await flush()
    expect(api.clearPlaybackCache).toHaveBeenCalledWith(owner.uin)
    expect(root.textContent).toContain('缓存目录没有写权限')
    const clearHistory = button('清理搜索历史')
    expect(clearHistory.closest('.settings-row')?.textContent).toMatch(/2\s*条/)
    vi.mocked(api.clearSearchHistory).mockRejectedValueOnce(new Error('搜索历史清理失败'))
    clearHistory.click(); await flush()
    expect(search.history).toHaveLength(2)
    expect(root.textContent).toContain('搜索历史清理失败')
    clearHistory.click(); await flush()
    expect(search.history).toEqual([])
    expect(clearHistory.disabled).toBe(true)
    expect(root.textContent).not.toContain('搜索历史清理失败')
  })

  it('refreshes the active library with visible progress, success, and original failure text', async () => {
    const { root, button, library } = await mount()
    expect(root.textContent).toContain('支持自动续期')
    const pending = deferred<Library>()
    vi.mocked(api.library).mockReturnValueOnce(pending.promise)
    button('刷新资料库').click(); await nextTick()
    expect(api.library).toHaveBeenCalledOnce()
    expect(button('刷新资料库').disabled).toBe(true)
    pending.resolve(catalog); await flush()
    expect(root.textContent).toContain('资料库已刷新')
    expect(root.textContent).toMatch(/1\s*个歌单.*1\s*首喜欢/s)
    vi.mocked(api.library).mockRejectedValueOnce(new Error('QQ 请求超时，请稍后再试'))
    button('刷新资料库').click(); await flush()
    expect(library.libraryError).toBe('QQ 请求超时，请稍后再试')
    expect(root.textContent).toContain(library.libraryError)
    expect(root.textContent).not.toContain('资料库已刷新')
  })

  it.each([
    { tone: 'guest', profile: null, demo: false },
    { tone: 'offline', profile: { ...owner, offline: true }, demo: false },
    { tone: 'demo', profile: owner, demo: true },
  ])('restricts manual library refresh for a $tone account', async ({ tone, profile, demo }) => {
    const { root } = await mount(profile, demo)
    expect(root.querySelector('.settings-status')?.getAttribute('data-tone')).toBe(tone)
    const refresh = root.querySelector<HTMLButtonElement>('button[aria-label="刷新资料库"]')
    expect(refresh === null || refresh.disabled).toBe(true)
    refresh?.click()
    expect(api.library).not.toHaveBeenCalled()
  })

  it('clears already visible usage and history before the next account data arrives', async () => {
    const { root, tab, button, library, search } = await mount()
    await tab('存储与更新')
    expect(root.querySelector('.settings-quota')).not.toBeNull()
    expect(search.history).toHaveLength(2)
    const nextUsage = deferred<StorageUsage>(), nextHistory = deferred<string[]>()
    vi.mocked(api.storageUsage).mockReturnValueOnce(nextUsage.promise)
    vi.mocked(api.searchHistory).mockReturnValueOnce(nextHistory.promise)
    library.profile = { uin: 'account-b', nickname: '新账户', avatar: '' }; await flush()
    expect(root.querySelector('.settings-quota')).toBeNull()
    expect(search.history).toEqual([])
    expect(button('清理搜索历史').disabled).toBe(true)
    nextUsage.resolve({ ...usage, cacheBytes: mb, audioBytes: mb })
    nextHistory.reject(new Error('读取新账户的搜索记录失败')); await flush()
    expect(root.textContent).toContain('读取新账户的搜索记录失败')
    expect(root.querySelector('progress')!.position).toBeCloseTo(.125)
    expect(root.querySelector<HTMLElement>('.settings-quota')?.dataset.warning).toBe('false')
  })

  it('discards delayed storage, history and refresh replies when the account changes', async () => {
    const { root, tab, button, library, search } = await mount()
    const oldLibrary = deferred<Library>(), oldUsage = deferred<StorageUsage>(), oldHistory = deferred<string[]>()
    vi.mocked(api.library).mockReturnValueOnce(oldLibrary.promise)
    vi.mocked(api.storageUsage).mockReturnValueOnce(oldUsage.promise)
    vi.mocked(api.searchHistory).mockReturnValueOnce(oldHistory.promise)
    button('刷新资料库').click(); await tab('存储与更新')
    expect(api.storageUsage).toHaveBeenCalledWith(owner.uin)
    await library.logout(); await flush()
    expect(root.querySelector('.settings-quota')).toBeNull()
    expect(search.history).toEqual([])
    vi.mocked(api.storageUsage).mockResolvedValueOnce({ ...usage, cacheBytes: mb, audioBytes: mb })
    vi.mocked(api.searchHistory).mockResolvedValueOnce(['新账户'])
    library.profile = { uin: 'account-b', nickname: '新账户', avatar: '' }; await flush()
    expect(api.storageUsage).toHaveBeenLastCalledWith('account-b')
    oldLibrary.reject(new Error('旧账户的资料库错误')); oldUsage.reject(new Error('旧账户的缓存错误')); oldHistory.resolve(['旧账户的历史'])
    await flush()
    expect(search.history).toEqual(['新账户'])
    expect(root.textContent).not.toContain('旧账户')
    expect(root.querySelector('.settings-quota')?.textContent).toMatch(/2(?:\.0)? MB/)
    await tab('账户')
    expect(root.textContent).toContain('新账户')
    expect(root.textContent).toContain('需重新扫码续期')
    expect(root.textContent).not.toContain('旧账户')
    expect(root.textContent).not.toContain('资料库已刷新')
    expect(button('刷新资料库').disabled).toBe(false)
  })

  it('clears a completed refresh failure when reconnecting to a different offline account', async () => {
    const { root, button, library } = await mount()
    vi.mocked(api.library).mockRejectedValueOnce(new Error('账户 A 的歌单同步失败'))
    button('刷新资料库').click(); await flush()
    expect(library.libraryError).toBe('账户 A 的歌单同步失败')
    vi.spyOn(api, 'session').mockResolvedValue({ ...owner, uin: 'account-b', offline: true })
    await library.initialize(); await flush()
    expect(library.libraryError).toBe('')
    expect(root.textContent).not.toContain('账户 A 的歌单同步失败')
  })

  it('drops an in-flight manual refresh when session recovery returns a different offline account', async () => {
    const { root, button, library } = await mount()
    library.playlists = catalog.playlists
    library.likedTracks = [song]
    const pending = deferred<Library>()
    vi.mocked(api.library).mockReturnValueOnce(pending.promise)
    button('刷新资料库').click(); await nextTick()
    vi.spyOn(api, 'session').mockResolvedValue({ ...owner, uin: 'account-b', nickname: '离线账户 B', offline: true })
    await library.initialize()
    expect(library.playlists).toEqual([])
    expect(library.likedTracks).toEqual([])
    pending.resolve(catalog); await flush()
    expect(root.textContent).toContain('离线账户 B')
    expect(library.playlists).toEqual([])
    expect(api.playlist).not.toHaveBeenCalled()
    expect(root.textContent).not.toContain('资料库已刷新')
  })

  it.each([
    { warnings: [], likedError: '喜欢的歌曲读取超时' },
    { warnings: ['收藏歌单读取失败'], likedError: '' },
    { warnings: ['收藏歌单读取失败'], likedError: '喜欢的歌曲读取超时' },
  ])('waits for the liked list and reports every partial refresh failure ($warnings, $likedError)', async ({ warnings, likedError }) => {
    const { root, button } = await mount()
    const pendingLiked = deferred<typeof emptyPage>()
    vi.mocked(api.library).mockResolvedValueOnce({ ...catalog, warnings })
    vi.mocked(api.playlist).mockReturnValueOnce(pendingLiked.promise)
    const refresh = button('刷新资料库')
    refresh.click(); await flush()
    expect(api.playlist).toHaveBeenCalledWith('liked', 0)
    expect(refresh.disabled).toBe(true)
    expect(refresh.textContent).toContain('刷新中')
    expect(root.textContent).not.toContain('资料库已刷新')
    if (likedError) pendingLiked.reject(new Error(likedError))
    else pendingLiked.resolve(emptyPage)
    await flush()
    expect(refresh.disabled).toBe(false)
    expect(api.playlist).toHaveBeenCalledTimes(1)
    expect(root.textContent).not.toContain('资料库已刷新')
    const alert = root.querySelector('[role="alert"]')?.textContent
    for (const message of [...warnings, likedError].filter(Boolean)) expect(alert).toContain(message)
    refresh.click(); await flush()
    expect(root.querySelector('[role="alert"]')).toBeNull()
    expect(root.textContent).toContain('资料库已刷新')
  })
})
