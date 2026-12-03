<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { ArrowUp, AudioLines, Check, ChevronDown, ChevronLeft, Clock3, Compass, Download, Heart, House, Library, LoaderCircle, Music2, Play, Plus,
  QrCode, RefreshCw, Search, Shuffle, SlidersHorizontal, Sun, Moon, X } from '@lucide/vue'
import QueueDrawer from './components/QueueDrawer.vue'
import TrackBatchBar from './components/TrackBatchBar.vue'
import { useTrackSelectionStore } from './stores/track-selection'
import CommandPalette from './components/CommandPalette.vue'
import { paletteCommands, type CommandTarget } from './lib/command-palette'
import { windowShortcut } from './lib/window-shortcuts'
import { useViewScroll } from './lib/view-scroll'
import HomeView from './components/HomeView.vue'
import { useDiscoveryStore } from './stores/discovery'
import CoverArt from './components/CoverArt.vue'
import CoverHero from './components/CoverHero.vue'
import FavoriteButton from './components/FavoriteButton.vue'
import TrackList from './components/TrackList.vue'
import LocateTrackButton from './components/LocateTrackButton.vue'
import DownloadsView from './components/DownloadsView.vue'
import PlaylistDialog from './components/PlaylistDialog.vue'
import PlaylistFavoriteButton from './components/PlaylistFavoriteButton.vue'
import TrackActions from './components/TrackActions.vue'
import PlayerDock from './components/PlayerDock.vue'
import CatalogPager from './components/CatalogPager.vue'
import CatalogView from './components/CatalogView.vue'
import SearchView from './components/SearchView.vue'
import TopbarSearch from './components/TopbarSearch.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import { useSearchStore } from './stores/search'
import { useSavedCatalogStore } from './stores/saved-catalog'
import { resolveArtist, resolveAlbum } from './lib/catalog'
import { useCatalogStore } from './stores/catalog'
import { useDownloadsStore } from './stores/downloads'
import { bindCompanions } from './lib/companion'
import { filterTracks, type TrackSort } from './lib/track-filter'
import { useLibraryStore } from './stores/library'
import { usePlayerStore } from './stores/player'
import { api, desktop, native, errorMessage } from './lib/api'
import type { Appearance } from './lib/preferences'
import type { HomeNavigation, HomeCategory, Playlist, Track } from './types'

const LyricsView = defineAsyncComponent(() => import('./components/LyricsView.vue'))
const playlistTrackList = ref<InstanceType<typeof TrackList>>()
const props = defineProps<{ demo?: boolean }>()
const library = useLibraryStore()
const player = usePlayerStore()
const selection = useTrackSelectionStore()
const downloads = useDownloadsStore()
const catalog = useCatalogStore()
const searchStore = useSearchStore()
const savedCatalog = useSavedCatalogStore()
const discovery = useDiscoveryStore()
const homeNavigation = ref<HomeNavigation>('recommend')
const homeCategory = ref<HomeCategory>('albums')
const savedAppearance = localStorage.getItem('listener.appearance')
const appearance = ref<Appearance>(savedAppearance === 'light' || savedAppearance === 'dark' ? savedAppearance : 'system')
const systemAppearance = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(systemAppearance.matches)
const theme = computed(() => appearance.value === 'system' ? (systemDark.value ? 'dark' : 'light') : appearance.value)
function updateSystemAppearance(event: MediaQueryListEvent) { systemDark.value = event.matches }
function toggleTheme() { appearance.value = theme.value === 'light' ? 'dark' : 'light' }
watch(appearance, value => localStorage.setItem('listener.appearance', value))
const playlistDialog = ref<InstanceType<typeof PlaylistDialog>>()
const trackActions = ref<InstanceType<typeof TrackActions>>()
const trackFilter = ref('')
const trackSort = ref<TrackSort>('default')
const sortDescending = ref(false)
const filterSettled = ref(false)
const filtering = computed(() => !!trackFilter.value.trim() || trackSort.value !== 'default')
const displayedTracks = computed(() => filterTracks(library.tracks, trackFilter.value, trackSort.value, sortDescending.value))
const loginApp = computed(() => library.loginKind === 'wx' ? '微信' : library.loginKind === 'mobile' ? '手机 QQ 音乐' : '手机 QQ')
let unlistenDownload: UnlistenFn | undefined
let stopCompanions: (() => void) | undefined
let renewalTimer: ReturnType<typeof setInterval> | undefined
const scene = ref<'library' | 'lyrics'>('library')
provide('libraryVisible', computed(() => scene.value === 'library'))
const filterLoading = computed(() => scene.value === 'library' && library.view === 'playlist' && filtering.value && library.hasMore && !library.error)
const playlistLocateKey = computed(() => JSON.stringify([viewKey(), player.current?.mid, trackFilter.value, trackSort.value, sortDescending.value]))
const canFindPlaylistTrack = computed(() => !!player.current && library.hasMore
  && (!trackFilter.value.trim() || filterTracks([player.current], trackFilter.value, 'default').length > 0))
