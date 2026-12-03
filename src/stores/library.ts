import { useCatalogStore } from './catalog'
import { writePlaylistTracks } from '../lib/playlist-writes'
import { createQueuePlaylistSave } from './queue-playlist'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { api, native, errorMessage } from '../lib/api'
import type { Library, LoadState, LoginQr, Playlist, PlaylistMutation, Profile, Track } from '../types'

type LoginKind = 'qq' | 'wx' | 'mobile'

export const useLibraryStore = defineStore('library', () => {
  const catalog = useCatalogStore()
  const profile = shallowRef<Profile | null>(null)
  const playlists = shallowRef<Playlist[]>([])
  const tracks = shallowRef<Track[]>([])
  const recentTracks = shallowRef<Track[]>([])
  const recentState = ref<LoadState>('idle')
  const recentError = ref('')
  const selected = shallowRef<Playlist | null>(null)
  const view = ref<'library' | 'playlist' | 'search' | 'downloads' | 'artists' | 'albums' | 'artist' | 'album'>('library')
  const artistMid = ref('')
  const albumId = ref('')
  let playlistRevision = 0
  function currentRoute() {
    const page = view.value === 'playlist' && state.value === 'ready' ? {
      tracks: tracks.value, total: total.value, offset: offset.value, hasMore: hasMore.value, revision: playlistRevision,
    } : null
    const artistPage = view.value === 'artist' ? catalog.captureArtist(artistMid.value) : null
    return { artistPage, page, view: view.value, artist: artistMid.value, album: albumId.value, playlist: selected.value, query: query.value }
  }
  const catalogTrail = shallowRef<ReturnType<typeof currentRoute>[]>([])
  const previousRoute = computed(() => catalogTrail.value.at(-1))
  function rememberRoute() {
    catalogTrail.value = [...catalogTrail.value, currentRoute()]
  }
  function showCatalog(target: 'artists' | 'albums' | 'artist' | 'album', id = '') {
    if (view.value === target && (target === 'artist' ? artistMid.value === id : target === 'album' ? albumId.value === id : true)) return
    rememberRoute()
    navigation++
    loadingMore.value = false
    view.value = target
    if (target === 'artist') artistMid.value = id
    if (target === 'album') albumId.value = id
  }
  function backCatalog() {
    const previous = previousRoute.value
    catalogTrail.value = catalogTrail.value.slice(0, -1)
    navigation++
    loadingMore.value = false
    view.value = previous?.view ?? 'library'
    artistMid.value = previous?.artist ?? ''
    if (previous?.artistPage) catalog.restoreArtist(previous.artistPage)
    albumId.value = previous?.album ?? ''
    query.value = previous?.query ?? ''
    if (previous?.view !== 'playlist' || !previous.playlist) return
    if (selected.value?.id === previous.playlist.id && state.value !== 'loading' &&
        (!previous.page || previous.page.revision === playlistRevision)) return
    if (previous.page && previous.page.revision === playlistRevision) {
      selected.value = previous.playlist
      tracks.value = previous.page.tracks
      total.value = previous.page.total
      offset.value = previous.page.offset
      hasMore.value = previous.page.hasMore
      state.value = 'ready'
      error.value = ''
    } else {
      void loadPlaylist(previous.playlist)
    }
  }
  const loginKind = ref<LoginKind>('qq')
  const mutationBusy = ref(false)
  const mutationError = ref('')
  const playlistFavoriteError = ref('')
  const likedMids = shallowRef<Set<string>>(new Set())
  const likedTracks = shallowRef<Track[]>([])
  const likedState = ref<LoadState>('idle')
  const likingMid = ref<string | null>(null)
  const favoriteError = ref('')
  const state = ref<LoadState>('idle')
  const libraryState = ref<LoadState>('idle')
  const sessionLoading = ref(native)
  const error = ref('')
  const libraryError = ref('')
  const warnings = ref<string[]>([])
  const loginError = ref('')
  const loginWaiting = ref(false)
  const loginOpen = ref(false)
  const loginQr = shallowRef<LoginQr | null>(null)
  const loginStatus = ref<'loading' | 'waiting' | 'scanned' | 'expired' | 'refused' | 'error'>('loading')
  const total = ref(0)
  const offset = ref(0)
  const hasMore = ref(false)
  const loadingMore = ref(false)
  const query = ref('')
  const searchPage = ref(1)
  let navigation = 0
  let accountGeneration = 0
  let libraryRequest = 0
  let sessionRequest = 0
  let recentRequest = 0
  let loginAttempt = 0
  let loginTimer: ReturnType<typeof setTimeout> | undefined
  let likedRequest: Promise<void> | null = null
  let likedVersion = 0

  function applyMutationResult(result: Library) {
    libraryRequest++
    playlistRevision++
    playlists.value = result.playlists
    warnings.value = result.warnings
    libraryState.value = 'ready'
    libraryError.value = ''
  }
  const queueSave = createQueuePlaylistSave(profile, mutationBusy, applyMutationResult)

  async function saveQueueAsPlaylist(name: string, queue: Track[]) {
    const owner = profile.value
    const id = await queueSave.save(name, queue)
    if (id && owner === profile.value && view.value === 'playlist' && selected.value?.id === id) {
      const updated = playlists.value.find(item => item.id === id)
      if (updated) await loadPlaylist(updated)
    }
  }

  async function initialize() {
    if (!native) return
    const request = ++sessionRequest
    const generation = accountGeneration
    try {
      const account = await api.session()
      if (request !== sessionRequest || generation !== accountGeneration) return
      if (account?.uin !== profile.value?.uin) clearAccount()
      profile.value = account
      if (account?.offline) showDownloads()
      else if (account) await refresh()
    } catch (cause) {
      if (request === sessionRequest && generation === accountGeneration) loginError.value = errorMessage(cause)
    } finally { if (request === sessionRequest) sessionLoading.value = false }
  }

  async function refresh() {
    const request = ++libraryRequest
    libraryState.value = 'loading'
    libraryError.value = ''
    try {
      const result = await api.library()
      if (request !== libraryRequest) return
      playlists.value = result.playlists
      warnings.value = result.warnings
      libraryState.value = 'ready'
      void loadLiked(true)
    } catch (cause) {
      if (request !== libraryRequest) return
      libraryError.value = errorMessage(cause)
      libraryState.value = 'error'
    }
  }

  function clearAccount() {
    accountGeneration++
    libraryRequest++
    navigation++
    recentRequest++
    playlists.value = []
    tracks.value = []
    artistMid.value = ''
    albumId.value = ''
    catalogTrail.value = []
    query.value = ''
    recentTracks.value = []
    recentState.value = 'idle'
    recentError.value = ''
    selected.value = null
    total.value = 0
    offset.value = 0
    hasMore.value = false
    loadingMore.value = false
    libraryState.value = 'idle'
    libraryError.value = ''
    state.value = 'idle'
    error.value = ''
    warnings.value = []
    likedMids.value = new Set()
    likedTracks.value = []
    likedState.value = 'idle'
    likedRequest = null
    likingMid.value = null
    favoriteError.value = ''
    mutationBusy.value = false
    mutationError.value = ''
    playlistFavoriteError.value = ''
    view.value = 'library'
  }

  async function finishLogin(account: Profile) {
    clearAccount()
    profile.value = account
    loginWaiting.value = false
    loginOpen.value = false
    loginQr.value = null
    await refresh()
  }

  async function connect() {
    queueSave.reset()
    const attempt = ++loginAttempt
    clearTimeout(loginTimer)
    loginError.value = ''
    loginOpen.value = true
    loginStatus.value = 'loading'
    loginQr.value = null
    loginWaiting.value = true
    try {
      const request = await api.openLogin(loginKind.value)
      if (attempt !== loginAttempt) return
      loginQr.value = request
      loginStatus.value = 'waiting'
      const poll = async () => {
        try {
          const result = await api.pollLogin(request.id)
          if (attempt !== loginAttempt) return
          if (result.status === 'complete') {
            await finishLogin(result.profile)
          } else if (result.status === 'closed') {
            loginWaiting.value = false
            loginOpen.value = false
          } else if (result.status === 'expired' || result.status === 'refused') {
            loginStatus.value = result.status
            loginWaiting.value = false
          } else {
            loginStatus.value = result.status
            loginTimer = setTimeout(poll, 1500)
          }
        } catch (cause) {
          if (attempt !== loginAttempt) return
          loginError.value = errorMessage(cause)
          loginWaiting.value = false
          loginStatus.value = 'error'
        }
      }
      loginTimer = setTimeout(poll, 1500)
    } catch (cause) {
      if (attempt !== loginAttempt) return
      loginError.value = errorMessage(cause)
      loginWaiting.value = false
      loginStatus.value = 'error'
    }
  }

  async function cancelLogin() {
    loginAttempt++
    clearTimeout(loginTimer)
    loginWaiting.value = false
    loginOpen.value = false
    loginQr.value = null
    loginKind.value = 'qq'
    try { await api.cancelLogin() } catch (cause) { loginError.value = errorMessage(cause) }
  }

  async function logout() {
    queueSave.reset()
    loginAttempt++
    clearTimeout(loginTimer)
    await api.logout()
    loginKind.value = 'qq'
    clearAccount()
    profile.value = null
    loginError.value = ''
    loginWaiting.value = false
    loginOpen.value = false
    loginQr.value = null
  }

  function showLibrary() { navigation++; catalogTrail.value = []; view.value = 'library'; error.value = '' }
  function showDownloads() { if (view.value !== 'downloads') rememberRoute(); navigation++; view.value = 'downloads'; error.value = '' }
  function setLoginKind(kind: LoginKind) { loginKind.value = kind; if (loginOpen.value) void connect() }

  function loadLiked(force = false): Promise<void> {
    if (likedRequest) return likedRequest
    if (!force && likedState.value === 'ready') return Promise.resolve()
    const generation = accountGeneration
    const version = likedVersion
    likedState.value = 'loading'
    favoriteError.value = ''
    likedRequest = (async () => {
      try {
        const mids = new Set<string>()
        const items: Track[] = []
        let nextOffset = 0
        while (true) {
          const page = await api.playlist('liked', nextOffset)
          if (generation !== accountGeneration || version !== likedVersion) return
          page.tracks.forEach(track => { if (!mids.has(track.mid)) items.push(track); mids.add(track.mid) })
          if (!page.hasMore) break
          nextOffset = page.nextOffset
        }
        likedMids.value = mids
        likedTracks.value = items
        likedState.value = 'ready'
      } catch (cause) {
        if (generation === accountGeneration && version === likedVersion) { favoriteError.value = errorMessage(cause); likedState.value = 'error' }
      } finally { if (generation === accountGeneration) likedRequest = null }
    })()
    return likedRequest
  }

  async function toggleLike(track: Track) {
    if (likingMid.value !== null || mutationBusy.value || !profile.value || profile.value.offline) return
    const generation = accountGeneration
    if (likedState.value !== 'ready') await loadLiked()
    if (generation !== accountGeneration || likedState.value !== 'ready') return
    const add = !likedMids.value.has(track.mid)
    likingMid.value = track.mid
    favoriteError.value = ''
    try {
      const success = await mutate(add ? 'add' : 'remove', 'liked', null, track)
      if (!success && generation === accountGeneration) {
        likedVersion++
        favoriteError.value = mutationError.value
        likedState.value = 'error'
      }
    } finally { if (generation === accountGeneration) likingMid.value = null }
  }

  function hasPlaylistFavorite(id: string) {
    return playlists.value.some(item => item.id === id && item.kind === 'collected')
  }

  async function togglePlaylistFavorite(playlist: Playlist) {
    if (mutationBusy.value || !profile.value || profile.value.offline || libraryState.value !== 'ready' || warnings.value.length) return
    const generation = accountGeneration
    playlistFavoriteError.value = ''
    const success = await mutate(hasPlaylistFavorite(playlist.id) ? 'uncollect' : 'collect', playlist.id, null, null)
    if (!success && generation === accountGeneration) playlistFavoriteError.value = mutationError.value
  }

  async function mutate(action: PlaylistMutation, id: string | null, name: string | null, track: Track | null): Promise<boolean> {
    if (mutationBusy.value) return false
    const generation = accountGeneration
    const request = navigation
    mutationBusy.value = true
    mutationError.value = ''
    try {
      const result = await api.mutatePlaylist(action, id, name, track)
      if (generation !== accountGeneration) return false
      applyMutationResult(result)
      if (action === 'collect' || action === 'uncollect') return true
      if (id === 'liked' && track) {
        likedVersion++
        const mids = new Set(likedMids.value)
        if (action === 'add') mids.add(track.mid)
        else mids.delete(track.mid)
        likedMids.value = mids
        likedTracks.value = action === 'remove' ? likedTracks.value.filter(item => item.mid !== track.mid) : [track, ...likedTracks.value.filter(item => item.mid !== track.mid)]
        likedState.value = 'ready'
      }
      if (request === navigation && view.value === 'playlist' && selected.value?.id === id) {
        const updated = result.playlists.find(playlist => playlist.id === id)
        if (updated && id === 'liked' && track) {
          if (action === 'remove') {
            const wasLoaded = tracks.value.some(item => item.mid === track.mid)
            tracks.value = tracks.value.filter(item => item.mid !== track.mid)
            if (wasLoaded) offset.value = Math.max(0, offset.value - 1)
          } else if (updated.count > selected.value.count && !tracks.value.some(item => item.mid === track.mid)) {
            tracks.value = [track, ...tracks.value]
            offset.value++
          }
          selected.value = updated
          total.value = updated.count
          hasMore.value = offset.value < updated.count
        }
        else if (updated) await openPlaylist(updated)
        else showLibrary()
      }
      return true
    } catch (cause) {
      if (generation === accountGeneration) mutationError.value = errorMessage(cause)
      return false
    } finally { if (generation === accountGeneration) mutationBusy.value = false }
  }

  async function changePlaylistTracks(action: 'add' | 'remove', id: string, tracks: Track[], progress: (track: Track, reason?: string) => void) {
    const owner = profile.value
    if (!owner || owner.offline || loginOpen.value) throw new Error('请先连接 QQ 音乐账户。')
    if (mutationBusy.value) throw new Error('另一项歌单操作正在进行。')
    if (!playlists.value.some(item => item.kind === 'created' && item.id === id)) throw new Error('请选择当前账户的自建歌单。')
    const generation = accountGeneration, attempt = loginAttempt
    const current = () => generation === accountGeneration && attempt === loginAttempt && profile.value === owner
    mutationBusy.value = true
    try {
      // QQ prepends new songs. Keep the visible selection order in the target playlist.
      const ordered = action === 'add' ? [...tracks].reverse() : tracks
      for await (const write of writePlaylistTracks(action, id, ordered, owner.uin, current)) {
        if (!current()) return
        if ('library' in write) {
          applyMutationResult(write.library)
          progress(write.track)
        } else {
          progress(write.track, write.reason)
        }
      }
      if (current() && view.value === 'playlist' && selected.value?.id === id) {
        const updated = playlists.value.find(item => item.id === id)
        if (updated) await loadPlaylist(updated)
      }
    } finally {
      if (generation === accountGeneration) mutationBusy.value = false
    }
  }

  async function loadRecent() {
    const request = ++recentRequest
    recentState.value = 'loading'
    recentError.value = ''
    try {
      const result = await api.history()
      if (request !== recentRequest) return
      recentTracks.value = result
      recentState.value = 'ready'
    } catch (cause) {
      if (request !== recentRequest) return
      recentError.value = errorMessage(cause)
      recentState.value = 'error'
    }
  }

  function openPlaylist(playlist: Playlist) {
    if (view.value !== 'playlist' || selected.value?.id !== playlist.id) rememberRoute()
    return loadPlaylist(playlist)
  }

  async function loadPlaylist(playlist: Playlist) {
    const request = ++navigation
    view.value = 'playlist'
    selected.value = playlist
    tracks.value = []
    total.value = playlist.count
    offset.value = 0
    hasMore.value = false
    error.value = ''
    state.value = 'loading'
    loadingMore.value = false
    try {
      const page = await api.playlist(playlist.id, 0)
      if (request !== navigation) return
      tracks.value = page.tracks
      total.value = page.total
      offset.value = page.nextOffset
      hasMore.value = page.hasMore
      state.value = 'ready'
    } catch (cause) {
      if (request !== navigation) return
      error.value = errorMessage(cause)
      state.value = 'error'
    }
  }

  async function loadMore() {
    if (loadingMore.value || !hasMore.value) return
    const request = navigation
    loadingMore.value = true
    error.value = ''
    try {
      if (view.value === 'playlist' && selected.value) {
        const page = await api.playlist(selected.value.id, offset.value)
        if (request !== navigation) return
        const mids = new Set(tracks.value.map(t => t.mid))
        tracks.value = [...tracks.value, ...page.tracks.filter(t => !mids.has(t.mid))]
        offset.value = page.nextOffset
        hasMore.value = page.hasMore
        total.value = page.total
      } else if (view.value === 'search') {
        const page = await api.search(query.value, searchPage.value + 1)
        if (request !== navigation) return
        const mids = new Set(tracks.value.map(t => t.mid))
        tracks.value = [...tracks.value, ...page.filter(t => !mids.has(t.mid))]
        searchPage.value++
        hasMore.value = page.length === 30
      }
    } catch (cause) {
      if (request === navigation) error.value = errorMessage(cause)
    } finally { if (request === navigation) loadingMore.value = false }
  }

  async function completePlaylist(): Promise<Track[]> {
    if (loadingMore.value) throw new Error('歌曲正在加载，请稍后再播放全部。')
    const request = navigation
    while (hasMore.value) {
      await loadMore()
      if (request !== navigation) throw new Error('当前歌单已变化。')
      if (error.value) throw new Error(error.value)
    }
    return tracks.value
  }

  function search(keyword: string) {
    if (view.value !== 'search') rememberRoute()
    selected.value = null
    navigation++
    view.value = 'search'
    query.value = keyword.trim()
    tracks.value = []
    loadingMore.value = false
    error.value = ''
  }

  return { profile, playlists, tracks, recentTracks, recentState, recentError, selected, view, state, libraryState, sessionLoading, error,
    libraryError, warnings, loginError, loginWaiting, loginOpen, loginQr, loginStatus, total, offset, hasMore, loadingMore, query,
    loginKind, setLoginKind, mutationBusy, mutationError, likedMids, likedTracks, likedState, likingMid, favoriteError, loadLiked, toggleLike, mutate,
    queueSaveReport: queueSave.report, saveQueueAsPlaylist, changePlaylistTracks,
    playlistFavoriteError, hasPlaylistFavorite, togglePlaylistFavorite,
    artistMid, albumId, previousRoute, showCatalog, backCatalog,
    initialize, refresh, connect, cancelLogin, logout, showLibrary, showDownloads, loadRecent, openPlaylist, loadMore, completePlaylist, search }
})
