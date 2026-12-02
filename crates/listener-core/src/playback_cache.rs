#[cfg(feature = "native-playback")]
use crate::native_lyrics::{self, NativeLyrics};
use crate::{
    audio_cache, downloads,
    error::{AppError, Result},
    get_lyrics_with_cache,
    models::{
        AudioQuality, LyricSettings, PlaybackSource, RawLyrics, Settings, ShortcutSettings,
        StorageUsage, Track,
    },
    qq, AppState, Snapshot,
};
use serde::Serialize;
use std::{
    collections::{HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::AsyncWriteExt,
    sync::{Mutex, Semaphore},
};

const MIB: u64 = 1024 * 1024;

pub struct PlaybackCache {
    state: AppState,
    root: PathBuf,
    cache_root: PathBuf,
    cache: Arc<Mutex<AudioCache>>,
    cache_slot: Semaphore,
}

#[derive(Default)]
struct AudioCache {
    generation: u64,
    pending: HashSet<(String, String)>,
    tickets: VecDeque<CacheTicket>,
}

struct CacheTicket {
    id: String,
    mid: String,
    session_generation: u64,
    cache_generation: u64,
    source: PlaybackSource,
    suffix: &'static str,
}

// A webview can preload a source and then discard it without ever starting playback.
const MAX_SOURCE_TICKETS: usize = 32;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSource {
    #[serde(flatten)]
    pub source: PlaybackSource,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_ticket: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStatus {
    audio_bytes: u64,
    lyric_bytes: u64,
    download_bytes: u64,
    cached_mids: HashSet<String>,
    downloaded_mids: HashSet<String>,
    limit_mb: u32,
}

impl std::ops::Deref for PlaybackCache {
    type Target = AppState;

    fn deref(&self) -> &AppState {
        &self.state
    }
}

impl PlaybackCache {
    pub fn open(support: PathBuf, caches: PathBuf) -> Result<Self> {
        let staging = caches.join("partial");
        if staging.try_exists()? {
            std::fs::remove_dir_all(staging)?;
        }
        Ok(Self {
            state: AppState::open(&support)?,
            root: support,
            cache_root: caches,
            cache: Arc::default(),
            cache_slot: Semaphore::new(1),
        })
    }

    pub fn state(&self) -> &AppState {
        &self.state
    }
    pub fn support_dir(&self) -> &Path {
        &self.root
    }

    // A cancelled request must not unlock the cache while its disk job is running.
    async fn disk<T: Send + 'static>(
        self: &Arc<Self>,
        operation: impl FnOnce(&Self, &mut AudioCache) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let storage = Arc::clone(self);
        let mut cache = self.cache.clone().lock_owned().await;
        tokio::task::spawn_blocking(move || operation(&storage, &mut cache))
            .await
            .map_err(|error| AppError::new("CACHE_ERROR", format!("缓存后台任务失败：{error}")))?
    }
    // A moved or linked account directory must never make eviction traverse another library.
    fn audio_dir(&self, owner: &str) -> Result<PathBuf> {
        let audio = self.cache_root.join("audio");
        let directory = audio.join(owner);
        for path in [&audio, &directory] {
            match std::fs::symlink_metadata(path) {
                Ok(meta) if !meta.is_dir() => {
                    return Err(AppError::new("CACHE_ERROR", "音频缓存目录无效。"))
                }
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into())
                }
                _ => {}
            }
        }
        Ok(directory)
    }

    fn trim_audio(&self, owner: &str, limit: u64) -> Result<()> {
        let (lyrics, _) = self.state.db.lyric_cache_usage(owner)?;
        audio_cache::trim(&self.audio_dir(owner)?, limit.saturating_sub(lyrics))
    }

    fn download_usage(&self, owner: &str) -> Result<(u64, HashSet<String>)> {
        let mut download_bytes = 0;
        let mut downloaded_mids = HashSet::new();
        for item in self.state.db.downloads(owner)? {
            let path = downloads::stored_path(&self.root, owner, &item.filename)?;
            match std::fs::metadata(path) {
                Ok(file) => {
                    download_bytes += file.len();
                    downloaded_mids.insert(item.track.mid);
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
        }
        Ok((download_bytes, downloaded_mids))
    }

    fn cache_status(&self, owner: &str) -> Result<CacheStatus> {
        let entries = audio_cache::entries(&self.audio_dir(owner)?)?;
        let (download_bytes, downloaded_mids) = self.download_usage(owner)?;
        Ok(CacheStatus {
            audio_bytes: entries.iter().map(|entry| entry.bytes).sum(),
            lyric_bytes: self.state.db.lyric_cache_usage(owner)?.0,
            download_bytes,
            cached_mids: entries.into_iter().map(|entry| entry.mid).collect(),
            downloaded_mids,
            limit_mb: self.state.db.settings()?.cache_limit_mb,
        })
    }

    pub async fn source(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        track: &Track,
    ) -> Result<PlaybackSource> {
        Ok(self.resolve_source(snapshot, track).await?.0)
    }

    pub async fn desktop_source(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        track: &Track,
    ) -> Result<DesktopSource> {
        let (source, remote) = self.resolve_source(snapshot, track).await?;
        let mut cache_ticket = None;
        if let Some((quality, generation)) = remote {
            let mut cache = self.cache.lock().await;
            self.state.unchanged(snapshot)?;
            if cache.generation == generation {
                let id = uuid::Uuid::new_v4().to_string();
                let ticket = CacheTicket {
                    id: id.clone(),
                    mid: track.mid.clone(),
                    session_generation: snapshot.generation,
                    cache_generation: generation,
                    suffix: cache_suffix(quality, &source)?,
                    source: source.clone(),
                };
                if cache.tickets.len() == MAX_SOURCE_TICKETS {
                    cache.tickets.pop_front();
                }
                cache.tickets.push_back(ticket);
                cache_ticket = Some(id);
            }
        }
        Ok(DesktopSource {
            source,
            cache_ticket,
        })
    }

    async fn resolve_source(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        track: &Track,
    ) -> Result<(PlaybackSource, Option<(AudioQuality, u64)>)> {
        enum SourceLookup {
            Local(PlaybackSource),
            Remote(AudioQuality, u64),
        }

        qq::validate_track(track)?;
        let owner = snapshot.credentials.uin.clone();
        let mid = track.mid.clone();
        let session_generation = snapshot.generation;
        let source = self
            .disk(move |storage, cache| {
                let _session = storage.state.session_at(session_generation)?;
                if let Some(source) =
                    downloads::local_source(&storage.state, &storage.root, &owner, &mid)?
                {
                    return Ok(SourceLookup::Local(source));
                }
                let quality = storage.state.db.settings()?.audio_quality;
                let dir = storage.audio_dir(&owner)?;
                for (suffix, label) in cache_formats(quality) {
                    let path = dir.join(format!("{mid}-{suffix}"));
                    if audio_cache::touch(&path)? {
                        return Ok(SourceLookup::Local(PlaybackSource {
                            url: path.to_string_lossy().into_owned(),
                            quality: format!("{label} · 缓存"),
                            local: true,
                        }));
                    }
                }
                Ok(SourceLookup::Remote(quality, cache.generation))
            })
            .await?;
        match source {
            SourceLookup::Local(source) => {
                self.state.unchanged(snapshot)?;
                Ok((source, None))
            }
            SourceLookup::Remote(quality, generation) => {
                let source = self.state.read_source(snapshot, track, quality).await?;
                Ok((source, Some((quality, generation))))
            }
        }
    }

    /// Only a ticket issued for a QQ stream can initiate a desktop background transfer.
    pub async fn cache_started(self: &Arc<Self>, id: &str) -> Result<()> {
        let ticket = {
            let mut cache = self.cache.lock().await;
            let Some(index) = cache.tickets.iter().position(|ticket| ticket.id == id) else {
                // A cleared, superseded or already consumed ticket has no work left.
                return Ok(());
            };
            cache.tickets.remove(index).expect("position in deque")
        };
        let snapshot = self.state.snapshot()?;
        if snapshot.generation != ticket.session_generation {
            return Err(AppError::new(
                "SESSION_CHANGED",
                "账户已变化，已取消音频缓存。",
            ));
        }
        let _slot = self
            .cache_slot
            .acquire()
            .await
            .map_err(|_| AppError::new("CACHE_ERROR", "音频缓存队列已关闭。"))?;
        let owner = snapshot.credentials.uin.clone();
        let mid = ticket.mid.clone();
        let limit = self
            .disk(move |storage, cache| {
                let _session = storage.state.session_at(ticket.session_generation)?;
                if cache.generation != ticket.cache_generation
                    || storage
                        .audio_dir(&owner)?
                        .join(format!("{mid}-{}", ticket.suffix))
                        .try_exists()?
                    || downloads::local_source(&storage.state, &storage.root, &owner, &mid)?
                        .is_some()
                {
                    return Ok(None);
                }
                Ok(Some(
                    u64::from(storage.state.db.settings()?.cache_limit_mb) * MIB,
                ))
            })
            .await?;
        if let Some(limit) = limit {
            self.store_stream(
                &snapshot,
                &ticket.mid,
                ticket.cache_generation,
                &ticket.source,
                ticket.suffix,
                limit,
            )
            .await?;
        }
        Ok(())
    }

    pub async fn cache_track(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        owner: &str,
        track: Track,
    ) -> Result<()> {
        snapshot.ensure_owner(owner)?;
        qq::validate_track(&track)?;
        let owner = &snapshot.credentials.uin;
        let key = (owner.clone(), track.mid.clone());
        let generation = {
            let mut cache = self.cache.lock().await;
            self.state.unchanged(snapshot)?;
            if !cache.pending.insert(key.clone()) {
                return Ok(());
            }
            cache.generation
        };
        let result = self.fetch_audio_cache(snapshot, &track, generation).await;
        self.cache.lock().await.pending.remove(&key);
        result
    }

    async fn fetch_audio_cache(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        track: &Track,
        generation: u64,
    ) -> Result<()> {
        let _slot = self
            .cache_slot
            .acquire()
            .await
            .map_err(|_| AppError::new("CACHE_ERROR", "音频缓存队列已关闭。"))?;
        let owner = &snapshot.credentials.uin;
        let owner_for_lookup = owner.clone();
        let mid_for_lookup = track.mid.clone();
        let session_generation = snapshot.generation;
        let settings = self
            .disk(move |storage, cache| {
                let _session = storage.state.session_at(session_generation)?;
                if generation != cache.generation
                    || downloads::local_source(
                        &storage.state,
                        &storage.root,
                        &owner_for_lookup,
                        &mid_for_lookup,
                    )?
                    .is_some()
                {
                    return Ok(None);
                }
                let settings = storage.state.db.settings()?;
                let dir_for_lookup = storage.audio_dir(&owner_for_lookup)?;
                for (suffix, _) in cache_formats(settings.audio_quality) {
                    if dir_for_lookup
                        .join(format!("{mid_for_lookup}-{suffix}"))
                        .try_exists()?
                    {
                        return Ok(None);
                    }
                }
                Ok(Some(settings))
            })
            .await?;
        let Some(settings) = settings else {
            return Ok(());
        };
        let quality = settings.audio_quality;
        let source = self.state.read_source(snapshot, track, quality).await?;
        let suffix = cache_suffix(quality, &source)?;
        self.store_stream(
            snapshot,
            &track.mid,
            generation,
            &source,
            suffix,
            u64::from(settings.cache_limit_mb) * MIB,
        )
        .await
    }

    async fn store_stream(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        mid: &str,
        generation: u64,
        source: &PlaybackSource,
        suffix: &'static str,
        limit: u64,
    ) -> Result<()> {
        let owner = &snapshot.credentials.uin;
        let session_generation = snapshot.generation;
        let ext = if suffix.ends_with(".flac") {
            "flac"
        } else {
            "mp3"
        };
        let staging = self.cache_root.join("partial");
        tokio::fs::create_dir_all(&staging).await?;
        let temporary = staging.join(uuid::Uuid::new_v4().to_string());
        let result = async {
            let mut response = self
                .state
                .qq
                .client
                .get(&source.url)
                .timeout(Duration::from_secs(60))
                .send()
                .await?
                .error_for_status()?;
            let expected = response.content_length();
            if response.status() != reqwest::StatusCode::OK {
                return Err(AppError::new(
                    "CACHE_INCOMPLETE",
                    "QQ 音乐返回了不完整的音频。",
                ));
            }
            if expected.is_some_and(|bytes| bytes > limit) {
                return Ok(());
            }
            let mut file = tokio::fs::File::create(&temporary).await?;
            let mut received = 0;
            let mut prefix = Vec::new();
            while let Some(chunk) = response.chunk().await? {
                self.state.unchanged(snapshot)?;
                received += chunk.len() as u64;
                if received > limit || self.cache.lock().await.generation != generation {
                    return Ok(());
                }
                if prefix.len() < 16 {
                    prefix.extend(chunk.iter().take(16 - prefix.len()));
                }
                file.write_all(&chunk).await?;
            }
            if expected.is_some_and(|bytes| received != bytes)
                || !downloads::valid_audio_prefix(&prefix, ext)
            {
                return Err(AppError::new(
                    "CACHE_INCOMPLETE",
                    "QQ 音乐返回的音频不完整或格式无效。",
                ));
            }
            file.sync_all().await?;
            drop(file);
            let owner = owner.clone();
            let mid = mid.to_owned();
            let temporary_for_commit = temporary.clone();
            self.disk(move |storage, cache| {
                let _session = storage.state.session_at(session_generation)?;
                if cache.generation != generation {
                    return Ok(());
                }
                let budget = u64::from(storage.state.db.settings()?.cache_limit_mb) * MIB;
                let lyrics = storage.state.db.lyric_cache_usage(&owner)?.0;
                let available = budget.saturating_sub(lyrics);
                if received > available {
                    return Ok(());
                }
                let dir = storage.audio_dir(&owner)?;
                audio_cache::trim(&dir, available - received)?;
                std::fs::create_dir_all(&dir)?;
                std::fs::rename(temporary_for_commit, dir.join(format!("{mid}-{suffix}")))?;
                Ok(())
            })
            .await
        }
        .await;
        let cleanup = match tokio::fs::remove_file(temporary).await {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(AppError::from(error)),
        };
        match (result, cleanup) {
            (Err(error), Err(cleanup)) => Err(AppError::new(
                &error.code,
                format!("{}；清理临时音频失败：{}", error.message, cleanup.message),
            )),
            (Err(error), _) | (Ok(()), Err(error)) => Err(error),
            (Ok(()), Ok(())) => Ok(()),
        }
    }

    pub async fn status(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        owner: String,
    ) -> Result<CacheStatus> {
        snapshot.ensure_owner(&owner)?;
        let generation = snapshot.generation;
        let status = self
            .disk(move |storage, _| {
                drop(storage.state.session_at(generation)?);
                storage.cache_status(&owner)
            })
            .await?;
        self.state.unchanged(snapshot)?;
        Ok(status)
    }

    pub async fn clear(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        owner: String,
    ) -> Result<CacheStatus> {
        snapshot.ensure_owner(&owner)?;
        let generation = snapshot.generation;
        let status = self
            .disk(move |storage, cache| {
                {
                    let _session = storage.state.session_at(generation)?;
                    cache.generation += 1;
                    cache.tickets.clear();
                    audio_cache::trim(&storage.audio_dir(&owner)?, 0)?;
                    storage.state.db.clear_lyric_cache(&owner)?;
                }
                storage.cache_status(&owner)
            })
            .await?;
        self.state.unchanged(snapshot)?;
        Ok(status)
    }

    pub async fn set_limit(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        owner: String,
        mb: u32,
    ) -> Result<CacheStatus> {
        snapshot.ensure_owner(&owner)?;
        if !(16..=512).contains(&mb) {
            return Err(AppError::new(
                "INVALID_CACHE_LIMIT",
                "请输入 16 到 512 MB 之间的整数。",
            ));
        }
        let generation = snapshot.generation;
        let status = self
            .disk(move |storage, _| {
                {
                    let _session = storage.state.session_at(generation)?;
                    let mut settings = storage.state.db.settings()?;
                    let limit = u64::from(mb) * MIB;
                    storage.state.db.prune_cache(&owner, limit)?;
                    storage.trim_audio(&owner, limit)?;
                    settings.cache_limit_mb = mb;
                    storage.state.db.save_settings(&settings)?;
                }
                storage.cache_status(&owner)
            })
            .await?;
        self.state.unchanged(snapshot)?;
        Ok(status)
    }

    pub async fn storage_usage(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        owner: String,
    ) -> Result<StorageUsage> {
        snapshot.ensure_owner(&owner)?;
        let generation = snapshot.generation;
        let usage = self
            .disk(move |storage, _| {
                drop(storage.state.session_at(generation)?);
                let entries = audio_cache::entries(&storage.audio_dir(&owner)?)?;
                let (cache_bytes, cache_count) = storage.state.db.lyric_cache_usage(&owner)?;
                let (download_bytes, downloaded) = storage.download_usage(&owner)?;
                Ok(StorageUsage {
                    cache_bytes,
                    cache_count,
                    audio_bytes: entries.iter().map(|entry| entry.bytes).sum(),
                    audio_count: entries
                        .iter()
                        .map(|entry| &entry.mid)
                        .collect::<HashSet<_>>()
                        .len() as u64,
                    download_bytes,
                    download_count: downloaded.len() as u64,
                    database_bytes: database_bytes(&storage.root)?,
                })
            })
            .await?;
        self.state.unchanged(snapshot)?;
        Ok(usage)
    }

    pub async fn save_desktop_settings(
        self: &Arc<Self>,
        mut settings: Settings,
        apply_shortcuts: impl Fn(&ShortcutSettings) -> Result<()> + Send + 'static,
    ) -> Result<()> {
        self.disk(move |storage, _| {
            let previous = storage.state.db.settings()?;
            // Only set_limit changes the shared audio/lyrics budget and trims its owner's files.
            settings.cache_limit_mb = previous.cache_limit_mb;
            apply_shortcuts(&settings.shortcuts)?;
            if let Err(error) = storage.state.db.save_settings(&settings) {
                apply_shortcuts(&previous.shortcuts)?;
                return Err(error);
            }
            Ok(())
        })
        .await
    }

    pub async fn save_playback_settings(
        self: &Arc<Self>,
        audio_quality: AudioQuality,
        lyric_offset: i64,
        animated_background: bool,
        lyrics: LyricSettings,
    ) -> Result<()> {
        self.disk(move |storage, _| {
            let mut settings = storage.state.db.settings()?;
            settings.audio_quality = audio_quality;
            settings.lyric_offset = lyric_offset;
            settings.animated_background = animated_background;
            settings.lyrics = lyrics;
            storage.state.db.save_settings(&settings)
        })
        .await
    }

    #[cfg(feature = "native-playback")]
    pub async fn lyrics(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        track: Track,
    ) -> Result<NativeLyrics> {
        let duration = track.duration;
        let offset = {
            let _session = self.state.session_at(snapshot.generation)?;
            self.state
                .db
                .lyric_offset(&snapshot.credentials.uin, &track.mid)?
        };
        let lyrics = self.raw_lyrics(snapshot, track).await?;
        native_lyrics::normalize(lyrics, duration, offset)
    }

    pub async fn raw_lyrics(
        self: &Arc<Self>,
        snapshot: &Snapshot,
        track: Track,
    ) -> Result<RawLyrics> {
        let state = &self.state;
        let owner = &snapshot.credentials.uin;
        let generation = self.cache.lock().await.generation;
        let mut cache_key = None;
        let lyrics = get_lyrics_with_cache(state, track, snapshot, |_, key, _| {
            cache_key = Some(key.to_owned());
            Ok(())
        })
        .await?;
        if let Some(key) = cache_key {
            let owner = owner.clone();
            let session_generation = snapshot.generation;
            let lyrics_for_cache = lyrics.clone();
            self.disk(move |storage, cache| {
                let _session = storage.state.session_at(session_generation)?;
                if generation != cache.generation {
                    return Ok(());
                }
                storage.state.db.cache(&owner, &key, &lyrics_for_cache)?;
                storage.trim_audio(
                    &owner,
                    u64::from(storage.state.db.settings()?.cache_limit_mb) * MIB,
                )
            })
            .await?;
        }
        state.unchanged(snapshot)?;
        Ok(lyrics)
    }
}

fn database_bytes(support: &Path) -> Result<u64> {
    let mut bytes = std::fs::metadata(support.join("listener.sqlite3"))?.len();
    for sidecar in ["listener.sqlite3-wal", "listener.sqlite3-shm"] {
        match std::fs::metadata(support.join(sidecar)) {
            Ok(file) => bytes += file.len(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(bytes)
}

fn cache_formats(quality: AudioQuality) -> &'static [(&'static str, &'static str)] {
    match quality {
        AudioQuality::Auto => &[("high.mp3", "320 kbps"), ("standard.mp3", "128 kbps")],
        AudioQuality::Standard => &[("standard.mp3", "128 kbps")],
        AudioQuality::High => &[("high.mp3", "320 kbps")],
        AudioQuality::Lossless => &[("lossless.flac", "无损 FLAC")],
        AudioQuality::Hires => &[("hires.flac", "Hi-Res FLAC")],
    }
}

fn cache_suffix(quality: AudioQuality, source: &PlaybackSource) -> Result<&'static str> {
    cache_formats(quality)
        .iter()
        .find(|(_, label)| *label == source.quality)
        .map(|(suffix, _)| *suffix)
        .ok_or_else(|| AppError::protocol("音频格式"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::Credentials;
    use rusqlite::{params, Connection};
    use serde_json::json;
    use std::fs;

    fn sign_in(storage: &PlaybackCache, owner: &str) -> Snapshot {
        storage
            .state
            .session_lock()
            .unwrap()
            .replace(Some(Credentials {
                cookie: String::new(),
                uin: owner.to_owned(),
                music_key: String::new(),
                login_type: 2,
                refresh: None,
            }));
        storage.state.snapshot().unwrap()
    }

    #[tokio::test]
    async fn desktop_local_hits_prefer_downloads_and_touch_only_the_current_accounts_cache() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let support = root.join("Application Support/com.listener.music");
        let caches = root.join("Caches/com.listener.music");
        let storage = Arc::new(PlaybackCache::open(support.clone(), caches.clone()).unwrap());
        let snapshot = sign_in(&storage, "123");
        let cache_file = caches.join("audio/123/one-high.mp3");
        let other_file = caches.join("audio/456/one-high.mp3");
        let download = support.join("downloads/123/manual.mp3");
        let part = caches.join("audio/123/unfinished.part");
        let old = std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(60);
        for path in [&cache_file, &other_file, &download, &part] {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"ID3test").unwrap();
            fs::File::open(path).unwrap().set_modified(old).unwrap();
        }
        let track: Track = serde_json::from_value(json!({
            "id": 42, "mid": "one", "mediaMid": "", "title": "Song",
            "artist": "", "album": "", "cover": "", "duration": 30, "vip": false,
        }))
        .unwrap();
        let source = storage.desktop_source(&snapshot, &track).await.unwrap();
        assert!(source.cache_ticket.is_none());
        assert_eq!(source.source.quality, "320 kbps · 缓存");
        assert_eq!(Path::new(&source.source.url), cache_file);
        assert!(fs::metadata(&cache_file).unwrap().modified().unwrap() > old);
        assert_eq!(fs::metadata(&other_file).unwrap().modified().unwrap(), old);

        let downloaded = crate::models::Download {
            track: track.clone(),
            quality: "128 kbps".into(),
            filename: "manual.mp3".into(),
            bytes: 7,
        };
        storage.state.db.save_download("123", &downloaded).unwrap();
        storage.state.db.record("123", &track).unwrap();
        storage.state.db.cache("123", "lyrics:42", &"歌词").unwrap();
        storage
            .state
            .db
            .cache("456", "lyrics:42", &"不同账户的歌词")
            .unwrap();
        let source = storage.desktop_source(&snapshot, &track).await.unwrap();
        assert_eq!(Path::new(&source.source.url), download);
        assert_eq!(source.source.quality, "128 kbps · 本地");
        assert!(source.cache_ticket.is_none());

        assert_eq!(
            storage
                .storage_usage(&snapshot, "456".into())
                .await
                .unwrap_err()
                .code,
            "SESSION_CHANGED"
        );
        let usage = storage
            .storage_usage(&snapshot, "123".into())
            .await
            .unwrap();
        assert_eq!(
            (
                usage.audio_bytes,
                usage.audio_count,
                usage.download_bytes,
                usage.download_count
            ),
            (7, 1, 7, 1)
        );
        assert!(usage.cache_bytes > 0 && usage.database_bytes > 0);
        assert!(storage.clear(&snapshot, "456".into()).await.is_err());
        // A zero-byte completed entry is still removed by an explicit clear.
        let empty = caches.join("audio/123/empty-high.mp3");
        fs::write(&empty, []).unwrap();
        storage.clear(&snapshot, "123".into()).await.unwrap();
        assert!(!cache_file.exists() && !empty.exists());
        assert!(part.exists() && other_file.exists() && download.exists());
        assert_eq!(storage.state.db.history("123").unwrap().len(), 1);
        assert_eq!(storage.state.db.lyric_cache_usage("123").unwrap().1, 0);
        assert_eq!(storage.state.db.lyric_cache_usage("456").unwrap().1, 1);
        let next_account = sign_in(&storage, "456");
        assert_eq!(
            storage
                .desktop_source(&snapshot, &track)
                .await
                .unwrap_err()
                .code,
            "SESSION_CHANGED"
        );
        let other = storage.desktop_source(&next_account, &track).await.unwrap();
        assert_eq!(Path::new(&other.source.url), other_file);
        drop(storage);
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_link_to_another_accounts_cache_cannot_be_cleared() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let audio = root.join("cache/audio");
        let storage = Arc::new(PlaybackCache::open(root.join("data"), root.join("cache")).unwrap());
        let snapshot = sign_in(&storage, "123");
        fs::create_dir_all(audio.join("456")).unwrap();
        let protected = audio.join("456/one-high.mp3");
        fs::write(&protected, b"ID3audio").unwrap();
        std::os::unix::fs::symlink(audio.join("456"), audio.join("123")).unwrap();
        assert!(storage.clear(&snapshot, "123".into()).await.is_err());
        assert!(protected.exists());
        drop(storage);
        fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn late_desktop_playback_tickets_cannot_repopulate_a_clear_or_another_account() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let storage = Arc::new(PlaybackCache::open(root.join("data"), root.join("cache")).unwrap());
        let snapshot = sign_in(&storage, "123");
        for id in ["clear", "switch"] {
            storage.cache.lock().await.tickets.push_back(CacheTicket {
                id: id.into(),
                mid: "old".into(),
                session_generation: snapshot.generation,
                cache_generation: 0,
                source: PlaybackSource {
                    url: String::new(),
                    quality: "320 kbps".into(),
                    local: false,
                },
                suffix: "high.mp3",
            });
            if id == "clear" {
                storage.clear(&snapshot, "123".into()).await.unwrap();
                storage.cache_started(id).await.unwrap();
            } else {
                let _new = sign_in(&storage, "456");
                assert_eq!(
                    storage.cache_started(id).await.unwrap_err().code,
                    "SESSION_CHANGED"
                );
            }
        }
        assert!(!root.join("cache/audio").exists());
        drop(storage);
        fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn reopens_existing_iphone_downloads_and_account_cache() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let support = root.join("Application Support/com.listener.music");
        let caches = root.join("Caches/com.listener.music");
        let downloaded = support.join("downloads/123/previous.mp3");
        let cached = caches.join("audio/123/cached-high.mp3");
        let other = caches.join("audio/456/other-high.mp3");
        let partial = caches.join("partial/abandoned");
        for path in [&downloaded, &cached, &other, &partial] {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"ID3audio").unwrap();
        }
        let track_json = json!({
            "id": 1, "mid": "downloaded", "mediaMid": "", "title": "Song",
            "artist": "", "album": "", "cover": "", "duration": 60, "vip": false
        });
        let db = Connection::open(support.join("listener.sqlite3")).unwrap();
        db.execute_batch("CREATE TABLE downloads (owner TEXT NOT NULL, mid TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(owner,mid))").unwrap();
        db.execute(
            "INSERT INTO downloads(owner,mid,payload) VALUES('123','downloaded',?1)",
            params![json!({"track": track_json, "quality": "320 kbps", "filename": "previous.mp3", "bytes": 8}).to_string()],
        ).unwrap();
        drop(db);

        let storage = Arc::new(PlaybackCache::open(support, caches).unwrap());
        storage
            .state
            .session_lock()
            .unwrap()
            .replace(Some(Credentials {
                cookie: String::new(),
                uin: "123".into(),
                music_key: String::new(),
                login_type: 2,
                refresh: None,
            }));
        let snapshot = storage.state.snapshot().unwrap();
        let status = storage.status(&snapshot, "123".into()).await.unwrap();
        assert_eq!(
            serde_json::to_value(status).unwrap(),
            json!({
                "audioBytes": 8, "lyricBytes": 0, "downloadBytes": 8,
                "cachedMids": ["cached"], "downloadedMids": ["downloaded"],
                "limitMb": crate::models::Settings::default().cache_limit_mb,
            })
        );
        let mut track: Track = serde_json::from_value(track_json).unwrap();
        for (mid, path) in [("downloaded", &downloaded), ("cached", &cached)] {
            track.mid = mid.into();
            let source = storage.source(&snapshot, &track).await.unwrap();
            assert!(source.local);
            assert_eq!(Path::new(&source.url), path);
        }
        assert!(other.exists());
        assert!(!partial.exists());
        drop(storage);
        fs::remove_dir_all(root).unwrap();
    }
}
