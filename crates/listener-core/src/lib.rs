mod audio_cache;
pub mod auth;
pub mod catalog;
mod cloud;
mod db;
pub mod downloads;
pub mod error;
mod favorites;
pub mod login;
pub mod mix_audio;
mod mobile;
pub mod models;
#[cfg(feature = "native-playback")]
pub mod native_lyrics;
pub mod playback_cache;
pub mod qq;
#[cfg(target_os = "ios")]
mod quick_login;
mod recommendations;
#[cfg(any(target_os = "ios", test))]
pub mod sms;
mod user_library;
#[cfg(target_os = "ios")]
pub use quick_login::{finish_quick_login, quick_login, QuickLoginUrl};

use auth::Credentials;
use db::Database;
use error::{AppError, Result};
use models::*;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex, MutexGuard, OnceLock,
};
#[derive(Default)]
struct SessionState {
    credentials: Option<Credentials>,
    generation: u64,
    renewal_result: Arc<OnceLock<Result<()>>>,
}

// A snapshot can cross an adapter boundary. Separate AppState instances must
// never accept one another's snapshots, even on their first login.
static NEXT_SESSION_GENERATION: AtomicU64 = AtomicU64::new(1);
#[derive(Default)]
struct LoginState {
    qr: Option<login::QrSession>,
    #[cfg(target_os = "ios")]
    sms: Option<sms::SmsLogin>,
}
pub struct AppState {
    qq: qq::QqMusic,
    db: Database,
    session: Mutex<SessionState>,
    login_generation: AtomicU64,
    login: Mutex<LoginState>,
    #[cfg(target_os = "ios")]
    quick_login: Mutex<Option<quick_login::Pending>>,
    renewal: tokio::sync::Mutex<()>,
    favorites: tokio::sync::Mutex<()>,
    downloads: Mutex<HashMap<String, Arc<tokio::sync::watch::Sender<bool>>>>,
    download_slots: tokio::sync::Semaphore,
}
pub struct Snapshot {
    credentials: Credentials,
    generation: u64,
    renewal_result: Arc<OnceLock<Result<()>>>,
}

impl Snapshot {
    pub fn ensure_owner(&self, owner: &str) -> Result<()> {
        if self.credentials.uin != owner {
            return Err(AppError::new("SESSION_CHANGED", "账户已变化，请重新加载。"));
        }
        Ok(())
    }
}

impl SessionState {
    fn snapshot(&self) -> Option<Snapshot> {
        Some(Snapshot {
            credentials: self.credentials.clone()?,
            generation: self.generation,
            renewal_result: self.renewal_result.clone(),
        })
    }

    fn replace(&mut self, credentials: Option<Credentials>) {
        self.credentials = credentials;
        self.generation = NEXT_SESSION_GENERATION.fetch_add(1, Ordering::Relaxed);
        self.renewal_result = Arc::default();
    }
}

impl AppState {
    pub fn open(app_dir: &std::path::Path) -> Result<Self> {
        std::fs::create_dir_all(app_dir)?;
        Ok(Self {
            qq: qq::QqMusic::new()?,
            db: Database::open(&app_dir.join("listener.sqlite3"))?,
            session: Mutex::new(SessionState::default()),
            login_generation: AtomicU64::new(0),
            login: Mutex::new(LoginState::default()),
            #[cfg(target_os = "ios")]
            quick_login: Mutex::new(None),
            renewal: tokio::sync::Mutex::new(()),
            favorites: tokio::sync::Mutex::new(()),
            downloads: Mutex::new(HashMap::new()),
            download_slots: tokio::sync::Semaphore::new(2),
        })
    }

