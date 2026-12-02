export function windowShortcut(event: KeyboardEvent, pointerButton: Element | null, queueOpen: boolean) {
  if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey) return
  const target = event.target instanceof Element ? event.target : document.activeElement
  const key = event.key.toLowerCase()
  const dialog = target?.closest('dialog') ?? document.querySelector('dialog[open]')
  const editing = target?.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])')
  if (dialog || target?.closest('[role="menu"]')) return
  if ((event.metaKey || event.ctrlKey) && key === 'k') return 'palette'
  if ((event.metaKey || event.ctrlKey) && key === 'f') return 'search'
  if (editing) return
  if (event.metaKey || event.ctrlKey) {
    if (key === ',') return 'settings'
    if (!event.metaKey || event.ctrlKey) return
    if (key === '[') return 'back'
    if (key === 'arrowleft') return 'previous'
    if (key === 'arrowright') return 'next'
    return
  }
  if (key === 'escape' && !event.repeat) return queueOpen ? 'queue' : 'escape'
  if (event.code === 'Space') {
    const button = target?.closest('button,a,[role=button]')
    if (!event.repeat && (!button || button === pointerButton)) return 'toggle'
    return
  }
  if (key === 'arrowup') return 'louder'
  if (key === 'arrowdown') return 'quieter'
  if (key === 'arrowleft') return 'rewind'
  if (key === 'arrowright') return 'forward'
  if (event.repeat) return
  if (key === 'm') return 'mute'
  if (key === 'q') return 'queue'
  if (key === 'l') return 'lyrics'
}
