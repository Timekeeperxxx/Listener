<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { Search, X } from '@lucide/vue'
import { api, errorMessage } from '../lib/api'
import { useSearchStore } from '../stores/search'
import type { SearchSuggestions } from '../types'

const props = defineProps<{ local: boolean; owner?: string; demo?: boolean }>()
const model = defineModel<string>({ required: true })
const emit = defineEmits<{ search: [keyword: string]; song: [query: string]; artist: [mid: string]; album: [mid: string]; clear: []; jump: [] }>()
const search = useSearchStore()
const root = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const opened = ref(false)
const composing = ref(false)
const suggestions = shallowRef<SearchSuggestions>()
const loading = ref(false), failure = ref('')
const term = computed(() => model.value.trim())
const expanded = computed(() => opened.value && !!props.owner && !props.local && !composing.value
  && !!(term.value || search.history.length || search.historyError))
let timer: ReturnType<typeof setTimeout> | undefined
let revision = 0

type Kind = 'history' | 'song' | 'artist' | 'album' | 'all'
interface Option { kind: Kind; id: string; label: string; detail?: string }
interface Group { kind: Kind; title: string; rows: Option[] }
const groups = computed<Group[]>(() => {
  if (!term.value) return [{ kind: 'history', title: '最近搜索', rows: search.history.map(keyword => ({ kind: 'history', id: keyword, label: keyword })) }]
  const groups: Group[] = []
  const results = suggestions.value
  if (results?.songs.length) groups.push({ kind: 'song', title: '歌曲', rows: results.songs.map(song => ({ kind: 'song', id: song.mid, label: song.name, detail: song.credit })) })
  if (results?.artists.length) groups.push({ kind: 'artist', title: '歌手', rows: results.artists.map(artist => ({ kind: 'artist', id: artist.mid, label: artist.name })) })
  if (results?.albums.length) groups.push({ kind: 'album', title: '专辑', rows: results.albums.map(album => ({ kind: 'album', id: album.mid, label: album.name, detail: album.credit })) })
  groups.push({ kind: 'all', title: '完整搜索', rows: [{ kind: 'all', id: term.value, label: `搜索全部「${term.value}」` }] })
  return groups
})
const options = computed(() => groups.value.flatMap(group => group.rows))
const chosen = shallowRef<Option>()
const active = computed(() => options.value.findIndex(option => option.kind === chosen.value?.kind && option.id === chosen.value.id))
function optionId(option: Option) { return 'search-option-' + options.value.indexOf(option) }
function invalidate() {
  clearTimeout(timer)
  revision++
  suggestions.value = undefined
  failure.value = ''
  loading.value = false
  chosen.value = undefined
}
async function request(keyword: string, version: number) {
  loading.value = true
  try {
    const response = await api.searchSuggestions(keyword)
    if (version === revision) suggestions.value = response
  } catch (cause) {
    if (version === revision) failure.value = errorMessage(cause)
  } finally {
    if (version === revision) loading.value = false
  }
}
watch([term, expanded], ([keyword, visible]) => {
  invalidate()
  if (visible && keyword && !props.demo) {
    const version = revision
    timer = setTimeout(() => void request(keyword, version), 220)
  }
}, { flush: 'sync' })
watch([() => props.owner, () => props.local], () => { opened.value = false; composing.value = false }, { flush: 'sync' })
function retry() {
  invalidate()
  void request(term.value, revision)
}
function show() { opened.value = !props.local && !!props.owner }
function close() { opened.value = false }
function focus() { input.value?.focus(); show() }
function startComposition() { composing.value = true }
function endComposition() { composing.value = false; show() }
function typed(event: Event) {
  if ((event as InputEvent).isComposing) startComposition()
  show()
}
function choose(option: Option) {
  close()
  input.value?.blur()
  switch (option.kind) {
    case 'artist': emit('artist', option.id); break
    case 'album': emit('album', option.id); break
    case 'song': emit('song', [option.label, option.detail].filter(Boolean).join(' ')); break
    default: emit('search', option.id)
  }
}
async function keyboard(event: KeyboardEvent) {
  if (composing.value || event.isComposing || event.keyCode === 229) { event.stopPropagation(); return }
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Escape') {
    event.preventDefault(); event.stopPropagation()
    if (expanded.value) close()
    else if (model.value) emit('clear')
    else input.value?.blur()
  } else if (event.key === 'Enter' && !props.local) {
    event.preventDefault()
    const selected = expanded.value ? options.value[active.value] : undefined
    if (selected) choose(selected)
    else { close(); input.value?.blur(); emit('search', term.value) }
  } else if (!props.local && props.owner && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    show()
    const count = options.value.length
    if (!count) return
    const step = event.key === 'ArrowDown' ? 1 : -1
    const index = active.value < 0 ? (step > 0 ? 0 : count - 1) : (active.value + step + count) % count
    chosen.value = options.value[index]
    await nextTick()
    root.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }
}
function outside(event: PointerEvent | FocusEvent) {
  const target = event.type === 'focusout' ? (event as FocusEvent).relatedTarget : event.target
  if (!(target instanceof Node) || !root.value?.contains(target)) close()
}
function dismissFromPopup() {
  input.value?.focus()
  close()
}
onMounted(() => document.addEventListener('pointerdown', outside, true))
onBeforeUnmount(() => { invalidate(); document.removeEventListener('pointerdown', outside, true) })
defineExpose({ focus })
</script>

