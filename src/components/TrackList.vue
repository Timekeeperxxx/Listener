<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useVirtualList } from '../lib/virtual-list'
import { ListEnd, ListStart, MoreHorizontal, Pause, Play } from '@lucide/vue'
import CoverArt from './CoverArt.vue'
import PlayingBars from './PlayingBars.vue'
import FavoriteButton from './FavoriteButton.vue'
import { useTrackSelectionStore } from '../stores/track-selection'
import { usePlayerStore } from '../stores/player'
import { formatTime } from '../lib/format'
import type { Playlist, Track, TrackMenuTarget } from '../types'
import { artistNames } from '../lib/catalog'
const props = defineProps<{ tracks: Track[]; currentMid?: string; playing: boolean; compact?: boolean; coverPlayback?: boolean; removablePlaylist?: Playlist; resumeFromList?: boolean }>()
const emit = defineEmits<{ play: [track: Track, startAt?: number]; playNext: [track: Track]; enqueue: [track: Track]; actions: [target: TrackMenuTarget]; artist: [name: string, track: Track]; album: [track: Track] }>()
const player = usePlayerStore()
const selection = useTrackSelectionStore()
const list = Symbol('song list')
const selected = computed(() => selection.owner === list ? selection.ids : undefined)
function select(track: Track, event?: MouseEvent | KeyboardEvent) {
  selection.select(list, props.tracks, track.mid, props.removablePlaylist, event?.shiftKey, event?.metaKey)
}
// Command/Shift clicks select the row even when the pointer is on its artist or play button.
function selectModified(event: MouseEvent) {
  if (!event.shiftKey && !event.metaKey) return
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-list-index]') : null
  if (!row) return
  event.preventDefault()
  event.stopPropagation()
  select(props.tracks[Number(row.dataset.listIndex)]!, event)
}
function escape(event: KeyboardEvent) {
  if (selected.value?.size) {
    event.preventDefault()
    event.stopPropagation()
    selection.clear()
  }
}
watch(() => props.tracks, tracks => selection.updateRows(list, tracks), { flush: 'sync' })
const root = ref<HTMLElement>()
const currentIndex = computed(() => props.currentMid ? props.tracks.findIndex(track => track.mid === props.currentMid) : -1)
const hasCurrent = computed(() => currentIndex.value >= 0)
const locatedMid = ref<string>()
let highlightTimer: ReturnType<typeof setTimeout> | undefined
onMounted(() => root.value!.addEventListener('click', selectModified, true))
onBeforeUnmount(() => {
  clearTimeout(highlightTimer)
  root.value?.removeEventListener('click', selectModified, true)
  if (selection.owner === list) selection.clear()
})
const { leading, enabled, visible, range, before, after, navigate, scrollToIndex } = useVirtualList(() => props.tracks, root, 62)
function openActions(track: Track, event: MouseEvent | KeyboardEvent) {
  if (!selected.value?.has(track.mid)) select(track)
  const point = event instanceof MouseEvent && event.type === 'contextmenu' ? { x: event.clientX, y: event.clientY } : undefined
  emit('actions', { track, tracks: props.tracks, anchor: event.currentTarget as HTMLElement, point })
}
function scrollToCurrent() {
  if (!hasCurrent.value) return
  locatedMid.value = props.currentMid
  clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => { locatedMid.value = undefined }, 1500)
  return scrollToIndex(currentIndex.value, false, 'center')
}
defineExpose({ hasCurrent, scrollToCurrent })
function toggle(track: Track) {
  select(track)
  if (track.mid !== props.currentMid) emit('play', track)
  else if (props.resumeFromList && !props.playing) emit('play', track, player.time / 1000)
  else void player.toggle()
}
function playLabel(track: Track) { return `${track.mid === props.currentMid && props.playing ? '暂停' : '播放'} ${track.title}` }
</script>

