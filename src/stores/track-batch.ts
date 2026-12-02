import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { errorMessage } from '../lib/api'
import type { Track } from '../types'
import { useDownloadsStore } from './downloads'
import { useLibraryStore } from './library'
import { usePlayerStore } from './player'

interface BatchReport {
  total: number
  completed: number
  skipped: number
  failed: { track: Track; reason: string }[]
  error: string
}

export const useTrackBatchStore = defineStore('track-batch', () => {
  const library = useLibraryStore(), downloads = useDownloadsStore()
  const busy = ref(false), report = ref<BatchReport | null>(null)
  const clearReport = () => { if (!busy.value) report.value = null }
  watch(() => library.profile, () => { report.value = null; busy.value = false }, { flush: 'sync' })

  function enqueue(tracks: Track[], next: boolean) {
    usePlayerStore().enqueueMany(tracks, next)
  }

  async function run(tracks: Track[], operation: (owner: string, progress: (track: Track, reason?: string) => void, skip: () => void) => Promise<void>) {
    if (busy.value || !tracks.length) return
    report.value = { total: tracks.length, completed: 0, skipped: 0, failed: [], error: '' }
    const result = report.value
    busy.value = true
    try {
      const profile = library.profile
      if (!profile || profile.offline || library.loginOpen) throw new Error('请先连接 QQ 音乐账户。')
      await operation(profile.uin, (track, reason) => {
        if (report.value !== result) return
        if (reason !== undefined) result.failed.push({ track, reason })
        else result.completed++
      }, () => { if (report.value === result) result.skipped++ })
    } catch (cause) {
      if (report.value === result) result.error = errorMessage(cause)
    } finally {
      if (report.value === result) busy.value = false
    }
  }

  function changePlaylist(action: 'add' | 'remove', id: string, tracks: Track[]) {
    return run(tracks, (_, progress) => library.changePlaylistTracks(action, id, tracks, progress))
  }

  function download(tracks: Track[]) {
    return run(tracks, (owner, progress, skip) => downloads.startBatch(tracks, owner, skip, progress))
  }

  return { busy, report, enqueue, download, changePlaylist, clearReport }
})
