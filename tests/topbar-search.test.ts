// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, type App } from 'vue'
import { createPinia } from 'pinia'
import TopbarSearch from '../src/components/TopbarSearch.vue'
import { useSearchStore } from '../src/stores/search'
import { api } from '../src/lib/api'
import type { SearchSuggestions } from '../src/types'

const matches: SearchSuggestions = {
  songs: [{ mid: 'song-mid', name: '晴天', credit: '周杰伦' }],
  artists: [{ mid: 'artist-mid', name: '周杰伦' }],
  albums: [{ mid: 'album-mid', name: '七里香', credit: '周杰伦' }],
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const flush = async () => { await Promise.resolve(); await nextTick() }
let app: App, root: HTMLDivElement, input: HTMLInputElement
let search: ReturnType<typeof useSearchStore>
const view = reactive({ term: '', local: false, owner: 'a', demo: false })
const onSearch = vi.fn(), onSong = vi.fn(), onArtist = vi.fn(), onAlbum = vi.fn()
async function type(term: string, composing = false) {
  input.value = term
  input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: composing }))
  await nextTick()
}
async function key(key: string, isComposing = false) {
  input.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true }))
  await nextTick()
}
function option(text: string) {
  return [...root.querySelectorAll<HTMLElement>('[role=option]')].find(el => el.textContent?.includes(text))!
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(api, 'searchSuggestions').mockResolvedValue(matches)
  Object.assign(view, { term: '', local: false, owner: 'a', demo: false })
  const pinia = createPinia()
  search = useSearchStore(pinia)
  root = document.createElement('div')
  document.body.append(root)
  app = createApp({ render: () => h(TopbarSearch, {
    modelValue: view.term, 'onUpdate:modelValue': value => { view.term = value },
    local: view.local, owner: view.owner, demo: view.demo, onSearch, onSong, onArtist, onAlbum,
  }) })
  app.use(pinia).mount(root)
  input = root.querySelector('input')!
  input.focus()
})
afterEach(() => { app.unmount(); root.remove(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('topbar search suggestions', () => {
  it('debounces for 220ms and discards stale results and errors even within the next debounce', async () => {
    const first = deferred<SearchSuggestions>(), second = deferred<SearchSuggestions>()
    vi.mocked(api.searchSuggestions).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    await type('j')
    await vi.advanceTimersByTimeAsync(219)
    expect(api.searchSuggestions).not.toHaveBeenCalled()
    await type('jay')
    await vi.advanceTimersByTimeAsync(220)
    expect(api.searchSuggestions).toHaveBeenCalledExactlyOnceWith('jay')
    await type('周')
    first.resolve(matches); await flush()
    expect(option('晴天')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(220)
    await type('周杰伦')
    await vi.advanceTimersByTimeAsync(220)
    expect(option('晴天')).toBeTruthy()
    second.reject(new Error('old request')); await flush()
    expect(root.querySelector('[role=alert]')).toBeNull()
    expect(option('晴天')).toBeTruthy()
  })

  it('stops the old query during IME composition and fetches the committed text only once', async () => {
    await type('j')
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    await type('jie', true)
    await key('Enter', true)
    await key('Enter')
    await vi.advanceTimersByTimeAsync(400)
    expect(api.searchSuggestions).not.toHaveBeenCalled()
    expect(onSearch).not.toHaveBeenCalled()
    input.value = '杰'
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await type('杰')
    await key('Enter', true)
    expect(onSearch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(220)
    expect(api.searchSuggestions).toHaveBeenCalledExactlyOnceWith('杰')
  })

  it('closes on account change and never exposes the old response when the same term is used again', async () => {
    const pending = deferred<SearchSuggestions>()
    vi.mocked(api.searchSuggestions).mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ ...matches, albums: [] })
    await type('周')
    await vi.advanceTimersByTimeAsync(220)
    view.owner = 'b'; await nextTick()
    expect(input.getAttribute('aria-expanded')).toBe('false')
    input.click(); await nextTick()
    await vi.advanceTimersByTimeAsync(220)
    pending.resolve(matches); await flush()
    expect(api.searchSuggestions).toHaveBeenCalledTimes(2)
    expect(option('周杰伦')).toBeTruthy()
    expect(option('七里香')).toBeUndefined()
  })

  it('filters favorites locally and keeps the HTML demo explicit', async () => {
    view.local = true; await nextTick()
    await type('周')
    await key('Enter')
    await vi.advanceTimersByTimeAsync(300)
    expect(view.term).toBe('周')
    expect(root.querySelector('[role=listbox]')).toBeNull()
    expect(onSearch).not.toHaveBeenCalled()
    expect(api.searchSuggestions).not.toHaveBeenCalled()
    view.local = false; view.demo = true; await nextTick()
    input.click(); await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    expect(root.textContent).toContain('桌面版')
    expect(api.searchSuggestions).not.toHaveBeenCalled()
    option('搜索全部').click()
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('周')
  })

  it('renders stored history on empty focus, opens it from the keyboard and clears through the store', async () => {
    vi.spyOn(api, 'clearSearchHistory').mockResolvedValue(undefined)
    search.history = ['七里香', '晴天']; await nextTick()
    expect(root.textContent).toContain('最近搜索')
    await key('ArrowDown')
    await key('Enter')
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('七里香')
    input.focus(); await nextTick()
    root.querySelector<HTMLButtonElement>('.suggestions header button')!.click(); await flush()
    expect(api.clearSearchHistory).toHaveBeenCalledOnce()
    expect(option('晴天')).toBeUndefined()
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(root.querySelector('[role=listbox]')).toBeNull()
    expect(api.searchSuggestions).not.toHaveBeenCalled()
  })

  it('returns focus to the search input when Escape dismisses a focused history action', async () => {
    search.history = ['七里香']; await nextTick()
    const clear = root.querySelector<HTMLButtonElement>('.suggestions header button')!
    clear.focus()
    clear.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(root.querySelector('[role=listbox]')).toBeNull()
    expect(document.activeElement).toBe(input)
    expect(search.history).toEqual(['七里香'])
  })

  it('marks song searches explicitly, navigates artists and albums by MID, and preserves typed Enter', async () => {
    async function showMatches() {
      input.focus()
      await type('周')
      await vi.advanceTimersByTimeAsync(220)
    }
    await showMatches()
    await key('ArrowDown')
    expect(root.querySelector('[aria-selected=true]')?.textContent).toContain('搜索歌曲')
    expect(input.getAttribute('aria-activedescendant')).toBe(option('晴天').id)
    await key('Enter')
    expect(onSong).toHaveBeenCalledExactlyOnceWith('晴天 周杰伦')
    await showMatches()
    expect([...root.querySelectorAll('.suggestions h3')].map(heading => heading.textContent)).toEqual(['歌曲', '歌手', '专辑'])
    await key('ArrowDown')
    await key('ArrowDown')
    expect(root.querySelector('[role=group][aria-label="歌手"] [aria-selected=true]')?.textContent).toBe('周杰伦')
    await key('Enter')
    expect(onArtist).toHaveBeenCalledExactlyOnceWith('artist-mid')
    await showMatches()
    option('七里香').click()
    expect(onAlbum).toHaveBeenCalledExactlyOnceWith('album-mid')
    await showMatches()
    await key('Enter')
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('周')
  })

  it('distinguishes same-title songs by artist when opening song search', async () => {
    vi.mocked(api.searchSuggestions).mockResolvedValue({
      ...matches, songs: [{ mid: 'studio', name: '传奇', credit: '李健' }, { mid: 'cover', name: '传奇', credit: '王菲' }],
    })
    await type('传奇')
    await vi.advanceTimersByTimeAsync(220)
    const rows = root.querySelectorAll('[role=group][aria-label="歌曲"] [role=option]')
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('李健')
    expect(rows[1].textContent).toContain('王菲')
    await key('ArrowDown'); await key('ArrowDown'); await key('Enter')
    expect(onSong).toHaveBeenCalledExactlyOnceWith('传奇 王菲')
  })

  it('keeps an explicitly selected full search active when suggestions arrive', async () => {
    await type('周')
    await key('ArrowUp')
    await vi.advanceTimersByTimeAsync(220)
    expect(input.getAttribute('aria-activedescendant')).toBe(option('搜索全部').id)
    await key('Enter')
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('周')
    expect(onSong).not.toHaveBeenCalled()
  })

  it('shows a retryable error, closes on Escape or an outside click and cancels a pending query', async () => {
    vi.mocked(api.searchSuggestions).mockRejectedValueOnce(new Error('QQ 请求失败'))
    await type('周')
    await vi.advanceTimersByTimeAsync(220)
    const alert = root.querySelector('[role=alert]')!
    expect(alert.textContent).toContain('QQ 请求失败')
    alert.querySelector('button')!.click(); await flush()
    expect(option('晴天')).toBeTruthy()
    expect(root.querySelector('[role=alert]')).toBeNull()
    await key('Escape')
    expect(input.value).toBe('周')
    expect(root.querySelector('[role=listbox]')).toBeNull()
    await type('新')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(300)
    expect(root.querySelector('[role=listbox]')).toBeNull()
    expect(api.searchSuggestions).toHaveBeenCalledTimes(2)
  })
})