<template>
  <div ref="root" class="track-table" :class="{ 'compact-tracks': compact }" role="grid" aria-multiselectable="true" @keydown.esc="escape" :aria-rowcount="enabled ? tracks.length + 1 : undefined" aria-label="歌曲列表">
    <div class="track-table-head track-grid" role="row"><span role="columnheader">#</span><span role="columnheader">歌曲</span><span role="columnheader" class="favorite-heading">喜欢</span><span role="columnheader" class="track-album-heading">专辑</span><span role="columnheader" class="track-duration">时长</span><span role="columnheader" class="track-actions-heading">操作</span></div>
    <div v-if="enabled" ref="leading" aria-hidden="true" :style="{ height: before + 'px' }"></div>
    <div v-for="(track, index) in visible" :data-list-index="range.start + index" :aria-rowindex="enabled ? range.start + index + 2 : undefined" @keydown.self="navigate($event, range.start + index)" @contextmenu.prevent="openActions(track, $event)" @keydown.shift.f10.self.prevent.stop="openActions(track, $event)" :key="track.mid" class="track-row track-grid" :class="{ 'track-current': track.mid === currentMid, 'track-located': track.mid === currentMid && track.mid === locatedMid, selected: selected?.has(track.mid) ?? false }" role="row" :aria-selected="selected?.has(track.mid) ?? false" tabindex="0" @mousedown.shift.prevent @click="select(track)" @dblclick="emit('play', track)" @keydown.enter.self.prevent.stop="emit('play', track)" @keydown.space.self.prevent.stop="select(track, $event)">
      <span role="gridcell">
        <button class="track-number track-index" :class="{ 'track-cover-index': coverPlayback }"
          :aria-label="playLabel(track)" @click.stop="toggle(track)" @dblclick.stop>
          <CoverArt v-if="coverPlayback" :src="track.cover"/>
          <span v-if="!coverPlayback || track.mid === currentMid" class="track-normal-icon">
            <PlayingBars v-if="track.mid === currentMid" :playing="playing"/><span v-else>{{ String(range.start + index + 1).padStart(2, '0') }}</span>
          </span>
          <span class="track-hover-icon"><Pause v-if="track.mid === currentMid && playing" :size="14" fill="currentColor"/><Play v-else :size="14" fill="currentColor"/></span>
        </button>
      </span>
      <span role="gridcell" class="track-primary">
        <button v-if="!coverPlayback" class="track-cover-play" :aria-label="`选中 ${track.title}`" @click.stop="select(track)" @dblclick.stop="emit('play', track)"><CoverArt :src="track.cover"/></button>
        <span class="track-names">
          <button class="track-title" :title="track.title" @click.stop="select(track)" @dblclick.stop="emit('play', track)" @keydown.enter.prevent.stop="emit('play', track)">{{ track.title }} <span v-if="track.vip" class="vip-label">VIP</span></button>
          <span class="track-artist" :title="track.artist" @dblclick.stop>
            <template v-for="(name, i) in artistNames(track)" :key="name"><span v-if="i"> / </span><button class="metadata-link" @click.stop="emit('artist', name, track)">{{ name }}</button></template>
          </span>
        </span>
      </span>
      <span class="favorite-cell" role="gridcell" @dblclick.stop><FavoriteButton :track="track"/></span>
      <span class="track-album" role="gridcell" @dblclick.stop><button v-if="track.album" class="metadata-link" @click.stop="emit('album', track)">{{ track.album }}</button><span v-else>—</span></span><span role="gridcell" class="track-duration">{{ formatTime(track.duration) }}</span>
      <span role="gridcell" class="track-actions" @click.stop @dblclick.stop><button class="icon-button small" :aria-label="`下一首播放 ${track.title}`" title="下一首播放" @click="emit('playNext', track)"><ListStart :size="16"/></button><button class="icon-button small" :aria-label="`加入队列 ${track.title}`" title="加入播放队列" @click="emit('enqueue', track)"><ListEnd :size="16"/></button><button class="icon-button small" :aria-label="`更多操作 ${track.title}`" title="更多操作" aria-haspopup="menu" aria-expanded="false" @click="openActions(track, $event)"><MoreHorizontal :size="16"/></button></span>
    </div>
    <div v-if="enabled" aria-hidden="true" :style="{ height: after + 'px' }"></div>
  </div>
</template>
