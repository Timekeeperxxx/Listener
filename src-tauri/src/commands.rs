use crate::{desktop, main_window, window_error};
use listener_core::{
    error::Result,
    login,
    mix_audio::QqMixPlan,
    models::*,
    playback_cache::{DesktopSource, PlaybackCache},
    LoginPoll,
};
use std::sync::Arc;
use tauri::{Emitter, Manager, State, WebviewWindow};

type Storage<'a> = State<'a, Arc<PlaybackCache>>;

#[tauri::command]
pub(crate) async fn get_session(
    window: WebviewWindow,
    state: Storage<'_>,
) -> Result<Option<Profile>> {
    main_window(&window)?;
    listener_core::get_session_core(&state).await
}

#[tauri::command]
pub(crate) async fn renew_session(
    window: WebviewWindow,
    state: Storage<'_>,
    force: bool,
) -> Result<()> {
    main_window(&window)?;
    listener_core::renew_session(&state, force).await
}

#[tauri::command]
pub(crate) async fn mutate_playlist(
    window: WebviewWindow,
    state: Storage<'_>,
    action: String,
    owner: Option<String>,
    id: Option<String>,
    name: Option<String>,
    track: Option<Track>,
) -> Result<Library> {
    main_window(&window)?;
    let snapshot = state.snapshot()?;
    if let Some(owner) = owner {
        snapshot.ensure_owner(&owner)?;
    }
    listener_core::mutate_playlist_core(&state, &snapshot, action, id, name, track).await
}

#[tauri::command]
pub(crate) async fn open_login(
    window: WebviewWindow,
    state: Storage<'_>,
    kind: String,
) -> Result<login::QrImage> {
    main_window(&window)?;
    listener_core::open_login_core(&state, kind).await
}

#[tauri::command]
pub(crate) async fn poll_login(
    window: WebviewWindow,
    state: Storage<'_>,
    id: String,
) -> Result<LoginPoll> {
    main_window(&window)?;
    listener_core::poll_login_core(&state, id).await
}

#[tauri::command]
pub(crate) async fn cancel_login(window: WebviewWindow, state: Storage<'_>) -> Result<()> {
    main_window(&window)?;
    listener_core::cancel_login(&state).await
}

#[tauri::command]
pub(crate) async fn logout(window: WebviewWindow, state: Storage<'_>) -> Result<()> {
    main_window(&window)?;
    listener_core::logout_core(&state).await
}

#[tauri::command]
pub(crate) async fn get_library(window: WebviewWindow, state: Storage<'_>) -> Result<Library> {
    main_window(&window)?;
    listener_core::get_library(&state, &state.snapshot()?).await
}

#[tauri::command]
pub(crate) async fn get_playlist(
    window: WebviewWindow,
    state: Storage<'_>,
    id: String,
    offset: u64,
) -> Result<PlaylistPage> {
    main_window(&window)?;
    listener_core::get_playlist(&state, &state.snapshot()?, id, offset).await
}

#[tauri::command]
pub(crate) async fn get_catalog_artists(
    window: WebviewWindow,
    state: Storage<'_>,
    keyword: String,
    offset: u64,
    area: i32,
) -> Result<CatalogPage<ArtistRef>> {
    main_window(&window)?;
    listener_core::get_catalog_artists(&state, &state.snapshot()?, keyword, offset, area).await
}

#[tauri::command]
pub(crate) async fn get_catalog_albums(
    window: WebviewWindow,
    state: Storage<'_>,
    keyword: String,
    offset: u64,
    area: i32,
) -> Result<CatalogPage<CatalogAlbum>> {
    main_window(&window)?;
    listener_core::get_catalog_albums(&state, &state.snapshot()?, keyword, offset, area).await
}

#[tauri::command]
pub(crate) async fn get_artist_detail(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
) -> Result<ArtistDetail> {
    main_window(&window)?;
    listener_core::get_artist_detail(&state, &state.snapshot()?, mid).await
}

#[tauri::command]
pub(crate) async fn get_artist_songs(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
    offset: u64,
    order: ArtistSongOrder,
) -> Result<CatalogPage<Track>> {
    main_window(&window)?;
    listener_core::get_artist_songs(&state, &state.snapshot()?, mid, offset, order).await
}

#[tauri::command]
pub(crate) async fn get_artist_albums(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
    offset: u64,
) -> Result<CatalogPage<CatalogAlbum>> {
    main_window(&window)?;
    listener_core::get_artist_albums(&state, &state.snapshot()?, mid, offset).await
}

#[tauri::command]
pub(crate) async fn get_album_meta(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
) -> Result<CatalogAlbum> {
    main_window(&window)?;
    listener_core::get_album_meta(&state, &state.snapshot()?, mid).await
}

#[tauri::command]
pub(crate) async fn get_album_detail(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
) -> Result<AlbumDetail> {
    main_window(&window)?;
    listener_core::get_album_detail(&state, &state.snapshot()?, mid).await
}