    fn login_lock(&self) -> Result<std::sync::MutexGuard<'_, LoginState>> {
        self.login
            .lock()
            .map_err(|_| AppError::new("SESSION_ERROR", "登录会话异常，请重新启动应用。"))
    }

    fn session_lock(&self) -> Result<std::sync::MutexGuard<'_, SessionState>> {
        self.session
            .lock()
            .map_err(|_| AppError::new("SESSION_ERROR", "账户会话异常，请重新启动应用。"))
    }
    pub fn snapshot(&self) -> Result<Snapshot> {
        self.session_lock()?
            .snapshot()
            .ok_or_else(|| AppError::new("LOGIN_REQUIRED", "请先连接 QQ 音乐账户。"))
    }
    fn session_at(&self, generation: u64) -> Result<MutexGuard<'_, SessionState>> {
        let session = self.session_lock()?;
        if session.generation != generation {
            return Err(AppError::new("SESSION_CHANGED", "账户已变化，请重新加载。"));
        }
        Ok(session)
    }
    pub fn unchanged(&self, snapshot: &Snapshot) -> Result<()> {
        self.session_at(snapshot.generation).map(drop)
    }

    async fn renew_using<R: Future<Output = Result<Credentials>>>(
        &self,
        snapshot: &Snapshot,
        force: bool,
        renew: impl FnOnce(Credentials) -> R,
        save: impl FnOnce(&Credentials) -> Result<()>,
    ) -> Result<Credentials> {
        let _renewal = self.renewal.lock().await;
        {
            let session = self.session_at(snapshot.generation)?;
            let current = session
                .credentials
                .as_ref()
                .ok_or_else(|| AppError::new("LOGIN_REQUIRED", "请先连接 QQ 音乐账户。"))?;
            if current.music_key != snapshot.credentials.music_key {
                return Ok(current.clone());
            }
            if let Some(result) = snapshot.renewal_result.get() {
                result.clone()?;
                return Ok(current.clone());
            }
            if !force && !current.expires_soon() {
                return Ok(current.clone());
            }
        }
        let renewed = renew(snapshot.credentials.clone()).await;
        let mut session = self.session_at(snapshot.generation)?;
        let result = renewed.and_then(|credentials| {
            save(&credentials)?;
            session.credentials = Some(credentials.clone());
            Ok(credentials)
        });
        // Reads already using this ticket share even a failed renewal. A later
        // read gets a fresh attempt, so a transient error never poisons the session.
        snapshot
            .renewal_result
            .get_or_init(|| result.as_ref().map(|_| ()).map_err(Clone::clone));
        session.renewal_result = Arc::default();
        result
    }

    async fn renew(&self, snapshot: &Snapshot, force: bool) -> Result<Credentials> {
        self.renew_using(
            snapshot,
            force,
            async |auth| self.qq.renew(&auth).await,
            auth::save,
        )
        .await
    }

    async fn finish_read<T, F, R>(
        &self,
        generation: u64,
        first: Result<T>,
        refresh_on_success: bool,
        retry: impl FnOnce(Credentials) -> F,
        renew: impl FnOnce() -> R,
    ) -> Result<T>
    where
        F: Future<Output = Result<T>>,
        R: Future<Output = Result<Credentials>>,
    {
        drop(self.session_at(generation)?);
        match first {
            Ok(value) if !refresh_on_success => return Ok(value),
            Err(error) if error.code != "AUTH_EXPIRED" => return Err(error),
            _ => {}
        }
        let credentials = renew().await?;
        let result = retry(credentials).await;
        drop(self.session_at(generation)?);
        result
    }

    async fn run_read_with<T, F, R>(
        &self,
        snapshot: &Snapshot,
        read: impl Fn(Credentials) -> F,
        renew: impl FnOnce() -> R,
    ) -> Result<T>
    where
        F: Future<Output = Result<T>>,
        R: Future<Output = Result<Credentials>>,
    {
        self.unchanged(snapshot)?;
        let first = read(snapshot.credentials.clone()).await;
        self.finish_read(snapshot.generation, first, false, read, renew)
            .await
    }

    async fn run_read_at<T, F: Future<Output = Result<T>>>(
        &self,
        snapshot: &Snapshot,
        read: impl Fn(Credentials) -> F,
    ) -> Result<T> {
        self.run_read_with(snapshot, read, || self.renew(snapshot, true))
            .await
    }

    async fn read_source(
        &self,
        snapshot: &Snapshot,
        track: &Track,
        quality: AudioQuality,
    ) -> Result<PlaybackSource> {
        self.run_read_at(snapshot, async |auth| {
            self.qq.source(&auth, track, quality).await
        })
        .await
    }

    async fn read_saved_catalog(&self, snapshot: &Snapshot) -> Result<SavedCatalog> {
        self.run_read_at(snapshot, async |auth| self.qq.favorite_catalog(&auth).await)
            .await
    }
}

