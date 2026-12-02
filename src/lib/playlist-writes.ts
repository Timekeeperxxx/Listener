import { api, errorMessage } from './api'
import type { Library, Track } from '../types'

type SongWrite = { track: Track; library: Library } | { track: Track; reason: string }

// QQ verifies one song per mutation. Do not retry a write whose outcome is uncertain.
export async function* writePlaylistTracks(
  action: 'add' | 'remove', id: string, tracks: Track[], owner: string, current: () => boolean,
): AsyncGenerator<SongWrite> {
  for (const track of tracks) {
    if (!current()) return
    let library: Library
    try {
      library = await api.mutatePlaylist(action, id, null, track, owner)
    } catch (cause) {
      if (!current()) return
      yield { track, reason: errorMessage(cause) }
      const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : ''
      if (code !== 'INVALID_TRACK' && code !== 'TRACK_CHANGED' && code !== 'CLOUD_WRITE_FAILED') return
      continue
    }
    if (current()) yield { track, library }
  }
}
