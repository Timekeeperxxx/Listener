// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, reactive, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { bindCompanions, type CompanionState } from '../src/lib/companion'
import CompanionView from '../src/components/CompanionView.vue'
import type { usePlayerStore } from '../src/stores/player'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => false }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
const handlers = new Map<string, (event: { payload: unknown }) => void>()
const notify = (event: string, payload: unknown) => handlers.get(event)!({ payload })
const theme = ref<'light' | 'dark'>('light')
let stop: (() => void) | undefined
async function settle() { await Promise.resolve(); await Promise.resolve(); await nextTick() }
function mountMain() {
  const player = reactive({
    time: 0, playing: false, current: null as { mid: string } | null, sourceState: 'idle',
    buffering: false, readLyricTime() { return this.time }, get lyricTime() { return this.time + this.settings.lyricOffset },
    lyricLines: [] as { startTime: number; endTime: number; words: { word: string }[] }[],
    seekRevision: 0, settings: { lyricOffset: 0, menubarLyrics: false },
  })
  stop = bindCompanions(player as unknown as ReturnType<typeof usePlayerStore>, theme)
  return player
}
function publications() { return vi.mocked(invoke).mock.calls.filter(([name]) => name === 'publish_companions') }
beforeEach(() => {
  vi.resetAllMocks()
  handlers.clear()
  vi.useFakeTimers()
  theme.value = 'light'
  vi.mocked(listen).mockImplementation(async (name, handler) => {
    handlers.set(name, handler as (event: { payload: unknown }) => void)
    return () => { handlers.delete(name) }
  })
  vi.mocked(invoke).mockResolvedValue(false)
})
afterEach(() => {
  stop?.(); stop = undefined
  vi.useRealTimers(); vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

describe('companion publication', () => {
  it('updates the tray on transport changes and sends no periodic IPC with both windows closed', async () => {
    const player = mountMain()
    await settle()
    expect(publications()).toHaveLength(1)
    player.current = { mid: 'song' }
    await nextTick()
    player.sourceState = 'ready'
    await nextTick()
    player.playing = true
    await nextTick()
    expect(publications()).toHaveLength(4)
    for (let i = 0; i < 20; i++) {
      player.time += 200
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(publications()).toHaveLength(4)
    notify('companion-active', true)
    await nextTick()
    const opened = publications().length
    await vi.advanceTimersByTimeAsync(1000)
    expect(publications()).toHaveLength(opened + 5)
    theme.value = 'dark'
    await nextTick()
    expect(publications().at(-1)?.[1]).toMatchObject({ payload: { theme: 'dark' } })
    notify('companion-active', false)
    await nextTick()
    const closed = publications().length
    await vi.advanceTimersByTimeAsync(1000)
    expect(publications()).toHaveLength(closed)
    player.playing = false
    await nextTick()
    expect(publications()).toHaveLength(closed + 1)
  })

  it('publishes menu lyrics at line boundaries and clears them on a gap, pause, track change or toggle', async () => {
    const player = mountMain()
    await settle()
    const latest = () => publications().at(-1)?.[1]
    const first = { startTime: 0, endTime: 2400, words: [{ word: 'e\u0301' }, { word: '👩🏽‍🎤' }] }
    const second = { startTime: 3000, endTime: 5000, words: [{ word: '第二句' }] }
    player.lyricLines = [first, second]
    player.current = { mid: 'song' }
    player.playing = true
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: null })
    player.settings.menubarLyrics = true
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: ['e\u0301', '👩🏽‍🎤'] })
    const opened = publications().length
    for (let i = 0; i < 10; i++) {
      player.time += 200
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(publications()).toHaveLength(opened)
    player.time = 2400
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: null })
    player.time = 3000
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: ['第', '二', '句'] })
    player.playing = false
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: null })
    player.playing = true
    player.settings.lyricOffset = -3000
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: ['e\u0301', '👩🏽‍🎤'] })
    player.settings.menubarLyrics = false
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: null })
    player.settings.menubarLyrics = true
    player.current = { mid: 'next' }
    player.lyricLines = []
    await nextTick()
    expect(latest()).toMatchObject({ menubarLine: null, payload: { current: { mid: 'next' } } })
  })

  it('discovers an already-open companion when the main window reloads', async () => {
    vi.mocked(invoke).mockResolvedValue(true)
    const player = mountMain()
    player.playing = true
    await settle()
    await settle()
    const opened = publications().length
    await vi.advanceTimersByTimeAsync(200)
    expect(publications()).toHaveLength(opened + 1)
    stop!()
    await vi.advanceTimersByTimeAsync(500)
    expect(publications()).toHaveLength(opened + 1)
    expect(handlers.size).toBe(0)
  })

  it('ignores an initial window query that predates the last window closing', async () => {
    let resolve!: (active: boolean) => void
    vi.mocked(invoke).mockImplementationOnce(() => new Promise(r => { resolve = r }))
    const player = mountMain()
    await settle()
    notify('companion-active', false)
    resolve(true)
    player.playing = true
    await settle()
    const closed = publications().length
    await vi.advanceTimersByTimeAsync(800)
    expect(publications()).toHaveLength(closed)
  })
})

describe('desktop lyric clock', () => {
  it('updates word progress between IPC packets, re-anchors on seek and stops on pause and track changes', async () => {
    history.replaceState(null, '', '/?view=desktop-lyrics')
    let frame = 0
    const callbacks = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { callbacks.set(++frame, cb); return frame })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id))
    const root = document.createElement('div')
    const app = createApp(CompanionView)
    app.mount(root)
    stop = () => app.unmount()
    await settle()
    const state: CompanionState = {
      current: { id: 1, mid: 'song', mediaMid: 'song', title: 'Song', artist: '', album: '', cover: '', duration: 60, vip: false },
      playing: true, buffering: false, loading: false, time: 1000, duration: 60, quality: '', theme: 'dark',
      lyricTime: 1000, syncedAt: performance.timeOrigin + performance.now(),
      words: [{ word: '词', startTime: 1000, endTime: 2000 }], translation: '', nextLine: '',
    }
    const percent = () => parseFloat(root.querySelector<HTMLSpanElement>('.desktop-lyric-line span')!.style.getPropertyValue('--word-progress'))
    notify('companion-state', state)
    await nextTick()
    expect(root.querySelector('.companion-shell')?.getAttribute('data-theme')).toBe('dark')
    for (let i = 1; i <= 6; i++) {
      const entries = [...callbacks.values()]
      expect(entries).toHaveLength(1)
      callbacks.clear()
      entries[0](state.syncedAt - performance.timeOrigin + i * 1000 / 60)
      await nextTick()
      expect(percent()).toBeCloseTo(i * 100 / 60, 2)
    }
    notify('companion-state', { ...state, lyricTime: 1600, syncedAt: performance.timeOrigin + performance.now(), playing: false })
    await nextTick()
    expect(percent()).toBeCloseTo(60)
    expect(callbacks.size).toBe(0)
    notify('companion-state', { ...state, syncedAt: state.syncedAt - 1 })
    expect(callbacks.size).toBe(0)
    notify('companion-state', { ...state, syncedAt: performance.timeOrigin + performance.now() })
    expect(callbacks.size).toBe(1)
    notify('companion-state', { ...state, syncedAt: performance.timeOrigin + performance.now(), current: { ...state.current, mid: 'second' }, words: [], loading: true })
    expect(callbacks.size).toBe(0)
  })
})