pub async fn get_session_core(state: &AppState) -> Result<Option<Profile>> {
    let (generation, active) = {
        let session = state.session_lock()?;
        (session.generation, session.snapshot())
    };
    // A cold restore has no published session yet. Serialize its Keychain access
    // with renewals, and publish the account only after the profile is verified.
    let _restore;
    let credentials = match &active {
        Some(snapshot) => snapshot.credentials.clone(),
        None => {
            _restore = state.renewal.lock().await;
            let _session = state.session_at(generation)?;
            let Some(credentials) = auth::load()? else {
                return Ok(None);
            };
            credentials
        }
    };
    let read_profile = async |auth: Credentials| -> Result<_> {
        let profile = state.qq.profile(&auth).await?;
        Ok((auth, profile))
    };
    let first = match read_profile(credentials.clone()).await {
        Err(error) if matches!(error.code.as_str(), "NETWORK_ERROR" | "NETWORK_TIMEOUT") => {
            let _session = state.session_at(generation)?;
            let Some(mut profile) =
                state
                    .db
                    .cached::<Profile>(&credentials.uin, "profile", u64::MAX)?
            else {
                return Err(error);
            };
            profile.offline = true;
            Ok((credentials.clone(), profile))
        }
        result => result,
    };
    let expires_soon = first
        .as_ref()
        .is_ok_and(|(auth, profile)| !profile.offline && auth.expires_soon());
    let (credentials, profile) = state
        .finish_read(
            generation,
            first,
            expires_soon,
            read_profile,
            async || match &active {
                Some(snapshot) => state.renew(snapshot, true).await,
                None => {
                    let renewed = state.qq.renew(&credentials).await;
                    let _session = state.session_at(generation)?;
                    let renewed = renewed?;
                    auth::save(&renewed)?;
                    Ok(renewed)
                }
            },
        )
        .await?;
    let mut session = state.session_at(generation)?;
    if !profile.offline {
        state.db.cache(&credentials.uin, "profile", &profile)?;
    }
    if active.is_none() {
        session.replace(Some(credentials));
    }
    Ok(Some(profile))
}

pub async fn renew_session(state: &AppState, force: bool) -> Result<()> {
    let snapshot = state.snapshot()?;
    state.renew(&snapshot, force).await?;
    Ok(())
}

pub async fn mutate_playlist_core(
    state: &AppState,
    snapshot: &Snapshot,
    action: String,
    id: Option<String>,
    name: Option<String>,
    track: Option<Track>,
) -> Result<Library> {
    state.unchanged(snapshot)?;
    let required_id = || {
        id.as_deref()
            .ok_or_else(|| AppError::new("INVALID_PLAYLIST", "请选择歌单。"))
    };
    let required_name = || {
        name.as_deref()
            .ok_or_else(|| AppError::new("INVALID_NAME", "请输入歌单名称。"))
    };
    let result = match action.as_str() {
        "create" => {
            state
                .qq
                .create_playlist(&snapshot.credentials, required_name()?)
                .await?
        }
        "rename" => {
            state
                .qq
                .rename_playlist(&snapshot.credentials, required_id()?, required_name()?)
                .await?
        }
        "delete" => {
            state
                .qq
                .delete_playlist(&snapshot.credentials, required_id()?)
                .await?
        }
        "collect" | "uncollect" => {
            state
                .qq
                .set_favorite_playlist(&snapshot.credentials, required_id()?, action == "collect")
                .await?
        }
        "add" | "remove" => {
            state
                .qq
                .change_playlist_track(
                    &snapshot.credentials,
                    required_id()?,
                    &track.ok_or_else(|| AppError::new("INVALID_TRACK", "请选择歌曲。"))?,
                    action == "add",
                )
                .await?
        }
        _ => return Err(AppError::new("INVALID_OPERATION", "不支持此歌单操作。")),
    };
    state.unchanged(snapshot)?;
    Ok(result)
}

