// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, reactive } from 'vue'
import { createPinia } from 'pinia'
import QueueList from '../src/components/QueueList.vue'
import { useLibraryStore } from '../src/stores/library'
import type { Track } from '../src/types'

vi.mock('../src/stores/player', () => ({ usePlayerStore: () => player }))
const songs: Track[] = Array.from({ length: 5 }, (_, id) => ({
  id, mid: String(id), mediaMid: '', title: 'Track ' + id, artist: 'Artist', album: 'Album', cover: '', duration: 120, vip: false,
}))
const player = reactive({ queue: songs, current: songs[1], playing: false, moveInQueue: vi.fn() })

afterEach(() => { vi.clearAllMocks(); document.body.replaceChildren() })

it('moves a dropped row by its distance, and cancels a drag belonging to a previous account', async () => {
  const pinia = createPinia(), app = createApp(QueueList), root = document.createElement('div')
  document.body.append(root); app.use(pinia); app.mount(root)
  try {
    const library = useLibraryStore(pinia)
    library.profile = { uin: 'a', nickname: 'A', avatar: '' }
    const nodes = root.querySelectorAll<HTMLElement>('.queue-row')
    const transfer = new DataTransfer()
    const drag = (type: string, index: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: transfer })
      nodes[index].dispatchEvent(event)
    }
    drag('dragstart', 4)
    expect(transfer.getData('text/plain')).toBe('4')
    drag('dragover', 1); drag('drop', 1)
    expect(player.moveInQueue).toHaveBeenCalledExactlyOnceWith('4', -3)

    drag('dragstart', 0)
    library.profile = { uin: 'b', nickname: 'B', avatar: '' }
    await nextTick()
    drag('drop', 4)
    expect(player.moveInQueue).toHaveBeenCalledTimes(1)
  } finally { app.unmount() }
})
