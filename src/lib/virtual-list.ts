import { computed, nextTick, ref, watch, type Ref } from 'vue'

const threshold = 120
const overscan = 6

/** Indices are relative to the first data row; headers and content above it are excluded. */
export function virtualRange(count: number, height: number, viewportTop: number, viewportHeight: number) {
  if (count <= threshold) return { start: 0, end: count }
  const top = Math.max(0, Math.min(viewportTop, count * height))
  const start = Math.max(0, Math.floor(top / height) - overscan)
  const end = Math.min(count, Math.ceil(Math.max(0, viewportTop + viewportHeight) / height) + overscan)
  return { start, end }
}

export function useVirtualList<T>(items: () => T[], root: Ref<HTMLElement | undefined>, initialRowHeight: number) {
  const leading = ref<HTMLElement>()
  const rowHeight = ref(initialRowHeight)
  const top = ref(0), viewportHeight = ref(0)
  const enabled = computed(() => items().length > threshold)
  const range = computed(() => virtualRange(items().length, rowHeight.value, top.value, viewportHeight.value))
  const visible = computed(() => enabled.value ? items().slice(range.value.start, range.value.end) : items())
  const before = computed(() => range.value.start * rowHeight.value)
  const after = computed(() => (items().length - range.value.end) * rowHeight.value)
  const viewport = () => root.value?.closest<HTMLElement>('.queue-items, .content-scroll')

  function measure() {
    const scroller = viewport()
    if (!scroller || !leading.value || !scroller.clientHeight) return
    const row = root.value?.querySelector<HTMLElement>('[data-list-index]')
    if (row?.offsetHeight) rowHeight.value = row.offsetHeight
    top.value = scroller.getBoundingClientRect().top + scroller.clientTop - leading.value.getBoundingClientRect().top
    viewportHeight.value = scroller.clientHeight
  }

  watch([enabled, root], ([active], _, onCleanup) => {
    const scroller = viewport()
    if (!active || !scroller || !root.value) return
    let frame = 0
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure() })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(scroller)
    if (root.value !== scroller) observer.observe(root.value)
    measure()
    scroller.addEventListener('scroll', schedule, { passive: true })
    onCleanup(() => {
      scroller.removeEventListener('scroll', schedule)
      observer.disconnect()
      cancelAnimationFrame(frame)
    })
  }, { flush: 'post' })

  async function scrollToIndex(index: number, focus = false, block: ScrollLogicalPosition = 'nearest') {
    if (index < 0 || index >= items().length) return
    const scroller = viewport()
    if (enabled.value && scroller) {
      measure()
      const rowTop = index * rowHeight.value, rowBottom = rowTop + rowHeight.value
      if (rowTop < top.value) scroller.scrollTop += rowTop - top.value
      else if (rowBottom > top.value + viewportHeight.value) scroller.scrollTop += rowBottom - top.value - viewportHeight.value
      measure()
      await nextTick()
    }
    const row = root.value?.querySelector<HTMLElement>(`[data-list-index="${index}"]`)
    row?.scrollIntoView({ block })
    if (focus) row?.focus({ preventScroll: true })
  }

  function navigate(event: KeyboardEvent, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    let next: number
    switch (event.key) {
      case 'ArrowUp': next = Math.max(0, index - 1); break
      case 'ArrowDown': next = Math.min(items().length - 1, index + 1); break
      case 'Home': next = 0; break
      case 'End': next = items().length - 1; break
      default: return
    }
    event.preventDefault(); event.stopPropagation()
    void scrollToIndex(next, true)
  }
  return { leading, enabled, visible, range, before, after, navigate, scrollToIndex }
}