pub async fn open_login_core(state: &AppState, kind: String) -> Result<login::QrImage> {
    let generation = begin_login(state)?;
    let (session, image) = login::QrSession::create_for(&kind, &state.qq).await?;
    register_login(state, generation, session)?;
    Ok(image)
}

pub fn begin_login(state: &AppState) -> Result<u64> {
    let mut target = state.login_lock()?;
    let generation = state.login_generation.fetch_add(1, Ordering::SeqCst) + 1;
    *target = LoginState::default();
    Ok(generation)
}

fn register_login(state: &AppState, generation: u64, session: login::QrSession) -> Result<()> {
    let mut target = state.login_lock()?;
    if state.login_generation.load(Ordering::SeqCst) != generation {
        return Err(AppError::new("LOGIN_CANCELLED", "本次登录已取消。"));
    }
    target.qr = Some(session);
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum LoginPoll {
    Waiting,
    Scanned,
    Expired,
    Refused,
    Closed,
    Complete { profile: Profile },
}

pub async fn poll_login_core(state: &AppState, id: String) -> Result<LoginPoll> {
    let login = state.login_lock()?.qr.clone();
    let Some(login) = login.filter(|login| login.id == id) else {
        return Ok(LoginPoll::Closed);
    };
    let login_generation = state.login_generation.load(Ordering::SeqCst);
    let session_generation = state.session_lock()?.generation;
    let credentials = match login.poll(&state.qq).await? {
        login::QrStatus::Waiting => return Ok(LoginPoll::Waiting),
        login::QrStatus::Scanned => return Ok(LoginPoll::Scanned),
        login::QrStatus::Expired => return Ok(LoginPoll::Expired),
        login::QrStatus::Refused => return Ok(LoginPoll::Refused),
        login::QrStatus::Authorized(credentials) => credentials,
    };
    match complete_login(
        state,
        login_generation,
        session_generation,
        Some(&id),
        credentials,
    )
    .await?
    {
        Some(profile) => Ok(LoginPoll::Complete { profile }),
        None => Ok(LoginPoll::Closed),
    }
}

async fn complete_login(
    state: &AppState,
    login_generation: u64,
    session_generation: u64,
    qr_id: Option<&str>,
    credentials: Credentials,
) -> Result<Option<Profile>> {
    let profile = state.qq.profile(&credentials).await?;
    let mut login = state.login_lock()?;
    if state.login_generation.load(Ordering::SeqCst) != login_generation
        || login.qr.as_ref().map(|qr| qr.id.as_str()) != qr_id
    {
        return Ok(None);
    }
    let mut session = state.session_lock()?;
    if session.generation != session_generation {
        return Err(AppError::new("SESSION_CHANGED", "账户已变化，请重新连接。"));
    }
    state.db.cache(&credentials.uin, "profile", &profile)?;
    auth::save(&credentials)?;
    session.replace(Some(credentials));
    *login = LoginState::default();
    Ok(Some(profile))
}

pub async fn cancel_login(state: &AppState) -> Result<()> {
    begin_login(state)?;
    Ok(())
}

pub async fn logout_core(state: &AppState) -> Result<()> {
    let mut login = state.login_lock()?;
    state.login_generation.fetch_add(1, Ordering::SeqCst);
    *login = LoginState::default();
    let mut session = state.session_lock()?;
    auth::delete()?;
    for cancel in state
        .downloads
        .lock()
        .map_err(|_| AppError::new("DOWNLOAD_ERROR", "下载状态异常。"))?
        .values()
    {
        cancel.send_replace(true);
    }
    session.replace(None);
    Ok(())
}

pub async fn get_library(state: &AppState, snapshot: &Snapshot) -> Result<Library> {
    state
        .run_read_at(snapshot, async |auth| state.qq.library(&auth).await)
        .await
}

pub async fn get_playlist(
    state: &AppState,
    snapshot: &Snapshot,
    id: String,
    offset: u64,
) -> Result<PlaylistPage> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.playlist(&auth, &id, offset).await
        })
        .await
}

