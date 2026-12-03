// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, ref } from 'vue'
import { createPinia } from 'pinia'
import QueueDrawer from '../src/components/QueueDrawer.vue'
import type { Track } from '../src/types'

vi.mock('../src/stores/player', () => ({ usePlayerStore: () => player }))
const track = (mid: string): Track => ({ id: 1, mid, mediaMid: mid, title: mid, artist: 'Artist', album: 'Album', cover: '', duration: 60, vip: false })
const current = track('current')
const player = reactive({ current, playing: false, queue: [track('first'), current], currentIndex: 1, clearQueue: () => { player.queue = [current] } })

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks() })

it('scrolls to the playing row on open and keeps the main page usable for live queue edits', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const open = ref(false)
  const app = createApp(defineComponent(() => () => h('div', [
    h('main', [
      h('button', { id: 'trigger', 'aria-controls': 'playback-queue', onClick: () => { open.value = true } }, '打开队列'),
      h('button', { id: 'add', onClick: () => player.queue.push(track('added')) }, '加入待播'),
    ]),
    h(QueueDrawer, { open: open.value, onClose: () => { open.value = false } }),
  ])))
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
  app.use(createPinia())
  app.mount(root)
  try {
    const trigger = root.querySelector<HTMLButtonElement>('#trigger')!
    trigger.focus()
    trigger.click()
    await nextTick(); await nextTick()
    const panel = root.querySelector<HTMLElement>('aside[aria-labelledby="queue-title"]')!
    expect(root.querySelector('dialog,[aria-modal="true"]')).toBeNull()
    expect(scroll.mock.contexts).toContain(panel.querySelector('.queue-row.current'))
    expect(document.activeElement).toBe(panel.querySelector('[aria-label="关闭待播列表"]'))
    const add = root.querySelector<HTMLButtonElement>('#add')!
    add.focus()
    add.click()
    await nextTick()
    expect(document.activeElement).toBe(add)
    expect(panel.querySelector('.queue-count')?.textContent).toContain('3 首')
    expect(panel.querySelector('.queue-row:last-child')?.textContent).toContain('added')
    panel.querySelector<HTMLButtonElement>('[title^="清空待播"]')!.click()
    await nextTick()
    expect([...panel.querySelectorAll('.queue-track strong')].map(row => row.textContent)).toEqual(['current'])
    const close = panel.querySelector<HTMLButtonElement>('[aria-label="关闭待播列表"]')!
    close.focus()
    close.click()
    await nextTick()
    expect(open.value).toBe(false)
    expect(document.activeElement).toBe(trigger)
  } finally { app.unmount() }
})
