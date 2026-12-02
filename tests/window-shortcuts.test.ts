// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { windowShortcut } from '../src/lib/window-shortcuts'

function keyOn(target: HTMLElement, key: string, code: string, pointer: Element | null = null, metaKey = false) {
  const event = new KeyboardEvent('keydown', { key, code, metaKey, bubbles: true })
  target.dispatchEvent(event)
  return windowShortcut(event, pointer, !!document.querySelector('#playback-queue'))
}
afterEach(() => document.body.replaceChildren())

describe('local playback shortcuts', () => {
  it('leaves Space to a keyboard-focused button and toggles after a pointer click', () => {
    const button = document.createElement('button')
    document.body.append(button)
    expect(keyOn(button, ' ', 'Space')).toBeUndefined()
    expect(keyOn(button, ' ', 'Space', button)).toBe('toggle')
  })
  it('maps transport, navigation and volume keys independently', () => {
    for (const [key, code, meta, action] of [
      ['[', 'BracketLeft', true, 'back'], ['ArrowLeft', 'ArrowLeft', true, 'previous'],
      ['ArrowRight', 'ArrowRight', true, 'next'], ['ArrowUp', 'ArrowUp', false, 'louder'],
      ['ArrowDown', 'ArrowDown', false, 'quieter'], ['m', 'KeyM', false, 'mute'], ['q', 'KeyQ', false, 'queue'],
    ] as const) expect(keyOn(document.body, key, code, null, meta)).toBe(action)
  })
  it('keeps navigation and search available with the drawer open and closes it before leaving lyrics', () => {
    document.body.innerHTML = '<main><button></button></main><aside id="playback-queue"><button></button></aside>'
    const browse = document.querySelector('main button') as HTMLButtonElement
    const close = document.querySelector('aside button') as HTMLButtonElement
    expect(keyOn(browse, 'f', 'KeyF', null, true)).toBe('search')
    expect(keyOn(browse, 'k', 'KeyK', null, true)).toBe('palette')
    expect(keyOn(browse, '[', 'BracketLeft', null, true)).toBe('back')
    expect(keyOn(browse, 'q', 'KeyQ')).toBe('queue')
    expect(keyOn(close, 'Escape', 'Escape')).toBe('queue')
    document.querySelector('aside')!.remove()
    expect(keyOn(browse, 'Escape', 'Escape')).toBe('escape')
  })
  it('leaves shortcuts to text fields, menus and modal dialogs above the drawer', () => {
    document.body.innerHTML = '<aside id="playback-queue"></aside><input/><div role="menu"><button></button></div>'
    const input = document.querySelector('input')!
    expect(keyOn(input, 'q', 'KeyQ')).toBeUndefined()
    expect(keyOn(input, 'k', 'KeyK', null, true)).toBe('palette')
    expect(keyOn(input, 'f', 'KeyF', null, true)).toBe('search')
    expect(keyOn(document.querySelector('button')!, 'Escape', 'Escape')).toBeUndefined()
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.open = true
    expect(keyOn(document.body, 'q', 'KeyQ')).toBeUndefined()
    expect(keyOn(dialog, 'Escape', 'Escape')).toBeUndefined()
    expect(keyOn(dialog, 'k', 'KeyK', null, true)).toBeUndefined()
  })
})
