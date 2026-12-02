import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTrackBatchStore } from '../src/stores/track-batch'
import { useLibraryStore } from '../src/stores/library'
import { useDownloadsStore } from '../src/stores/downloads'
import type { Library, Track } from '../src/types'

const api = vi.hoisted(() => ({ mutatePlaylist: vi.fn(), download: vi.fn() }))
vi.mock('../src/lib/api', () => ({ native: false, api, errorMessage: (cause: Error) => cause.message }))
const response: Library = { playlists: [{ id: 'mine', name: 'A 的歌单', kind: 'created', cover: '', count: 0 }], warnings: [] }
const songs = [1,2,3].map(id => ({ id, mid: String(id), title: String(id), mediaMid: '', artist: '', album: '', cover: '', vip: false, duration: 20 } satisfies Track))
beforeEach(() => {
  setActivePinia(createPinia())
  vi.resetAllMocks()
  const library = useLibraryStore()
  library.profile = { uin: 'A', nickname: 'A', avatar: '' }
  library.playlists = response.playlists
})
describe('batch writes and downloads', () => {
  it('submits real song IDs with the expected account and reports partial successes', async () => {
    const batch = useTrackBatchStore()
    api.mutatePlaylist.mockResolvedValueOnce(response)
      .mockRejectedValueOnce({ code: 'TRACK_CHANGED', message: '歌曲已变化' }).mockResolvedValueOnce(response)
    await batch.changePlaylist('remove', 'mine', songs)
    expect(api.mutatePlaylist.mock.calls).toEqual(songs.map(track => ['remove', 'mine', null, track, 'A']))
    expect(batch.report).toMatchObject({ total: 3, completed: 2, failed: [{ track: songs[1], reason: '歌曲已变化' }] })
  })
  it('drops previous-account progress and stops submitting writes immediately on an account change', async () => {
    const batch = useTrackBatchStore(), library = useLibraryStore()
    let finish!: (data: Library) => void
    api.mutatePlaylist.mockReturnValue(new Promise<Library>(resolve => { finish = resolve }))
    const pending = batch.changePlaylist('add', 'mine', songs)
    expect(api.mutatePlaylist.mock.calls).toEqual([['add', 'mine', null, songs[2], 'A']])
    library.profile = { uin: 'B', nickname: 'B', avatar: '' }
    finish(response)
    await pending
    expect(batch.report).toBeNull()
    expect(api.mutatePlaylist).toHaveBeenCalledTimes(1)
  })
  it('skips existing downloads and queued jobs without counting them as new successes or failures', async () => {
    const batch = useTrackBatchStore(), downloads = useDownloadsStore()
    const record = { track: songs[0], quality: 'MP3', filename: 'one.mp3', bytes: 32 }
    downloads.records = [record]
    downloads.jobs = [{ track: songs[1], state: 'queued', received: 0, total: null, error: '' }]
    api.download.mockResolvedValue({ ...record, track: songs[2] })
    await batch.download(songs)
    expect(api.download).toHaveBeenCalledExactlyOnceWith(songs[2], 'A')
    expect(batch.report).toMatchObject({ total: 3, completed: 1, skipped: 2, failed: [] })
  })
  it('accounts for completed downloads and the actual error for failed songs', async () => {
    const batch = useTrackBatchStore(), downloads = useDownloadsStore()
    api.download.mockImplementation(async (track: Track) => {
      if (track.id === 2) throw new Error('音质不可用')
      return { track, quality: 'MP3', filename: track.mid + '.mp3', bytes: 32 }
    })
    await batch.download(songs)
    expect(api.download.mock.calls).toEqual(songs.map(t => [t, 'A']))
    expect(batch.report).toMatchObject({ completed: 2, failed: [{ track: songs[1], reason: '音质不可用' }] })
    expect(downloads.records).toHaveLength(2)
    expect(downloads.jobs[0].state).toBe('error')
  })
})
