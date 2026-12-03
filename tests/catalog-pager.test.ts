// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'
import CatalogPager from '../src/components/CatalogPager.vue'
import type { LoadState } from '../src/types'

const observers: { enter: () => void; disconnect: ReturnType<typeof vi.fn>; options: IntersectionObserverInit; observe: ReturnType<typeof vi.fn> }[] = []
let cleanup: () => void
beforeEach(() => {
  observers.length = 0
  vi.stubGlobal('IntersectionObserver', class {
    observe = vi.fn()
    disconnect = vi.fn()
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void, options: IntersectionObserverInit) {
      observers.push({ enter: () => callback([{ isIntersecting: true }]), options, observe: this.observe, disconnect: this.disconnect })
    }
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
async function mount() {
  const root = document.createElement('main')
  root.className = 'content-scroll'
  document.body.append(root)
  const visible = ref(true)
  const props = reactive({ state: 'ready' as LoadState, error: '', loaded: 30, total: 95, hasMore: true, manualOnly: false })
  const load = vi.fn()
  const app = createApp({ render: () => h(CatalogPager, { ...props, onLoad: load }) })
  app.provide('libraryVisible', visible)
  app.mount(root)
  cleanup = () => { app.unmount(); root.remove() }
  await nextTick()
  return { props, load, root, visible }
}
describe('catalog pagination', () => {
  it('observes the scroll container, requests once per intersection, and disconnects when a page is exhausted', async () => {
    const { props, root, load } = await mount()
    const first = observers[0]
    expect(first.options.root).toBe(root)
    expect(first.options.rootMargin).toBe('280px 0px')
    expect(first.observe.mock.calls[0][0]).toBe(root.querySelector('.catalog-pager'))
    first.enter(); first.enter()
    expect(load).toHaveBeenCalledTimes(1)
    props.state = 'loading'; await nextTick()
    expect(root.querySelector('button')?.disabled).toBe(true)
    props.loaded = 60; props.state = 'ready'; await nextTick()
    const next = observers[1]
    first.enter(); next.enter()
    expect(load).toHaveBeenCalledTimes(2)
    props.loaded = 95; props.hasMore = false; await nextTick()
    next.enter()
    expect(load).toHaveBeenCalledTimes(2)
    expect(root.textContent).toContain('已加载 95 / 95')
    expect(root.querySelector('button')).toBeNull()
  })
  it('keeps errors visible for explicit retry and discards observer deliveries while inactive', async () => {
    const { props, load, root, visible } = await mount()
    const first = observers[0]
    props.state = 'error'; props.error = '请求失败'; await nextTick()
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('请求失败')
    first.enter(); expect(load).not.toHaveBeenCalled()
    root.querySelector('button')!.click()
    expect(load).toHaveBeenCalledOnce()
    Object.assign(props, { state: 'ready', error: '' }); await nextTick()
    const second = observers[1]
    visible.value = false; await nextTick()
    second.enter(); expect(load).toHaveBeenCalledOnce()
    props.manualOnly = true; visible.value = true; await nextTick()
    expect(observers).toHaveLength(2)
    root.querySelector('button')!.click()
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('keeps an independent error visible and retryable when the ready page has no more items', async () => {
    const { props, load, root } = await mount()
    Object.assign(props, { state: 'ready', error: '分页数据不完整', loaded: 0, hasMore: false }); await nextTick()
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('分页数据不完整')
    const retry = root.querySelector('button')!
    expect(retry.textContent).toContain('重试')
    retry.click()
    expect(load).toHaveBeenCalledOnce()
  })
})
