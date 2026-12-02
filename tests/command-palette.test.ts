// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import CommandPalette from '../src/components/CommandPalette.vue'
import { filterCommands, paletteCommands } from '../src/lib/command-palette'

const context: Parameters<typeof paletteCommands>[0] = {
  signedIn: true, desktop: true, dark: false, menubarLyrics: false,
  playlists: [
    { id: 'mine', name: '夜晚的散步', cover: '', count: 3, kind: 'created' },
    { id: 'theirs', name: '收藏的爵士', cover: '', count: 0, kind: 'collected' },
    { id: 'public', name: '他人的公开歌单', cover: '', count: 1, kind: 'public' },
  ],
  saved: {
    artists: [{ mid: 'qq-artist', name: 'Piano Man', image: '' }],
    albums: [{ mid: 'qq-album', name: 'Album', cover: '', credit: '', artists: [], publishDate: '', albumType: '' }],
  },
}
let app: App
function openPanel() {
  const root = document.createElement('div'), close = vi.fn(), run = vi.fn()
  document.body.append(root)
  app = createApp(CommandPalette, { commands: paletteCommands(context), onClose: close, onRun: run })
  app.mount(root)
  const input = root.querySelector('input')!
  async function type(text: string) {
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
  }
  async function key(value: string, isComposing = false) {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, isComposing }))
    await nextTick()
  }
  return { root, input, type, key, run, close }
}
afterEach(() => { app?.unmount(); document.body.replaceChildren() })

describe('command palette', () => {
  it('matches nonconsecutive characters and returns the IDs of loaded account data', () => {
    const commands = paletteCommands(context)
    expect(filterCommands(commands, '夜散').map(c => c.target)).toEqual([{ kind: 'playlist', id: 'mine' }])
    expect(filterCommands(commands, 'Ｐ m').map(c => c.target)).toEqual([{ kind: 'artist', id: 'qq-artist' }])
    expect(filterCommands(commands, 'Album')[0]?.target).toEqual({ kind: 'album', id: 'qq-album' })
    expect(filterCommands(commands, '他人的公开歌单')).toHaveLength(0)
    const signedOut = paletteCommands({ ...context, signedIn: false, desktop: false })
    expect(signedOut.map(c => c.target.kind)).toEqual(['theme', 'settings'])
    expect(paletteCommands({ ...context, menubarLyrics: true }).find(c => c.target.kind === 'menubar')?.label).toBe('关闭菜单栏歌词')
  })

  it('searches QQ on direct Enter, including when a local playlist matches', async () => {
    const panel = openPanel()
    expect(panel.root.querySelector('dialog')?.open).toBe(true)
    expect(document.activeElement).toBe(panel.input)
    await panel.type('  夜散  ')
    await panel.key('Enter', true)
    expect(panel.run).not.toHaveBeenCalled()
    await panel.key('Enter')
    expect(panel.run).toHaveBeenCalledExactlyOnceWith({ kind: 'search', keyword: '夜散' })
    expect(panel.close).toHaveBeenCalledOnce()
  })

  it('uses arrow selection to jump to an actual playlist and can select the search row', async () => {
    const panel = openPanel()
    await panel.type('夜散')
    const selected = () => panel.root.querySelector('[aria-selected="true"]')?.textContent
    await panel.key('ArrowDown')
    expect(selected()).toContain('夜晚的散步')
    await panel.key('ArrowUp')
    expect(selected()).toContain('在 QQ 音乐中搜索')
    await panel.key('ArrowDown')
    await panel.key('Enter')
    expect(panel.run).toHaveBeenCalledExactlyOnceWith({ kind: 'playlist', id: 'mine' })
  })

  it('dismisses on Escape or a backdrop click without running a command', async () => {
    const panel = openPanel()
    await panel.key('Escape')
    expect(panel.close).toHaveBeenCalledOnce()
    panel.root.querySelector('dialog')!.showModal()
    panel.root.querySelector('dialog')!.click()
    expect(panel.close).toHaveBeenCalledTimes(2)
    expect(panel.run).not.toHaveBeenCalled()
  })
})
