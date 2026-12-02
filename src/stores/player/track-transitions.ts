import { computed, ref, shallowRef, type Ref } from 'vue'
import { api, errorMessage } from '../../lib/api'
import { parseInWorker } from '../../lib/lyric-client'
import type { ParsedLyrics } from '../../lib/lyrics'
import type { QqAutoMix, QqMixPlan } from '../../lib/qq-automix'
import type { AppSettings, LoadState, PlaybackSource, Track } from '../../types'
import type { PlaybackQueue } from './playback-queue'

export type LyricsRequest = Promise<ParsedLyrics | { error: string }>

export interface PreparedTrack {
  mid: string
  media: HTMLAudioElement
  source: PlaybackSource
  request: number
  lyrics?: LyricsRequest
  plan: QqMixPlan | null
}

interface TransitionOptions {
  queue: Pick<PlaybackQueue, 'queue' | 'current' | 'currentIndex' | 'repeat' | 'shuffle' | 'nextMid'>
  settings: Ref<AppSettings>
  playing: Ref<boolean>
  buffering: Ref<boolean>
  duration: Ref<number>
  sleepAfterTrack: Ref<boolean>
  notice: Ref<string>
  readonly audio: HTMLAudioElement
  readonly generation: number
  playbackSource: (track: Track) => Promise<PlaybackSource>
  bindAudio: (media: HTMLAudioElement) => void
  activateBlend: (track: Track, warm: PreparedTrack) => void
}

