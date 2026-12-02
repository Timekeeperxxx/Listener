<script setup lang="ts">
import { ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Pause, Play, X } from '@lucide/vue'
import CoverArt from './CoverArt.vue'
import PlayingBars from './PlayingBars.vue'
import TrackActions from './TrackActions.vue'
import { formatTime } from '../lib/format'
import { useVirtualList } from '../lib/virtual-list'
import { useLibraryStore } from '../stores/library'
import { usePlayerStore } from '../stores/player'
import type { Track } from '../types'

const emit = defineEmits<{ downloads: [] }>()
const player = usePlayerStore(), library = useLibraryStore()
const root = ref<HTMLElement>(), menu = ref<InstanceType<typeof TrackActions>>()
const selected = ref(''), dragged = ref(''), dropIndex = ref(-1)
const { leading, enabled, visible, range, before, after, navigate, scrollToIndex } = useVirtualList(() => player.queue, root, 54)

function openMenu(track: Track, event: MouseEvent | KeyboardEvent) {
  selected.value = track.mid
  const point = event instanceof MouseEvent ? { x: event.clientX, y: event.clientY } : undefined
  void menu.value?.open({ track, tracks: player.queue, anchor: event.currentTarget as HTMLElement, point })
}
function dragStart(mid: string, event: DragEvent) {
  if (!event.dataTransfer) return
  dragged.value = mid
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', mid)
}
function dragOver(index: number, event: DragEvent) {
  if (!dragged.value || !event.dataTransfer) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  dropIndex.value = index
}
function endDrag() { dragged.value = ''; dropIndex.value = -1 }
function drop(index: number, event: DragEvent) {
  if (!dragged.value) return
  event.preventDefault()
  const from = player.queue.findIndex(track => track.mid === dragged.value)
  if (from !== -1) player.moveInQueue(dragged.value, index - from)
  endDrag()
}
function dismiss() { menu.value?.close(false); endDrag() }
watch(() => library.profile?.uin, () => { selected.value = ''; dismiss() }, { flush: 'sync' })
defineExpose({ scrollToCurrent: () => scrollToIndex(player.currentIndex), dismiss })
</script>

<template>
  <div ref="root" class="queue-items">
    <div v-if="enabled" ref="leading" aria-hidden="true" :style="{ height: before + 'px' }"></div>
    <div v-for="(track, index) in visible" :key="track.mid" class="queue-row" :data-list-index="range.start + index"
      :class="{ current: player.current?.mid === track.mid, selected: selected === track.mid, 'drop-target': dropIndex === range.start + index && dragged !== track.mid }"
      tabindex="0" draggable="true" @dragstart="dragStart(track.mid, $event)" @dragover="dragOver(range.start + index, $event)"
      @drop="drop(range.start + index, $event)" @dragend="endDrag" @contextmenu.prevent="openMenu(track, $event)" @keydown.shift.f10.self.prevent.stop="openMenu(track, $event)"
      @click="selected = track.mid" @dblclick="player.play(track)"
      @keydown.self="navigate($event, range.start + index)" @keydown.enter.self.prevent.stop="player.play(track)">
      <div class="queue-play">
        <button class="queue-index track-index" :aria-label="`${player.current?.mid === track.mid && player.playing ? '暂停' : '播放'} ${track.title}`"
          @click.stop="player.current?.mid === track.mid ? player.toggle() : player.play(track)" @dblclick.stop>
          <span class="track-normal-icon"><PlayingBars v-if="player.current?.mid === track.mid" :playing="player.playing"/><span v-else>{{ range.start + index + 1 }}</span></span>
          <span class="track-hover-icon"><Pause v-if="player.current?.mid === track.mid && player.playing" :size="13" fill="currentColor"/><Play v-else :size="13" fill="currentColor"/></span>
        </button>
        <CoverArt :src="track.cover" />
        <span class="queue-track"><strong>{{ track.title }}</strong><small>{{ track.artist }}<span v-if="player.nextMid === track.mid" class="queue-next">下一首</span></small></span>
        <span class="queue-duration">{{ formatTime(track.duration) }}</span>
      </div>
      <div class="queue-actions" @click.stop @dblclick.stop>
        <button class="icon-button small" :disabled="range.start + index === 0" :aria-label="`上移 ${track.title}`" title="上移" @click="player.moveInQueue(track.mid, -1)"><ArrowUp :size="14" /></button>
        <button class="icon-button small" :disabled="range.start + index === player.queue.length - 1" :aria-label="`下移 ${track.title}`" title="下移" @click="player.moveInQueue(track.mid, 1)"><ArrowDown :size="14" /></button>
        <button class="icon-button small" :disabled="player.current?.mid === track.mid" :aria-label="`移除 ${track.title}`" :title="player.current?.mid === track.mid ? '保留当前歌曲' : '从队列移除'" @click="player.removeFromQueue(track.mid)"><X :size="14" /></button>
      </div>
    </div>
    <div v-if="enabled" aria-hidden="true" :style="{ height: after + 'px' }"></div>
  </div>
  <TrackActions ref="menu" queue @downloads="emit('downloads')" />
</template>

<style scoped>
.queue-row.drop-target { outline: 2px solid var(--accent); outline-offset: -2px; }
</style>
