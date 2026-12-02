#![cfg(target_os = "ios")]

use listener_core::{
    self as core, downloads,
    error::{AppError, Result},
    login, mix_audio,
    models::*,
    playback_cache::PlaybackCache,
    sms,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    ffi::c_void,
    path::PathBuf,
    slice,
    sync::{Arc, OnceLock},
};

struct NativeApp {
    runtime: tokio::runtime::Runtime,
    storage: Arc<PlaybackCache>,
}

static APP: OnceLock<Result<NativeApp>> = OnceLock::new();

extern "C" {
    fn listener_resume_qq_login(url: *const u8, length: usize);
}

#[derive(Deserialize)]
#[serde(
    tag = "command",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Request {
    Session,
    Logout,
    Qr {
        kind: String,
    },
    Poll {
        id: String,
    },
    CancelLogin,
    QuickLogin,
    FinishQuickLogin {
        callback: String,
        generation: u64,
    },
    SendSms {
        phone: String,
    },
    SmsChallenge {
        generation: u64,
    },
    VerifySms {
        generation: u64,
        code: String,
    },
    Library,
    LikedMids,
    Playlist {
        id: String,
        offset: u64,
    },
    PlaylistChange {
        action: String,
        id: Option<String>,
        name: Option<String>,
        track: Option<Track>,
    },
    Daily {
        refresh: bool,
    },
    Radio {
        limit: Option<u64>,
    },
    RadioMore,
    Recommendations,
    Charts,
    Search {
        query: String,
        offset: u64,
    },
    SearchPlaylists {
        query: String,
        offset: u64,
    },
    Artists {
        query: String,
        offset: u64,
    },
    Albums {
        query: String,
        offset: u64,
    },
    Artist {
        mid: String,
    },
    ArtistSongs {
        mid: String,
        offset: u64,
        order: ArtistSongOrder,
    },
    ArtistAlbums {
        mid: String,
        offset: u64,
    },
    Album {
        mid: String,
    },
    Saved,
    SaveArtist {
        artist: ArtistRef,
        saved: bool,
    },
    SaveAlbum {
        album: CatalogAlbum,
        saved: bool,
    },
    Source {
        track: Track,
    },
    CacheTrack {
        owner: String,
        track: Track,
    },
    CacheStatus {
        owner: String,
    },
    ClearCache {
        owner: String,
    },
    SetCacheLimit {
        owner: String,
        mb: u32,
    },
    MixPlan {
        from: Track,
        to: Track,
    },
    Lyrics {
        track: Track,
    },
    History,
    Record {
        track: Track,
    },
    Playback {
        owner: String,
    },
    SavePlayback {
        owner: String,
        playback: PlaybackState,
    },
    Settings,
    SaveSettings {
        settings: NativeSettings,
    },
    Downloads,
    Download {
        track: Track,
    },
    CancelDownload {
        mid: String,
    },
    RemoveDownload {
        mid: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeSettings {
    audio_quality: AudioQuality,
    lyric_offset: i64,
    animated_background: bool,
    lyrics: LyricSettings,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoragePaths {
    support: PathBuf,
    caches: PathBuf,
}

type Callback = extern "C" fn(*mut c_void, bool, *const u8, usize);

/// # Safety
/// `root` must address `length` readable bytes for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn listener_native_initialize(root: *const u8, length: usize) {
    let path = slice::from_raw_parts(root, length);
    APP.get_or_init(|| {
        let paths: StoragePaths = serde_json::from_slice(path)?;
        Ok(NativeApp {
            runtime: tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .worker_threads(2)
                .thread_name("listener-core")
                .build()?,
            storage: Arc::new(PlaybackCache::open(paths.support, paths.caches)?),
        })
    });
}

/// # Safety
/// The input must address `length` readable bytes. The caller keeps `context`
/// valid until `reply` returns, and copies response bytes before returning.
#[no_mangle]
pub unsafe extern "C" fn listener_native_request(
    bytes: *const u8,
    length: usize,
    context: *mut c_void,
    reply: Callback,
) {
    let app = match APP.get() {
        Some(Ok(app)) => app,
        Some(Err(error)) => return respond(reply, context, Err(error.clone())),
        None => {
            return respond(
                reply,
                context,
                Err(AppError::new("STARTUP", "资料库尚未初始化。")),
            )
        }
    };
    let input = match serde_json::from_slice::<Request>(slice::from_raw_parts(bytes, length)) {
        Ok(input) => input,
        Err(error) => return respond(reply, context, Err(error.into())),
    };
    let context = context as usize;
    app.runtime.spawn(async move {
        let result = app.dispatch(input).await;
        respond(reply, context as *mut c_void, result);
    });
}

fn respond(reply: Callback, context: *mut c_void, result: Result<Value>) {
    let (ok, bytes) = match result {
        Ok(value) => (true, value.to_string()),
        Err(error) => (false, serde_json::json!(error).to_string()),
    };
    reply(context, ok, bytes.as_ptr(), bytes.len());
}

/// # Safety
/// `bytes` must address `length` readable bytes. Call on the main thread.
#[no_mangle]
pub unsafe extern "C" fn listener_native_open_url(bytes: *const u8, length: usize) {
    let Ok(text) = std::str::from_utf8(slice::from_raw_parts(bytes, length)) else {
        return;
    };
    let Ok(url) = url::Url::parse(text) else {
        return;
    };
    let Some(destination) = login::qq_resume_url(&url) else {
        return;
    };
    // Swift calls this on the main actor. WebKit copies the URL before returning.
    listener_resume_qq_login(destination.as_str().as_ptr(), destination.as_str().len());
}

fn json<T: Serialize>(value: T) -> Result<Value> {
    Ok(serde_json::to_value(value)?)
}

impl NativeApp {
    async fn dispatch(&'static self, request: Request) -> Result<Value> {
        let state = self.storage.state();
        let request = match request {
            Request::Session => return json(core::get_session_core(state).await?),
            Request::Logout => return json(core::logout_core(state).await?),
            Request::Qr { kind } => return json(core::open_login_core(state, kind).await?),
            Request::Poll { id } => return json(core::poll_login_core(state, id).await?),
            Request::CancelLogin => {
                core::begin_login(state)?;
                return json(());
            }
            Request::QuickLogin => return json(core::quick_login(state)?),
            Request::FinishQuickLogin {
                callback,
                generation,
            } => return json(core::finish_quick_login(state, callback, generation).await?),
            Request::Settings => return json(core::get_settings(state)?),
            Request::SendSms { phone } => {
                return json(sms::send_login_sms_core(state, phone).await?)
            }
            Request::SmsChallenge { generation } => {
                return json(sms::sms_challenge(state, generation)?.as_str())
            }
            Request::VerifySms { generation, code } => {
                return json(sms::verify_login_sms_core(state, generation, code).await?)
            }
            Request::SaveSettings { settings } => {
                return json(
                    self.storage
                        .save_playback_settings(
                            settings.audio_quality,
                            settings.lyric_offset,
                            settings.animated_background,
                            settings.lyrics,
                        )
                        .await?,
                )
            }
            Request::Playback { owner } => return json(core::get_playback(state, owner)?),
            Request::SavePlayback { owner, playback } => {
                return json(core::save_playback(state, owner, playback)?)
            }
            other => other,
        };
        let snapshot = state.snapshot()?;
        let response = match request {
            Request::Library => json(core::get_library(state, &snapshot).await?),
            Request::LikedMids => json(core::get_liked_mids(state, &snapshot).await?),
            Request::Playlist { id, offset } => {
                json(core::get_playlist(state, &snapshot, id, offset).await?)
            }
            Request::PlaylistChange {
                action,
                id,
                name,
                track,
            } => json(core::mutate_playlist_core(state, &snapshot, action, id, name, track).await?),
            Request::Daily { refresh } => {
                json(core::get_daily_recommendation_core(state, &snapshot, refresh).await?)
            }
            Request::Radio { limit } => json(
                core::get_recommendation_radio_with_limit(state, &snapshot, limit.unwrap_or(10))
                    .await?,
            ),
            Request::RadioMore => json(
                core::get_desktop_song_recommendation(state, &snapshot)
                    .await?
                    .tracks,
            ),
            Request::Recommendations => {
                json(core::get_recommended_playlists(state, &snapshot).await?)
            }
            Request::Charts => json(core::get_featured_charts(state, &snapshot).await?),
            Request::Search { query, offset } => {
                json(core::get_search_tracks(state, &snapshot, query, offset).await?)
            }
            Request::SearchPlaylists { query, offset } => {
                json(core::get_search_playlists(state, &snapshot, query, offset).await?)
            }
            Request::Artists { query, offset } => {
                json(core::get_catalog_artists(state, &snapshot, query, offset, -100).await?)
            }
            Request::Albums { query, offset } => {
                json(core::get_catalog_albums(state, &snapshot, query, offset, 1).await?)
            }
            Request::Artist { mid } => json(core::get_artist_detail(state, &snapshot, mid).await?),
            Request::ArtistSongs { mid, offset, order } => {
                json(core::get_artist_songs(state, &snapshot, mid, offset, order).await?)
            }
            Request::ArtistAlbums { mid, offset } => {
                json(core::get_artist_albums(state, &snapshot, mid, offset).await?)
            }
            Request::Album { mid } => json(core::get_album_detail(state, &snapshot, mid).await?),
            Request::Saved => json(core::get_saved_catalog_core(state, &snapshot).await?),
            Request::SaveArtist { artist, saved } => {
                json(core::save_catalog_artist_core(state, &snapshot, artist, saved).await?)
            }
            Request::SaveAlbum { album, saved } => {
                json(core::save_catalog_album_core(state, &snapshot, album, saved).await?)
            }
            Request::Source { track } => json(self.storage.source(&snapshot, &track).await?),
            Request::CacheTrack { owner, track } => {
                json(self.storage.cache_track(&snapshot, &owner, track).await?)
            }
            Request::CacheStatus { owner } => json(self.storage.status(&snapshot, owner).await?),
            Request::ClearCache { owner } => json(self.storage.clear(&snapshot, owner).await?),
            Request::SetCacheLimit { owner, mb } => {
                json(self.storage.set_limit(&snapshot, owner, mb).await?)
            }
            Request::MixPlan { from, to } => {
                json(mix_audio::get_qq_mix_plan_core(state, &snapshot, from, to).await?)
            }
            Request::Lyrics { track } => json(self.storage.lyrics(&snapshot, track).await?),
            Request::History => json(core::get_history(state, &snapshot)?),
            Request::Record { track } => json(core::record_play(state, &snapshot, track)?),
            Request::Downloads => json(downloads::get_downloads(state, &snapshot)?),
            Request::Download { track } => json(
                downloads::download_track_core(
                    state,
                    &snapshot,
                    self.storage.support_dir(),
                    track,
                    |_, _, _, _| Ok(()),
                )
                .await?,
            ),
            Request::CancelDownload { mid } => {
                json(downloads::cancel_download_core(state, &snapshot, mid)?)
            }
            Request::RemoveDownload { mid } => json(
                downloads::remove_download_core(state, &snapshot, self.storage.support_dir(), mid)
                    .await?,
            ),
            _ => unreachable!("session and settings requests handled above"),
        }?;
        state.unchanged(&snapshot)?;
        Ok(response)
    }
}
