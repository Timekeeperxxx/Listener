import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useLibraryStore } from '../src/stores/library'
import type { Library, Playlist, Track } from '../src/types'

const api = vi.hoisted(() => ({ library: vi.fn(), playlist: vi.fn(), mutatePlaylist: vi.fn() }))
vi.mock('../src/lib/api', () => ({
  api, native: false, errorMessage: (error: { message: string }) => error.message,
}))
const account = { uin: 'a', nickname: 'A', avatar: '' }
const playlist = (id: string): Playlist => ({ id, name: '旅行', cover: '', count: 0, kind: 'created' })
const catalog = (...ids: string[]): Library => ({ playlists: ids.map(playlist), warnings: [] })
const tracks: Track[] = ['first', 'second', 'third'].map((mid, id) => ({
  mid, id, title: mid, mediaMid: mid, artist: 'Artist', album: '', cover: '', duration: 90, vip: false,
}))
beforeEach(() => { setActivePinia(createPinia()); vi.resetAllMocks() })

describe('saving the queue to a new QQ playlist', () => {
  it('identifies the new real ID among same-name playlists, snapshots the queue, and records each confirmed write', async () => {
    const library = useLibraryStore()
    library.profile = account
    api.library.mockResolvedValue(catalog('existing'))
    api.mutatePlaylist.mockResolvedValue(catalog('existing', 'new'))
    const queue = [...tracks]
    const saving = library.saveQueueAsPlaylist(' 旅行 ', queue)
    queue.splice(0)
    await library.saveQueueAsPlaylist('重复', tracks)
    await saving
    expect(api.mutatePlaylist.mock.calls).toEqual([
      ['create', null, '旅行', null, 'a'], ...[...tracks].reverse().map(t => ['add', 'new', null, t, 'a']),
    ])
    expect(library.queueSaveReport?.confirmed).toEqual([...tracks].reverse())
    expect(library.playlists.map(p => p.id)).toEqual(['existing', 'new'])
    expect(library.mutationBusy).toBe(false)
  })

  it('refreshes a new playlist already being viewed while a song was saving', async () => {
    const library = useLibraryStore()
    library.profile = account
    api.library.mockResolvedValue(catalog())
    let confirm!: (result: Library) => void
    api.mutatePlaylist.mockResolvedValueOnce(catalog('new'))
      .mockImplementationOnce(() => new Promise<Library>(resolve => { confirm = resolve }))
    api.playlist.mockResolvedValueOnce({ tracks: [], total: 0, nextOffset: 0, hasMore: false })
      .mockResolvedValueOnce({ tracks: [tracks[0]], total: 1, nextOffset: 1, hasMore: false })
    const saving = library.saveQueueAsPlaylist('旅行', [tracks[0]!])
    await vi.waitFor(() => expect(api.mutatePlaylist).toHaveBeenCalledTimes(2))
    await library.openPlaylist(library.playlists[0]!)
    expect(library.tracks).toEqual([])
    confirm(catalog('new'))
    await saving
    expect(library.tracks).toEqual([tracks[0]])
    expect(api.playlist).toHaveBeenCalledTimes(2)
  })

  it('reports partial results and a later interrupted write without retrying it', async () => {
    const library = useLibraryStore()
    library.profile = account
    api.library.mockResolvedValue(catalog())
    api.mutatePlaylist.mockResolvedValueOnce(catalog('new'))
      .mockRejectedValueOnce({ code: 'TRACK_CHANGED', message: '歌曲身份已变化' })
      .mockResolvedValueOnce(catalog('new'))
      .mockRejectedValueOnce({ code: 'AUTH_EXPIRED', message: '登录过期' })
    const unattempted = { ...tracks[0]!, mid: 'unattempted' }
    await library.saveQueueAsPlaylist('旅行', [unattempted, ...tracks])
    const report = library.queueSaveReport!
    expect(report.confirmed).toEqual([tracks[1]])
    expect(report.failed).toEqual([{ track: tracks[2], reason: '歌曲身份已变化' }, { track: tracks[0], reason: '登录过期' }])
    expect(report.total - report.confirmed.length - report.failed.length).toBe(1)
    expect(api.mutatePlaylist).toHaveBeenCalledTimes(4)
  })

  it('does not add songs when QQ returns an ambiguous creation result or rejects creation', async () => {
    const library = useLibraryStore()
    library.profile = account
    api.library.mockResolvedValue(catalog('existing'))
    api.mutatePlaylist.mockResolvedValueOnce(catalog('existing', 'new-1', 'new-2'))
      .mockRejectedValueOnce({ message: 'QQ 未确认创建' })
    await library.saveQueueAsPlaylist('旅行', tracks)
    expect(library.queueSaveReport?.error).toMatch(/唯一识别/)
    await library.saveQueueAsPlaylist('旅行', tracks)
    expect(library.queueSaveReport?.error).toBe('QQ 未确认创建')
    expect(api.mutatePlaylist.mock.calls.map(args => args[0])).toEqual(['create', 'create'])
  })

  it('disables saving offline and discards an in-flight creation when the account changes', async () => {
    const library = useLibraryStore()
    await library.saveQueueAsPlaylist('旅行', tracks)
    library.profile = { ...account, offline: true }
    await library.saveQueueAsPlaylist('旅行', tracks)
    expect(api.library).not.toHaveBeenCalled()
    library.profile = account
    api.library.mockResolvedValue(catalog())
    let confirm!: (library: Library) => void
    api.mutatePlaylist.mockImplementation(() => new Promise<Library>(resolve => { confirm = resolve }))
    const saving = library.saveQueueAsPlaylist('旅行', tracks)
    await Promise.resolve()
    library.profile = { ...account, uin: 'b' }
    confirm(catalog('old-owner'))
    await saving
    expect(library.queueSaveReport).toBeNull()
    expect(library.playlists).toEqual([])
    expect(api.mutatePlaylist).toHaveBeenCalledTimes(1)
    expect(library.mutationBusy).toBe(false)
  })
})
