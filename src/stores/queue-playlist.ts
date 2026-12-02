import { computed, ref, watch, type Ref } from 'vue'
import { api, errorMessage } from '../lib/api'
import { writePlaylistTracks } from '../lib/playlist-writes'
import type { Library, Profile, Track } from '../types'

interface QueueSave {
  name: string
  total: number
  running: boolean
  confirmed: Track[]
  failed: { track: Track; reason: string }[]
  error: string
}

export function createQueuePlaylistSave(profile: Ref<Profile | null>, mutationBusy: Ref<boolean>, applyLibrary: (library: Library) => void) {
  const report = ref<QueueSave | null>(null)
  const saving = computed(() => !!report.value?.running)

  function reset() {
    if (saving.value) mutationBusy.value = false
    report.value = null
  }
  watch(profile, reset, { flush: 'sync' })

  async function save(name: string, queue: Track[]) {
    name = name.trim()
    if (!profile.value || profile.value.offline || mutationBusy.value || !name || !queue.length) return
    // QQ inserts at the head. Snapshot the queue before the first request.
    const owner = profile.value.uin
    const tracks = [...queue].reverse()
    report.value = { name, total: tracks.length, confirmed: [], failed: [], running: true, error: '' }
    const result = report.value
    mutationBusy.value = true
    try {
      const before = await api.library()
      if (report.value !== result) return
      const known = new Set(before.playlists.map(item => item.id))
      const created = await api.mutatePlaylist('create', null, name, null, owner)
      if (report.value !== result) return
      applyLibrary(created)
      // The create command returns the refreshed library without a separate created ID.
      const matches = created.playlists.filter(item => item.kind === 'created' && item.name === name && !known.has(item.id))
      if (matches.length !== 1) throw new Error('QQ 已确认创建，但无法唯一识别新歌单。请刷新歌单查看，尚未添加歌曲。')
      const target = matches[0]!
      const current = () => report.value === result
      for await (const write of writePlaylistTracks('add', target.id, tracks, owner, current)) {
        if (!current()) return
        if ('library' in write) {
          applyLibrary(write.library)
          result.confirmed.push(write.track)
        } else {
          result.failed.push({ track: write.track, reason: write.reason })
        }
      }
      return target.id
    } catch (cause) {
      if (report.value === result) result.error = errorMessage(cause)
    } finally {
      if (report.value === result) {
        result.running = false
        mutationBusy.value = false
      }
    }
  }
  return { report, reset, save }
}