const searchInput = ref<InstanceType<typeof TopbarSearch>>()
const contentScroll = ref<HTMLElement>()
const globalQuery = ref('')
const favoriteFilter = ref('')
const localSearch = computed(() => homeNavigation.value === 'favorites' && library.view === 'library')
const searchText = computed({
  get: () => localSearch.value ? favoriteFilter.value : globalQuery.value,
  set: value => { if (localSearch.value) favoriteFilter.value = value; else globalQuery.value = value },
})
const settingsDialog = ref<HTMLDialogElement>()
const settingsPanel = ref<InstanceType<typeof SettingsPanel>>()
let unlistenDesktop: UnlistenFn | undefined
let unlistenFocus: UnlistenFn | undefined
let quitting = false
const queueOpen = ref(false)
const paletteOpen = ref(false)
const commands = computed(() => paletteCommands({
  signedIn: !!library.profile, playlists: library.playlists, saved: savedCatalog.items,
  dark: theme.value === 'dark', desktop, menubarLyrics: player.settings.menubarLyrics,
}))
const lyricsOpened = ref(false)
const loginDialog = ref<HTMLDialogElement>()
const busyAll = ref(false)
const showTranslation = computed({ get: () => player.settings.lyrics.showTranslation, set: value => player.updateSettings({ lyrics: { ...player.settings.lyrics, showTranslation: value } }) })
const showRomanization = computed({ get: () => player.settings.lyrics.showRomanization, set: value => player.updateSettings({ lyrics: { ...player.settings.lyrics, showRomanization: value } }) })
const uiError = ref('')
const accountVersion = ref(0)
let unlistenResize: UnlistenFn | undefined
let unlistenClose: UnlistenFn | undefined
let visibilityVersion = 0

const likedPlaylist = computed(() => library.playlists.find(p => p.kind === 'liked'))
const sidebarPlaylists = computed(() => library.playlists.filter(p => p.kind === 'created' || p.kind === 'collected'))
const catalogView = computed(() => ['artists', 'albums', 'artist', 'album'].includes(library.view))
function openCatalog(view: 'artists' | 'albums' | 'artist' | 'album', id = '') { if (view === 'artists' || view === 'albums') { browse(view); return }; setScene('library'); library.showCatalog(view, id) }
function viewKey() {
  const view = library.view
  const id = view === 'library' ? [homeNavigation.value, homeCategory.value] :
    view === 'playlist' ? library.selected?.id : view === 'artist' ? library.artistMid :
    view === 'album' ? library.albumId : view === 'search' ? library.query : ''
  return JSON.stringify([library.profile?.uin, view, id])
}
const scroll = useViewScroll(contentScroll, viewKey)
const { showBackToTop } = scroll
const backLabel = computed(() => {
  const previous = library.previousRoute
  if (previous?.view === 'playlist') return previous.playlist?.name || '歌单'
  if (previous?.view === 'search') return previous.query ? `“${previous.query}”的搜索结果` : '搜索'
  const labels = { downloads: '下载与离线', artists: '歌手目录', albums: '专辑目录', artist: '歌手页', album: '专辑页' }
  if (previous && previous.view !== 'library') return labels[previous.view]
  if (homeNavigation.value === 'recommend') return '为你推荐'
  if (homeNavigation.value === 'discover') return '浏览发现'
  return homeCategory.value === 'recent' ? '最近播放' : homeCategory.value === 'songs' ? '喜欢的歌曲' : '我的收藏'
})
function goBack() {
  if (scene.value === 'lyrics') { setScene('library'); return }
  if (library.view === 'library') return
  scroll.returning()
  const target = library.previousRoute
  library.backCatalog()
  if (target?.view === 'search') globalQuery.value = target.query
}
let catalogLinkRequest = 0
watch(viewKey, () => { catalogLinkRequest++ }, { flush: 'sync' })
async function openTrackArtist(name: string, track: Track) {
  const request = ++catalogLinkRequest
  uiError.value = ''
  try {
    const artist = await resolveArtist(track, name)
    if (request === catalogLinkRequest) openCatalog('artist', artist.mid)
  } catch (cause) { if (request === catalogLinkRequest) uiError.value = errorMessage(cause) }
}
async function openTrackAlbum(track: Track) {
  const request = ++catalogLinkRequest
  uiError.value = ''
  try {
    const mid = await resolveAlbum(track)
    if (request === catalogLinkRequest) openCatalog('album', mid)
  } catch (cause) { if (request === catalogLinkRequest) uiError.value = errorMessage(cause) }
}

