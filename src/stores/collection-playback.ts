import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import { api, errorMessage } from '../lib/api'
import type { Track } from '../types'
import { useLibraryStore } from './library'
import { usePlayerStore } from './player'

export type CollectionKind = 'playlist' | 'album'
const playbackActions = new Set(['play', 'next', 'previous', 'toggle', 'pause', 'reset'])

export const useCollectionPlaybackStore = defineStore('collection-playback', () => {
  const library = useLibraryStore()
  const player = usePlayerStore()
  const pending = shallowRef<{ kind: CollectionKind; id: string } | null>(null)
  let startingPlayback = false
  watch(() => library.profile, () => { pending.value = null }, { flush: 'sync' })
  watch(pending, (request, _, onCleanup) => {
    if (!request) return
    // A newer play action supersedes the card, even if it replays the same song.
    const cancel = () => { if (!startingPlayback) pending.value = null }
    onCleanup(player.$onAction(({ name }) => { if (playbackActions.has(name)) cancel() }))
    onCleanup(watch(() => player.current, cancel, { flush: 'sync' }))
  }, { flush: 'sync' })

  function startPlayback(tracks: Track[]) {
    startingPlayback = true
    try { return player.play(tracks[0], tracks) }
    finally { startingPlayback = false }
  }

  async function play(kind: CollectionKind, id: string, name: string) {
    if (pending.value?.kind === kind && pending.value.id === id) return
    if (!library.profile) {
      player.noticeError = '请先登录 QQ 音乐。'
      return
    }

    const request = { kind, id }
    pending.value = request
    const isCurrent = () => pending.value === request

    try {
      let tracks: Track[] = []
      if (kind === 'album') {
        tracks = (await api.albumDetail(id)).tracks
      } else {
        let offset = 0
        while (true) {
          const page = await api.playlist(id, offset)
          if (!isCurrent()) return
          tracks.push(...page.tracks)
          if (!page.hasMore) break
          if (page.nextOffset <= offset) throw new Error('歌单分页未返回下一页位置。')
          offset = page.nextOffset
        }
      }
      if (!isCurrent()) return
      if (!tracks.length) throw new Error('没有可播放的歌曲。')
      if (player.shuffle) player.setShuffle(false)
      await startPlayback(tracks)
    } catch (cause) {
      if (isCurrent()) player.noticeError = `播放“${name}”失败：${errorMessage(cause)}`
    } finally {
      if (isCurrent()) pending.value = null
    }
  }

  return { pending, play }
})