pub async fn get_catalog_artists(
    state: &AppState,
    snapshot: &Snapshot,
    keyword: String,
    offset: u64,
    area: i32,
) -> Result<CatalogPage<ArtistRef>> {
    state
        .run_read_at(snapshot, async |auth| {
            state
                .qq
                .catalog_artists(Some(&auth), &keyword, offset, area)
                .await
        })
        .await
}

pub async fn get_catalog_albums(
    state: &AppState,
    snapshot: &Snapshot,
    keyword: String,
    offset: u64,
    area: i32,
) -> Result<CatalogPage<CatalogAlbum>> {
    state
        .run_read_at(snapshot, async |auth| {
            state
                .qq
                .catalog_albums(Some(&auth), &keyword, offset, area)
                .await
        })
        .await
}

pub async fn get_artist_detail(
    state: &AppState,
    snapshot: &Snapshot,
    mid: String,
) -> Result<ArtistDetail> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.artist_detail(Some(&auth), &mid).await
        })
        .await
}

pub async fn get_artist_songs(
    state: &AppState,
    snapshot: &Snapshot,
    mid: String,
    offset: u64,
    order: ArtistSongOrder,
) -> Result<CatalogPage<Track>> {
    state
        .run_read_at(snapshot, async |auth| {
            state
                .qq
                .artist_songs(Some(&auth), &mid, offset, order)
                .await
        })
        .await
}

pub async fn get_artist_albums(
    state: &AppState,
    snapshot: &Snapshot,
    mid: String,
    offset: u64,
) -> Result<CatalogPage<CatalogAlbum>> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.artist_albums(Some(&auth), &mid, offset).await
        })
        .await
}

pub async fn get_album_meta(
    state: &AppState,
    snapshot: &Snapshot,
    mid: String,
) -> Result<CatalogAlbum> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.album_meta(Some(&auth), &mid).await
        })
        .await
}

pub async fn get_album_detail(
    state: &AppState,
    snapshot: &Snapshot,
    mid: String,
) -> Result<AlbumDetail> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.album_detail(Some(&auth), &mid).await
        })
        .await
}

pub async fn get_catalog_track(
    state: &AppState,
    snapshot: &Snapshot,
    mid: String,
) -> Result<Track> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.catalog_track(Some(&auth), &mid).await
        })
        .await
}

pub async fn search_tracks(
    state: &AppState,
    snapshot: &Snapshot,
    keyword: String,
    page: u32,
) -> Result<Vec<Track>> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.search(&auth, &keyword, page).await
        })
        .await
}

pub async fn get_lyrics_with_cache(
    state: &AppState,
    track: Track,
    snapshot: &Snapshot,
    save: impl FnOnce(&Snapshot, &str, &RawLyrics) -> Result<()>,
) -> Result<RawLyrics> {
    qq::validate_track(&track)?;
    state.unchanged(snapshot)?;
    let cache_key = format!("lyrics:{}", track.id);
    if let Some(lyrics) = state
        .db
        .cached(&snapshot.credentials.uin, &cache_key, 7 * 24 * 3600)?
    {
        state.unchanged(snapshot)?;
        return Ok(lyrics);
    }
    let lyrics = state
        .run_read_at(snapshot, async |auth| {
            state.qq.lyrics(Some(&auth), &track).await
        })
        .await?;
    if lyrics.warnings.is_empty() && (!lyrics.word.is_empty() || !lyrics.line.is_empty()) {
        let _session = state.session_at(snapshot.generation)?;
        save(snapshot, &cache_key, &lyrics)?;
    }
    Ok(lyrics)
}

