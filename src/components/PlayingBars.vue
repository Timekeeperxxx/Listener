<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'

defineProps<{ playing: boolean }>()
const element = ref<HTMLElement>()
const intersecting = ref(false)
const windowVisible = ref(!document.hidden)
let observer: IntersectionObserver
function updateVisibility() { windowVisible.value = !document.hidden }
onMounted(() => {
  observer = new IntersectionObserver(([entry]) => { intersecting.value = entry.isIntersecting })
  observer.observe(element.value!)
  document.addEventListener('visibilitychange', updateVisibility)
})
onBeforeUnmount(() => {
  observer.disconnect()
  document.removeEventListener('visibilitychange', updateVisibility)
})
</script>

<template>
  <span ref="element" class="playing-bars" :class="{ moving: playing && intersecting && windowVisible }" aria-hidden="true"><i></i><i></i><i></i></span>
</template>

<style scoped>
.playing-bars { width: 15px; height: 15px; display: inline-flex; align-items: end; justify-content: center; gap: 2px; padding-bottom: 2px; }
.playing-bars i { width: 2px; height: 8px; border-radius: 2px; background: var(--accent); transform-origin: bottom; }
.playing-bars i:nth-child(2) { height: 12px; }
.playing-bars i:nth-child(3) { height: 9px; }
@media (prefers-reduced-motion: no-preference) {
  .playing-bars i { animation: level 950ms ease-in-out infinite alternate paused; }
  .playing-bars i:nth-child(2) { animation-duration: 760ms; animation-delay: -280ms; }
  .playing-bars i:nth-child(3) { animation-delay: -440ms; }
  .playing-bars.moving i { animation-play-state: running; }
  [inert] .playing-bars.moving i { animation-play-state: paused; }
}
@keyframes level { from { transform: scaleY(.45); } to { transform: scaleY(1); } }
</style>
