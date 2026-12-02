import { expect, it, vi } from 'vitest'
import { lyricAlbum } from '../src/lib/lyric-album-cache'
import { api } from '../src/lib/api'
import type { CatalogAlbum } from '../src/types'

vi.mock('../src/lib/api', () => ({ api: { albumMeta: vi.fn() } }))

it('coalesces album metadata per account, bounds the cache, and propagates failed lookups', async () => {
  const a = { uin: 'A', nickname: 'A', avatar: '' }
  const b = { uin: 'B', nickname: 'B', avatar: '' }
  const fetch = vi.mocked(api.albumMeta)
  fetch.mockImplementation(async mid => ({ mid, name: mid }) as CatalogAlbum)
  const first = lyricAlbum(a, '0')
  expect(lyricAlbum(a, '0')).toBe(first)
  for (let i = 1; i <= 100; i++) await lyricAlbum(a, String(i))
  expect(fetch).toHaveBeenCalledTimes(101)
  await lyricAlbum(a, '0')
  expect(fetch).toHaveBeenCalledTimes(102)
  await lyricAlbum(b, '0')
  expect(fetch).toHaveBeenCalledTimes(103)
  fetch.mockRejectedValueOnce(new Error('QQ unavailable'))
  await expect(lyricAlbum(b, 'failed')).rejects.toThrow('QQ unavailable')
  expect((await lyricAlbum(b, 'failed')).mid).toBe('failed')
})
