// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import TrackBatchBar from '../src/components/TrackBatchBar.vue'
import { useTrackSelectionStore } from '../src/stores/track-selection'
import { useLibraryStore } from '../src/stores/library'
import type { Playlist, Track } from '../src/types'

const batch = vi.hoisted(() => ({ busy: false, report: null, enqueue: vi.fn(), download: vi.fn(), changePlaylist: vi.fn(), clearReport: vi.fn() }))
vi.mock('../src/stores/track-batch', () => ({ useTrackBatchStore: () => batch }))
const source: Playlist = { id: 'p1', kind: 'created', name: '我的歌单', count: 2, cover: '' }
const songs: Track[] = ['a', 'b'].map((mid, i) => ({ mid, id: i + 1, title: mid, artist: 'artist', mediaMid: '', album: '', cover: '', duration: 10, vip: false }))
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent.trim() === name)
function setup(playlist?: Playlist) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const library = useLibraryStore(), selection = useTrackSelectionStore(), list = Symbol()
  library.profile = { uin: 'user', nickname: 'User', avatar: '' }
  library.view = 'playlist'; library.selected = source; library.playlists = [source]
  selection.select(list, songs, 'b', playlist)
  selection.select(list, songs, 'a', playlist, false, true)
  const app = createApp({ render: () => h(TrackBatchBar) })
  app.use(pinia)
  const element = document.createElement('div'); document.body.append(element)
  app.mount(element)
  return { app, library }
}
afterEach(() => { vi.clearAllMocks(); document.body.replaceChildren() })

it('sends the selected songs in display order to queue, download and the chosen real playlist', () => {
  const { app } = setup()
  try {
    button('下一首播放')!.click(); button('加入队列')!.click(); button('下载')!.click()
    expect(batch.enqueue.mock.calls).toEqual([[songs, true], [songs, false]])
    expect(batch.download).toHaveBeenCalledExactlyOnceWith(songs)
    const select = document.querySelector('select')!
    select.value = source.id; select.dispatchEvent(new Event('change'))
    expect(batch.changePlaylist).toHaveBeenCalledExactlyOnceWith('add', source.id, songs)
    expect(button('从歌单移除')).toBeUndefined()
  } finally { app.unmount() }
})

it('requires a separate confirmation to remove from the actual source playlist', async () => {
  const { app, library } = setup(source)
  try {
    button('从歌单移除')!.click(); await nextTick()
    const dialog = document.querySelector('dialog')!
    expect(dialog.open).toBe(true)
    expect(dialog.textContent).toContain('我的歌单')
    expect(batch.changePlaylist).not.toHaveBeenCalled()
    button('取消')!.click()
    expect(batch.changePlaylist).not.toHaveBeenCalled()
    button('从歌单移除')!.click(); await nextTick()
    button('确认移除')!.click()
    expect(batch.changePlaylist).toHaveBeenCalledExactlyOnceWith('remove', source.id, songs)
    library.profile = { uin: 'other', nickname: 'Other', avatar: '' }
    await nextTick()
    expect(document.querySelector('.track-batch')).toBeNull()
  } finally { app.unmount() }
})
