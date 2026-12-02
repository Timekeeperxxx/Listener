import { computed, ref, watch, type Ref } from 'vue'
import { errorMessage } from './api'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Track } from '../types'
import type { usePlayerStore } from '../stores/player'

export interface CompanionState {
  current: Track | null
  playing: boolean
  buffering: boolean
  time: number
  duration: number
  lyricTime: number
  syncedAt: number
  theme: 'light' | 'dark'
  quality: string
  loading: boolean
  words: { word: string; startTime: number; endTime: number }[]
  translation: string
  nextLine: string
}

export function companionLyricTime(state: CompanionState, now: number) {
  const advances = state.current && state.playing && !state.loading && !state.buffering
  return state.lyricTime + (advances ? Math.max(0, now - state.syncedAt) : 0)
}

// QQ lyric lines are in playback order. Search their start times on media-clock
// updates so the menu bar only needs a publication when the line actually changes.
function lyricIndex(lines: { startTime: number }[], time: number) {
  let low = 0, high = lines.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (lines[mid].startTime <= time) low = mid + 1
    else high = mid
  }
  return low - 1
}

export function bindCompanions(player: ReturnType<typeof usePlayerStore>, theme: Readonly<Ref<CompanionState['theme']>>) {
  const active = ref(false)
  const menubarLine = computed(() => {
    if (!player.settings.menubarLyrics || !player.current || !player.playing) return
    const line = player.lyricLines[lyricIndex(player.lyricLines, player.lyricTime)]
    if (line && player.lyricTime < line.endTime) return line
  })
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const menubarGraphemes = computed(() => {
    if (!menubarLine.value) return null
    const text = menubarLine.value.words.map(word => word.word).join('').trim().replace(/\s+/gu, ' ')
    return Array.from(segmenter.segment(text), part => part.segment)
  })
  let topologyRevision = 0
  let disposed = false
  const cleanups: (() => void)[] = []
  function report(cause: unknown) {
    if (!disposed) player.noticeError = `桌面窗口同步失败：${errorMessage(cause)}`
  }
  function publish() {
    const lyricTime = player.readLyricTime()
    const syncedAt = performance.timeOrigin + performance.now()
    const index = active.value ? lyricIndex(player.lyricLines, lyricTime) : -1
    const line = player.lyricLines[index]
    const next = active.value ? player.lyricLines[index + 1] : undefined
    const payload: CompanionState = {
      current: player.current, playing: player.playing, buffering: player.buffering, time: player.time,
      duration: player.duration, lyricTime, syncedAt, theme: theme.value, quality: player.quality,
      loading: player.sourceState === 'loading',
      words: line ? line.words.map(({ word, startTime, endTime }) => ({ word, startTime, endTime })) : [],
      translation: line?.translatedLyric ?? '', nextLine: next?.words.map(word => word.word).join('') ?? '',
    }
    return invoke<boolean>('publish_companions', { payload, menubarLine: menubarGraphemes.value })
  }
  function send() { void publish().catch(report) }

  // The tray shares this command and needs transport changes even with both companion windows closed.
  cleanups.push(watch([() => player.current, () => player.playing, () => player.sourceState,
    () => player.settings.menubarLyrics, menubarLine,
    () => active.value && [theme.value, player.lyricLines, player.seekRevision, player.quality, player.buffering, player.trackOffset, player.settings.lyricOffset],
  ], send))
  cleanups.push(watch(() => active.value && player.playing && !player.buffering, (ticking, _, onCleanup) => {
    if (!ticking) return
    const timer = setInterval(send, 200)
    onCleanup(() => clearInterval(timer))
  }))

  async function start() {
    const stopActivity = await listen<boolean>('companion-active', ({ payload }) => {
      topologyRevision++
      active.value = payload
    }, { target: 'main' })
    if (disposed) { stopActivity(); return }
    cleanups.push(stopActivity)
    const stopActions = await listen<string>('companion-action', ({ payload }) => {
      if (payload === 'toggle') void player.toggle()
      else if (payload === 'next') void player.next()
      else if (payload === 'previous') void player.previous()
      else if (payload === 'ready') send()
    }, { target: 'main' })
    if (disposed) { stopActions(); return }
    cleanups.push(stopActions)

    // A main-webview reload may find a companion already open. A newer lifecycle event wins.
    const revision = topologyRevision
    const existing = await publish()
    if (!disposed && revision === topologyRevision) active.value = existing
  }
  void start().catch(report)
  return () => { disposed = true; cleanups.forEach(stop => stop()) }
}
