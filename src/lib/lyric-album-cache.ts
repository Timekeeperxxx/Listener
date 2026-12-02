import { api } from './api'
import type { CatalogAlbum, Profile } from '../types'

// Profile identity also distinguishes signing out and back into the same QQ account.
const sessions = new WeakMap<Profile, Map<string, Promise<CatalogAlbum>>>()
const limit = 100

export function lyricAlbum(profile: Profile, mid: string): Promise<CatalogAlbum> {
  let entries = sessions.get(profile)
  if (!entries) {
    entries = new Map()
    sessions.set(profile, entries)
  }
  const albums = entries
  const cached = albums.get(mid)
  if (cached) {
    albums.delete(mid)
    albums.set(mid, cached)
    return cached
  }
  const pending = api.albumMeta(mid).catch(cause => {
    if (albums.get(mid) === pending) albums.delete(mid)
    throw cause
  })
  albums.set(mid, pending)
  if (albums.size > limit) albums.delete(albums.keys().next().value!)
  return pending
}
