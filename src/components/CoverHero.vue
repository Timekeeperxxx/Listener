<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { sampleCoverHue } from '../lib/cover-color'

const props = defineProps<{ cover?: string }>()
const tint = ref<string>()
let revision = 0
function reset() { revision++; tint.value = undefined }
watch(() => props.cover, reset, { flush: 'sync' })
onBeforeUnmount(reset)

async function sample(event: Event) {
  const image = event.target
  if (!(image instanceof HTMLImageElement)) return
  const request = ++revision
  const hue = await sampleCoverHue(image)
  if (request === revision && image.isConnected) {
    tint.value = hue === undefined ? `url(${JSON.stringify(image.currentSrc)})` : `hsl(${hue} 45% 52%)`
  }
}
</script>

<template>
  <div :class="{ 'cover-tinted': tint }" :style="{ '--cover-tint': tint }"
    @load.capture="sample" @error.capture="reset"><slot /></div>
</template>

<style scoped>
.cover-tinted { position: relative; isolation: isolate; }
.cover-tinted::before {
  content: '';
  position: absolute;
  z-index: -1;
  pointer-events: none;
  inset: 0;
  background: var(--cover-tint) center / cover;
  opacity: .1;
  filter: blur(12px);
  -webkit-mask-image: radial-gradient(ellipse 66% 52% at 35% 50%, black, transparent);
  mask-image: radial-gradient(ellipse 66% 52% at 35% 50%, black, transparent);
}
.app-shell[data-theme=dark] .cover-tinted::before {
  opacity: .14;
}
</style>
