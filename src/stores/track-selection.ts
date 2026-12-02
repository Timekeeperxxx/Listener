import { computed, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { useLibraryStore } from './library'
import type { Playlist, Track } from '../types'

export const useTrackSelectionStore = defineStore('track-selection', () => {
  const library = useLibraryStore()
  const owner = shallowRef<symbol>()
  const rows = shallowRef<Track[]>([])
  const ids = shallowRef(new Set<string>())
  const removable = shallowRef<Playlist>()
  const items = computed(() => rows.value.filter(track => ids.value.has(track.mid)))
  let anchor = ''

  function clear() {
    owner.value = undefined
    rows.value = []
    ids.value = new Set()
    removable.value = undefined
    anchor = ''
  }

  function select(list: symbol, tracks: Track[], mid: string, playlist?: Playlist, extend = false, toggle = false) {
    if (owner.value !== list) clear()
    owner.value = list
    rows.value = tracks
    removable.value = playlist?.kind === 'created' ? playlist : undefined
    const start = extend && anchor ? tracks.findIndex(track => track.mid === anchor) : -1
    if (start >= 0) {
      const end = tracks.findIndex(track => track.mid === mid)
      const span = tracks.slice(Math.min(start, end), Math.max(start, end) + 1)
      const next = toggle ? new Set(ids.value) : new Set<string>()
      for (const track of span) next.add(track.mid)
      ids.value = next
    } else {
      anchor = mid
      const next = toggle ? new Set(ids.value) : new Set<string>()
      if (next.has(mid)) next.delete(mid)
      else next.add(mid)
      ids.value = next
    }
    if (!ids.value.size) clear()
  }

  function updateRows(list: symbol, tracks: Track[]) {
    if (owner.value !== list) return
    rows.value = tracks
    const present = new Set(tracks.map(track => track.mid))
    ids.value = new Set([...ids.value].filter(mid => present.has(mid)))
    if (!ids.value.size) clear()
    else if (!present.has(anchor)) anchor = ''
  }

  watch([() => library.profile?.uin, () => library.view, () => library.selected?.id,
    () => library.artistMid, () => library.albumId, () => library.query], clear, { flush: 'sync' })
  return { owner, ids, items, removable, select, updateRows, clear }
})
