import { nextTick, onScopeDispose, ref, watch, type Ref } from 'vue'

// A returning playlist or catalog can grow after its first render as pages load.
export function useViewScroll(container: Ref<HTMLElement | undefined>, viewKey: () => string) {
  const positions = new Map<string, number>()
  let observer: ResizeObserver | undefined
  let returning = false
  let forgetPrevious = false
  let revision = 0
  const showBackToTop = ref(false)
  function updatePosition() { showBackToTop.value = (container.value?.scrollTop ?? 0) > 480 }
  watch(container, (el, _, onCleanup) => {
    updatePosition()
    el?.addEventListener('scroll', updatePosition, { passive: true })
    onCleanup(() => el?.removeEventListener('scroll', updatePosition))
  }, { flush: 'post' })
  function cancel() { revision++; observer?.disconnect(); observer = undefined }
  watch(viewKey, async (key, previous) => {
    const el = container.value
    if (!el) return
    if (!forgetPrevious) positions.set(previous, el.scrollTop)
    forgetPrevious = false
    const top = returning ? (positions.get(key) ?? 0) : 0
    returning = false
    cancel()
    const job = revision
    await nextTick()
    if (job !== revision) return
    function restore() {
      el!.scrollTop = top
      updatePosition()
      if (el!.scrollTop >= top - 1) cancel()
    }
    if (top && el.firstElementChild) {
      observer = new ResizeObserver(restore)
      observer.observe(el.firstElementChild)
    }
    restore()
  })
  onScopeDispose(cancel)
  return {
    showBackToTop,
    backToTop() {
      cancel()
      container.value?.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    },
    returning() { returning = true },
    reset() { cancel(); positions.clear(); returning = false; forgetPrevious = true },
    cancel,
  }
}
