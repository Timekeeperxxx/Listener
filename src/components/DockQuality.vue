<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ChevronDown } from '@lucide/vue'
import { audioQualities } from '../lib/preferences'
import { usePlayerStore } from '../stores/player'

const player = usePlayerStore()
const panelId = useId()
const control = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const selection = ref<HTMLSelectElement>()
const open = ref(false)
const source = computed(() => player.cachedSource ? '音频缓存' : player.localSource ? '本地下载' : player.quality ? '在线流媒体' : '尚未取得音源')
const format = computed(() => {
  const label = player.quality.replace(/ · (?:本地|缓存)$/, '')
  return label === '128 kbps' || label === '320 kbps' ? `MP3 · ${label}` : label || '暂无格式信息'
})

async function toggle() {
  open.value = !open.value
  if (open.value) {
    await nextTick()
    selection.value?.focus({ preventScroll: true })
  }
}
function onEscape(event: KeyboardEvent) {
  if (!open.value) return
  event.stopPropagation()
  event.preventDefault()
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}
function setQuality(event: Event) {
  const audioQuality = (event.currentTarget as HTMLSelectElement).value as typeof player.settings.audioQuality
  player.updateSettings({ audioQuality })
}
watch(open, (visible, _, onCleanup) => {
  if (!visible) return
  const dismissOutside = (event: Event) => {
    if (!event.composedPath().includes(control.value!)) open.value = false
  }
  document.addEventListener('pointerdown', dismissOutside, true)
  document.addEventListener('focusin', dismissOutside, true)
  onCleanup(() => {
    document.removeEventListener('pointerdown', dismissOutside, true)
    document.removeEventListener('focusin', dismissOutside, true)
  })
})
</script>

<template>
  <div ref="control" class="dock-quality-control" @keydown.esc="onEscape">
    <button ref="trigger" type="button" class="dock-quality" aria-label="音质与音源" title="音质与音源"
      aria-haspopup="dialog" :aria-expanded="open" :aria-controls="panelId" @click="toggle">
      {{ player.localSource ? source : player.quality || '音质' }}
    </button>
    <section v-if="open" :id="panelId" class="dock-quality-panel glass-popover" role="dialog" aria-label="音质与音源">
      <strong>音质与音源</strong>
      <dl><dt>当前格式</dt><dd>{{ format }}</dd><dt>来源</dt><dd>{{ source }}</dd></dl>
      <label class="quality-preference">
        <span>首选音质</span>
        <span class="settings-select">
          <select ref="selection" :value="player.settings.audioQuality" @change="setQuality">
            <option v-for="quality in audioQualities" :key="quality.value" :value="quality.value">{{ quality.label }}</option>
          </select>
          <ChevronDown :size="14" aria-hidden="true" />
        </span>
      </label>
      <small>下一首生效，优先使用本地下载。</small>
    </section>
  </div>
</template>