function playCatalog(track: Track, tracks: Track[]) {
  if (library.view === 'artist' && player.shuffle) player.setShuffle(false)
  void player.play(track, tracks)
}
function shuffleCatalog(tracks: Track[]) { if (tracks.length) { player.setShuffle(true); void player.play(tracks[Math.floor(Math.random() * tracks.length)], tracks) } }
const playlistKind = { liked: '我喜欢', collected: '收藏的歌单', created: '创建的歌单', public: '歌单', chart: '排行榜' }
const playlistCredit = computed(() => {
  const playlist = library.selected
  if (!playlist) return ''
  if (playlist.kind === 'chart') return 'QQ 音乐'
  return playlist.kind === 'public' ? playlist.creator : library.profile?.nickname
})
const notices = computed(() => [
  { message: uiError.value, close: () => { uiError.value = '' } },
  { message: !library.loginOpen && library.loginError, close: () => { library.loginError = '' } },
  { message: library.favoriteError, close: () => { library.favoriteError = '' } },
  { message: library.playlistFavoriteError, close: () => { library.playlistFavoriteError = '' } },
  { message: player.noticeError, close: () => { player.noticeError = '' } },
  { message: savedCatalog.error, close: () => { savedCatalog.error = '' } },
  { message: player.statusNotice, status: true, close: () => { player.statusNotice = '' } },
].find(item => item.message))
watch(() => library.profile?.uin, () => { accountVersion.value++ }, { flush: 'sync' })
watch(accountVersion, () => {
  const owner = library.profile?.uin
  scroll.reset()
  globalQuery.value = ''; favoriteFilter.value = ''; uiError.value = ''
  lyricsOpened.value = false
  setScene('library')
  queueOpen.value = false
  paletteOpen.value = false
  catalog.reset(); searchStore.reset(); savedCatalog.reset(); discovery.reset()
  if (owner) { void savedCatalog.load(); void searchStore.loadHistory(); void player.restorePlayback(owner); downloads.clear(); void downloads.load() }
  else { player.reset(); downloads.clear() }
})
watch(() => library.loginOpen, async open => {
  await nextTick()
  if (open) loginDialog.value?.showModal()
  else loginDialog.value?.close()
})

watch([scene, homeNavigation, homeCategory], selection.clear, { flush: 'sync' })
watch([() => library.view, scene, homeNavigation, homeCategory, searchText, trackFilter, trackSort], () => { trackActions.value?.close(false) })
watch([() => library.view, () => library.selected?.id, () => library.profile?.uin], () => {
  trackFilter.value = ''; trackSort.value = 'default'; sortDescending.value = false
}, { flush: 'sync' })
watch([trackFilter, trackSort, scene], (_next, _old, cleanup) => {
  filterSettled.value = false
  if (scene.value !== 'library' || !filtering.value) return
  const timer = setTimeout(() => { filterSettled.value = true }, 180)
  cleanup(() => clearTimeout(timer))
}, { flush: 'sync' })
// Each request belongs to the selected playlist in the store. Recheck the
// current filter, route, and error after every response before asking for more.
watch([filterSettled, filterLoading, () => library.loadingMore, busyAll], () => {
  if (filterSettled.value && filterLoading.value && !library.loadingMore && !busyAll.value) void library.loadMore()
})
function openDownloads() {
  if (!library.profile) { void library.connect(); return }
  setScene('library'); library.showDownloads(); void downloads.load()
}
function closeBackdrop(event: MouseEvent) {
  const dialog = event.currentTarget as HTMLDialogElement
  const box = dialog.getBoundingClientRect()
  if (event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom) dialog.close()
}
function showSettings() {
  const dialog = settingsDialog.value
  if (!dialog || dialog.open) return
  void settingsPanel.value?.refresh()
  dialog.showModal()
}
async function quitApp() {
  if (quitting) return
  quitting = true
  try { await player.flushPlayback(); await api.quit() }
  catch (cause) { uiError.value = `退出失败：${errorMessage(cause)}`; quitting = false }
}
async function showCompanion(kind: 'mini' | 'desktop-lyrics') {
  try { await api.showCompanion(kind); settingsDialog.value?.close() }
  catch (cause) { uiError.value = errorMessage(cause) }
}
async function observeVisibility() {
  const version = ++visibilityVersion
  if (scene.value !== 'lyrics' || document.hidden) { player.setVisualActive(false); return }
  try {
    const win = desktop ? getCurrentWindow() : null
    const [visible, minimized] = win ? await Promise.all([win.isVisible(), win.isMinimized()]) : [true, false]
    if (version === visibilityVersion) player.setVisualActive(visible && !minimized)
  } catch (cause) {
    if (version === visibilityVersion) { player.setVisualActive(false); uiError.value = errorMessage(cause) }
  }
}

function onVisibilityChange() {
  void observeVisibility()
}