pub fn get_history(state: &AppState, snapshot: &Snapshot) -> Result<Vec<Track>> {
    let _session = state.session_at(snapshot.generation)?;
    state.db.history(&snapshot.credentials.uin)
}

pub fn record_play(state: &AppState, snapshot: &Snapshot, track: Track) -> Result<()> {
    qq::validate_track(&track)?;
    let _session = state.session_at(snapshot.generation)?;
    state.db.record(&snapshot.credentials.uin, &track)
}

pub fn record_play_current(state: &AppState, track: Track) -> Result<()> {
    qq::validate_track(&track)?;
    let session = state.session_lock()?;
    let credentials = session
        .credentials
        .as_ref()
        .ok_or_else(|| AppError::new("LOGIN_REQUIRED", "请先连接 QQ 音乐账户。"))?;
    state.db.record(&credentials.uin, &track)
}

pub fn get_playback(state: &AppState, owner: String) -> Result<Option<PlaybackState>> {
    let session = state.session_lock()?;
    verify_playback_owner(&session, &owner)?;
    state.db.playback(&owner)
}

pub fn save_playback(state: &AppState, owner: String, playback: PlaybackState) -> Result<()> {
    let session = state.session_lock()?;
    verify_playback_owner(&session, &owner)?;
    state.db.save_playback(&owner, &playback)
}

fn verify_playback_owner(session: &SessionState, owner: &str) -> Result<()> {
    let credentials = session
        .credentials
        .as_ref()
        .ok_or_else(|| AppError::new("LOGIN_REQUIRED", "请先连接 QQ 音乐账户。"))?;
    if credentials.uin != owner {
        return Err(AppError::new(
            "SESSION_CHANGED",
            "账户已变化，未读写其他账户的播放队列。",
        ));
    }
    Ok(())
}

pub fn get_settings(state: &AppState) -> Result<Settings> {
    state.db.settings()
}

pub async fn get_search_suggestions(
    state: &AppState,
    snapshot: &Snapshot,
    keyword: String,
) -> Result<SearchSuggestions> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.search_suggestions(Some(&auth), &keyword).await
        })
        .await
}

pub async fn get_search_tracks(
    state: &AppState,
    snapshot: &Snapshot,
    keyword: String,
    offset: u64,
) -> Result<CatalogPage<Track>> {
    state
        .run_read_at(snapshot, async |auth| {
            state
                .qq
                .search_tracks_page(Some(&auth), &keyword, offset)
                .await
        })
        .await
}

pub async fn get_search_playlists(
    state: &AppState,
    snapshot: &Snapshot,
    keyword: String,
    offset: u64,
) -> Result<CatalogPage<Playlist>> {
    state
        .run_read_at(snapshot, async |auth| {
            state
                .qq
                .search_playlists(Some(&auth), &keyword, offset)
                .await
        })
        .await
}

pub async fn get_daily_recommendation_core(
    state: &AppState,
    snapshot: &Snapshot,
    refresh: bool,
) -> Result<DailyRecommendation> {
    state.unchanged(snapshot)?;
    let day = recommendations::current_day()?;
    if !refresh {
        if let Some(daily) = state.db.cached::<DailyRecommendation>(
            &snapshot.credentials.uin,
            "recommendations:daily",
            24 * 3600,
        )? {
            if daily.day == day {
                state.unchanged(snapshot)?;
                return Ok(daily);
            }
        }
    }
    let daily = state
        .run_read_at(snapshot, async |auth| {
            state.qq.daily_recommendation(&auth).await
        })
        .await?;
    if daily.day != recommendations::current_day()? {
        return Err(AppError::new("DAILY_CHANGED", "每日推荐已跨日，请刷新。"));
    }
    let _session = state.session_at(snapshot.generation)?;
    state
        .db
        .cache(&snapshot.credentials.uin, "recommendations:daily", &daily)?;
    Ok(daily)
}

