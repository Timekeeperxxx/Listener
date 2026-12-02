// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createApp, h, nextTick, type App } from 'vue'
import TrackList from '../src/components/TrackList.vue'
import { useLibraryStore } from '../src/stores/library'
import { useTrackSelectionStore } from '../src/stores/track-selection'
import type { Track } from '../src/types'

vi.mock('../src/stores/player', () => ({ usePlayerStore: () => ({ toggle: vi.fn() }) }))
const tracks: Track[] = Array.from({ length: 6 }, (_, n) => ({
  id: n + 1, mid: 'song' + n, mediaMid: '', title: 'Song ' + n, artist: 'Artist', album: 'Album', cover: '', duration: 80, vip: false,
}))
let app: App | undefined
const pinia = () => { const instance = createPinia(); setActivePinia(instance); return instance }
const play = vi.fn(), actions = vi.fn()
function mount(siblings = false) {
  const root = document.createElement('div')
  document.body.append(root)
  const instance = pinia()
  const table = () => h(TrackList, { tracks, playing: false, onPlay: play, onActions: actions })
  app = createApp({ render: () => h('main', siblings ? [table(), table()] : [table()]) })
  app.use(instance); app.mount(root)
  return useTrackSelectionStore(instance)
}
function click(target: Element, options: MouseEventInit = {}) {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...options }))
}
const rows = () => document.querySelectorAll<HTMLElement>('.track-row')
beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { app?.unmount(); app = undefined; document.body.replaceChildren() })

describe('desktop track selection', () => {
  it('toggles with Command and extends from the anchor with Shift in either direction', async () => {
    const selection = mount()
    click(rows()[1]); click(rows()[3], { metaKey: true })
    expect(selection.items).toEqual([tracks[1], tracks[3]])
    click(rows()[1].querySelector('.track-title')!, { metaKey: true })
    expect(selection.items).toEqual([tracks[3]])
    click(rows()[4]); click(rows()[1].querySelector('.track-album button')!, { shiftKey: true })
    await nextTick()
    expect(selection.items).toEqual(tracks.slice(1, 5))
    expect(document.querySelectorAll('.track-row[aria-selected="true"]')).toHaveLength(4)
    click(rows()[5], { shiftKey: true })
    expect(selection.items).toEqual(tracks.slice(4))
    rows()[5].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(selection.items).toEqual([])
  })

  it('keeps double-click playback and the individual context menu while multiple tracks are selected', () => {
    const selection = mount()
    click(rows()[0]); click(rows()[3], { metaKey: true })
    rows()[3].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(actions.mock.calls[0]?.[0].track.mid).toBe(tracks[3].mid)
    expect(selection.items).toEqual([tracks[0], tracks[3]])
    click(rows()[4].querySelector('.track-title')!)
    rows()[4].querySelector('.track-title')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(play).toHaveBeenCalledWith(tracks[4])
    expect(selection.items).toEqual([tracks[4]])
  })

  it('isolates lists on the same page and clears selection when switching views or accounts', () => {
    const selection = mount(true), library = useLibraryStore()
    library.profile = { uin: 'a', nickname: 'A', avatar: '' }
    click(rows()[0]); click(rows()[1], { metaKey: true })
    click(rows()[8], { shiftKey: true })
    expect(selection.items).toEqual([tracks[2]])
    click(rows()[9], { metaKey: true })
    library.view = 'downloads'
    expect(selection.items).toEqual([])
    click(rows()[2]); click(rows()[3], { metaKey: true })
    library.profile = { uin: 'b', nickname: 'B', avatar: '' }
    expect(selection.items).toEqual([])
  })

  it('includes off-screen tracks in a Shift range and preserves IDs when a page is appended', () => {
    pinia()
    const selection = useTrackSelectionStore(), list = Symbol()
    const many = Array.from({ length: 1000 }, (_, i) => ({ ...tracks[0], mid: String(i) }))
    selection.select(list, many, '8')
    selection.select(list, many, '920', undefined, true)
    expect(selection.items).toEqual(many.slice(8, 921))
    selection.updateRows(list, [...many, tracks[0]])
    expect(selection.items).toHaveLength(913)
    selection.updateRows(list, many.slice(900))
    expect(selection.items).toEqual(many.slice(900, 921))
  })
})