function setScene(value: 'library' | 'lyrics') {
  if (value === 'lyrics') lyricsOpened.value = true
  scene.value = value
  void observeVisibility()
}
function goLibrary() { setScene('library'); library.showLibrary() }
function selectNavigation(value: HomeNavigation) { homeNavigation.value = value; homeCategory.value = value === 'favorites' ? 'songs' : 'albums'; globalQuery.value = ''; favoriteFilter.value = ''; goLibrary() }
function selectFavorites(category: 'recent' | 'albums') { selectNavigation('favorites'); homeCategory.value = category }
function browse(category: HomeCategory) { selectNavigation('discover'); homeCategory.value = category }
async function openPlaylist(playlist: Playlist) { setScene('library'); await library.openPlaylist(playlist) }
async function openLiked() {
  if (!library.profile) { await library.connect(); return }
  if (likedPlaylist.value) await openPlaylist(likedPlaylist.value)
  else selectNavigation('favorites')
}
function createPlaylist() {
  if (!library.profile) { void library.connect(); return }
  void playlistDialog.value?.open('create')
}
function searchSong(query: string) {
  if (searchStore.kind !== 'songs') void searchStore.search(query, 'songs')
  searchTerm(query)
}
async function playTrack(track: Track, startAt = 0) {
  // play() establishes the queue synchronously, before resolving the audio source.
  void player.play(track, displayedTracks.value, startAt)
  if (library.view !== 'playlist' || !library.selected || !library.hasMore) return
  const session = player.queueSession, owner = accountVersion.value, id = library.selected.id
  const isCurrent = () => owner === accountVersion.value && session === player.queueSession
  const filter = trackFilter.value, sort = trackSort.value, descending = sortDescending.value
  const all = sort === 'default' ? null : new Map(library.tracks.map(item => [item.mid, item]))
  let offset = library.offset
  try {
    while (isCurrent()) {
      const page = await api.playlist(id, offset)
      if (!isCurrent()) return
      if (all) {
        for (const item of page.tracks) all.set(item.mid, item)
      } else {
        player.appendToQueue(session, filterTracks(page.tracks, filter, 'default'))
      }
      if (!page.hasMore) break
      if (page.nextOffset <= offset || !page.tracks.length) throw new Error('歌单分页未返回有效的下一页。')
      offset = page.nextOffset
    }
    if (all && isCurrent()) {
      player.replaceActiveQueue(session, filterTracks([...all.values()], filter, sort, descending))
    }
  } catch (cause) {
    if (isCurrent()) uiError.value = `歌单剩余歌曲加载失败：${errorMessage(cause)}`
  }
}
async function playAll(shuffled = false) {
  const route = viewKey(), owner = accountVersion.value
  busyAll.value = true
  try {
    if (library.view === 'playlist') await library.completePlaylist()
    if (route !== viewKey() || owner !== accountVersion.value) return
    const tracks = displayedTracks.value
    if (!tracks.length) return
    player.setShuffle(shuffled)
    const track = tracks[shuffled ? Math.floor(Math.random() * tracks.length) : 0]
    await player.play(track, tracks)
  } catch (cause) { if (owner === accountVersion.value && route === viewKey()) uiError.value = errorMessage(cause) }
  finally { busyAll.value = false }
}
async function logout() {
  try { await player.flushPlayback() }
  catch (cause) { uiError.value = `播放状态保存失败：${errorMessage(cause)}` }
  try {
    await library.logout()
    settingsDialog.value?.close()
    selectNavigation('recommend')
  } catch (cause) { uiError.value = errorMessage(cause) }
}
function searchTerm(keyword: string) {
  if (!library.profile) { void library.connect(); return }
  globalQuery.value = keyword
  setScene('library')
  library.search(keyword)
}
function runCommand(target: CommandTarget) {
  switch (target.kind) {
    case 'playlist': {
      const playlist = library.playlists.find(item => item.id === target.id)
      if (playlist) void openPlaylist(playlist)
      break
    }
    case 'artist':
    case 'album': openCatalog(target.kind, target.id); break
    case 'recent':
    case 'artists':
    case 'albums': selectNavigation('favorites'); homeCategory.value = target.kind; break
    case 'downloads': openDownloads(); break
    case 'theme': toggleTheme(); break
    case 'mini':
    case 'desktop-lyrics': void showCompanion(target.kind); break
    case 'menubar': player.updateSettings({ menubarLyrics: !player.settings.menubarLyrics }); break
    case 'settings': showSettings(); break
    case 'search': searchTerm(target.keyword); break
  }
}
function clearSearch() {
  searchText.value = ''
  if (library.view === 'search') library.search('')
  searchInput.value?.focus()
}
let pointerButton: Element | null = null
function rememberPointer(event: PointerEvent) {
  pointerButton = event.target instanceof Element ? event.target.closest('.topbar button,.player-dock button,.lyrics-toolbar button') : null
}
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Tab') pointerButton = null
  const action = windowShortcut(event, pointerButton, queueOpen.value)
  if (action && event.key === 'Escape' && selection.ids.size && !(event.target instanceof Element && event.target.closest('.queue-drawer'))) {
    event.preventDefault()
    selection.clear()
    return
  }
  if (!action || (action === 'escape' && scene.value !== 'lyrics')) return
  event.preventDefault()
  switch (action) {
    case 'back': goBack(); break
    case 'escape': setScene('library'); break
    case 'previous': void player.previous(); break
    case 'next': void player.next(); break
    case 'mute': player.toggleMute(); break
    case 'louder': player.adjustVolume(0.05); break
    case 'quieter': player.adjustVolume(-0.05); break
    case 'queue': queueOpen.value = !queueOpen.value; break
    case 'toggle': void player.toggle(); break
    case 'rewind': player.seek(player.time / 1000 - 5); break
    case 'forward': player.seek(player.time / 1000 + 5); break
    case 'lyrics': setScene(scene.value === 'lyrics' ? 'library' : 'lyrics'); break
    case 'settings': showSettings(); break
    case 'palette': paletteOpen.value = true; break
    case 'search': setScene('library'); void nextTick(() => searchInput.value?.focus()); break
  }
}