export function createTrackTransitions(player: TransitionOptions) {
  const { queue, current, currentIndex, repeat, shuffle, nextMid } = player.queue
  const { settings, playing, buffering, duration, sleepAfterTrack, notice } = player

  const preloadState = ref<LoadState>('idle')
  const preloadError = ref('')
  const upcoming = shallowRef<Track | null>(null)
  const radioAfterCurrent = computed(() => settings.value.autoplayRadio && repeat.value === 'off'
    && !nextMid.value && currentIndex.value >= 0 && currentIndex.value === queue.value.length - 1)
  const mixState = ref<LoadState>('idle')
  const mixError = ref('')
  const mixMode = ref('')
  let mixer: QqAutoMix | null = null
  let startingBlend: HTMLAudioElement | null = null
  let prepareTask: Promise<void> | undefined
  let prepared: PreparedTrack | null = null
  let preparingFor = ''
  let preparation = 0

  async function getMixer(request: number) {
    if (!mixer) {
      const { QqAutoMix } = await import('../../lib/qq-automix')
      if (request !== player.generation) throw new Error('播放请求已变化')
      mixer ??= new QqAutoMix()
    }
    return mixer
  }
  function releaseMedia(media: HTMLAudioElement) {
    if (mixer?.release(media)) return
    media.pause(); media.removeAttribute('src'); media.load()
  }
  function stopBlend() {
    mixer?.finish(); mixMode.value = ''
  }

  function cancelPreparation() {
    preparation++
    if (prepared) releaseMedia(prepared.media)
    prepareTask = undefined
    startingBlend = null
    prepared = null
    preparingFor = ''
    preloadState.value = 'idle'
    preloadError.value = ''
  }
  function planNext() {
    cancelPreparation()
    const index = currentIndex.value
    if (index < 0 || !queue.value.length || repeat.value === 'one') { upcoming.value = null; return }
    if (nextMid.value) { upcoming.value = queue.value.find(track => track.mid === nextMid.value)!; return }
    if (shuffle.value && queue.value.length > 1) {
      upcoming.value = queue.value[(index + 1 + Math.floor(Math.random() * (queue.value.length - 1))) % queue.value.length]
    } else upcoming.value = index + 1 < queue.value.length ? queue.value[index + 1] : repeat.value === 'all' ? queue.value[0] : null
  }
  function prepareNext() {
    if (prepareTask) return prepareTask
    if (radioAfterCurrent.value) return
    const track = upcoming.value, from = current.value, outgoing = player.audio
    if (!playing.value || buffering.value || !from || !track || repeat.value === 'one' || preparingFor || !outgoing.getAttribute('src')) return
    const graph = settings.value.smartMix && mixer?.has(outgoing) ? mixer : null
    if (mixMode.value || (!graph && !settings.value.preloadNext)) return
    const orderedAlbum = from.albumMid && from.albumMid === track.albumMid && !shuffle.value && !nextMid.value
      && queue.value[currentIndex.value + 1]?.mid === track.mid
    const request = player.generation, version = ++preparation
    preparingFor = track.mid
    preloadState.value = 'loading'
    preloadError.value = ''
    prepareTask = prepare(track, from, graph, Boolean(graph && !orderedAlbum), request, version)
    return prepareTask
  }

  async function prepare(track: Track, from: Track, graph: QqAutoMix | null, requestPlan: boolean, request: number, version: number) {
    let media: HTMLAudioElement | undefined
    try {
      const mixRequest = requestPlan ? api.qqMixPlan(from, track).then(
        plan => ({ plan }),
        cause => ({ error: errorMessage(cause) }),
      ) : null
      const source = await player.playbackSource(track)
      if (request !== player.generation || version !== preparation) return
      media = new Audio()
      media.preload = 'auto'
      media.muted = true
      player.bindAudio(media)
      if (graph) graph.prepare(media, source.url)
      else {
        media.src = source.url
        media.load()
      }
      const warm: PreparedTrack = { mid: track.mid, media, source, request, plan: null }
      prepared = warm
      preloadState.value = 'ready'
      if (!mixRequest) return
      const result = await mixRequest
      if (prepared !== warm) return
      if ('error' in result) {
        reportMixError(`QQ 自动衔接不可用：${result.error}`)
        return
      }
      const { plan } = result
      if (plan.out + plan.duration > duration.value + 0.25
        || plan.input + plan.duration * plan.rate > track.duration + 1) {
        reportMixError('QQ 返回的衔接点超出音频时长。')
        return
      }
      if (plan.input > 0) media.currentTime = plan.input
      warm.plan = plan
      warm.lyrics = api.lyrics(track).then(raw => parseInWorker(raw, track.duration)).catch(cause => ({ error: errorMessage(cause) }))
      mixState.value = 'ready'
      mixError.value = ''
    } catch (cause) {
      if (media) releaseMedia(media)
      if (request !== player.generation || version !== preparation) return
      preloadState.value = 'error'
      preloadError.value = errorMessage(cause)
      if (graph) reportMixError(`QQ 自动衔接准备失败：${preloadError.value}`)
    } finally {
      if (version === preparation) prepareTask = undefined
    }
  }
  function reportMixError(message: string) {
    mixError.value = message
    mixState.value = 'error'
    notice.value = message
  }
  function checkNaturalBlend() {
    const track = upcoming.value, plan = prepared?.plan
    if (startingBlend || sleepAfterTrack.value || !track || !plan || !playing.value) return
    const elapsed = player.audio.currentTime - plan.out
    if (elapsed >= 0 && elapsed < Math.min(1, plan.duration * 0.35)) void blendTo(track, plan)
  }
  async function blendTo(track: Track, plan: QqMixPlan) {
    const warm = prepared, graph = mixer, outgoing = player.audio
    if (!settings.value.smartMix || !graph || !warm || warm.mid !== track.mid || warm.request !== player.generation || !playing.value || outgoing.paused || outgoing.ended || startingBlend) return false
    const media = warm.media
    startingBlend = media
    try {
      if (plan.out + plan.duration > duration.value + 0.25
        || plan.input + plan.duration * plan.rate > (Number.isFinite(media.duration) ? media.duration : track.duration) + 0.25) {
        throw new Error('QQ 返回的衔接点超出音频时长。')
      }
      // Do not change the incoming element's playbackRate: WebKit reconfigures
      // its pitch-preserving audio pipeline and stalls for ~100 ms at the cut.
      // Keep QQ's cut points and filter/gain curves, but crossfade at normal speed.
      const available = (Number.isFinite(media.duration) ? media.duration : track.duration) - plan.input
      const crossfadeDuration = Math.min(plan.duration, available)
      if (!(crossfadeDuration > 0.25)) throw new Error('下一首剩余音频不足，无法自动衔接。')
      const crossfadePlan: QqMixPlan = { ...plan, rate: 1, duration: crossfadeDuration }
      graph.silence(media)
      media.playbackRate = 1
      const elapsed = () => Math.max(0, outgoing.currentTime - plan.out)
      const entry = plan.input + elapsed()
      if (Math.abs(entry - media.currentTime) > 0.065) media.currentTime = entry
      media.muted = false
      media.volume = 0
      await media.play()
      if (prepared !== warm) return false
      const played = elapsed()
      if (sleepAfterTrack.value || outgoing.ended || played >= Math.min(1, crossfadePlan.duration * 0.35)) {
        cancelPreparation()
        return false
      }
      const aligned = plan.input + played
      if (Math.abs(aligned - media.currentTime) > 0.065) media.currentTime = aligned
      graph.fade(outgoing, media, crossfadePlan, played, () => {
        mixMode.value = ''
        void prepareNext()
      })
      prepared = null
      cancelPreparation()
      player.activateBlend(track, warm)
      return true
    } catch (cause) {
      if (prepared === warm) {
        cancelPreparation()
        reportMixError(`QQ 自动衔接失败：${errorMessage(cause)}`)
      }
      return false
    } finally {
      if (startingBlend === media) startingBlend = null
    }
  }

  function takePrepared(track: Track) {
    const warm = prepared && prepared.mid === track.mid && prepared.request === player.generation && !startingBlend ? prepared : null
    if (warm) prepared = null
    cancelPreparation()
    return warm
  }

  function preloadFailed(element: HTMLAudioElement) {
    if (prepared?.media !== element) return
    cancelPreparation()
    preloadState.value = 'error'
    preloadError.value = '下一首音频预加载失败'
    if (settings.value.smartMix) reportMixError(preloadError.value)
  }

  function detachMixer() {
    const old = mixer
    mixer = null
    return old
  }

  return {
    upcoming, radioAfterCurrent, preloadState, preloadError, mixState, mixError, mixMode,
    get mixer() { return mixer },
    get blendStarting() { return startingBlend !== null },
    getMixer, detachMixer, releaseMedia, stopBlend, cancelPreparation,
    planNext, prepareNext, checkNaturalBlend, takePrepared, preloadFailed,
  }
}