<template>
  <div ref="root" class="search-box" role="search" @focusout="outside">
    <Search :size="15" aria-hidden="true"/>
    <input ref="input" v-model="model" :role="local ? 'searchbox' : 'combobox'" :aria-expanded="local ? undefined : expanded"
      :aria-autocomplete="local ? undefined : 'list'" :aria-controls="expanded ? 'search-options' : undefined"
      :aria-activedescendant="expanded && active >= 0 ? 'search-option-' + active : undefined"
      :placeholder="local ? '筛选我的收藏' : '搜索音乐'" :aria-label="local ? '筛选我的收藏' : '搜索全部音乐'" title="搜索（⌘F）"
      autocomplete="off" maxlength="100" @focus="show" @click="show" @input="typed" @compositionstart="startComposition"
      @compositionend="endComposition" @keydown="keyboard"/>
    <button v-if="model" type="button" class="search-clear" aria-label="清除搜索内容" @click="emit('clear')"><X :size="14"/></button>
    <button type="button" class="jump-shortcut" aria-label="打开快速跳转" title="快速跳转（⌘K）" @click="close(); emit('jump')"><kbd>⌘ K</kbd></button>
    <section v-if="expanded" class="suggestions glass-popover" aria-label="搜索建议" @keydown.esc.stop.prevent="dismissFromPopup">
      <header v-if="!term"><strong>最近搜索</strong><button v-if="search.history.length" class="text-button" @mousedown.prevent @click="search.clearHistory">清空历史</button></header>
      <p v-if="!term && search.historyError" role="alert">{{ search.historyError }} <button @mousedown.prevent @click="search.loadHistory">重新读取</button></p>
      <p v-if="term && demo">实时联想可在桌面版使用。</p>
      <p v-else-if="failure" role="alert">{{ failure }} <button @mousedown.prevent @click="retry">重试</button></p>
      <p v-else-if="loading" role="status">正在获取联想…</p>
      <div id="search-options" role="listbox" :aria-label="term ? '搜索联想' : '搜索历史'">
        <div v-for="group in groups" :key="group.kind" role="group" :aria-label="group.title">
          <h3 v-if="group.kind !== 'all' && group.kind !== 'history'">{{ group.title }}</h3>
          <div v-for="option in group.rows" :id="optionId(option)" :key="option.id" class="suggestion-option"
            role="option" :aria-selected="options[active] === option" :class="{ 'all-results': option.kind === 'all' }"
            @mousedown.prevent @click="choose(option)">
            <span>{{ option.label }}<small v-if="option.detail">{{ option.detail }}</small></span>
            <small v-if="option.kind === 'song'">搜索歌曲</small>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.search-box { position: relative; }
.suggestions {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: 316px;
  max-height: min(430px, calc(100vh - 160px));
  overflow-y: auto;
  padding: 6px;
  border-radius: 14px;
  color: var(--ink);
}
.suggestions header { display: flex; align-items: center; justify-content: space-between; margin: 4px 8px; }
.suggestions h3 { margin: 8px 10px 2px; font-size: 11px; font-weight: 600; color: var(--muted); }
.suggestions strong, .suggestions p { color: var(--muted); font-size: 12px; }
.suggestions p { margin: 8px; line-height: 1.5; overflow-wrap: anywhere; }
.suggestions [role=alert] { color: var(--error-ink); }
.suggestions p button { padding: 0 3px; color: var(--accent-deep); }
.suggestion-option { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; border-radius: 8px; cursor: pointer; font-size: 13px; }
.suggestion-option > span, .suggestion-option small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.suggestion-option small { color: var(--muted); font-size: 11px; }
.suggestion-option > span small { display: block; margin-top: 2px; }
.suggestion-option > small { flex: none; }
.suggestion-option.all-results { color: var(--accent-deep); }
@media (hover: hover) { .suggestion-option:hover { background: var(--surface-hover); } }
.suggestion-option[aria-selected=true] { background: var(--wash); color: var(--accent-deep); }
@media (max-width: 650px) {
  .suggestions { right: -80px; width: min(316px, calc(100vw - var(--sidebar-width) - 32px)); }
}
</style>