onMounted(async () => {
  systemAppearance.addEventListener('change', updateSystemAppearance)
  document.addEventListener('keydown', keyboard)
  document.addEventListener('visibilitychange', onVisibilityChange)
  player.setVisualActive(false)
  if (native) {
    unlistenDownload = await listen<{ owner: string; mid: string; received: number; total: number | null }>('download-progress', event => { if (event.payload.owner === library.profile?.uin) downloads.progress(event.payload) })
    renewalTimer = setInterval(async () => {
      if (!library.profile || library.profile.offline) return
      const owner = accountVersion.value
      try { await api.renew() }
      catch (cause) { if (owner === accountVersion.value) uiError.value = `登录续期失败：${errorMessage(cause)}` }
    }, 15 * 60 * 1000)
  }
  if (desktop) {
    stopCompanions = bindCompanions(player, theme)
    unlistenDesktop = await listen<string>('desktop-action', event => {
      if (event.payload === 'toggle') void player.toggle()
      else if (event.payload === 'next') void player.next()
      else if (event.payload === 'previous') void player.previous()
      else if (event.payload === 'lyrics') setScene(scene.value === 'lyrics' ? 'library' : 'lyrics')
      else if (event.payload === 'quit') void quitApp()
    })
    const window = getCurrentWindow()
    unlistenFocus = await window.onFocusChanged(() => { void observeVisibility() })
    unlistenResize = await window.onResized(() => { void observeVisibility() })
    unlistenClose = await window.onCloseRequested(async event => {
      event.preventDefault()
      try {
        await player.flushPlayback()
        if (player.settings.closeToTray) { await api.hideMain(); visibilityVersion++; player.setVisualActive(false) }
        else await api.quit()
      } catch (cause) { uiError.value = `窗口尚未关闭：${errorMessage(cause)}` }
    })
  }
  await Promise.all([library.initialize(), player.initialize()])
})
onUnmounted(() => {
  accountVersion.value++
  visibilityVersion++
  player.setVisualActive(false)
  systemAppearance.removeEventListener('change', updateSystemAppearance)
  document.removeEventListener('keydown', keyboard)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  unlistenResize?.()
  unlistenClose?.()
  unlistenDesktop?.()
  unlistenFocus?.()
  unlistenDownload?.()
  stopCompanions?.()
  clearInterval(renewalTimer)
})
</script>

