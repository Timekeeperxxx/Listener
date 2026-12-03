<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { computed, inject, ref, watch, type Ref } from 'vue'
import type { LoadState } from '../types'
const props = defineProps<{ state: LoadState; error: string; hasMore: boolean; loaded: number; total: number; manualOnly?: boolean }>()
const emit = defineEmits<{ load: [] }>()
const footer = ref<HTMLElement>()
const libraryVisible = inject<Ref<boolean> | null>('libraryVisible', null)
const failed = computed(() => props.state === 'error' || !!props.error)
const showButton = computed(() => props.hasMore || failed.value || props.state === 'loading')
const canObserve = computed(() => props.state === 'ready' && props.hasMore && !props.error && !props.manualOnly && libraryVisible?.value !== false)

// Re-observe after each page settles so a short list can fill a tall window.
// The sentinel is outside virtualized rows and always belongs to its own scroll view.
watch([footer, canObserve, () => props.loaded], ([element, enabled], _previous, cleanup) => {
  const root = element?.closest('.content-scroll')
  if (!element || !root || !enabled || typeof IntersectionObserver === 'undefined') return
  let armed = true
  const observer = new IntersectionObserver(entries => {
    if (!armed || !canObserve.value || !entries.some(entry => entry.isIntersecting)) return
    armed = false
    observer.disconnect()
    emit('load')
  }, { root, rootMargin: '280px 0px' })
  observer.observe(element)
  cleanup(() => { armed = false; observer.disconnect() })
}, { flush: 'post' })
</script>

<template>
  <div v-if="showButton || loaded" ref="footer" class="catalog-pager" aria-live="polite">
    <p v-if="error" class="catalog-error" role="alert">{{ error }}</p>
    <span v-if="loaded || total">已加载 {{ loaded }} / {{ total }}</span>
    <button v-if="showButton" class="text-button" :disabled="state === 'loading'" @click="emit('load')"><LoaderCircle v-if="state === 'loading'" :size="14" class="spinning" />{{ state === 'loading' ? '正在加载' : failed ? '重试' : '加载更多' }}</button>
  </div>
</template>
