<script setup lang="ts">
import { computed, markRaw, onMounted, onUnmounted, ref, watch } from 'vue'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import {
  AudioLines, Captions, Check, ChevronDown, Command, Download, HardDrive, LoaderCircle,
  LogOut, Monitor, Moon, Palette, Play, QrCode, RefreshCw, RotateCcw, Sun, UserRound, X,
} from '@lucide/vue'
import { api, desktop, errorMessage } from '../lib/api'
import { audioQualities, defaultSettings, type Appearance } from '../lib/preferences'
import { useLibraryStore } from '../stores/library'
import SettingsOffsetControl from './SettingsOffsetControl.vue'
import { useSearchStore } from '../stores/search'
import { usePlayerStore } from '../stores/player'
import type { ShortcutSettings, StorageUsage, UpdateInfo } from '../types'
import packageInfo from '../../package.json'

const props = defineProps<{ demo?: boolean }>()
const appearance = defineModel<Appearance>('appearance', { required: true })
const emit = defineEmits<{
  close: []; logout: []; connect: []; companion: [kind: 'mini' | 'desktop-lyrics']; downloads: []
}>()
const library = useLibraryStore(), player = usePlayerStore(), search = useSearchStore()

const sections = [
  { id: 'account', name: '账户', title: '账户', description: '管理 QQ 音乐登录与本机同步状态。', icon: markRaw(UserRound) },
  { id: 'general', name: '通用与外观', title: '通用与外观', description: '选择界面主题，管理窗口与桌面工具。', icon: markRaw(Palette) },
  { id: 'playback', name: '播放与音质', title: '播放与音质', description: '调整音质、切歌衔接与定时停止。', icon: markRaw(Play) },
  { id: 'lyrics', name: '歌词', title: '歌词', description: '调整歌词排版、译文和时间轴。', icon: markRaw(Captions) },
  { id: 'shortcuts', name: '快捷键', title: '快捷键', description: '配置全局按键，查看应用内的操作方式。', icon: markRaw(Command) },
  { id: 'storage', name: '存储与更新', title: '存储与更新', description: '管理本机缓存、下载与应用版本。', icon: markRaw(HardDrive) },
] as const
type Section = (typeof sections)[number]['id']
const tab = ref<Section>('account')
const current = computed(() => sections.find(section => section.id === tab.value)!)

const storage = ref<StorageUsage | null>(null), storageError = ref(''), clearing = ref(false)
const shortcutDraft = ref<ShortcutSettings>({ ...player.settings.shortcuts }), shortcutError = ref(''), shortcutBusy = ref(false), shortcutSaved = ref(false)
const update = ref<UpdateInfo | null>(null), updateState = ref<'idle' | 'checking' | 'available' | 'latest' | 'installing' | 'error'>('idle'), updateError = ref(''), received = ref(0), total = ref<number | null>(null)
const reconnecting = ref(false), refreshing = ref(false), refreshed = ref(false), refreshError = ref('')
const historyClearing = ref(false)
let ownerGeneration = 0
const cacheUsage = computed(() => storage.value ? storage.value.cacheBytes + storage.value.audioBytes : 0)
const quotaPercent = computed(() => cacheUsage.value / (player.settings.cacheLimitMb * 1024 * 1024) * 100)
const likedCount = computed(() => library.playlists.find(list => list.kind === 'liked')?.count ??
  (library.likedState === 'ready' ? library.likedTracks.length : undefined))
const canRefresh = computed(() => !!library.profile && !library.profile.offline && !props.demo)
const shortcutReference = [
  { name: '播放控制', rows: [
    { action: '播放 / 暂停', keys: [['Space']] },
    { action: '快退 / 快进 5 秒', keys: [['←'], ['→']] },
    { action: '上一首 / 下一首', keys: [['⌘', '←'], ['⌘', '→']] },
    { action: '增大 / 减小音量', keys: [['↑'], ['↓']] },
    { action: '静音切换', keys: [['M']] },
  ] },
  { name: '界面与导航', rows: [
    { action: '切换歌词页', keys: [['L']] },
    { action: '打开 / 收起播放队列', keys: [['Q']] },
    { action: '命令面板', keys: [['⌘', 'K']] },
    { action: '聚焦搜索', keys: [['⌘', 'F']] },
    { action: '返回上一页', keys: [['⌘', '[']] },
    { action: '打开设置', keys: [['⌘', ',']] },
    { action: '关闭歌词页、队列或取消多选', keys: [['Esc']] },
  ] },
]
let unlistenUpdate: UnlistenFn | undefined