<template>
  <div class="app-shell" @pointerdown.capture="rememberPointer" :data-theme="theme" :class="{ 'lyrics-mode': scene === 'lyrics', 'web-demo': demo, 'queue-open': queueOpen }">
    <div class="workspace">
      <aside class="sidebar" :inert="scene === 'lyrics'" :aria-hidden="scene === 'lyrics'">
        <div class="sidebar-drag" data-tauri-drag-region><span v-if="demo" class="demo-traffic" aria-hidden="true"><i></i><i></i><i></i></span></div>
        <nav class="sidebar-nav" aria-label="主导航">
          <section class="sidebar-group" aria-label="探索">
            <h2>探索</h2>
            <button class="sidebar-item" :class="{ selected: library.view === 'library' && homeNavigation === 'recommend' }" :aria-current="library.view === 'library' && homeNavigation === 'recommend' ? 'page' : undefined" title="为你推荐" @click="selectNavigation('recommend')"><House :size="18"/><span>为你推荐</span></button>
            <button class="sidebar-item" :class="{ selected: library.view === 'library' && homeNavigation === 'discover' }" :aria-current="library.view === 'library' && homeNavigation === 'discover' ? 'page' : undefined" title="浏览发现" @click="selectNavigation('discover')"><Compass :size="18"/><span>浏览发现</span></button>
          </section>
          <section class="sidebar-group" aria-label="资料库">
            <h2>资料库</h2>
            <button class="sidebar-item" :class="{ selected: (library.view === 'playlist' && library.selected?.kind === 'liked') || (library.view === 'library' && homeNavigation === 'favorites' && homeCategory === 'songs') }" :aria-current="(library.view === 'playlist' && library.selected?.kind === 'liked') || (library.view === 'library' && homeNavigation === 'favorites' && homeCategory === 'songs') ? 'page' : undefined" title="喜欢的歌曲" @click="openLiked"><Heart class="sidebar-heart" :size="18" fill="currentColor"/><span>喜欢的歌曲</span></button>
            <button class="sidebar-item" :class="{ selected: library.view === 'library' && homeNavigation === 'favorites' && homeCategory === 'recent' }" :aria-current="library.view === 'library' && homeNavigation === 'favorites' && homeCategory === 'recent' ? 'page' : undefined" title="最近播放" @click="selectFavorites('recent')"><Clock3 :size="18"/><span>最近播放</span></button>
            <button class="sidebar-item" :class="{ selected: library.view === 'library' && homeNavigation === 'favorites' && (homeCategory === 'albums' || homeCategory === 'artists' || homeCategory === 'playlists') }" :aria-current="library.view === 'library' && homeNavigation === 'favorites' && (homeCategory === 'albums' || homeCategory === 'artists' || homeCategory === 'playlists') ? 'page' : undefined" title="我的收藏" @click="selectFavorites('albums')"><Library :size="18"/><span>我的收藏</span></button>
            <button class="sidebar-item" :class="{ selected: library.view === 'downloads' }" :aria-current="library.view === 'downloads' ? 'page' : undefined" title="下载与离线" @click="openDownloads"><Download :size="18"/><span>下载与离线</span></button>
          </section>
          <section class="sidebar-group" aria-label="我的歌单">
            <div class="sidebar-group-heading"><h2>我的歌单</h2><button class="sidebar-create" :disabled="library.profile?.offline" aria-label="新建歌单" title="新建歌单" @click="createPlaylist"><Plus :size="16"/></button></div>
            <button v-for="playlist in sidebarPlaylists" :key="playlist.id" class="sidebar-item sidebar-playlist" :class="{ selected: library.view === 'playlist' && library.selected?.id === playlist.id }" :aria-current="library.view === 'playlist' && library.selected?.id === playlist.id ? 'page' : undefined" :title="playlist.name" @click="openPlaylist(playlist)"><CoverArt :src="playlist.cover"/><span>{{ playlist.name }}</span></button>
          </section>
        </nav>
      </aside>
      <main :class="{ 'library-receded': scene === 'lyrics' }" :inert="scene === 'lyrics'" :aria-hidden="scene === 'lyrics'">
        <div ref="contentScroll" class="content-scroll" @wheel.passive="scroll.cancel" @touchstart.passive="scroll.cancel" @pointerdown="scroll.cancel" @keydown="scroll.cancel">
          <div class="content-frame">
          <header class="topbar" data-tauri-drag-region>
            <button v-if="library.view !== 'library'" class="topbar-back" :title="`返回${backLabel}`" @click="goBack"><ChevronLeft :size="17"/><span>返回{{ backLabel }}</span></button>
            <span v-else class="topbar-drag" data-tauri-drag-region></span>
            <div class="topbar-actions"><span v-if="demo" class="demo-badge" title="网页演示不连接真实 QQ 账户">网页演示</span><TopbarSearch ref="searchInput" v-model="searchText" :local="localSearch" :owner="library.profile?.uin" :demo="demo"
              @search="searchTerm" @song="searchSong" @artist="mid => openCatalog('artist', mid)" @album="mid => openCatalog('album', mid)"
              @clear="clearSearch" @jump="paletteOpen = true"/><button class="icon-button theme-toggle" :aria-label="theme === 'light' ? '切换夜间模式' : '切换日间模式'" @click="toggleTheme"><Moon v-if="theme === 'light'" :size="18"/><Sun v-else :size="18"/></button><button class="account-menu" :aria-label="library.profile ? '账户与设置' : '登录 QQ 音乐'" :title="library.profile?.nickname || '登录 QQ 音乐'" @click="library.profile ? showSettings() : library.connect()"><img v-if="library.profile?.avatar" :src="library.profile.avatar" alt=""/><QrCode v-else :size="18"/></button></div>
          </header>
          <div class="content-body">
          <div v-if="library.profile?.offline" class="inline-warning offline-banner">当前离线，只能播放已下载歌曲和查看本地记录。<button class="text-button" @click="library.initialize">重新连接</button></div>
          <HomeView v-if="library.view === 'library'" v-model:category="homeCategory" :navigation="homeNavigation" :keyword="favoriteFilter" @clear-filter="clearSearch" :busy="busyAll" @browse="browse" @search="searchTerm" @downloads="openDownloads" @playlist="openPlaylist" @create-playlist="playlistDialog?.open('create')" @album="mid => openCatalog('album', mid)" @artist="mid => openCatalog('artist', mid)" @track-artist="openTrackArtist" @track-album="openTrackAlbum" @play="playCatalog" @shuffle="shuffleCatalog" @play-next="track => player.enqueue(track, true)" @enqueue="player.enqueue" @actions="target => trackActions?.open(target)"/>

          <CatalogView v-else-if="catalogView" :key="library.profile?.uin" :view="(library.view as 'artists' | 'albums' | 'artist' | 'album')" :artist-mid="library.artistMid" :album-id="library.albumId" :current-mid="player.current?.mid" :playing="player.playing" @library="goLibrary" @navigate="openCatalog" @artist="openTrackArtist" @album="openTrackAlbum" @play="playCatalog" @shuffle="shuffleCatalog" @play-next="track => player.enqueue(track, true)" @enqueue="player.enqueue" @actions="target => trackActions?.open(target)" />
          <DownloadsView v-else-if="library.view === 'downloads'" />
          <SearchView v-else-if="library.view === 'search'" :keyword="library.query" :current-mid="player.current?.mid" :playing="player.playing" @query="searchTerm" @artist="mid => openCatalog('artist', mid)" @album="mid => openCatalog('album', mid)" @playlist="openPlaylist" @track-artist="openTrackArtist" @track-album="openTrackAlbum" @play="playCatalog" @play-next="track => player.enqueue(track, true)" @enqueue="player.enqueue" @actions="target => trackActions?.open(target)" />
          <section v-else-if="library.view === 'playlist' && library.selected" class="tracks-view">
            <CoverHero class="playlist-hero" :cover="library.selected.cover">
              <CoverArt :src="library.selected.cover" :liked="library.selected.kind === 'liked'" class="playlist-hero-cover"/>
              <div class="playlist-hero-info">
                <span class="content-kind">{{ playlistKind[library.selected.kind] }}</span>
                <h1>{{ library.selected.name }}</h1>
                <p><template v-if="playlistCredit">{{ playlistCredit }}<span class="middle-dot">·</span></template>{{ library.total }} 首歌曲</p>
                <div class="playlist-actions">
                  <button class="button primary" :disabled="!library.tracks.length || library.loadingMore || busyAll || filterLoading" @click="playAll()">
                    <LoaderCircle v-if="busyAll" :size="16" class="spinning"/><Play v-else :size="15" fill="currentColor"/>播放全部
                  </button>
                  <button class="button secondary" :disabled="!library.tracks.length || library.loadingMore || busyAll || filterLoading" @click="playAll(true)"><Shuffle :size="16"/>随机播放</button>
                  <PlaylistFavoriteButton v-if="library.selected.id !== discovery.daily?.playlist.id" :playlist="library.selected"/>
                  <LocateTrackButton :key="playlistLocateKey" :list="playlistTrackList" :has-more="canFindPlaylistTrack"
                    :loading="library.loadingMore || busyAll || filterLoading" :failed="!!library.error" @more="library.loadMore" />
                  <template v-if="library.selected.kind === 'created'">
                    <button class="text-button" :disabled="library.profile?.offline" @click="playlistDialog?.open('rename', library.selected)">重命名</button>
                    <button class="text-button" :disabled="library.profile?.offline" @click="playlistDialog?.open('delete', library.selected)">删除歌单</button>
                  </template>
                </div>
              </div>
            </CoverHero>
            <div v-if="library.state === 'loading'" class="empty-state" role="status"><LoaderCircle :size="28" class="spinning" /><p>正在加载歌曲</p></div>
            <div v-if="library.state === 'error' && library.error" class="inline-error" role="alert"><span>{{ library.error }}</span><button class="text-button" @click="openPlaylist(library.selected!)">重试</button></div>
            <div v-if="library.tracks.length" class="track-tools"><label class="track-filter"><Search :size="15" /><input v-model="trackFilter" aria-label="在歌单中查找" placeholder="查找歌名、歌手或专辑" /></label><select v-model="trackSort" aria-label="歌曲排序"><option value="default">原始顺序</option><option value="title">按歌名</option><option value="artist">按歌手</option><option value="album">按专辑</option><option value="duration">按时长</option></select><button class="text-button" :disabled="trackSort === 'default'" :aria-label="sortDescending ? '切换升序' : '切换降序'" @click="sortDescending = !sortDescending">{{ sortDescending ? '降序' : '升序' }}</button><span class="filter-count"><LoaderCircle v-if="filterLoading" :size="13" class="spinning" />{{ filterLoading ? `正在读取完整歌单 ${library.tracks.length} / ${library.total}` : `${displayedTracks.length} 首` }}</span></div>
            <TrackList v-if="library.tracks.length" ref="playlistTrackList" :key="library.selected.id" :tracks="displayedTracks" :removable-playlist="library.selected" :current-mid="player.current?.mid" :playing="player.playing" resume-from-list @artist="openTrackArtist" @album="openTrackAlbum" @play="playTrack" @play-next="track => player.enqueue(track, true)" @enqueue="player.enqueue" @actions="target => trackActions?.open(target)" />
            <p v-if="library.tracks.length && !displayedTracks.length && !library.hasMore && !library.error" class="empty-state">没有匹配的歌曲，试试其他歌名或歌手。</p>
            <div v-if="library.state === 'ready' && !library.tracks.length" class="empty-state"><Music2 :size="32" :stroke-width="1.4" /><h3>歌单中还没有歌曲</h3><p>在 QQ 音乐中添加歌曲后刷新。</p></div>
            <CatalogPager v-if="library.state === 'ready'" :key="library.selected.id" :state="library.loadingMore ? 'loading' : library.error ? 'error' : 'ready'"
              :error="library.error" :has-more="library.hasMore" :loaded="library.tracks.length" :total="library.total"
              :manual-only="filtering || busyAll" @load="library.loadMore" />
          </section>
        </div></div></div>
      </main>
      <Transition name="lyrics-reveal">
        <div v-if="lyricsOpened" v-show="scene === 'lyrics'" :inert="scene !== 'lyrics'" class="lyrics-layer" aria-label="歌词页面">
      <header class="lyrics-toolbar" data-tauri-drag-region>
        <button class="lyric-back" aria-label="返回音乐资料库" title="返回（Esc）" @click="setScene('library')"><ChevronDown :size="21" /></button>
        <div class="lyric-options"><button :class="{ selected: showTranslation }" :aria-pressed="showTranslation" @click="showTranslation = !showTranslation">译文</button><button :class="{ selected: showRomanization }" :aria-pressed="showRomanization" @click="showRomanization = !showRomanization">音译</button><button class="icon-button" aria-label="设置" @click="showSettings()"><SlidersHorizontal :size="18" /></button></div>
      </header>
        <LyricsView :show-translation="showTranslation" :show-romanization="showRomanization" @artist="openTrackArtist" @album="mid => openCatalog('album', mid)"><template #controls><PlayerDock v-if="scene === 'lyrics'" lyrics @lyrics="setScene('library')" :queue-open="queueOpen" @queue="queueOpen = !queueOpen" @artist="openTrackArtist" /></template></LyricsView>
        </div>
      </Transition>

      <div v-if="scene === 'library'" class="dock-positioner"><PlayerDock @lyrics="setScene('lyrics')" :queue-open="queueOpen" @queue="queueOpen = !queueOpen" @artist="openTrackArtist" /></div>
    </div>
    <div class="overlay-region">
      <div class="floating-feedback">
        <div v-if="player.playbackError" class="playback-error" role="alert"><span>{{ player.playbackError }}</span><button v-if="player.current" class="text-button" @click="player.play(player.current)">重试</button><button class="icon-button" aria-label="关闭播放错误" @click="player.playbackError = ''"><X :size="14" /></button></div>
        <div v-if="notices" class="notice-toast" :role="notices.status ? 'status' : 'alert'"><span>{{ notices.message }}</span><button class="icon-button" aria-label="关闭提示" @click="notices.close"><X :size="16" /></button></div>
        <button v-if="scene === 'library' && showBackToTop" type="button" class="back-to-top" aria-label="回到顶部" title="回到顶部" @click="scroll.backToTop"><ArrowUp :size="18" /></button>
        <TrackBatchBar v-if="scene === 'library'" />
      </div>
      <QueueDrawer :open="queueOpen" @close="queueOpen = false" @downloads="openDownloads" />
    </div>

    <dialog ref="loginDialog" class="login-dialog" aria-labelledby="login-title" @cancel.prevent="library.cancelLogin">
      <button class="icon-button login-close" aria-label="取消登录" @click="library.cancelLogin"><X :size="19" /></button>
      <span class="login-brand"><AudioLines :size="24" :stroke-width="1.8" /></span>
      <h2 id="login-title">登录 QQ 音乐</h2>
      <div class="login-methods" role="group" aria-label="扫码方式"><button v-for="method in ([['qq','QQ'],['wx','微信'],['mobile','QQ 音乐']] as const)" :key="method[0]" :class="{ selected: library.loginKind === method[0] }" :aria-pressed="library.loginKind === method[0]" @click="library.setLoginKind(method[0])">{{ method[1] }}</button></div><p class="login-instruction">打开 <strong>{{ loginApp }}</strong>，扫一扫</p>
      <div class="qr-frame" :class="{ 'qr-inactive': ['expired','refused','error'].includes(library.loginStatus) }">
        <img v-if="library.loginQr" :src="library.loginQr.image" :alt="`QQ 音乐登录二维码，请使用${loginApp}扫码`" />
        <div v-if="library.loginStatus === 'loading'" class="qr-loading"><LoaderCircle :size="28" class="spinning" /><span>正在获取二维码</span></div>
        <div v-if="['expired','refused','error'].includes(library.loginStatus)" class="qr-overlay"><RefreshCw :size="26" /><strong>{{ library.loginStatus === 'expired' ? '二维码已过期' : library.loginStatus === 'refused' ? '你已取消授权' : '二维码暂不可用' }}</strong><button class="button primary" @click="library.connect">刷新二维码</button></div>
      </div>
      <div class="qr-status" role="status"><template v-if="library.loginStatus === 'scanned'"><Check :size="15" /><span>已扫码，请在{{ loginApp }}上确认登录</span></template><template v-else-if="library.loginStatus === 'waiting'"><span class="live-dot pulsing"></span><span>等待扫码 · 二维码 3 分钟内有效</span></template><span v-else-if="library.loginStatus === 'error'">{{ library.loginError }}</span><span v-else>扫码后会自动同步你的音乐资料库</span></div>
      <div class="login-privacy">QQ 官方授权<span>·</span>登录凭据仅存本机钥匙串</div>
    </dialog>

    <dialog ref="settingsDialog" @click.self="closeBackdrop" class="settings-dialog" aria-label="设置">
      <SettingsPanel ref="settingsPanel" v-model:appearance="appearance" :demo="demo" @close="settingsDialog?.close()" @logout="logout" @connect="settingsDialog?.close(); library.connect()" @companion="showCompanion" @downloads="settingsDialog?.close(); openDownloads()" />
    </dialog>

    <PlaylistDialog ref="playlistDialog" /><TrackActions ref="trackActions" :play-from-list="library.view === 'playlist' ? playTrack : undefined" @downloads="openDownloads" />

    <CommandPalette v-if="paletteOpen" :commands="commands" @close="paletteOpen = false" @run="runCommand" />
  </div>
</template>
