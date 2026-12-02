// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import PlayerDock from '../src/components/PlayerDock.vue'
import { usePlayerStore } from '../src/stores/player'
import type { Track } from '../src/types'

const track: Track = { id: 1, mid: 'song', mediaMid: 'song', title: '合唱', artist: '甲 / 乙', album: '', cover: '', duration: 180, vip: false }
let app: App, player: ReturnType<typeof usePlayerStore>
let root: HTMLDivElement
const artist = vi.fn(), lyrics = vi.fn()

beforeEach(() => {
  const pinia = createPinia()
  player = usePlayerStore(pinia)
  player.current = track
  player.sourceState = 'ready'
  player.duration = track.duration
  player.time = 10_000
  root = document.createElement('div')
  document.body.append(root)
  artist.mockClear(); lyrics.mockClear()
  app = createApp(PlayerDock, { onArtist: artist, onLyrics: lyrics })
  app.use(pinia).mount(root)
})
afterEach(() => { app.unmount(); root.remove() })

describe('desktop player dock', () => {
  it('shows the actual source separately from the preference for the next track', async () => {
    const update = vi.spyOn(player, 'updateSettings')
    player.quality = '320 kbps · 本地'
    player.localSource = true
    await nextTick()
    const button = root.querySelector<HTMLButtonElement>('.dock-quality')!
    expect(button.textContent).toBe('本地下载')
    button.click()
    await nextTick()
    const panel = root.querySelector<HTMLElement>('[role="dialog"]')!
    expect(button.getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.textContent).toContain('MP3 · 320 kbps')
    expect(panel.textContent).toContain('本地下载')
    const select = panel.querySelector('select')!
    expect(Array.from(select.options, option => option.text)).toEqual(['自动 · MP3', '128 kbps', '320 kbps', '无损 FLAC', 'Hi-Res FLAC'])
    select.value = 'hires'
    select.dispatchEvent(new Event('change'))
    await nextTick()
    expect(update).toHaveBeenCalledExactlyOnceWith({ audioQuality: 'hires' })
    expect(player.settings.audioQuality).toBe('hires')
    expect(player.quality).toBe('320 kbps · 本地')
    expect(panel.textContent).toContain('下一首生效')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    select.dispatchEvent(escape)
    await nextTick()
    expect(escape.defaultPrevented).toBe(true)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button)
  })

  it('updates when a stream resolves and dismisses without intercepting outside controls', async () => {
    const button = root.querySelector<HTMLButtonElement>('.dock-quality')!
    button.click()
    await nextTick()
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('尚未取得音源')
    player.quality = '无损 FLAC'
    await nextTick()
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('在线流媒体')
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('无损 FLAC')
    const outside = root.querySelector<HTMLButtonElement>('.dock-title')!
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    outside.click()
    await nextTick()
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    expect(lyrics).toHaveBeenCalledOnce()
    button.click()
    await nextTick()
    outside.focus()
    await nextTick()
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(outside)
  })

  it('previews scrubbing locally and seeks only once on commit', async () => {
    const seek = vi.spyOn(player, 'seek')
    const range = root.querySelector<HTMLInputElement>('[aria-label="播放进度"]')!
    for (const value of ['32','66.5']) {
      range.value = value
      range.dispatchEvent(new Event('input'))
      await nextTick()
    }
    player.time = 11_000
    await nextTick()
    expect(seek).not.toHaveBeenCalled()
    expect(range.value).toBe('66.5')
    expect(root.querySelector('time')?.textContent).toBe('1:06')
    expect(range.getAttribute('aria-valuetext')).toBe('1:06')
    range.dispatchEvent(new Event('change'))
    expect(seek).toHaveBeenCalledExactlyOnceWith(66.5)
  })

  it('discards a preview when playback switches to a different song', async () => {
    const range = root.querySelector<HTMLInputElement>('[aria-label="播放进度"]')!
    range.value = '95'
    range.dispatchEvent(new Event('input'))
    player.current = { ...track, mid: 'new' }
    player.time = 0
    await nextTick()
    expect(root.querySelector('time')?.textContent).toBe('0:00')
  })

  it('restores the last audible volume and adjusts it within bounds on the wheel', async () => {
    player.updateSettings({ volume: 0.35 })
    root.querySelector<HTMLButtonElement>('[aria-label="静音"]')!.click()
    await nextTick()
    expect(player.settings.volume).toBe(0)
    root.querySelector<HTMLButtonElement>('[aria-label="恢复音量"]')!.click()
    expect(player.settings.volume).toBe(0.35)
    const volume = root.querySelector('.volume-control')!
    volume.dispatchEvent(new WheelEvent('wheel', { deltaY: -10 }))
    expect(player.settings.volume).toBeCloseTo(0.36)
    volume.dispatchEvent(new WheelEvent('wheel', { deltaY: -1000 }))
    expect(player.settings.volume).toBe(1)
    player.adjustVolume(-2)
    expect(player.settings.volume).toBe(0)
  })

  it('opens individual artist names and keeps lyrics on the cover and title', () => {
    root.querySelectorAll<HTMLButtonElement>('.dock-artists button')[1]!.click()
    expect(artist).toHaveBeenCalledExactlyOnceWith('乙', track)
    expect(lyrics).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('.dock-cover')!.click()
    root.querySelector<HTMLButtonElement>('.dock-title')!.click()
    expect(lyrics).toHaveBeenCalledTimes(2)
  })
})
