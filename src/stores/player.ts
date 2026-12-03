import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { api, native, errorMessage } from '../lib/api'
import { parseInWorker } from '../lib/lyric-client'
import { defaultSettings } from '../lib/preferences'
import type { LyricLine } from '@applemusic-like-lyrics/core'
import type { AppSettings, LoadState, PlaybackSource, ShortcutSettings, Track } from '../types'
import { createPlaybackQueue } from './player/playback-queue'
import { createSleepTimer } from './player/sleep-timer'
import { createTrackTransitions, type LyricsRequest, type PreparedTrack } from './player/track-transitions'

export const usePlayerStore = defineStore('player', () => {
  const playing = ref(false)
  const buffering = ref(false)
  const time = ref(0)
  const duration = ref(0)
  const quality = ref('')
  const localSource = ref(false)
  const cachedSource = computed(() => localSource.value && quality.value.endsWith(' · 缓存'))
  let cacheTicket: string | undefined
  const sourceState = ref<LoadState>('idle')
  const playbackError = ref('')
  const lyricState = ref<LoadState>('idle')
  const lyricError = ref('')
  const lyricWarnings = ref<string[]>([])
  const lyricLines = shallowRef<LyricLine[]>([])
  const lyricMode = ref<'word' | 'line' | 'none'>('none')
  const seekRevision = ref(0)
  const noticeError = ref('')
  const statusText = ref('')
  let statusTimer: ReturnType<typeof setTimeout> | undefined
  const statusNotice = computed({
    get: () => statusText.value,
    set(message: string) {
      clearTimeout(statusTimer)
      statusText.value = message
      if (message) statusTimer = setTimeout(() => { statusText.value = '' }, 3000)
    },
  })
  onScopeDispose(() => clearTimeout(statusTimer))
  const notice = computed({
    get: () => noticeError.value || statusNotice.value,
    set(message: string) { noticeError.value = message; if (!message) statusNotice.value = '' },
  })
  const visualActive = ref(true)
  const settings = ref<AppSettings>(defaultSettings())
  const trackOffset = ref(0)
  const trackOffsetError = ref('')
  let audio = new Audio()
  audio.preload = 'metadata'
  let generation = 0
  let ownerRevision = 0
  let frame = 0
  let lastUiFrame = 0
  let recorded = false
  let seekTarget: { seconds: number; until: number } | null = null
  let anchorMediaMs: number | undefined
  let anchorPerfNow = 0
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let settingsSave = Promise.resolve()
  let qualityRevision = 0
  let savedQualityRevision = 0
  let settingsWriteFailed = false
  let resumePosition = 0
  let radioRequest: symbol | undefined

  function cancelRadio() { radioRequest = undefined }
  onScopeDispose(cancelRadio)

  const playbackQueue = createPlaybackQueue({
    time, duration, notice: statusNotice, noticeError, generation: () => generation,
    loadRestoredTrack(track, request) {
      void loadLyrics(track, request)
      void loadTrackOffset(track, request)
    },
  })
  const {
    current, queue, currentIndex, repeat, shuffle, nextMid, restored, persistPlayback,
    cycleRepeat, setShuffle, toggleShuffle, enqueue, enqueueMany, removeFromQueue, moveInQueue, clearQueue,
  } = playbackQueue
  const { sleepDeadline, sleepAfterTrack, sleepRemaining, setSleepTimer, checkSleepTimer, stopAtTrackEnd } =
    createSleepTimer(pause, statusNotice)
  const transitions = createTrackTransitions({
    queue: playbackQueue, settings, playing, buffering, duration, notice, sleepAfterTrack,
    get audio() { return audio },
    get generation() { return generation },
    bindAudio, activateBlend, playbackSource,
  })
  const {
    mixMode, mixState, mixError, preloadState, preloadError, upcoming, planNext, prepareNext,
    checkNaturalBlend, cancelPreparation, stopBlend, releaseMedia,
  } = transitions

  function pause() {
    cancelRadio()
    if (sourceState.value === 'loading') {
      generation++
      sourceState.value = 'idle'
      buffering.value = false
      lyricState.value = 'idle'
    }
    stopBlend()
    audio.pause()
    cancelPreparation()
  }

  const lyricTime = computed(() => Math.max(0, Math.round(time.value + settings.value.lyricOffset + trackOffset.value)))
  const progress = computed(() => duration.value > 0 ? time.value / (duration.value * 1000) * 100 : 0)

  function activeSeekTarget() {
    if (!seekTarget) return null
    if (performance.now() >= seekTarget.until || Math.abs(audio.currentTime - seekTarget.seconds) < 0.08) {
      seekTarget = null
      return null
    }
    return seekTarget.seconds * 1000
  }
  function mediaPositionMs(interpolate: boolean) {
    const mediaMs = audio.currentTime * 1000
    if (!playing.value || buffering.value || sourceState.value !== 'ready' || audio.paused || audio.seeking || audio.ended) {
      anchorMediaMs = undefined
      return mediaMs
    }
    const now = performance.now()
    if (mediaMs !== anchorMediaMs) {
      anchorMediaMs = mediaMs
      anchorPerfNow = now
    }
    if (!interpolate) return mediaMs
    // WebKit can report the same media timestamp across several animation frames.
    // Stop extrapolating after 120 ms if the next media sample never arrives.
    const elapsed = Math.max(0, now - anchorPerfNow) * audio.playbackRate
    const endMs = duration.value > 0 ? duration.value * 1000 : Infinity
    return Math.min(endMs, mediaMs + Math.max(-120, Math.min(120, elapsed)))
  }
  function syncTime() {
    const target = activeSeekTarget()
    if (target !== null) { time.value = Math.round(target); return }
    if (audio.getAttribute('src')) time.value = Math.round(mediaPositionMs(false))
  }
  // Lyrics read the media clock inside their own animation frame. Keeping that
  // clock out of Vue avoids rendering the whole player for every lyric frame.
  function readLyricTime() {
    const target = activeSeekTarget()
    const position = target ?? (audio.getAttribute('src') ? mediaPositionMs(true) : time.value)
    return Math.max(0, Math.round(position + settings.value.lyricOffset + trackOffset.value))
  }
  function tick(now: number) {
    checkNaturalBlend()
    if (now - lastUiFrame >= 100) {
      syncTime()
      lastUiFrame = now
    }
    if (playing.value && visualActive.value) frame = requestAnimationFrame(tick)
  }
  function updateFrame() {
    cancelAnimationFrame(frame)
    syncTime()
    lastUiFrame = performance.now()
    if (playing.value && visualActive.value) frame = requestAnimationFrame(tick)
  }
  function setVisualActive(value: boolean) { visualActive.value = value; updateFrame() }

  function restorePlayback(owner: string) {
    reset()
    return playbackQueue.restorePlayback(owner)
  }

  function flushSettings() {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = undefined
      saveSettings()
    }
    return settingsSave
  }

  async function playbackSource(track: Track) {
    const request = generation
    // Rust chooses the source from the saved preference, including during preload.
    while (savedQualityRevision !== qualityRevision) {
      if (settingsWriteFailed && !saveTimer) await saveSettings()
      else await flushSettings()
      if (request !== generation) throw new Error('播放请求已变化')
    }
    return api.source(track)
  }

  function flushPlayback() {
    return playbackQueue.flushPlayback(flushSettings, () => {
      if (audio.getAttribute('src')) syncTime()
    })
  }

  function bindAudio(element: HTMLAudioElement) {
    element.addEventListener('playing', () => {
      if (element === audio) onPlaying()
    })
    element.addEventListener('pause', () => {
      if (element !== audio) return
      playing.value = false
      const graph = transitions.mixer
      if (graph?.context.state === 'running') {
        void graph.context.suspend().catch(cause => {
          if (graph === transitions.mixer) mixError.value = errorMessage(cause)
        })
      }
      updateFrame()
      if (current.value) void persistPlayback()
    })
    element.addEventListener('seeked', () => {
      if (element !== audio) return
      anchorMediaMs = undefined
      seekTarget = null
      syncTime()
    })
    element.addEventListener('ratechange', () => {
      if (element === audio) anchorMediaMs = undefined
    })
    element.addEventListener('timeupdate', () => {
      if (element !== audio) return
      syncTime()
      void prepareNext()
      checkNaturalBlend()
      playbackQueue.persistProgressIfDue()
    })
    element.addEventListener('loadedmetadata', () => {
      if (element !== audio) return
      if (Number.isFinite(audio.duration)) duration.value = audio.duration
      if (resumePosition > 0) {
        audio.currentTime = Math.min(resumePosition, duration.value)
        resumePosition = 0
        syncTime()
      }
    })
    element.addEventListener('durationchange', () => {
      if (element === audio && Number.isFinite(audio.duration)) duration.value = audio.duration
    })
    element.addEventListener('waiting', () => {
      if (element !== audio) return
      anchorMediaMs = undefined
      buffering.value = true
    })
    element.addEventListener('canplay', () => {
      if (element === audio) buffering.value = false
    })
    element.addEventListener('error', () => {
      if (element !== audio) {
        transitions.preloadFailed(element)
        return
      }
      if (!audio.getAttribute('src')) return
      const messages: Record<number, string> = {
        1: '音频加载已中断，请重试。', 2: '音频下载失败，请检查网络后重试。',
        3: '系统无法解码这首歌的音频。', 4: '播放地址不可用或已过期，请重试。',
      }
      playbackError.value = audio.error ? messages[audio.error.code] : '歌曲播放失败，请重试。'
      sourceState.value = 'error'
      playing.value = false
      buffering.value = false
      updateFrame()
    })
    element.addEventListener('ended', () => {
      if (element !== audio) return
      if (stopAtTrackEnd()) return
      if (repeat.value === 'one') { seek(0); void toggle() }
      else void next(true)
    })
  }
  bindAudio(audio)
  watch([queue, current, nextMid, shuffle, repeat, () => settings.value.autoplayRadio], () => {
    cancelRadio()
    planNext()
  }, { flush: 'sync' })
  watch(sleepAfterTrack, cancelRadio, { flush: 'sync' })
  watch([() => settings.value.preloadNext, () => settings.value.audioQuality], planNext, { flush: 'sync' })

  async function initialize() {
    if (!native) return
    try { settings.value = await api.settings(); audio.volume = settings.value.volume }
    catch (cause) { notice.value = errorMessage(cause) }
  }

  async function loadTrackOffset(track: Track, request: number) {
    trackOffset.value = 0; trackOffsetError.value = ''
    if (!native) return
    try { const value = await api.lyricOffset(track.mid); if (request === generation) trackOffset.value = value }
    catch (cause) { if (request === generation) trackOffsetError.value = errorMessage(cause) }
  }
  async function updateTrackOffset(value: number) {
    if (!current.value) return
    const track = current.value, request = generation
    try { await api.saveLyricOffset(track.mid, value); if (request === generation) { trackOffset.value = value; trackOffsetError.value = '' } }
    catch (cause) { if (request === generation) trackOffsetError.value = errorMessage(cause) }
  }
  async function updateShortcuts(value: ShortcutSettings) {
    clearTimeout(saveTimer)
    saveTimer = undefined
    await saveSettings({ ...settings.value, shortcuts: value })
    settings.value = { ...settings.value, shortcuts: value }
  }
  async function loadLyrics(track: Track, request: number, cached?: LyricsRequest) {
    lyricState.value = 'loading'
    lyricError.value = ''
    try {
      let result
      if (cached) result = await cached
      else {
        const raw = await api.lyrics(track)
        if (request !== generation) return
        result = await parseInWorker(raw, track.duration)
      }
      if (request !== generation) return
      if ('error' in result) throw new Error(result.error)
      lyricLines.value = result.lines
      lyricMode.value = result.mode
      lyricWarnings.value = result.warnings
      lyricState.value = 'ready'
    } catch (cause) {
      if (request !== generation) return
      lyricError.value = errorMessage(cause)
      lyricState.value = 'error'
    }
  }

  function onPlaying() {
    anchorMediaMs = undefined
    playing.value = true
    buffering.value = false
    playbackError.value = ''
    updateFrame()
    if (cacheTicket) {
      const ticket = cacheTicket, owner = ownerRevision
      cacheTicket = undefined
      void api.cacheStarted(ticket).catch(cause => {
        if (owner === ownerRevision) noticeError.value = `自动音频缓存失败：${errorMessage(cause)}`
      })
    }
    if (current.value && !recorded) {
      recorded = true
      const ownerGeneration = ownerRevision
      api.record(current.value).catch(cause => { if (ownerRevision === ownerGeneration) notice.value = `播放记录保存失败：${errorMessage(cause)}` })
    }
  }

  function selectTrack(track: Track, items: Track[] | undefined, startAt: number, request: number, lyrics?: LyricsRequest) {
    anchorMediaMs = undefined
    seekTarget = null
    playing.value = false
    if (items) {
      queue.value = [...new Map(items.map(item => [item.mid, item])).values()]
    }
    if (!queue.value.some(item => item.mid === track.mid)) queue.value = [...queue.value, track]
    playbackQueue.consumeNext(track.mid, !!items)
    current.value = track
    time.value = Math.round(startAt * 1000)
    playbackQueue.markCheckpoint(time.value)
    resumePosition = startAt
    restored.value = false
    duration.value = track.duration
    cacheTicket = undefined
    quality.value = ''
    localSource.value = false
    playbackError.value = ''
    sourceState.value = 'loading'
    buffering.value = true
    recorded = false
    lyricLines.value = []
    lyricMode.value = 'none'
    lyricWarnings.value = []
    void persistPlayback()
    void loadLyrics(track, request, lyrics)
    void loadTrackOffset(track, request)
  }

  function ready(track: Track, source: PlaybackSource) {
    quality.value = source.quality
    localSource.value = source.local === true
    sourceState.value = 'ready'
    mediaPositionMs(false)
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: track.album,
        artwork: track.cover ? [{ src: track.cover, sizes: '500x500', type: 'image/jpeg' }] : [] })
    }
  }

  function activateBlend(track: Track, warm: PreparedTrack) {
    const media = warm.media
    audio = media
    mixMode.value = 'QQ 自动衔接'
    selectTrack(track, undefined, media.currentTime, ++generation, warm.lyrics)
    resumePosition = 0
    if (Number.isFinite(media.duration)) duration.value = media.duration
    cacheTicket = warm.source.cacheTicket
    ready(track, warm.source)
    onPlaying()
  }

  async function play(track: Track, items?: Track[], startAt = 0) {
    cancelRadio()
    const warm = transitions.takePrepared(track)
    const request = ++generation
    stopBlend()
    releaseMedia(audio)
    if (warm) { audio = warm.media; audio.muted = false }
    selectTrack(track, items, startAt, request, warm?.lyrics)
    try {
      const source = warm ? warm.source : await playbackSource(track)
      if (request !== generation) return
      cacheTicket = source.cacheTicket
      quality.value = source.quality
      localSource.value = source.local === true
      if (!warm && settings.value.smartMix) {
        mixState.value = 'loading'
        mixError.value = ''
        const graph = await transitions.getMixer(request)
        if (request !== generation) return
        // A MediaElementAudioSource cannot be rebound after graph destruction.
        audio = new Audio()
        bindAudio(audio)
        graph.prepare(audio, source.url)
        mixState.value = 'ready'
      } else if (!warm) {
        audio.src = source.url
      } else {
        if (Number.isFinite(audio.duration)) duration.value = audio.duration
        audio.currentTime = Math.min(startAt, duration.value)
        resumePosition = 0
      }
      audio.volume = settings.value.volume
      if (transitions.mixer?.has(audio)) await transitions.mixer.resume()
      await audio.play()
      if (request !== generation) return
      ready(track, source)
    } catch (cause) {
      if (request !== generation) return
      stopBlend(); releaseMedia(audio)
      if (settings.value.smartMix) { mixState.value = 'error'; mixError.value = errorMessage(cause) }
      playbackError.value = errorMessage(cause)
      sourceState.value = 'error'
      buffering.value = false
    }
  }

  async function toggle() {
    cancelRadio()
    if (!current.value) return
    if (playing.value) pause()
    else if (sourceState.value === 'error' || sourceState.value === 'idle') await play(current.value, undefined, time.value / 1000)
    else if (sourceState.value === 'ready') {
      try { if (transitions.mixer?.has(audio)) await transitions.mixer.resume(); await audio.play() } catch (cause) { playbackError.value = errorMessage(cause) }
    }
  }

  function seek(seconds: number) {
    if (!current.value || !Number.isFinite(seconds)) return
    anchorMediaMs = undefined
    cancelRadio()
    if (transitions.blendStarting) cancelPreparation()
    stopBlend()
    const target = Math.max(0, Math.min(seconds, duration.value))
    // WebKit applies currentTime asynchronously. Keep the UI and lyric clock on
    // the requested position until the media reports the seeked position.
    if (audio.getAttribute('src')) {
      seekTarget = { seconds: target, until: performance.now() + 1_200 }
      audio.currentTime = target
    } else {
      resumePosition = target
    }
    time.value = Math.round(target * 1000)
    seekRevision.value++
    playbackQueue.markCheckpoint(time.value)
    void persistPlayback()
  }

  async function continueRadio(start: typeof play) {
    if (radioRequest) return
    const request = radioRequest = Symbol()
    const version = generation
    const isCurrent = () => radioRequest === request && version === generation
    try {
      const radio = await api.recommendationRadio()
      if (!isCurrent()) return
      const seen = new Set(queue.value.map(track => track.mid))
      const additions = radio.filter(track => {
        if (seen.has(track.mid)) return false
        seen.add(track.mid)
        return true
      })
      if (!additions.length) throw new Error('本次推荐没有队列以外的新歌曲。')
      await start(additions[0], [...queue.value, ...additions])
    } catch (cause) {
      if (isCurrent()) noticeError.value = `自动续播失败：${errorMessage(cause)}`
    } finally {
      if (radioRequest === request) cancelRadio()
    }
  }

  async function next(automatic = false, start = play) {
    if (!automatic) cancelRadio()
    if (!queue.value.length) return
    let index = currentIndex.value + 1
    if (nextMid.value) index = queue.value.findIndex(track => track.mid === nextMid.value)
    else if (upcoming.value && !(automatic && transitions.radioAfterCurrent.value)) index = queue.value.findIndex(track => track.mid === upcoming.value!.mid)
    if (index >= queue.value.length) {
      if (automatic && repeat.value === 'off') {
        playing.value = false
        buffering.value = false
        updateFrame()
        if (settings.value.autoplayRadio) await continueRadio(start)
        return
      }
      index = 0
    }
    const track = queue.value[index]
    await start(track)
  }
  async function previous() {
    if (time.value > 3000) {
      if (audio.getAttribute('src')) seek(0)
      else { time.value = 0; playbackQueue.markCheckpoint(0); void persistPlayback() }
      return
    }
    if (queue.value.length) await play(queue.value[(currentIndex.value - 1 + queue.value.length) % queue.value.length])
  }

  function releaseDownload(mid: string) {
    if (current.value?.mid !== mid || !localSource.value || cachedSource.value) return
    generation++
    cancelPreparation()
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    localSource.value = false
    cacheTicket = undefined
    quality.value = ''
    playing.value = false
    buffering.value = false
    sourceState.value = 'idle'
    void persistPlayback()
  }

  function saveSettings(snapshot = settings.value) {
    const revision = qualityRevision
    const write = async () => {
      await api.saveSettings(snapshot)
      savedQualityRevision = revision
    }
    settingsWriteFailed = false
    const saving = settingsSave = settingsSave.then(write, write)
    void saving.catch(cause => {
      if (settingsSave === saving) settingsWriteFailed = true
      notice.value = `设置保存失败：${errorMessage(cause)}`
    })
    return settingsSave
  }
  let lastAudibleVolume = 0.7

  function toggleMute() {
    updateSettings({ volume: settings.value.volume > 0 ? 0 : lastAudibleVolume })
  }

  function adjustVolume(delta: number) {
    const volume = Math.max(0, Math.min(1, settings.value.volume + delta))
    if (volume !== settings.value.volume) updateSettings({ volume })
  }

  function updateSettings(values: Partial<AppSettings>) {
    if (native && values.audioQuality !== undefined && values.audioQuality !== settings.value.audioQuality) qualityRevision++
    if (values.volume === 0 && settings.value.volume > 0) lastAudibleVolume = settings.value.volume
    const smartChanged = values.smartMix !== undefined && values.smartMix !== settings.value.smartMix
    settings.value = { ...settings.value, ...values }
    if (smartChanged) {
      cancelPreparation(); stopBlend()
      const old = !settings.value.smartMix && transitions.detachMixer()
      if (old) {
        generation++; sourceState.value = 'idle'; playing.value = false; buffering.value = false
        void old.dispose().catch(cause => { mixError.value = errorMessage(cause) })
        audio = new Audio(); bindAudio(audio)
      }
      mixState.value = 'idle'; mixError.value = ''
      statusNotice.value = '自动衔接设置将在下一次播放时应用。'
    }
    audio.volume = settings.value.volume
    clearTimeout(saveTimer)
    if (native) saveTimer = setTimeout(() => {
      saveTimer = undefined
      void saveSettings()
    }, 250)
  }

  function reset() {
    ownerRevision++
    notice.value = ''
    seekTarget = null
    setSleepTimer(null)
    stopBlend()
    const old = transitions.detachMixer()
    if (old) {
      void old.dispose().catch(cause => { mixError.value = errorMessage(cause) })
      audio = new Audio()
      bindAudio(audio)
    }
    mixState.value = 'idle'; mixError.value = ''
    generation++
    cancelPreparation()
    trackOffset.value = 0; trackOffsetError.value = ''
    playbackQueue.clearOwner()
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    cancelAnimationFrame(frame)
    current.value = null
    queue.value = []
    lyricLines.value = []
    time.value = 0
    duration.value = 0
    playing.value = false
    buffering.value = false
    sourceState.value = 'idle'
    playbackError.value = ''
    lyricState.value = 'idle'
    lyricError.value = ''
    lyricWarnings.value = []
    cacheTicket = undefined
    quality.value = ''
    localSource.value = false
    lyricMode.value = 'none'
    nextMid.value = null
    repeat.value = 'off'
    shuffle.value = false
    restored.value = false
    resumePosition = 0
    playbackQueue.markCheckpoint(0)
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => { if (!playing.value) void toggle() })
    navigator.mediaSession.setActionHandler('pause', () => { if (playing.value) pause() })
    navigator.mediaSession.setActionHandler('previoustrack', () => { void previous() })
    navigator.mediaSession.setActionHandler('nexttrack', () => { void next() })
    navigator.mediaSession.setActionHandler('seekto', event => { if (event.seekTime !== undefined) seek(event.seekTime) })
  }

  return { current, queue, playing, buffering, time, duration, quality, sourceState, playbackError, lyricState,
    lyricError, lyricWarnings, lyricLines, lyricMode, lyricTime, seekRevision, notice, noticeError, statusNotice, repeat, shuffle, settings, progress,
    trackOffset, trackOffsetError, updateTrackOffset, updateShortcuts, preloadState, preloadError, upcoming,
    visualActive, currentIndex, nextMid, restored, sleepDeadline, sleepAfterTrack, sleepRemaining, setSleepTimer, checkSleepTimer, pause,
    mixState, mixError, mixMode, initialize, play, toggle, seek, next, previous, cycleRepeat, toggleMute, adjustVolume,
    setShuffle, toggleShuffle, enqueue, enqueueMany, consumeNext: playbackQueue.consumeNext, removeFromQueue, moveInQueue, clearQueue, localSource, cachedSource, releaseDownload, restorePlayback, flushPlayback, updateSettings, reset,
    setVisualActive, readLyricTime, reloadLyrics: () => { if (current.value) void loadLyrics(current.value, generation) } }
})
