<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Download, ListEnd, ListStart, X } from '@lucide/vue'
import { useLibraryStore } from '../stores/library'
import { useTrackBatchStore } from '../stores/track-batch'
import { useTrackSelectionStore } from '../stores/track-selection'
import type { Track } from '../types'

const library = useLibraryStore(), selection = useTrackSelectionStore(), batch = useTrackBatchStore()
const online = computed(() => !!library.profile && !library.profile.offline)
const destinations = computed(() => library.playlists.filter(item => item.kind === 'created'))
const removable = computed(() => library.view === 'playlist' && library.selected?.kind === 'created' &&
  library.selected.id === selection.removable?.id ? library.selected : undefined)
const confirm = ref<HTMLDialogElement>()
const pending = ref<{ id: string; name: string; tracks: Track[] }>()
const status = computed(() => {
  const result = batch.report
  if (!result) return ''
  const remaining = result.total - result.completed - result.skipped - result.failed.length
  const parts = [`已完成 ${result.completed}/${result.total} 首`]
  if (result.skipped) parts.push(`${result.skipped} 首已下载或已排队`)
  if (result.failed.length) parts.push(`${result.failed.length} 首失败`)
  if (!batch.busy && remaining > 0) parts.push(`${remaining} 首未尝试`)
  return parts.join('，')
})

function addTo(event: Event) {
  const select = event.currentTarget as HTMLSelectElement
  const id = select.value
  select.value = ''
  if (online.value && destinations.value.some(item => item.id === id)) {
    void batch.changePlaylist('add', id, selection.items)
  }
}
function askRemove() {
  if (!removable.value || !online.value || batch.busy) return
  pending.value = { id: removable.value.id, name: removable.value.name, tracks: [...selection.items] }
  confirm.value!.showModal()
}
function remove() {
  const target = pending.value
  confirm.value?.close()
  if (target && removable.value?.id === target.id && online.value) {
    void batch.changePlaylist('remove', target.id, target.tracks)
  }
}
watch([() => selection.owner, () => selection.ids, () => library.profile?.uin], () => {
  if (confirm.value?.open) confirm.value.close()
}, { flush: 'sync' })

function dismiss() {
  selection.clear()
  if (!batch.busy) batch.clearReport()
}
</script>

<template>
  <aside v-if="selection.items.length > 1 || batch.report" class="track-batch" aria-label="批量操作">
    <div v-if="selection.items.length > 1" class="batch-actions">
      <strong>已选 {{ selection.items.length }} 首</strong>
      <button type="button" @click="batch.enqueue(selection.items, true)"><ListStart :size="14" />下一首播放</button>
      <button type="button" @click="batch.enqueue(selection.items, false)"><ListEnd :size="14" />加入队列</button>
      <select aria-label="批量添加到歌单" :title="online ? '添加到自建歌单' : '登录并联网后可添加到歌单'"
        :disabled="!online || !destinations.length || library.mutationBusy || batch.busy" @change="addTo">
        <option value="" disabled selected>添加到歌单…</option>
        <option v-for="item in destinations" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
      <button type="button" :disabled="!online || batch.busy" @click="batch.download(selection.items)"><Download :size="14" />下载</button>
      <button v-if="removable" type="button" :disabled="!online || library.mutationBusy || batch.busy" @click="askRemove">从歌单移除</button>
      <button class="batch-close" type="button" aria-label="清除多选" @click="dismiss"><X :size="14" /></button>
    </div>
    <div v-if="batch.report" class="batch-result">
      <div class="batch-summary">
        <span role="status">{{ status }}</span>
        <button v-if="!batch.busy" class="batch-close" type="button" aria-label="关闭批量操作结果" @click="batch.clearReport"><X :size="14" /></button>
      </div>
      <span v-if="batch.report.error" role="alert">{{ batch.report.error }}</span>
      <details v-if="batch.report.failed.length">
        <summary>查看失败歌曲</summary>
        <ul><li v-for="item in batch.report.failed" :key="item.track.mid">{{ item.track.title }} · {{ item.track.artist }} — {{ item.reason }}</li></ul>
      </details>
    </div>
    <dialog ref="confirm" class="feature-dialog" aria-labelledby="batch-remove-title" @close="pending = undefined">
      <h2 id="batch-remove-title">从歌单移除歌曲</h2>
      <p class="feature-copy">确认从「{{ pending?.name }}」移除所选的 {{ pending?.tracks.length }} 首歌曲？</p>
      <div class="dialog-actions">
        <button type="button" class="button secondary" autofocus @click="confirm?.close()">取消</button>
        <button type="button" class="button primary danger" @click="remove">确认移除</button>
      </div>
    </dialog>
  </aside>
</template>

<style scoped>
.track-batch {
  position: fixed;
  z-index: 24;
  inset-inline: 12px;
  bottom: 96px;
  margin-inline: auto;
  width: max-content;
  max-width: calc(100% - 24px);
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  color: var(--ink);
  background: var(--dock);
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
  box-shadow: 0 4px 18px #0002;
  font-size: 12px;
}
@media (min-width: 860px) {
  .queue-open .track-batch { right: calc(var(--queue-width) + 16px); max-width: calc(100% - var(--queue-width) - 28px); }
}
.batch-actions, .batch-summary { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.batch-actions strong { margin-right: 4px; white-space: nowrap; }
.batch-actions button, .batch-actions select, .batch-close {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: inherit;
  padding: 5px 7px;
  border: 0;
  border-radius: 5px;
  color: var(--ink);
  background: var(--art-frame);
}
.batch-actions select { max-width: 11em; }
.batch-close { color: var(--muted); }
.batch-result { max-height: 120px; overflow: auto; overflow-wrap: anywhere; color: var(--muted); }
.batch-actions + .batch-result { margin-top: 6px; border-top: 1px solid var(--line); padding-top: 6px; }
.batch-summary { justify-content: space-between; }
.batch-result summary { cursor: pointer; }
.batch-result ul { margin: 4px 0; padding-left: 16px; }
.batch-result [role=alert] { color: var(--error-ink); }
</style>
