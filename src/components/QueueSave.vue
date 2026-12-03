<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useLibraryStore } from '../stores/library'
import { usePlayerStore } from '../stores/player'

const library = useLibraryStore(), player = usePlayerStore()
const editing = ref(false), name = ref('')
const field = ref<HTMLInputElement>(), trigger = ref<HTMLButtonElement>()
const reason = computed(() => {
  if (!library.profile) return '登录后可将队列存为歌单'
  if (library.profile.offline) return '离线时无法保存到 QQ 音乐'
  if (library.loginOpen) return '请先完成账户切换'
  if (!player.queue.length) return '队列中还没有歌曲'
  return ''
})
const report = computed(() => library.queueSaveReport)
const remaining = computed(() => report.value ? report.value.total - report.value.confirmed.length - report.value.failed.length : 0)

async function edit() {
  name.value = ''
  editing.value = true
  await nextTick()
  field.value?.focus()
}
function closeForm() {
  editing.value = false
  void nextTick(() => trigger.value?.focus())
}
function submit() {
  if (!name.value.trim() || reason.value || library.mutationBusy) return
  closeForm()
  void library.saveQueueAsPlaylist(name.value, player.queue)
}
</script>

<template>
  <div class="queue-save">
    <div class="queue-save-actions">
      <button ref="trigger" type="button" class="text-button" :disabled="!!reason || library.mutationBusy || editing"
        :title="reason || '将当前队列保存到 QQ 音乐'" @click="edit">存为歌单</button>
      <slot />
    </div>
    <small v-if="reason && (!library.profile || library.profile.offline)" class="queue-save-note">{{ reason }}</small>
    <form v-if="editing" class="queue-save-form" @submit.prevent="submit" @keydown.esc.stop.prevent="closeForm">
      <label>新歌单名称<input ref="field" v-model="name" required maxlength="100" /></label>
      <div class="queue-save-actions"><button type="button" class="text-button" @click="closeForm">取消</button>
        <button class="button primary" :disabled="!name.trim() || !!reason || library.mutationBusy">创建并保存</button></div>
    </form>
    <div v-if="report && !editing" class="queue-save-result">
      <p :role="report.error || report.failed.length ? 'alert' : 'status'">「{{ report.name }}」{{ report.running ? '正在保存' : '已确认' }} {{ report.confirmed.length }}/{{ report.total }} 首<span v-if="report.failed.length">，{{ report.failed.length }} 首未确认</span><span v-if="!report.running && remaining">，{{ remaining }} 首未尝试</span></p>
      <p v-if="report.error" role="alert">{{ report.error }}</p>
      <details v-if="report.failed.length">
        <summary>查看逐首结果</summary>
        <ul><li v-for="item in report.failed" :key="item.track.mid">{{ item.track.title }} · {{ item.track.artist }} — {{ item.reason }}</li>
          <li v-for="track in report.confirmed" :key="track.mid">{{ track.title }} · {{ track.artist }} — 已保存</li></ul>
      </details>
    </div>
  </div>
</template>

<style scoped>
.queue-save { min-width: 0; max-width: 100%; margin-inline-start: auto; }
.queue-save-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; justify-content: flex-end; }
.queue-save-note, .queue-save-result { font-size: 12px; color: var(--muted); }
.queue-save-form, .queue-save-result { margin-top: 8px; }
.queue-save-form label { display: grid; gap: 5px; font-size: 12px; }
.queue-save-form input { width: 100%; padding: 6px 8px; border: 1px solid var(--border); border-radius: 5px; background: var(--paper); color: var(--ink); }
.queue-save-form .queue-save-actions { margin-top: 6px; }
.queue-save-result { overflow: auto; max-height: 125px; }
.queue-save-result p { margin: 4px 0; overflow-wrap: anywhere; }
.queue-save-result [role=alert] { color: var(--error-ink); }
.queue-save-result summary { cursor: pointer; }
.queue-save-result ul { margin: 4px 0; padding-inline-start: 16px; }
</style>
