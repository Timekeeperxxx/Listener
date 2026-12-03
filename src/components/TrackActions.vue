<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { ChevronLeft, ChevronRight, Download, Heart, ListEnd, ListMusic, ListPlus, ListStart, LoaderCircle, Pause, Play, Plus, Trash2, X } from '@lucide/vue'
import { useLibraryStore } from '../stores/library'
import { useDownloadsStore } from '../stores/downloads'
import { usePlayerStore } from '../stores/player'
import { positionMenu, positionPointMenu, positionSubmenu } from '../lib/menu-position'
import type { Track, TrackMenuTarget } from '../types'
const props = defineProps<{ queue?: boolean; playFromList?: (track: Track, startAt?: number) => void }>()
const emit = defineEmits<{ downloads: [] }>()
const library = useLibraryStore(), downloads = useDownloadsStore(), player = usePlayerStore()
const context = shallowRef<TrackMenuTarget | null>(null)
const host = ref<HTMLElement>(), panel = ref<HTMLElement>(), subPanel = ref<HTMLElement>()
const addTrigger = ref<HTMLButtonElement>(), downloadTrigger = ref<HTMLButtonElement>()
const submenu = ref<'playlists' | 'download' | null>(null)
const positioned = ref(false), subPositioned = ref(false), opensLeft = ref(false)
const location = ref({ left: 0, top: 0 }), subLocation = ref({ left: 0, top: 0 })
const addingTo = ref<string | null>(null)
const feedback = ref(''), feedbackError = ref(false)
let feedbackTimer: ReturnType<typeof setTimeout> | undefined
let accountEpoch = 0
const targets = computed(() => library.playlists.filter(item => item.kind === 'created'))
const isCurrentPlaying = computed(() => context.value?.track.mid === player.current?.mid && player.playing)
const isLiked = computed(() => !!context.value && library.likedMids.has(context.value.track.mid))
const online = computed(() => !!library.profile && !library.profile.offline)
const downloading = computed(() => downloads.jobs.some(job => job.track.mid === context.value?.track.mid && job.state !== 'error'))
const menuStyle = computed(() => ({ left: `${location.value.left}px`, top: `${location.value.top}px`, visibility: positioned.value ? 'visible' as const : 'hidden' as const }))
const submenuStyle = computed(() => ({ left: `${subLocation.value.left}px`, top: `${subLocation.value.top}px`, visibility: subPositioned.value ? 'visible' as const : 'hidden' as const }))
const items = (element: HTMLElement) => Array.from(element.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled),button[role="menuitemcheckbox"]:not(:disabled)'))
function notify(message: string, error = false) { clearTimeout(feedbackTimer); feedback.value = message; feedbackError.value = error; if (!error) feedbackTimer = setTimeout(() => { feedback.value = '' }, 3200) }
function close(restoreFocus = true) {
  const anchor = context.value?.anchor
  context.value = null; submenu.value = null; positioned.value = false
  if (anchor) { anchor.setAttribute('aria-expanded', 'false'); if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true }) }
}
async function open(target: TrackMenuTarget) {
  if (!target.point && context.value?.anchor === target.anchor) { close(); return }
  close(false)
  context.value = target; library.mutationError = ''; submenu.value = null; positioned.value = false
  target.anchor.setAttribute('aria-expanded', 'true')
  await nextTick()
  if (context.value !== target) return
  const size = panel.value!.getBoundingClientRect(), viewport = { width: innerWidth, height: innerHeight }
  const point = target.point ? positionPointMenu(target.point, size, viewport) : positionMenu(target.anchor.getBoundingClientRect(), size, viewport)
  location.value = relativeToHost(point)
  positioned.value = true
  await nextTick()
  if (context.value === target) items(panel.value!)[0]!.focus({ preventScroll: true })
}
// Position menus relative to their host, including during the drawer transition.
function relativeToHost(point: { left: number; top: number }) {
  const origin = host.value!.getBoundingClientRect()
  return { left: point.left - origin.left, top: point.top - origin.top }
}
async function showSubmenu(kind: 'playlists' | 'download', focus = false) {
  submenu.value = kind; subPositioned.value = false
  await nextTick()
  if (!context.value || submenu.value !== kind) return
  const trigger = kind === 'playlists' ? addTrigger.value! : downloadTrigger.value!
  const result = positionSubmenu(panel.value!.getBoundingClientRect(), trigger.getBoundingClientRect(), subPanel.value!.getBoundingClientRect(), { width: innerWidth, height: innerHeight })
  subLocation.value = relativeToHost(result); opensLeft.value = result.opensLeft; subPositioned.value = true
  await nextTick()
  if (focus && context.value && submenu.value === kind) (items(subPanel.value!)[0] ?? subPanel.value!).focus({ preventScroll: true })
}
function hideSubmenu() { submenu.value = null }
function outside(event: Event) {
  if (context.value && !host.value!.contains(event.target as Node) && (context.value.point || !context.value.anchor.contains(event.target as Node))) close(false)
}
function scroll(event: Event) { if (context.value && !host.value!.contains(event.target as Node)) close(false) }
function dismiss() { close(false) }
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); close(); return }
  if (event.key === 'Tab') { close(); return }
  if (event.key === 'ArrowRight' && (event.target === addTrigger.value || event.target === downloadTrigger.value)) { event.preventDefault(); void showSubmenu(event.target === addTrigger.value ? 'playlists' : 'download', true); return }
  if (event.key === 'ArrowLeft' && submenu.value) { event.preventDefault(); const trigger = submenu.value === 'playlists' ? addTrigger.value! : downloadTrigger.value!; hideSubmenu(); trigger.focus({ preventScroll: true }); return }
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const container = (event.target as HTMLElement).closest<HTMLElement>('[role="menu"]')!
  const buttons = items(container)
  if (!buttons.length) return // An empty playlist submenu has no actionable destination.
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1) : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
  buttons[next]!.focus({ preventScroll: true }); buttons[next]!.scrollIntoView({ block: 'nearest' })
}
function play() {
  const target = context.value!
  if (!props.queue && props.playFromList && !isCurrentPlaying.value) {
    props.playFromList(target.track, target.track.mid === player.current?.mid ? player.time / 1000 : 0)
  } else if (target.track.mid === player.current?.mid) void player.toggle()
  else {
    if (target.sequential && player.shuffle) player.setShuffle(false)
    void player.play(target.track, props.queue ? undefined : target.tracks)
  }
  close()
}
function enqueue(next: boolean) { player.enqueue(context.value!.track, next); close() }
async function like() { const target = context.value!, epoch = accountEpoch; await library.toggleLike(target.track); if (epoch === accountEpoch && context.value === target && !library.favoriteError) close() }
async function mutate(id: string, name: string, add: boolean) {
  const target = context.value!, epoch = accountEpoch
  addingTo.value = id
  try {
    const success = await library.mutate(add ? 'add' : 'remove', id, null, target.track)
    if (epoch !== accountEpoch) return
    if (success) { notify(add ? `已添加到“${name}”` : '已从歌单移除'); if (context.value === target) close() }
    else if (library.mutationError) notify(library.mutationError, true)
  } finally { if (epoch === accountEpoch) addingTo.value = null }
}
async function download() {
  const target = context.value!, epoch = accountEpoch
  const pending = downloads.start(target.track)
  notify(`已加入下载队列：${target.track.title}`); close()
  await pending
  if (epoch !== accountEpoch) return
  const failed = downloads.jobs.find(job => job.track.mid === target.track.mid && job.state === 'error')
  if (failed) notify(failed.error, true)
  else if (downloads.records.some(record => record.track.mid === target.track.mid)) notify(`下载完成：${target.track.title}`)
}
function showDownloads() { close(); emit('downloads') }
watch(() => library.profile?.uin, () => { accountEpoch++; close(false); addingTo.value = null; feedback.value = ''; clearTimeout(feedbackTimer) }, { flush: 'sync' })
onMounted(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('focusin', outside); document.addEventListener('scroll', scroll, true); window.addEventListener('resize', dismiss); window.addEventListener('blur', dismiss) })
onUnmounted(() => { close(false); clearTimeout(feedbackTimer); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside); document.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', dismiss); window.removeEventListener('blur', dismiss) })
defineExpose({ open, close })
</script>

<template>
  <div v-if="context" ref="host" class="track-menu-host" @keydown.stop="keyboard" @contextmenu.prevent>
    <div ref="panel" class="glass-popover track-context-menu" role="menu" :aria-label="`${context.track.title} 的更多操作`" :style="menuStyle">
      <button class="track-menu-item" role="menuitem" @pointerenter="hideSubmenu" @click="play"><Pause v-if="isCurrentPlaying" :size="17"/><Play v-else :size="17"/><span>{{ isCurrentPlaying ? '暂停' : '播放' }}</span></button>
      <button class="track-menu-item" role="menuitem" @pointerenter="hideSubmenu" @click="enqueue(true)"><ListStart :size="17"/><span>下一首播放</span></button>
      <button class="track-menu-item" role="menuitem" @pointerenter="hideSubmenu" @click="enqueue(false)"><ListEnd :size="17"/><span>加入播放队列</span></button>
      <div class="track-menu-separator" role="separator"></div>
      <button class="track-menu-item" role="menuitemcheckbox" :aria-checked="isLiked" :disabled="!online || library.likedState === 'loading' || library.mutationBusy" @pointerenter="hideSubmenu" @click="like"><Heart :size="17" :fill="isLiked ? 'currentColor' : 'none'"/><span>{{ isLiked ? '取消喜欢' : '我喜欢' }}</span></button>
      <button ref="addTrigger" class="track-menu-item" :class="{ expanded: submenu === 'playlists' }" role="menuitem" aria-haspopup="menu" :aria-expanded="submenu === 'playlists'" :disabled="!online" @pointerenter="showSubmenu('playlists')" @click="showSubmenu('playlists', true)"><Plus :size="17"/><span>添加到</span><ChevronLeft v-if="submenu === 'playlists' && opensLeft" class="track-menu-arrow" :size="14"/><ChevronRight v-else class="track-menu-arrow" :size="14"/></button>
      <button ref="downloadTrigger" class="track-menu-item" :class="{ expanded: submenu === 'download' }" role="menuitem" aria-haspopup="menu" :aria-expanded="submenu === 'download'" @pointerenter="showSubmenu('download')" @click="showSubmenu('download', true)"><Download :size="17"/><span>下载</span><ChevronLeft v-if="submenu === 'download' && opensLeft" class="track-menu-arrow" :size="14"/><ChevronRight v-else class="track-menu-arrow" :size="14"/></button>
      <template v-if="!queue && library.view === 'playlist' && library.selected?.kind === 'created'"><div class="track-menu-separator" role="separator"></div><button class="track-menu-item destructive" role="menuitem" :disabled="!online || library.mutationBusy" @pointerenter="hideSubmenu" @click="mutate(library.selected.id, library.selected.name, false)"><Trash2 :size="17"/><span>从此歌单移除</span></button></template>
    </div>
    <div v-if="submenu" ref="subPanel" class="glass-popover track-context-menu track-context-submenu" role="menu" :aria-label="submenu === 'playlists' ? '添加到歌单' : '下载选项'" tabindex="-1" :style="submenuStyle">
      <template v-if="submenu === 'playlists'"><p v-if="library.libraryState === 'loading' && !targets.length" class="track-menu-empty" role="status">正在读取歌单</p><template v-else-if="library.libraryError"><p class="track-menu-error" role="alert">{{ library.libraryError }}</p><button class="track-menu-item" role="menuitem" @click="library.refresh">重新读取歌单</button></template><button v-for="playlist in targets" :key="playlist.id" class="track-menu-item" role="menuitem" :disabled="library.mutationBusy || !online" :title="playlist.name" @click="mutate(playlist.id, playlist.name, true)"><LoaderCircle v-if="library.mutationBusy && addingTo === playlist.id" :size="17" class="spinning"/><ListPlus v-else :size="17"/><span>{{ playlist.name }}</span></button><p v-if="!targets.length && library.libraryState === 'ready'" class="track-menu-empty">暂无自建歌单</p></template>
      <template v-else><button class="track-menu-item" role="menuitem" :disabled="!online || downloading" @click="download"><Download :size="17"/><span>{{ downloading ? '正在下载' : '下载到此 Mac' }}</span></button><button class="track-menu-item" role="menuitem" @click="showDownloads"><ListMusic :size="17"/><span>下载与离线</span></button></template>
    </div>
  </div>
  <Teleport v-if="feedback" to=".floating-feedback">
    <div class="track-action-feedback" :class="{ error: feedbackError }" :role="feedbackError ? 'alert' : 'status'"><span>{{ feedback }}</span><button class="icon-button small" aria-label="关闭操作提示" @click="feedback = ''"><X :size="15"/></button></div>
  </Teleport>
</template>

<style>
.track-menu-host { position: fixed; inset: 0; z-index: 70; pointer-events: none; }
.track-context-menu {
  position: fixed;
  width: 216px;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  padding: 5px;
  pointer-events: auto;
  -webkit-user-select: none;
  user-select: none;
}
.track-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 34px;
  padding: 7px 10px;
  border-radius: 9px;
  font-size: 13px;
  text-align: left;
  line-height: 20px;
}
.track-menu-item > svg { flex-shrink: 0; color: var(--muted); }
.track-menu-item > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.track-menu-item .track-menu-arrow { margin-left: auto; opacity: .7; }
.track-menu-item:focus-visible, .track-menu-item.expanded { background: var(--wash); color: var(--accent-deep); }
@media (hover: hover) {
  .track-menu-item:hover:not(:disabled) { background: var(--surface-hover); }
}
.track-menu-item[aria-checked=true] > svg { color: var(--like); }
.track-menu-item.destructive, .track-menu-item.destructive svg { color: var(--error-ink); }
.track-menu-separator { height: 1px; margin: 4px 9px; background: var(--line); }
.track-context-submenu { width: 232px; max-height: min(360px, calc(100vh - 16px)); z-index: 1; }
.track-menu-empty, .track-menu-error { padding: 8px 10px; margin: 0; font-size: 12px; color: var(--muted); line-height: 1.6; }
.track-menu-error { color: var(--error-ink); overflow-wrap: anywhere; }
.track-action-feedback {
  display: flex;
  align-items: center;
  gap: 12px;
  width: fit-content;
  max-width: min(450px, 100%);
  padding: 10px 12px 10px 15px;
  border: 1px solid var(--glass-rim);
  border-radius: 12px;
  background: var(--popover);
  color: var(--ink);
  font-size: 12px;
  line-height: 1.6;
  box-shadow: var(--popover-shadow);
}
.track-action-feedback.error { border-color: var(--error-border); background: var(--error-surface); color: var(--error-ink); }
.track-action-feedback > span { overflow-wrap: anywhere; }
</style>