#[tauri::command]
pub(crate) async fn get_catalog_track(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
) -> Result<Track> {
    main_window(&window)?;
    listener_core::get_catalog_track(&state, &state.snapshot()?, mid).await
}

#[tauri::command]
pub(crate) async fn search_tracks(
    window: WebviewWindow,
    state: Storage<'_>,
    keyword: String,
    page: u32,
) -> Result<Vec<Track>> {
    main_window(&window)?;
    listener_core::search_tracks(&state, &state.snapshot()?, keyword, page).await
}

#[tauri::command]
pub(crate) async fn get_source(
    window: WebviewWindow,
    state: Storage<'_>,
    track: Track,
) -> Result<DesktopSource> {
    main_window(&window)?;
    state.desktop_source(&state.snapshot()?, &track).await
}

#[tauri::command]
pub(crate) async fn cache_started(
    window: WebviewWindow,
    state: Storage<'_>,
    ticket: String,
) -> Result<()> {
    main_window(&window)?;
    state.cache_started(&ticket).await
}

#[tauri::command]
pub(crate) async fn get_lyrics(
    window: WebviewWindow,
    state: Storage<'_>,
    track: Track,
) -> Result<RawLyrics> {
    main_window(&window)?;
    state.raw_lyrics(&state.snapshot()?, track).await
}

#[tauri::command]
pub(crate) fn get_history(window: WebviewWindow, state: Storage<'_>) -> Result<Vec<Track>> {
    main_window(&window)?;
    listener_core::get_history(&state, &state.snapshot()?)
}

#[tauri::command]
pub(crate) fn record_play(window: WebviewWindow, state: Storage<'_>, track: Track) -> Result<()> {
    main_window(&window)?;
    listener_core::record_play_current(&state, track)
}

#[tauri::command]
pub(crate) fn get_playback(
    window: WebviewWindow,
    state: Storage<'_>,
    owner: String,
) -> Result<Option<PlaybackState>> {
    main_window(&window)?;
    listener_core::get_playback(&state, owner)
}

#[tauri::command]
pub(crate) fn save_playback(
    window: WebviewWindow,
    state: Storage<'_>,
    owner: String,
    playback: PlaybackState,
) -> Result<()> {
    main_window(&window)?;
    listener_core::save_playback(&state, owner, playback)
}

#[tauri::command]
pub(crate) fn get_settings(window: WebviewWindow, state: Storage<'_>) -> Result<Settings> {
    main_window(&window)?;
    listener_core::get_settings(&state)
}

#[tauri::command]
pub(crate) async fn save_settings(
    window: WebviewWindow,
    state: Storage<'_>,
    settings: Settings,
) -> Result<()> {
    main_window(&window)?;
    state
        .save_desktop_settings(settings, move |shortcuts| {
            desktop::apply_shortcuts(window.app_handle(), shortcuts)
        })
        .await
}

#[tauri::command]
pub(crate) async fn get_search_suggestions(
    window: WebviewWindow,
    state: Storage<'_>,
    keyword: String,
) -> Result<SearchSuggestions> {
    main_window(&window)?;
    listener_core::get_search_suggestions(&state, &state.snapshot()?, keyword).await
}

#[tauri::command]
pub(crate) async fn get_search_tracks(
    window: WebviewWindow,
    state: Storage<'_>,
    keyword: String,
    offset: u64,
) -> Result<CatalogPage<Track>> {
    main_window(&window)?;
    listener_core::get_search_tracks(&state, &state.snapshot()?, keyword, offset).await
}

#[tauri::command]
pub(crate) async fn get_search_playlists(
    window: WebviewWindow,
    state: Storage<'_>,
    keyword: String,
    offset: u64,
) -> Result<CatalogPage<Playlist>> {
    main_window(&window)?;
    listener_core::get_search_playlists(&state, &state.snapshot()?, keyword, offset).await
}

#[tauri::command]
pub(crate) async fn get_daily_recommendation(
    window: WebviewWindow,
    state: Storage<'_>,
    refresh: bool,
) -> Result<DailyRecommendation> {
    main_window(&window)?;
    let snapshot = state.snapshot()?;
    listener_core::get_daily_recommendation_core(&state, &snapshot, refresh).await
}

#[tauri::command]
pub(crate) async fn get_recommendation_radio(
    window: WebviewWindow,
    state: Storage<'_>,
) -> Result<Vec<Track>> {
    main_window(&window)?;
    listener_core::get_recommendation_radio(&state, &state.snapshot()?).await
}

#[tauri::command]
pub(crate) async fn get_recommended_playlists(
    window: WebviewWindow,
    state: Storage<'_>,
) -> Result<Vec<Playlist>> {
    main_window(&window)?;
    listener_core::get_recommended_playlists(&state, &state.snapshot()?).await
}

#[tauri::command]
pub(crate) async fn get_desktop_song_recommendation(
    window: WebviewWindow,
    state: Storage<'_>,
) -> Result<DesktopSongRecommendation> {
    main_window(&window)?;
    listener_core::get_desktop_song_recommendation(&state, &state.snapshot()?).await
}