const desktopShortcutError = ref('')
let statusRequest = 0
const accountStatus = computed(() => props.demo ? '网页演示' : !library.profile ? '未连接' : library.profile.offline ? '离线模式' : '已连接 QQ 音乐')
const accountTone = computed(() => props.demo ? 'demo' : !library.profile ? 'guest' : library.profile.offline ? 'offline' : 'online')
const shortcutActions: { id: 'toggle' | 'next' | 'previous' | 'main'; name: string }[] = [
  { id: 'toggle', name: '播放 / 暂停' }, { id: 'previous', name: '上一首' }, { id: 'next', name: '下一首' }, { id: 'main', name: '显示主窗口' },
]

function bytes(value: number) { return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${(value / 1024).toFixed(1)} KB` }
function lyrics(values: Partial<typeof player.settings.lyrics>) { player.updateSettings({ lyrics: { ...player.settings.lyrics, ...values } }) }
function setQuality(event: Event) { player.updateSettings({ audioQuality: (event.target as HTMLSelectElement).value as typeof player.settings.audioQuality }) }
function setCacheLimit(event: Event) {
  const select = event.target as HTMLSelectElement
  const mb = Number(select.value)
  select.value = String(player.settings.cacheLimitMb)
  void changeStorage(owner => api.setCacheLimit(owner, mb), mb)
}
function sleep(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value !== 'active') player.setSleepTimer(value === 'off' ? null : value === 'track' ? 'track' : Number(value))
}

const shortcutsDirty = computed(() => shortcutDraft.value.enabled !== player.settings.shortcuts.enabled ||
  shortcutActions.some(({ id }) => shortcutDraft.value[id] !== player.settings.shortcuts[id]))
function discardShortcuts() { shortcutDraft.value = { ...player.settings.shortcuts }; shortcutSaved.value = false; shortcutError.value = '' }
watch(() => player.settings.shortcuts, (next, previous) => {
  if (shortcutDraft.value.enabled === previous.enabled && shortcutActions.every(({ id }) => shortcutDraft.value[id] === previous[id])) {
    shortcutDraft.value = { ...next }
  }
})
function resetShortcuts() { shortcutDraft.value = { ...defaultSettings().shortcuts }; shortcutSaved.value = false; shortcutError.value = '' }
async function reconnect() {
  const generation = ownerGeneration
  reconnecting.value = true
  try { await library.initialize() } finally { if (generation === ownerGeneration) reconnecting.value = false }
}
async function refreshLibrary() {
  if (!canRefresh.value || refreshing.value) return
  const generation = ownerGeneration
  refreshing.value = true; refreshed.value = false; refreshError.value = ''
  try {
    await library.refresh()
    if (generation !== ownerGeneration) return
    if (library.libraryState === 'ready' && library.likedState === 'loading') await library.loadLiked()
    if (generation !== ownerGeneration) return
    if (library.libraryState === 'ready') {
      const likedError = library.likedState === 'error' ? library.favoriteError : ''
      refreshError.value = [...library.warnings, likedError].filter(Boolean).join(' · ')
      refreshed.value = !refreshError.value && library.likedState === 'ready'
    } else {
      refreshError.value = library.libraryError
    }
  } catch (cause) {
    if (generation === ownerGeneration) refreshError.value = errorMessage(cause)
  } finally {
    if (generation === ownerGeneration) refreshing.value = false
  }
}
function refreshStorageTab() {
  if (!library.profile || tab.value !== 'storage') return
  if (!props.demo && !clearing.value) void loadStorage()
  if (!historyClearing.value) void search.loadHistory()
}
async function clearHistory() {
  const generation = ownerGeneration
  historyClearing.value = true
  try { await search.clearHistory() } finally { if (generation === ownerGeneration) historyClearing.value = false }
}
async function refresh() {
  if (!shortcutsDirty.value) discardShortcuts()
  refreshStorageTab()
  if (desktop) {
    const request = ++statusRequest
    try {
      const status = await api.desktopStatus()
      if (request === statusRequest) desktopShortcutError.value = status.shortcutError
    } catch (cause) {
      if (request === statusRequest) desktopShortcutError.value = errorMessage(cause)
    }
  }
}
let usageRequest = 0
async function loadStorage() {
  const owner = library.profile?.uin
  if (!owner) return
  const request = ++usageRequest
  storageError.value = ''
  try {
    const usage = await api.storageUsage(owner)
    if (usageRequest === request) storage.value = usage
  } catch (cause) {
    if (usageRequest === request) storageError.value = errorMessage(cause)
  }
}
async function changeStorage(operation: (owner: string) => Promise<void>, limit?: number) {
  const owner = library.profile?.uin, generation = ownerGeneration
  if (!owner || clearing.value) return
  usageRequest++
  clearing.value = true
  storageError.value = ''
  try {
    await operation(owner)
    if (generation !== ownerGeneration) return
    if (limit !== undefined) player.settings.cacheLimitMb = limit
    await loadStorage()
  } catch (cause) {
    if (generation === ownerGeneration) storageError.value = errorMessage(cause)
  } finally {
    if (generation === ownerGeneration) clearing.value = false
  }
}
function shortcutText(value: string) {
  return value.replaceAll('Control', '⌃').replaceAll('Alt', '⌥').replaceAll('Meta', '⌘').replaceAll('Super', '⌘').replaceAll('Shift', '⇧').replaceAll('Key', '').replaceAll('ArrowLeft', '←').replaceAll('ArrowRight', '→').replaceAll('+', ' ')
}
function capture(event: KeyboardEvent, action: 'toggle' | 'next' | 'previous' | 'main') {
  if (event.key === 'Tab') return
  event.preventDefault(); event.stopPropagation()
  if (event.key === 'Escape') { (event.target as HTMLInputElement).blur(); return }
  if (['Control', 'Alt', 'Meta', 'Shift'].includes(event.key)) return
  const modifiers = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.metaKey && 'Super', event.shiftKey && 'Shift'].filter(Boolean)
  if (modifiers.length < 2) { shortcutError.value = '请同时按住至少两个修饰键，再按一个按键。'; return }
  shortcutDraft.value = { ...shortcutDraft.value, [action]: [...modifiers, event.code].join('+') }
  shortcutError.value = ''; shortcutSaved.value = false
}
async function saveShortcuts() {
  shortcutBusy.value = true; shortcutError.value = ''; shortcutSaved.value = false
  try {
    await player.updateShortcuts({ ...shortcutDraft.value })
    statusRequest++
    desktopShortcutError.value = ''
    shortcutSaved.value = true
  }
  catch (cause) { shortcutError.value = errorMessage(cause) }
  finally { shortcutBusy.value = false }
}
async function checkUpdate() {
  updateState.value = 'checking'; updateError.value = ''
  try { update.value = await api.checkUpdate(); updateState.value = update.value ? 'available' : 'latest' }
  catch (cause) { updateState.value = 'error'; updateError.value = errorMessage(cause) }
}
async function installUpdate() {
  updateState.value = 'installing'; updateError.value = ''; received.value = 0; total.value = null
  try { player.pause(); await player.flushPlayback(); await api.installUpdate() }
  catch (cause) { updateState.value = 'error'; updateError.value = errorMessage(cause) }
}
watch(() => library.profile?.uin, () => {
  ownerGeneration++; usageRequest++
  storage.value = null; storageError.value = ''; clearing.value = false; historyClearing.value = false
  refreshing.value = false; refreshed.value = false; refreshError.value = ''; reconnecting.value = false
  search.resetHistory()
}, { flush: 'sync' })
watch([tab, () => library.profile?.uin], refreshStorageTab, { flush: 'post' })
let disposed = false
onMounted(async () => {
  if (!desktop) return
  try {
    const stop = await listen<{ received: number; total: number | null }>('update-progress', event => {
      received.value = event.payload.received; total.value = event.payload.total
    })
    if (disposed) stop()
    else unlistenUpdate = stop
  } catch (cause) { updateError.value = errorMessage(cause) }
})
onUnmounted(() => { disposed = true; ownerGeneration++; usageRequest++; unlistenUpdate?.() })
defineExpose({ refresh })
</script>

<template>
  <div class="settings-shell">
    <aside class="settings-sidebar">
      <div class="settings-brand">
        <span class="settings-brand-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" /></svg></span>
        <div><strong>Listener</strong><small>设置</small></div>
      </div>
      <nav class="settings-nav" aria-label="设置分类">
        <button v-for="section in sections" :key="section.id" :class="{ selected: tab === section.id }" :aria-current="tab === section.id ? 'page' : undefined" @click="tab = section.id">
          <component :is="section.icon" :size="17" :stroke-width="1.8" />
          <span>{{ section.name }}</span>
          <i v-if="section.id === 'shortcuts' && shortcutsDirty" class="settings-dirty-dot" role="img" aria-label="有未保存修改"></i>
        </button>
      </nav>
      <div class="settings-sidebar-foot"><span>Listener {{ packageInfo.version }}</span><span>macOS</span></div>
    </aside>

    <section class="settings-main" :aria-labelledby="`settings-${tab}-title`">
      <header class="settings-header">
        <div>
          <h2 :id="`settings-${tab}-title`">{{ current.title }}</h2>
          <p>{{ current.description }}</p>
        </div>
        <button class="settings-close" aria-label="关闭设置" title="关闭设置" @click="emit('close')"><X :size="19" /></button>
      </header>

      <div :key="tab" class="settings-content">
        <template v-if="tab === 'account'">
          <section class="settings-card settings-account-card">
            <div class="settings-account-main">
              <img v-if="library.profile?.avatar" :src="library.profile.avatar" alt="" class="settings-avatar" />
              <span v-else class="settings-avatar settings-avatar-fallback"><UserRound :size="22" /></span>
              <div class="settings-account-name">
                <strong>{{ library.profile?.nickname || (demo ? '网页演示' : '未连接 QQ 音乐') }}</strong>
                <span class="settings-status" :data-tone="accountTone">{{ accountStatus }}</span>
              </div>
              <button v-if="library.profile && !library.profile.offline && !demo" class="settings-link danger" @click="emit('logout')"><LogOut :size="15" />退出</button>
              <button v-else-if="library.profile?.offline" class="settings-link" :disabled="reconnecting" @click="reconnect"><LoaderCircle v-if="reconnecting" :size="15" class="spinning" /><RefreshCw v-else :size="15" />重新连接</button>
              <button v-else-if="!library.profile && !demo" class="button primary settings-small-button" @click="emit('connect')"><QrCode :size="15" />连接</button>
            </div>
            <div v-if="canRefresh" class="settings-account-meta">
              <span>{{ library.profile?.renewable ? '支持自动续期' : '需重新扫码续期' }}</span>
              <span v-if="library.libraryState === 'ready' || library.playlists.length">已同步 {{ library.playlists.length }} 个歌单<template v-if="likedCount !== undefined"> · {{ likedCount }} 首喜欢</template></span>
            </div>
            <p class="settings-card-note">登录凭据保存在本机钥匙串。歌单、播放位置与收藏按 QQ 账户隔离。</p>
          </section>

          <div class="settings-group">
            <h3>同步</h3>
            <div class="settings-card">
              <div class="settings-row">
                <div class="settings-row-copy"><strong>刷新资料库</strong><p>从 QQ 音乐重新读取当前账户的歌单和喜欢的歌曲。</p></div>
                <button class="button secondary settings-small-button" :disabled="!canRefresh || refreshing || library.libraryState === 'loading'" aria-label="刷新资料库" @click="refreshLibrary">
                  <LoaderCircle v-if="refreshing" class="spinning" :size="14" />{{ refreshing ? '刷新中' : '刷新' }}
                </button>
              </div>
              <p v-if="refreshError" class="settings-note error" role="alert">{{ refreshError }}</p>
              <p v-else-if="refreshed" class="settings-note success" role="status">资料库已刷新</p>
              <div class="settings-row"><div class="settings-row-copy"><strong>歌手与专辑收藏</strong><p>关注歌手和收藏专辑会同步到 QQ 音乐。</p></div><span class="settings-value">自动同步</span></div>
              <div class="settings-row"><div class="settings-row-copy"><strong>播放位置</strong><p>队列与进度只保存在本机，并在下次打开时恢复。</p></div><span class="settings-value">本机</span></div>
            </div>
          </div>

          <div v-if="demo" class="settings-group"><div class="settings-card settings-demo-card"><strong>网页演示</strong><p>在 macOS 应用中登录 QQ 音乐，即可播放歌曲并同步资料库。</p></div></div>
        </template>

        <template v-else-if="tab === 'general'">
          <div class="settings-group">
            <h3>外观</h3>
            <div class="settings-card">
              <div class="settings-row"><div class="settings-row-copy"><strong>界面外观</strong><p>可随系统自动切换，也可固定使用浅色或深色。</p></div><div class="settings-segmented" role="group" aria-label="界面外观">
                <button :class="{ selected: appearance === 'system' }" :aria-pressed="appearance === 'system'" @click="appearance = 'system'"><Monitor :size="14" />跟随系统</button>
                <button :class="{ selected: appearance === 'light' }" :aria-pressed="appearance === 'light'" @click="appearance = 'light'"><Sun :size="14" />浅色</button>
                <button :class="{ selected: appearance === 'dark' }" :aria-pressed="appearance === 'dark'" @click="appearance = 'dark'"><Moon :size="14" />深色</button>
              </div></div>
            </div>
          </div>
          <p class="settings-note">此选择保存在本机。</p>
          <div class="settings-group">
            <h3>窗口与桌面工具</h3>
            <div class="settings-card">
              <div class="settings-row"><div class="settings-row-copy"><strong>关闭窗口后继续播放</strong><p>通过菜单栏或 Dock 重新打开主窗口。</p></div><button class="settings-switch" :class="{ on: player.settings.closeToTray }" role="switch" :aria-checked="player.settings.closeToTray" aria-label="关闭窗口后继续播放" @click="player.updateSettings({ closeToTray: !player.settings.closeToTray })"><span></span></button></div>
              <div class="settings-row"><div class="settings-row-copy"><strong>迷你播放器</strong><p>置顶的小窗口，只同步当前歌曲和播放控制。</p></div><button class="button secondary settings-small-button" :disabled="!desktop" aria-label="打开迷你播放器" @click="emit('companion', 'mini')">打开</button></div>
              <div class="settings-row"><div class="settings-row-copy"><strong>下载与离线</strong><p>查看已下载歌曲和本机缓存。</p></div><button class="settings-link" aria-label="管理下载与离线" @click="emit('downloads')">管理<Download :size="14" /></button></div>
            </div>
          </div>
        </template>

        <template v-else-if="tab === 'playback'">
          <div class="settings-group">
            <h3>声音与音质</h3>
            <div class="settings-card">
              <div class="settings-row"><div class="settings-row-copy"><strong>播放与下载音质</strong><p>优先播放已下载的本地版本。可用音质由 QQ 音乐决定。</p></div><label class="settings-select"><select :value="player.settings.audioQuality" aria-label="播放与下载音质" @change="setQuality"><option v-for="quality in audioQualities" :key="quality.value" :value="quality.value">{{ quality.label }}</option></select><ChevronDown :size="14" /></label></div>
              <div class="settings-row"><div class="settings-row-copy"><strong>自动衔接</strong><p>按 QQ 音乐的切点交叉淡化，不改变播放速度。</p></div><button class="settings-switch" :class="{ on: player.settings.smartMix }" role="switch" :aria-checked="player.settings.smartMix" aria-label="自动衔接" @click="player.updateSettings({ smartMix: !player.settings.smartMix, preloadNext: true })"><span></span></button></div>
              <p v-if="player.settings.smartMix && player.mixState === 'idle'" class="settings-row-note">播放新歌曲后生效。</p>
              <p v-else-if="player.mixMode" class="settings-row-note" role="status">{{ player.mixMode }}中</p>
              <p v-else-if="player.settings.smartMix && player.preloadState === 'loading'" class="settings-row-note" role="status">正在准备 QQ 衔接方案</p>
              <p v-if="player.mixError" class="settings-row-note error" role="alert">{{ player.mixError }}</p>
              <div class="settings-row"><div class="settings-row-copy"><strong>下一首预加载</strong><p>在歌曲结束前准备下一首，减少切歌等待。</p></div><button class="settings-switch" :class="{ on: player.settings.preloadNext }" role="switch" :aria-checked="player.settings.preloadNext" :disabled="player.settings.smartMix" aria-label="下一首预加载" @click="player.updateSettings({ preloadNext: !player.settings.preloadNext })"><span></span></button></div>
              <p v-if="player.preloadError" class="settings-row-note error" role="status">下一首预加载失败：{{ player.preloadError }}。切歌时会重新读取音源。</p>
            </div>
          </div>

          <div class="settings-group">
            <h3>播放行为</h3>
            <div class="settings-card">
              <div class="settings-row">
                <div class="settings-row-copy"><strong>队列播完自动续播</strong><p>关闭循环时，播完最后一首后接着播放个性化推荐。</p></div>
                <button class="settings-switch" :class="{ on: player.settings.autoplayRadio }" role="switch" :aria-checked="player.settings.autoplayRadio" aria-label="队列播完自动续播" @click="player.updateSettings({ autoplayRadio: !player.settings.autoplayRadio })"><span></span></button>
              </div>
              <div class="settings-row"><div class="settings-row-copy"><strong>定时停止</strong><p>{{ player.sleepAfterTrack ? '当前歌曲播完后停止' : player.sleepDeadline ? `剩余约 ${player.sleepRemaining} 分钟` : '到时自动暂停' }}</p></div><div class="settings-control-group"><label class="settings-select"><select :value="player.sleepAfterTrack ? 'track' : player.sleepDeadline ? 'active' : 'off'" aria-label="定时停止" @change="sleep"><option value="off">关闭</option><option v-if="player.sleepDeadline" value="active">剩余 {{ player.sleepRemaining }} 分钟</option><option value="15">15 分钟</option><option value="30">30 分钟</option><option value="60">60 分钟</option><option value="120">120 分钟</option><option value="track">播完本首</option></select><ChevronDown :size="14" /></label>
                <button v-if="player.sleepAfterTrack || player.sleepDeadline" class="settings-link" @click="player.setSleepTimer(null)">取消定时</button>
              </div></div>
            </div>
          </div>

        </template>

        <template v-else-if="tab === 'lyrics'">
          <div class="settings-preview" :data-animated="player.settings.animatedBackground" :style="{ '--preview-scale': player.settings.lyrics.fontScale / 100, '--preview-line': player.settings.lyrics.lineHeight }">
            <div class="settings-preview-head">
              <strong>实时预览</strong><span>{{ player.settings.lyrics.fontScale }}% · {{ player.settings.lyrics.lineHeight.toFixed(1) }}</span>
              <button class="settings-link" :disabled="player.settings.lyrics.fontScale === 100 && player.settings.lyrics.lineHeight === 1.5" @click="lyrics({ fontScale: 100, lineHeight: 1.5 })">恢复默认排版</button>
            </div>
            <p class="settings-preview-line muted">沿着月光的方向</p>
            <p class="settings-preview-line active">寻找你留下的回响</p>
            <p v-if="player.settings.lyrics.showTranslation" class="settings-preview-translation" lang="en">I listen for your echo.</p>
            <p v-if="player.settings.lyrics.showRomanization" class="settings-preview-romanization" lang="zh-Latn">Xúnzhǎo nǐ liúxià de huíxiǎng</p>
            <p class="settings-preview-line muted">让时间停在这一行</p>
          </div>
          <div class="settings-group">
            <h3>排版与显示</h3>
            <div class="settings-card">
              <div class="settings-row settings-slider-row"><div class="settings-row-copy"><strong>歌词字号</strong><p>当前 {{ player.settings.lyrics.fontScale }}%</p></div><label class="settings-range"><input type="range" min="70" max="150" step="5" :value="player.settings.lyrics.fontScale" aria-label="歌词字号" :style="{ '--progress': `${((player.settings.lyrics.fontScale - 70) / 80) * 100}%` }" @input="lyrics({ fontScale: Number(($event.target as HTMLInputElement).value) })" /></label></div>
              <div class="settings-row settings-slider-row"><div class="settings-row-copy"><strong>歌词行距</strong><p>当前 {{ player.settings.lyrics.lineHeight.toFixed(1) }}</p></div><label class="settings-range"><input type="range" min="1.2" max="2.2" step="0.1" :value="player.settings.lyrics.lineHeight" aria-label="歌词行距" :style="{ '--progress': `${((player.settings.lyrics.lineHeight - 1.2) / 1) * 100}%` }" @input="lyrics({ lineHeight: Number(($event.target as HTMLInputElement).value) })" /></label></div>
              <div class="settings-row"><div class="settings-row-copy"><strong>显示译文</strong><p>在歌词下方显示 QQ 音乐提供的翻译。</p></div><button class="settings-switch" :class="{ on: player.settings.lyrics.showTranslation }" role="switch" :aria-checked="player.settings.lyrics.showTranslation" aria-label="显示译文" @click="lyrics({ showTranslation: !player.settings.lyrics.showTranslation })"><span></span></button></div>
              <div class="settings-row"><div class="settings-row-copy"><strong>显示音译</strong><p>显示 QQ 音乐提供的罗马音或音译。</p></div><button class="settings-switch" :class="{ on: player.settings.lyrics.showRomanization }" role="switch" :aria-checked="player.settings.lyrics.showRomanization" aria-label="显示音译" @click="lyrics({ showRomanization: !player.settings.lyrics.showRomanization })"><span></span></button></div>
              <div class="settings-row"><div class="settings-row-copy"><strong>歌词流动背景</strong><p>歌词页随封面颜色变化的柔和动态背景。</p></div><button class="settings-switch" :class="{ on: player.settings.animatedBackground }" role="switch" :aria-checked="player.settings.animatedBackground" aria-label="歌词流动背景" @click="player.updateSettings({ animatedBackground: !player.settings.animatedBackground })"><span></span></button></div>
            </div>
          </div>
          <div class="settings-group">
            <h3>桌面显示</h3>
            <div class="settings-card">
              <div class="settings-row"><div class="settings-row-copy"><strong>桌面悬浮歌词</strong><p>置顶显示当前歌词，可拖动位置。</p></div><button class="button secondary settings-small-button" :disabled="!desktop" aria-label="打开桌面悬浮歌词" @click="emit('companion', 'desktop-lyrics')">打开</button></div>
              <div class="settings-row">
                <div class="settings-row-copy"><strong>菜单栏实时歌词</strong><p>播放时在 Mac 顶部菜单栏显示当前一句歌词。</p></div>
                <button class="settings-switch" :class="{ on: player.settings.menubarLyrics }" role="switch"
                  :aria-checked="player.settings.menubarLyrics" :disabled="!desktop" aria-label="菜单栏实时歌词"
                  @click="player.updateSettings({ menubarLyrics: !player.settings.menubarLyrics })"><span></span></button>
              </div>
            </div>
          </div>
          <div class="settings-group">
            <h3>时间轴微调</h3>
            <div class="settings-card">
              <div class="settings-row"><div class="settings-row-copy"><strong>全局时间微调</strong><p>为所有歌曲提前（正值）或延后（负值）歌词。</p></div>
                <SettingsOffsetControl scope="全局" :value="player.settings.lyricOffset" :save="value => player.updateSettings({ lyricOffset: value })"/>
              </div>
              <div v-if="player.current" class="settings-row"><div class="settings-row-copy"><strong>本首额外微调</strong><p>{{ player.current.title }}</p></div>
                <SettingsOffsetControl :key="player.current.mid" scope="本首" :value="player.trackOffset" :save="player.updateTrackOffset"/>
              </div>
            </div>
            <p v-if="player.trackOffsetError" class="settings-note error" role="alert">{{ player.trackOffsetError }}</p>
          </div>
        </template>

        <template v-else-if="tab === 'shortcuts'">
          <div class="settings-group">
            <h3>全局快捷键</h3>
            <div class="settings-card">
              <div class="settings-row"><div class="settings-row-copy"><strong>启用全局快捷键</strong><p>在其他应用中也能控制播放与显示主窗口。</p></div><button class="settings-switch" :class="{ on: shortcutDraft.enabled }" role="switch" :aria-checked="shortcutDraft.enabled" :disabled="!desktop || shortcutBusy" aria-label="启用全局快捷键" @click="shortcutDraft.enabled = !shortcutDraft.enabled; shortcutSaved = false"><span></span></button></div>
              <div v-for="action in shortcutActions" :key="action.id" class="settings-row settings-shortcut-row"><div class="settings-row-copy"><strong>{{ action.name }}</strong><p>点击右侧按键框，然后按下组合键。</p></div><input class="settings-shortcut-input" readonly :disabled="!desktop || !shortcutDraft.enabled || shortcutBusy" :aria-label="`${action.name}全局快捷键`" :value="shortcutText(shortcutDraft[action.id])" @keydown="capture($event, action.id)" /></div>
            </div>
          </div>
          <p class="settings-note">每个快捷键需要至少两个修饰键，且不能与其他快捷键重复。</p>
          <p v-if="shortcutError || desktopShortcutError" class="settings-note error" role="alert">{{ shortcutError || desktopShortcutError }}</p>
          <p v-if="shortcutsDirty" class="settings-note" role="status">有未保存修改</p>
          <p v-else-if="shortcutSaved" class="settings-note success" role="status">快捷键已保存</p>
          <div class="settings-actions">
            <button class="button secondary" :disabled="!desktop || shortcutBusy" @click="resetShortcuts"><RotateCcw :size="14" />恢复默认</button>
            <button class="button secondary" :disabled="!shortcutsDirty || shortcutBusy" @click="discardShortcuts">放弃修改</button>
            <button class="button primary" :disabled="!desktop || !shortcutsDirty || shortcutBusy" @click="saveShortcuts"><LoaderCircle v-if="shortcutBusy" :size="15" class="spinning" />应用快捷键</button>
          </div>
          <div class="settings-group">
            <h3>应用内快捷键</h3>
            <div v-for="group in shortcutReference" :key="group.name" class="settings-card">
              <h4>{{ group.name }}</h4>
              <dl class="settings-shortcut-reference">
                <div v-for="row in group.rows" :key="row.action">
                  <dt>{{ row.action }}</dt>
                  <dd><template v-for="(chord, index) in row.keys" :key="chord.join('+')"><span v-if="index"> / </span><kbd v-for="key in chord" :key="key">{{ key }}</kbd></template></dd>
                </div>
              </dl>
            </div>
          </div>
        </template>

        <template v-else>
          <template v-if="library.profile">
            <section v-if="storage" class="settings-card settings-quota" :data-warning="quotaPercent >= 85" aria-label="播放缓存配额">
              <div><strong>已用播放缓存</strong><span>{{ bytes(cacheUsage) }} / {{ player.settings.cacheLimitMb }} MB</span></div>
              <progress aria-label="播放缓存使用率" :aria-valuetext="`${bytes(cacheUsage)} / ${player.settings.cacheLimitMb} MB`" max="100" :value="Math.min(quotaPercent, 100)"/>
              <p>本机总占用 {{ bytes(cacheUsage + storage.downloadBytes + storage.databaseBytes) }}</p>
            </section>
            <p v-else-if="demo" class="settings-note">本机存储统计可在 macOS 应用中查看。</p>
            <div v-if="storage" class="settings-storage-grid">
              <div class="settings-storage-card"><span class="settings-storage-icon"><Captions :size="17" /></span><strong>{{ bytes(storage.cacheBytes) }}</strong><span>歌词缓存 · {{ storage.cacheCount }} 首</span></div>
              <div class="settings-storage-card"><span class="settings-storage-icon"><AudioLines :size="17" /></span><strong>{{ bytes(storage.audioBytes) }}</strong><span>音频缓存 · {{ storage.audioCount }} 首</span></div>
              <div class="settings-storage-card"><span class="settings-storage-icon"><Download :size="17" /></span><strong>{{ bytes(storage.downloadBytes) }}</strong><button class="settings-inline-link" @click="emit('downloads')">已下载 · {{ storage.downloadCount }} 首</button></div>
              <div class="settings-storage-card"><span class="settings-storage-icon"><HardDrive :size="17" /></span><strong>{{ bytes(storage.databaseBytes) }}</strong><span>本机资料文件</span></div>
            </div>
            <p v-if="storageError" class="settings-note error" role="alert">{{ storageError }}</p>
            <div class="settings-group">
              <h3>缓存与搜索记录</h3>
              <div class="settings-card">
                <div class="settings-row"><div class="settings-row-copy"><strong>播放缓存上限</strong><p>歌词与音频共用此上限，较久未播放的缓存音频会优先移除。</p></div><label class="settings-select"><select :value="player.settings.cacheLimitMb" :disabled="clearing || demo || !library.profile" aria-label="播放缓存上限" @change="setCacheLimit"><option v-for="size in [16,32,64,128,256,512]" :key="size" :value="size">{{ size }} MB</option></select><ChevronDown :size="14" /></label></div>
                <div class="settings-row"><div class="settings-row-copy"><strong>清理播放缓存</strong><p>清除当前账户的歌词与音频缓存，保留手动下载和收藏。</p></div><button class="button secondary settings-small-button" :disabled="clearing || !(storage?.cacheCount || storage?.audioCount)" @click="changeStorage(api.clearPlaybackCache)"><LoaderCircle v-if="clearing" :size="15" class="spinning" />清理</button></div>
                <div class="settings-row">
                  <div class="settings-row-copy"><strong>清理搜索历史</strong><p>当前账户有 {{ search.history.length }} 条搜索记录。</p></div>
                  <button class="button secondary settings-small-button" aria-label="清理搜索历史" :disabled="historyClearing || !search.history.length" @click="clearHistory">清理</button>
                </div>
                <p v-if="search.historyError" class="settings-note error" role="alert">{{ search.historyError }}</p>
                <div class="settings-row">
                  <div class="settings-row-copy"><strong>管理已下载歌曲</strong><p>查看离线歌曲和下载进度。</p></div>
                  <button class="settings-link" @click="emit('downloads')">管理<Download :size="14"/></button>
                </div>
              </div>
            </div>
          </template>
          <p v-else class="settings-empty">连接 QQ 音乐后查看本机存储。</p>

          <div class="settings-group">
            <h3>应用更新与关于</h3>
            <div class="settings-card settings-update-card">
              <div class="settings-row"><div class="settings-row-copy"><strong>Listener {{ packageInfo.version }}</strong><p>macOS · Apple Silicon · 本机钥匙串存储凭据</p></div><button class="button secondary settings-small-button" :disabled="!desktop || updateState === 'checking' || updateState === 'installing'" @click="checkUpdate"><RefreshCw :size="14" :class="{ spinning: updateState === 'checking' }" />{{ updateState === 'checking' ? '检查中' : '检查更新' }}</button></div>
              <p v-if="updateState === 'latest'" class="settings-note success" role="status">已是最新版本</p>
              <div v-if="update" class="settings-update-available"><p>可更新至 <strong>{{ update.version }}</strong></p><p v-if="update.notes" class="settings-update-notes">{{ update.notes }}</p><button class="button primary settings-small-button" :disabled="updateState === 'checking' || updateState === 'installing'" @click="installUpdate"><Download :size="14" />安装并重启</button></div>
              <p v-if="updateState === 'installing'" class="settings-note" role="status">{{ received ? `正在下载 ${bytes(received)}${total ? ` / ${bytes(total)}` : ''}` : '正在准备更新' }}</p>
              <p v-if="updateError" class="settings-note error" role="alert">{{ updateError }}</p>
            </div>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>
