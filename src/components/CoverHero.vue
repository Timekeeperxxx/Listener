<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { sampleCoverHue } from '../lib/cover-color'

const props = defineProps<{ cover?: string }>()
const hue = ref<number>()
let revision = 0
function reset() { revision++; hue.value = undefined }
watch(() => props.cover, reset, { flush: 'sync' })
onBeforeUnmount(reset)

async function sample(event: Event) {
  const image = event.target
  if (!(image instanceof HTMLImageElement)) return
  const request = ++revision
  const sampled = await sampleCoverHue(image)
  if (request === revision && image.isConnected) hue.value = sampled
}
</script>

<template>
  <div :class="{ 'cover-tinted': hue !== undefined }" :style="hue !== undefined ? { '--cover-hue': hue + 'deg' } : undefined"
    @load.capture="sample" @error.capture="reset"><slot /></div>
</template>

<style scoped>
.cover-tinted { position: relative; isolation: isolate; }
.cover-tinted::before {
  content: '';
  position: absolute;
  z-index: -1;
  pointer-events: none;
  inset: -6px -14px 0;
  border-radius: 12px;
  background: linear-gradient(to bottom, hsl(var(--cover-hue) 32% 85% / .5), transparent);
}
.app-shell[data-theme=dark] .cover-tinted::before {
  background: linear-gradient(to bottom, hsl(var(--cover-hue) 23% 32% / .45), transparent);
}
</style>
