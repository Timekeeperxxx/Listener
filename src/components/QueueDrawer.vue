<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ListMusic, X } from '@lucide/vue'
import { usePlayerStore } from '../stores/player'
import QueueList from './QueueList.vue'
import QueueSave from './QueueSave.vue'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; downloads: [] }>()
const player = usePlayerStore()
const panel = ref<HTMLElement>(), closeButton = ref<HTMLButtonElement>()
const list = ref<InstanceType<typeof QueueList>>()
let opener: HTMLElement | null = null

watch(() => props.open, async open => {
  if (open) {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    if (!props.open) return
    closeButton.value?.focus({ preventScroll: true })
    list.value?.scrollToCurrent()
  } else {
    const restoreFocus = panel.value?.contains(document.activeElement)
    list.value?.dismiss()
    if (restoreFocus) {
      const dockButton = document.querySelector<HTMLElement>('[aria-controls="playback-queue"]')
      const target = opener?.isConnected && opener !== document.body ? opener : dockButton
      target?.focus({ preventScroll: true })
    }
    opener = null
  }
}, { immediate: true })

function openDownloads() {
  emit('close')
  emit('downloads')
}
</script>

<template>
  <Transition name="queue-slide" @before-leave="el => el.setAttribute('inert', '')">
    <aside v-if="open" id="playback-queue" ref="panel" class="queue-drawer" aria-labelledby="queue-title">
      <div class="dialog-heading">
        <h2 id="queue-title">播放队列</h2>
        <button ref="closeButton" class="icon-button" aria-label="关闭待播列表" @click="emit('close')"><X :size="19" /></button>
      </div>
      <div class="queue-toolbar">
        <span class="queue-count">{{ player.queue.length }} 首歌曲</span>
        <QueueSave><button class="text-button" :disabled="player.queue.length <= (player.current ? 1 : 0)" title="清空待播，保留当前歌曲" @click="player.clearQueue">清空待播</button></QueueSave>
      </div>
      <p v-if="player.restored" class="queue-hint" role="status">已恢复上次队列与进度，点击播放继续。</p>
      <div v-if="!player.queue.length" class="empty-state"><ListMusic :size="34" :stroke-width="1.2" /><p>在歌曲列表中添加，或播放一首歌。</p></div>
      <QueueList ref="list" @downloads="openDownloads" />
    </aside>
  </Transition>
</template>
