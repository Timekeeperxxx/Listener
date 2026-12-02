import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke,
  convertFileSrc: (value: string) => `asset:${value}`,
}))
import { api } from '../src/lib/api'
import type { Track } from '../src/types'

const expired = { code: 'AUTH_EXPIRED', message: '登录失效' }
describe('native session renewal boundaries', () => {
  beforeEach(() => { invoke.mockReset() })

  it('returns the result of a read from the native core', async () => {
    const library = { playlists: [], warnings: [] }
    invoke.mockResolvedValueOnce(library)
    await expect(api.library()).resolves.toEqual(library)
    expect(invoke.mock.calls).toEqual([['get_library', undefined]])
  })

  it('exposes an expired read without adding a second frontend retry', async () => {
    invoke.mockRejectedValueOnce(expired)
    await expect(api.library()).rejects.toEqual(expired)
    expect(invoke.mock.calls).toEqual([['get_library', undefined]])
  })

  it('preserves the real error returned by native renewal', async () => {
    const error = { code: 'NETWORK_ERROR', message: '网络断开' }
    invoke.mockRejectedValueOnce(error)
    await expect(api.savedCatalog()).rejects.toEqual(error)
    expect(invoke.mock.calls).toEqual([['get_saved_catalog', undefined]])
  })

  it.each([
    ['mutate_playlist', () => api.mutatePlaylist('create', null, '歌单', null)],
    ['save_catalog_artist', () => api.saveArtist({ mid: 'singer', name: '歌手', image: '' }, true)],
    ['save_catalog_album', () => api.saveAlbum({
      mid: 'album', name: '专辑', artists: [], credit: '', cover: '', publishDate: '', albumType: '',
    }, false)],
  ] as const)('submits %s once when QQ reports expiry', async (command, submit) => {
    invoke.mockRejectedValueOnce(expired)
    await expect(submit()).rejects.toEqual(expired)
    expect(invoke.mock.calls.map(([name]) => name)).toEqual([command])
  })

  it('keeps the explicit non-forced renewal for the timer', async () => {
    invoke.mockResolvedValueOnce(undefined)
    await api.renew()
    expect(invoke.mock.calls).toEqual([['renew_session', { force: false }]])
  })

  it('keeps playback source URLs from the native read usable', async () => {
    const track = { mid: 'test' } as Track
    const remote = { quality: '320 kbps', local: false, url: 'https://example.test/audio.mp3' }
    const local = { quality: '本地', local: true, url: '/tmp/song.mp3' }
    invoke.mockResolvedValueOnce(remote).mockResolvedValueOnce(local)
    expect(await api.source(track)).toEqual(remote)
    expect(await api.source(track)).toEqual({ ...local, url: 'asset:/tmp/song.mp3' })
    expect(invoke.mock.calls).toEqual([['get_source', { track }], ['get_source', { track }]])
  })
})