pub async fn get_recommendation_radio(state: &AppState, snapshot: &Snapshot) -> Result<Vec<Track>> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.recommendation_radio(&auth).await
        })
        .await
}

pub async fn get_recommended_playlists(
    state: &AppState,
    snapshot: &Snapshot,
) -> Result<Vec<Playlist>> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.recommended_playlists(&auth).await
        })
        .await
}

pub async fn get_desktop_song_recommendation(
    state: &AppState,
    snapshot: &Snapshot,
) -> Result<DesktopSongRecommendation> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.desktop_song_recommendation(&auth).await
        })
        .await
}

pub async fn get_featured_charts(state: &AppState, snapshot: &Snapshot) -> Result<Vec<Chart>> {
    state.unchanged(snapshot)?;
    let charts = state.qq.featured_charts().await?;
    state.unchanged(snapshot)?;
    Ok(charts)
}

pub fn get_search_history(state: &AppState) -> Result<Vec<String>> {
    state.db.search_history(&state.snapshot()?.credentials.uin)
}

pub fn record_search(state: &AppState, keyword: String) -> Result<()> {
    state
        .db
        .record_search(&state.snapshot()?.credentials.uin, &keyword)
}

pub fn clear_search_history(state: &AppState) -> Result<()> {
    state
        .db
        .clear_search_history(&state.snapshot()?.credentials.uin)
}

pub async fn get_saved_catalog_core(state: &AppState, snapshot: &Snapshot) -> Result<SavedCatalog> {
    let _favorites = state.favorites.lock().await;
    let catalog = state.read_saved_catalog(snapshot).await?;
    let _session = state.session_at(snapshot.generation)?;
    state
        .db
        .replace_saved_catalog(&snapshot.credentials.uin, &catalog)?;
    Ok(catalog)
}

pub async fn save_catalog_artist_core(
    state: &AppState,
    snapshot: &Snapshot,
    artist: ArtistRef,
    saved: bool,
) -> Result<SavedCatalog> {
    let _favorites = state.favorites.lock().await;
    state.unchanged(snapshot)?;
    state
        .qq
        .set_favorite_artist(&snapshot.credentials, &artist, saved)
        .await?;
    let catalog = state.read_saved_catalog(snapshot).await?;
    if catalog.artists.iter().any(|item| item.mid == artist.mid) != saved {
        return Err(AppError::new(
            "QQ_WRITE_UNCONFIRMED",
            "QQ 音乐没有确认歌手关注状态，请刷新后重试。",
        ));
    }
    let _session = state.session_at(snapshot.generation)?;
    state
        .db
        .replace_saved_catalog(&snapshot.credentials.uin, &catalog)?;
    Ok(catalog)
}

pub async fn save_catalog_album_core(
    state: &AppState,
    snapshot: &Snapshot,
    album: CatalogAlbum,
    saved: bool,
) -> Result<SavedCatalog> {
    let _favorites = state.favorites.lock().await;
    state.unchanged(snapshot)?;
    state
        .qq
        .set_favorite_album(&snapshot.credentials, &album, saved)
        .await?;
    let catalog = state.read_saved_catalog(snapshot).await?;
    if catalog.albums.iter().any(|item| item.mid == album.mid) != saved {
        return Err(AppError::new(
            "QQ_WRITE_UNCONFIRMED",
            "QQ 音乐没有确认专辑收藏状态，请刷新后重试。",
        ));
    }
    let _session = state.session_at(snapshot.generation)?;
    state
        .db
        .replace_saved_catalog(&snapshot.credentials.uin, &catalog)?;
    Ok(catalog)
}

