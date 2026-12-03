mod commands;
mod companions;
mod desktop;
mod updates;

pub use listener_core::{auth, catalog, error, models, qq};
use listener_core::{
    error::{AppError, Result},
    playback_cache::PlaybackCache,
};
use std::sync::Arc;
use tauri::{Emitter, Manager, WebviewWindow};

fn window_error(error: tauri::Error) -> AppError {
    AppError::new("WINDOW_ERROR", format!("窗口操作失败：{error}"))
}

fn main_window(window: &WebviewWindow) -> Result<()> {
    if window.label() != "main" {
        return Err(AppError::new("FORBIDDEN", "此窗口无权访问本地音乐账户。"));
    }
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::PendingUpdate::default())
        .setup(|app| {
            let app_dir = app.path().app_data_dir()?;
            let cache_dir = app.path().app_cache_dir()?;
            let storage = Arc::new(PlaybackCache::open(app_dir, cache_dir)?);
            let settings = listener_core::get_settings(&storage)?;
            app.manage(storage);
            desktop::setup(app.handle(), &settings.shortcuts)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                for label in ["mini", "desktop-lyrics"] {
                    if let Some(companion) = window.app_handle().get_webview_window(label) {
                        if let Err(error) = companion.destroy() {
                            eprintln!("Closing {label} failed: {error}");
                        }
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_session,
            commands::renew_session,
            commands::mutate_playlist,
            commands::get_downloads,
            commands::download_track,
            commands::cancel_download,
            commands::remove_download,
            companions::show_companion,
            companions::companion_action,
            companions::publish_companions,
            commands::open_login,
            commands::poll_login,
            commands::cancel_login,
            commands::logout,
            commands::get_library,
            commands::get_playlist,
            commands::search_tracks,
            commands::get_catalog_artists,
            commands::get_catalog_albums,
            commands::get_artist_detail,
            commands::get_artist_songs,
            commands::get_artist_albums,
            commands::get_album_meta,
            commands::get_album_detail,
            commands::get_catalog_track,
            commands::get_source,
            commands::cache_started,
            commands::get_qq_mix_plan,
            commands::get_lyrics,
            commands::get_history,
            commands::record_play,
            commands::get_playback,
            commands::save_playback,
            commands::get_settings,
            commands::save_settings,
            desktop::get_desktop_status,
            desktop::hide_main,
            desktop::quit_app,
            updates::check_app_update,
            updates::install_app_update,
            commands::get_search_suggestions,
            commands::get_search_tracks,
            commands::get_search_playlists,
            commands::get_daily_recommendation,
            commands::get_recommendation_radio,
            commands::get_recommended_playlists,
            commands::get_desktop_song_recommendation,
            commands::get_featured_charts,
            commands::get_search_history,
            commands::record_search,
            commands::clear_search_history,
            commands::get_saved_catalog,
            commands::save_catalog_artist,
            commands::save_catalog_album,
            commands::get_lyric_offset,
            commands::save_lyric_offset,
            commands::get_storage_usage,
            commands::clear_playback_cache,
            commands::set_playback_cache_limit
        ])
        .build(tauri::generate_context!())
        .expect("Listener could not start")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, .. } if !desktop::is_quitting(app) => {
                api.prevent_exit();
                if let Err(error) = app.emit_to("main", "desktop-action", "quit") {
                    eprintln!("Quit request failed: {error}")
                }
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } => {
                if let Err(error) = desktop::show_main(app) {
                    eprintln!("Reopen failed: {error:?}")
                }
            }
            _ => {}
        });
}
