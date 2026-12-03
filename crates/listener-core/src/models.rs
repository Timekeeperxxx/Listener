use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Profile {
    pub uin: String,
    pub nickname: String,
    pub avatar: String,
    #[serde(default)]
    pub offline: bool,
    #[serde(default)]
    pub renewable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: u64,
    pub mid: String,
    pub media_mid: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover: String,
    pub duration: u64,
    pub vip: bool,
    // Playback queues and downloads saved before 0.2.4 contain display names only.
    #[serde(default)]
    pub artists: Vec<ArtistRef>,
    #[serde(default)]
    pub album_mid: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistRef {
    pub mid: String,
    pub name: String,
    pub image: String,
}

#[derive(Debug, Serialize)]
pub struct SearchSuggestion {
    pub mid: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct CreditedSuggestion {
    #[serde(flatten)]
    pub item: SearchSuggestion,
    pub credit: String,
}

#[derive(Debug, Serialize)]
pub struct SearchSuggestions {
    pub songs: Vec<CreditedSuggestion>,
    pub artists: Vec<SearchSuggestion>,
    pub albums: Vec<CreditedSuggestion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogAlbum {
    pub mid: String,
    pub name: String,
    pub artists: Vec<ArtistRef>,
    pub credit: String,
    pub cover: String,
    pub publish_date: String,
    pub album_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistDetail {
    pub artist: ArtistRef,
    pub description: String,
    pub total_songs: u64,
    pub total_albums: u64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ArtistSongOrder {
    Popular,
    Newest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlbumDetail {
    pub album: CatalogAlbum,
    pub description: String,
    pub language: String,
    pub genre: String,
    pub company: String,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPage<T> {
    pub items: Vec<T>,
    pub total: u64,
    pub next_offset: u64,
    pub has_more: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub cover: String,
    pub count: u64,
    #[serde(rename = "playCount", skip_serializing_if = "Option::is_none")]
    pub play_count: Option<u64>,
    pub kind: String,
    #[serde(rename = "dirId")]
    pub dir_id: Option<u64>,
    #[serde(default)]
    pub creator: Option<String>,
    #[serde(
        default,
        rename = "activityTime",
        skip_serializing_if = "Option::is_none"
    )]
    pub activity_time: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistPage {
    pub tracks: Vec<Track>,
    pub total: u64,
    pub next_offset: u64,
    pub has_more: bool,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub dates: HashMap<String, PlaylistTrackDate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistTrackDate {
    pub added_at: Option<u64>,
    pub published_on: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Chart {
    pub playlist: Playlist,
    pub preview: Vec<ChartSong>,
}

#[derive(Debug, Serialize)]
pub struct ChartSong {
    pub title: String,
    pub artist: String,
}

#[derive(Debug, Serialize)]
pub struct DesktopSongRecommendation {
    pub title: String,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailyRecommendation {
    pub playlist: Playlist,
    pub tracks: Vec<Track>,
    /// Calendar day in Asia/Shanghai, counted from the Unix epoch.
    pub day: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub playlists: Vec<Playlist>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackSource {
    pub url: String,
    pub quality: String,
    pub local: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Download {
    pub track: Track,
    pub quality: String,
    pub filename: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawLyrics {
    pub word: String,
    pub line: String,
    pub translation: String,
    pub romanization: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RepeatMode {
    Off,
    All,
    One,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub queue: Vec<Track>,
    pub current_mid: Option<String>,
    pub next_mid: Option<String>,
    pub position: f64,
    pub repeat: RepeatMode,
    pub shuffle: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub volume: f64,
    pub animated_background: bool,
    pub lyric_offset: i64,
    #[serde(default)]
    pub audio_quality: AudioQuality,
    #[serde(default)]
    pub lyrics: LyricSettings,
    #[serde(default = "enabled")]
    pub preload_next: bool,
    #[serde(default)]
    pub autoplay_radio: bool,
    #[serde(default)]
    pub smart_mix: bool,
    #[serde(default = "enabled")]
    pub close_to_tray: bool,
    #[serde(default)]
    pub menubar_lyrics: bool,
    #[serde(default)]
    pub shortcuts: ShortcutSettings,
    #[serde(default = "cache_limit")]
    pub cache_limit_mb: u32,
}

fn enabled() -> bool {
    true
}
fn cache_limit() -> u32 {
    64
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricSettings {
    pub font_scale: u16,
    pub line_height: f64,
    pub show_translation: bool,
    pub show_romanization: bool,
}
impl Default for LyricSettings {
    fn default() -> Self {
        Self {
            font_scale: 100,
            line_height: 1.5,
            show_translation: true,
            show_romanization: false,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutSettings {
    pub enabled: bool,
    pub toggle: String,
    pub next: String,
    pub previous: String,
    pub main: String,
}
impl Default for ShortcutSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            toggle: "Control+Alt+Space".into(),
            next: "Control+Alt+ArrowRight".into(),
            previous: "Control+Alt+ArrowLeft".into(),
            main: "Control+Alt+KeyM".into(),
        }
    }
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SavedCatalog {
    pub artists: Vec<ArtistRef>,
    pub albums: Vec<CatalogAlbum>,
    #[serde(
        default,
        rename = "artistSavedAt",
        skip_serializing_if = "HashMap::is_empty"
    )]
    pub artist_saved_at: HashMap<String, u64>,
    #[serde(
        default,
        rename = "albumSavedAt",
        skip_serializing_if = "HashMap::is_empty"
    )]
    pub album_saved_at: HashMap<String, u64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageUsage {
    pub audio_bytes: u64,
    pub audio_count: u64,
    pub cache_bytes: u64,
    pub cache_count: u64,
    pub download_bytes: u64,
    pub download_count: u64,
    pub database_bytes: u64,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioQuality {
    #[default]
    Auto,
    Standard,
    High,
    Lossless,
    Hires,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            volume: 0.7,
            animated_background: true,
            lyric_offset: 0,
            audio_quality: AudioQuality::Auto,
            lyrics: LyricSettings::default(),
            preload_next: true,
            autoplay_radio: false,
            smart_mix: false,
            close_to_tray: true,
            menubar_lyrics: false,
            shortcuts: ShortcutSettings::default(),
            cache_limit_mb: cache_limit(),
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::db::Database;
    use std::path::Path;

    #[test]
    fn older_sqlite_settings_default_to_icon_only() {
        let db = Database::open(Path::new(":memory:")).unwrap();
        db.connection().unwrap().execute(
            "INSERT INTO settings(id, payload) VALUES(1, ?1)",
            [r#"{"volume":0.4,"animatedBackground":false,"lyricOffset":120,"closeToTray":false}"#],
        ).unwrap();
        let mut settings = db.settings().unwrap();
        assert!(!settings.menubar_lyrics);
        assert!(!settings.autoplay_radio);
        assert!(!settings.close_to_tray);
        assert_eq!(settings.lyric_offset, 120);
        settings.menubar_lyrics = true;
        db.save_settings(&settings).unwrap();
        assert!(db.settings().unwrap().menubar_lyrics);
    }
}