#[tauri::command]
pub(crate) async fn get_featured_charts(
    window: WebviewWindow,
    state: Storage<'_>,
) -> Result<Vec<Chart>> {
    main_window(&window)?;
    listener_core::get_featured_charts(&state, &state.snapshot()?).await
}

#[tauri::command]
pub(crate) fn get_search_history(window: WebviewWindow, state: Storage<'_>) -> Result<Vec<String>> {
    main_window(&window)?;
    listener_core::get_search_history(&state)
}

#[tauri::command]
pub(crate) fn record_search(
    window: WebviewWindow,
    state: Storage<'_>,
    keyword: String,
) -> Result<()> {
    main_window(&window)?;
    listener_core::record_search(&state, keyword)
}

#[tauri::command]
pub(crate) fn clear_search_history(window: WebviewWindow, state: Storage<'_>) -> Result<()> {
    main_window(&window)?;
    listener_core::clear_search_history(&state)
}

#[tauri::command]
pub(crate) async fn get_saved_catalog(
    window: WebviewWindow,
    state: Storage<'_>,
) -> Result<SavedCatalog> {
    main_window(&window)?;
    let snapshot = state.snapshot()?;
    listener_core::get_saved_catalog_core(&state, &snapshot).await
}

#[tauri::command]
pub(crate) async fn save_catalog_artist(
    window: WebviewWindow,
    state: Storage<'_>,
    artist: ArtistRef,
    saved: bool,
) -> Result<SavedCatalog> {
    main_window(&window)?;
    let snapshot = state.snapshot()?;
    listener_core::save_catalog_artist_core(&state, &snapshot, artist, saved).await
}

#[tauri::command]
pub(crate) async fn save_catalog_album(
    window: WebviewWindow,
    state: Storage<'_>,
    album: CatalogAlbum,
    saved: bool,
) -> Result<SavedCatalog> {
    main_window(&window)?;
    let snapshot = state.snapshot()?;
    listener_core::save_catalog_album_core(&state, &snapshot, album, saved).await
}

#[tauri::command]
pub(crate) fn get_lyric_offset(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
) -> Result<i64> {
    main_window(&window)?;
    listener_core::get_lyric_offset(&state, mid)
}

#[tauri::command]
pub(crate) fn save_lyric_offset(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
    offset: i64,
) -> Result<()> {
    main_window(&window)?;
    listener_core::save_lyric_offset(&state, mid, offset)
}

#[tauri::command]
pub(crate) async fn get_storage_usage(
    window: WebviewWindow,
    state: Storage<'_>,
    owner: String,
) -> Result<StorageUsage> {
    main_window(&window)?;
    state.storage_usage(&state.snapshot()?, owner).await
}

#[tauri::command]
pub(crate) async fn clear_playback_cache(
    window: WebviewWindow,
    state: Storage<'_>,
    owner: String,
) -> Result<()> {
    main_window(&window)?;
    state.clear(&state.snapshot()?, owner).await?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn set_playback_cache_limit(
    window: WebviewWindow,
    state: Storage<'_>,
    owner: String,
    mb: u32,
) -> Result<()> {
    main_window(&window)?;
    state.set_limit(&state.snapshot()?, owner, mb).await?;
    Ok(())
}

#[tauri::command]
pub(crate) fn get_downloads(window: WebviewWindow, state: Storage<'_>) -> Result<Vec<Download>> {
    main_window(&window)?;
    listener_core::downloads::get_downloads(&state, &state.snapshot()?)
}

#[tauri::command]
pub(crate) fn cancel_download(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
) -> Result<()> {
    main_window(&window)?;
    listener_core::downloads::cancel_download_core(&state, &state.snapshot()?, mid)
}

#[tauri::command]
pub(crate) async fn download_track(
    window: WebviewWindow,
    state: Storage<'_>,
    track: Track,
    owner: Option<String>,
) -> Result<Download> {
    main_window(&window)?;
    let snapshot = state.snapshot()?;
    if let Some(owner) = owner {
        snapshot.ensure_owner(&owner)?;
    }
    listener_core::downloads::download_track_core(
        &state,
        &snapshot,
        state.support_dir(),
        track,
        |owner, mid, received, total| {
            window
                .emit(
                    "download-progress",
                    serde_json::json!({"owner":owner,"mid":mid,"received":received,"total":total}),
                )
                .map_err(window_error)
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn remove_download(
    window: WebviewWindow,
    state: Storage<'_>,
    mid: String,
) -> Result<()> {
    main_window(&window)?;
    listener_core::downloads::remove_download_core(
        &state,
        &state.snapshot()?,
        state.support_dir(),
        mid,
    )
    .await
}

#[tauri::command]
pub(crate) async fn get_qq_mix_plan(
    window: WebviewWindow,
    state: Storage<'_>,
    from: Track,
    to: Track,
) -> Result<QqMixPlan> {
    main_window(&window)?;
    listener_core::mix_audio::get_qq_mix_plan_core(&state, &state.snapshot()?, from, to).await
}