pub fn get_lyric_offset(state: &AppState, mid: String) -> Result<i64> {
    state
        .db
        .lyric_offset(&state.snapshot()?.credentials.uin, &mid)
}

pub fn save_lyric_offset(state: &AppState, mid: String, offset: i64) -> Result<()> {
    state
        .db
        .save_lyric_offset(&state.snapshot()?.credentials.uin, &mid, offset)
}

pub async fn get_liked_mids(
    state: &AppState,
    snapshot: &Snapshot,
) -> Result<std::collections::HashSet<String>> {
    state
        .run_read_at(snapshot, async |auth| {
            let mut mids = std::collections::HashSet::new();
            let mut offset = 0;
            loop {
                let page = state.qq.playlist(&auth, "liked", offset).await?;
                mids.extend(page.tracks.into_iter().map(|track| track.mid));
                if !page.has_more {
                    break;
                }
                state.unchanged(snapshot)?;
                offset = page.next_offset;
            }
            Ok(mids)
        })
        .await
}

pub async fn get_recommendation_radio_with_limit(
    state: &AppState,
    snapshot: &Snapshot,
    limit: u64,
) -> Result<Vec<Track>> {
    state
        .run_read_at(snapshot, async |auth| {
            state.qq.recommendation_radio_with_limit(&auth, limit).await
        })
        .await
}

#[cfg(test)]
mod read_renewal_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playback_requires_the_current_account() {
        let mut session = SessionState::default();
        assert_eq!(
            verify_playback_owner(&session, "123").unwrap_err().code,
            "LOGIN_REQUIRED"
        );
        session.credentials = Some(Credentials {
            cookie: String::new(),
            uin: "123".into(),
            music_key: String::new(),
            login_type: 2,
            refresh: None,
        });
        assert!(verify_playback_owner(&session, "123").is_ok());
        assert_eq!(
            verify_playback_owner(&session, "456").unwrap_err().code,
            "SESSION_CHANGED"
        );
    }

    #[tokio::test]
    async fn lyrics_use_the_requested_account_and_reject_a_stale_snapshot() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let state = AppState::open(&root).unwrap();
        let credentials = |uin: &str| Credentials {
            cookie: String::new(),
            uin: uin.into(),
            music_key: String::new(),
            login_type: 2,
            refresh: None,
        };
        let track = Track {
            id: 1,
            mid: "song1".into(),
            media_mid: String::new(),
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            cover: String::new(),
            duration: 1,
            vip: false,
            artists: Vec::new(),
            album_mid: String::new(),
        };
        for (owner, line) in [("123", "first"), ("456", "second")] {
            state
                .db
                .cache(
                    owner,
                    "lyrics:1",
                    &RawLyrics {
                        word: String::new(),
                        line: line.into(),
                        translation: String::new(),
                        romanization: String::new(),
                        warnings: Vec::new(),
                    },
                )
                .unwrap();
        }
        {
            let mut session = state.session_lock().unwrap();
            session.credentials = Some(credentials("123"));
            session.generation += 1;
        }
        let first_snapshot = state.snapshot().unwrap();
        let read =
            |_: &Snapshot, _: &str, _: &RawLyrics| panic!("a cached lyric must not be saved again");
        assert_eq!(
            get_lyrics_with_cache(&state, track.clone(), &first_snapshot, read)
                .await
                .unwrap()
                .line,
            "first"
        );
        {
            let mut session = state.session_lock().unwrap();
            session.credentials = Some(credentials("456"));
            session.generation += 1;
        }
        assert_eq!(
            get_lyrics_with_cache(&state, track.clone(), &first_snapshot, read)
                .await
                .unwrap_err()
                .code,
            "SESSION_CHANGED"
        );
        let second_snapshot = state.snapshot().unwrap();
        assert_eq!(
            get_lyrics_with_cache(&state, track, &second_snapshot, read)
                .await
                .unwrap()
                .line,
            "second"
        );
        drop(state);
        std::fs::remove_dir_all(root).unwrap();
    }
}
