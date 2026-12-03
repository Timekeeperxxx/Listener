<script setup lang="ts">
import { ref } from 'vue'
import { RotateCcw } from '@lucide/vue'

const props = defineProps<{ scope: '全局' | '本首'; value: number; save: (value: number) => void | Promise<void> }>()
const saving = ref(false)
async function commit(value: number) {
  if (!Number.isFinite(value) || saving.value) return
  const bounded = Math.max(-5000, Math.min(5000, Math.round(value)))
  if (bounded === props.value) return
  saving.value = true
  try { await props.save(bounded) } finally { saving.value = false }
}
function inputChanged(event: Event) {
  const input = event.target as HTMLInputElement
  const number = input.valueAsNumber
  input.value = String(props.value)
  void commit(number)
}
</script>

<template>
  <div class="settings-number" role="group" :aria-label="scope + '歌词偏移'">
    <button class="settings-link" :disabled="saving || value <= -5000" :aria-label="scope + '歌词偏移减少 100 毫秒'" @click="commit(value - 100)">−100</button>
    <input type="number" min="-5000" max="5000" step="1" :value="value" :disabled="saving" :aria-label="scope + '歌词偏移毫秒'" @change="inputChanged" />
    <span>ms</span>
    <button class="settings-link" :disabled="saving || value >= 5000" :aria-label="scope + '歌词偏移增加 100 毫秒'" @click="commit(value + 100)">+100</button>
    <button class="settings-link" :disabled="saving || !value" :aria-label="'重置' + scope + '歌词偏移'" @click="commit(0)"><RotateCcw :size="14"/></button>
  </div>
</template>
