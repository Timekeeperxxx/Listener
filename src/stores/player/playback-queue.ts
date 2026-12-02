import { computed, ref, shallowRef, type Ref } from 'vue'
import { api, native, errorMessage } from '../../lib/api'
import type { PlaybackState, Track } from '../../types'

interface QueueOptions {
  time: Ref<number>
  duration: Ref<number>
  notice: Ref<string>
  noticeError: Ref<string>
  generation: () => number
  loadRestoredTrack: (track: Track, request: number) => void
}

export function createPlaybackQueue({ time, duration, notice, noticeError, generation, loadRestoredTrack }: QueueOptions) {
  const current = shallowRef<Track | null>(null)
  const queue = shallowRef<Track[]>([])
  const repeat = ref<'off' | 'all' | 'one'>('off')
  const shuffle = ref(false)
  const nextMid = ref<string | null>(null)
  const restored = ref(false)
  const currentIndex = computed(() => queue.value.findIndex(t => t.mid === current.value?.mid))
  let playbackOwner: string | null = null
  let revision = 0
  let following: string[] = []
  let checkpoint = 0
  let saveChain = Promise.resolve()
  let restorePromise = Promise.resolve()
  let restoreFailure = ''

  function clearOwner() {
    playbackOwner = null
    following = []
    restorePromise = Promise.resolve()
    restoreFailure = ''
  }

  function markCheckpoint(milliseconds: number) {
    checkpoint = milliseconds
  }

  function persistProgressIfDue() {
    if (Math.abs(time.value - checkpoint) >= 5000) {
      checkpoint = time.value
      void persistPlayback()
    }
  }

  function persistPlayback(): Promise<void> {
    revision++
    restoreFailure = ''
    if (!native || !playbackOwner) return Promise.resolve()
    const owner = playbackOwner
    const playback: PlaybackState = {
      queue: [...queue.value], currentMid: current.value ? current.value.mid : null,
      nextMid: nextMid.value, position: time.value / 1000, repeat: repeat.value, shuffle: shuffle.value,
    }
    const save = () => api.savePlayback(owner, playback)
    // Each new snapshot may be saved even if the previous write failed. The rejected
    // promise is preserved for callers, and background failures remain visible.
    saveChain = saveChain.then(save, save)
    void saveChain.catch(cause => {
      if (owner === playbackOwner) noticeError.value = `播放状态保存失败：${errorMessage(cause)}`
    })
    return saveChain
  }

  async function flushPlayback(flushSettings: () => Promise<void>, syncPlaybackTime: () => void) {
    await flushSettings()
    await restorePromise
    if (restoreFailure) throw new Error(restoreFailure)
    syncPlaybackTime()
    await persistPlayback()
  }

  function restorePlayback(owner: string): Promise<void> {
    playbackOwner = owner
    const request = generation()
    const version = revision
    restorePromise = (async () => {
      try {
        const playback = await api.playback(owner)
        if (request !== generation() || version !== revision || owner !== playbackOwner || !playback) return
        queue.value = playback.queue
        current.value = playback.currentMid === null ? null : playback.queue.find(track => track.mid === playback.currentMid)!
        nextMid.value = playback.nextMid
        time.value = Math.round(playback.position * 1000)
        checkpoint = time.value
        duration.value = current.value ? current.value.duration : 0
        repeat.value = playback.repeat
        shuffle.value = playback.shuffle
        restored.value = current.value !== null
        if (current.value) loadRestoredTrack(current.value, request)
      } catch (cause) {
        if (request === generation() && version === revision && owner === playbackOwner) {
          restoreFailure = errorMessage(cause)
          noticeError.value = `播放状态恢复失败：${restoreFailure}`
        }
      }
    })()
    return restorePromise
  }

  function cycleRepeat() {
    repeat.value = repeat.value === 'off' ? 'all' : repeat.value === 'all' ? 'one' : 'off'
    void persistPlayback()
  }
  function setShuffle(value: boolean) { shuffle.value = value; void persistPlayback() }
  function toggleShuffle() { setShuffle(!shuffle.value) }

  function setNext(mids: string[]) {
    nextMid.value = mids[0] ?? null
    following = mids.slice(1)
  }

  function consumeNext(mid: string, replace = false) {
    if (replace) { setNext([]); return }
    if (nextMid.value === mid) nextMid.value = following.shift() ?? null
    else if (following.includes(mid)) following = following.filter(id => id !== mid)
  }

  function enqueueMany(tracks: Track[], next: boolean) {
    const unique = [...new Map(tracks.map(track => [track.mid, track])).values()]
    const queued = new Set(queue.value.map(track => track.mid))
    const items = unique.filter(track => next ? track.mid !== current.value?.mid : !queued.has(track.mid))
    if (!items.length) { notice.value = '所选歌曲已在队列中。'; return }
    if (next) {
      const mids = new Set(items.map(track => track.mid))
      const rest = queue.value.filter(track => !mids.has(track.mid))
      const start = rest.findIndex(t => t.mid === current.value?.mid) + 1
      queue.value = [...rest.slice(0, start), ...items, ...rest.slice(start)]
      setNext((current.value ? items : items.slice(1)).map(track => track.mid))
    } else {
      queue.value = [...queue.value, ...items]
    }
    if (!current.value) {
      current.value = items[0]
      duration.value = items[0].duration
    }
    notice.value = next ? `已安排接下来播放的 ${items.length} 首歌曲。` : `已加入播放队列：${items.length} 首。`
    void persistPlayback()
  }

  function enqueue(track: Track, next = false) {
    if (next && current.value?.mid === track.mid) {
      notice.value = '这首歌已是当前歌曲。'
      return
    }
    if (next) {
      const items = queue.value.filter(item => item.mid !== track.mid)
      const index = items.findIndex(item => item.mid === current.value?.mid)
      items.splice(index + 1, 0, track)
      queue.value = items
      setNext(current.value ? [track.mid] : [])
    } else {
      if (queue.value.some(item => item.mid === track.mid)) {
        notice.value = '这首歌已在播放队列中。'
        return
      }
      queue.value = [...queue.value, track]
    }
    if (!current.value) {
      current.value = track
      duration.value = track.duration
    }
    notice.value = next ? `已设为下一首：${track.title}` : `已加入播放队列：${track.title}`
    void persistPlayback()
  }

  function removeFromQueue(mid: string) {
    if (mid === current.value?.mid) return
    queue.value = queue.value.filter(track => track.mid !== mid)
    consumeNext(mid)
    void persistPlayback()
  }

  function moveInQueue(mid: string, step: number) {
    const index = queue.value.findIndex(track => track.mid === mid)
    const target = index + step
    if (index < 0 || step === 0 || !Number.isInteger(target) || target < 0 || target >= queue.value.length) return
    const items = [...queue.value]
    const [moved] = items.splice(index, 1)
    items.splice(target, 0, moved)
    queue.value = items
    setNext([])
    void persistPlayback()
  }

  function clearQueue() {
    queue.value = current.value ? [current.value] : []
    setNext([])
    void persistPlayback()
  }

  return {
    current, queue, currentIndex, repeat, shuffle, nextMid, restored,
    cycleRepeat, setShuffle, toggleShuffle, enqueue, enqueueMany, consumeNext, removeFromQueue, moveInQueue, clearQueue,
    clearOwner, markCheckpoint, persistProgressIfDue, persistPlayback, restorePlayback, flushPlayback,
  }
}

export type PlaybackQueue = ReturnType<typeof createPlaybackQueue>
