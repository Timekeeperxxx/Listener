use crate::error::{AppError, Result};
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::SystemTime,
};

pub(crate) struct Entry {
    pub mid: String,
    pub path: PathBuf,
    pub bytes: u64,
    last_used: SystemTime,
}

pub(crate) fn touch(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(file) if !file.is_file() => {
            return Err(AppError::new("CACHE_ERROR", "音频缓存文件无效。"))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.into()),
        _ => {}
    }
    fs::File::open(path)?.set_modified(SystemTime::now())?;
    Ok(true)
}

pub(crate) fn entries(dir: &Path) -> Result<Vec<Entry>> {
    let files = match fs::read_dir(dir) {
        Ok(files) => files,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut result = Vec::new();
    for file in files {
        let file = file?;
        let path = file.path();
        if let Some(mid) = cached_mid(&path) {
            let metadata = file.metadata()?;
            if metadata.is_file() {
                result.push(Entry {
                    mid: mid.into(),
                    path,
                    bytes: metadata.len(),
                    last_used: metadata.modified()?,
                });
            }
        }
    }
    result.sort_unstable_by(|a, b| (a.last_used, &a.path).cmp(&(b.last_used, &b.path)));
    Ok(result)
}

pub(crate) fn trim(dir: &Path, limit: u64) -> Result<()> {
    let entries = entries(dir)?;
    let mut bytes: u64 = entries.iter().map(|entry| entry.bytes).sum();
    for entry in entries {
        if limit != 0 && bytes <= limit {
            break;
        }
        fs::remove_file(entry.path)?;
        bytes -= entry.bytes;
    }
    Ok(())
}

fn cached_mid(path: &Path) -> Option<&str> {
    let (mid, suffix) = path.file_name()?.to_str()?.split_once('-')?;
    (matches!(
        suffix,
        "standard.mp3" | "high.mp3" | "lossless.flac" | "hires.flac"
    ) && !mid.is_empty()
        && mid.bytes().all(|byte| byte.is_ascii_alphanumeric()))
    .then_some(mid)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn recently_played_audio_survives_before_less_recent_audio() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let played = root.join("older-high.mp3");
        let idle = root.join("newer-standard.mp3");
        fs::write(&played, b"123").unwrap();
        fs::write(&idle, b"456").unwrap();
        let now = SystemTime::now();
        for (path, age) in [(&played, 300), (&idle, 150)] {
            fs::File::open(path)
                .unwrap()
                .set_modified(now - Duration::from_secs(age))
                .unwrap();
        }

        assert_eq!(entries(&root).unwrap()[0].mid, "older");
        assert!(touch(&played).unwrap());
        assert_eq!(entries(&root).unwrap()[0].mid, "newer");
        trim(&root, 3).unwrap();
        assert!(played.exists());
        assert!(!idle.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn touch_treats_missing_files_as_cache_misses_but_reports_other_errors() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        assert!(!touch(&root.join("missing-high.mp3")).unwrap());
        let not_a_directory = root.join("not-a-directory");
        fs::write(&not_a_directory, b"123").unwrap();
        assert_eq!(
            touch(&not_a_directory.join("song-high.mp3"))
                .unwrap_err()
                .code,
            "FILE_ERROR"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn audio_budget_and_clear_only_remove_completed_cache_files_for_the_selected_account() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let owner = root.join("cache").join("owner");
        let other = root.join("cache").join("other");
        let downloads = root.join("downloads").join("owner");
        for dir in [&owner, &other, &downloads] {
            fs::create_dir_all(dir).unwrap();
        }
        for (dir, name) in [
            (&owner, "song1-high.mp3"),
            (&owner, "song2-standard.mp3"),
            (&owner, "new.part"),
            (&other, "song3-standard.mp3"),
            (&downloads, "song1-high.mp3"),
        ] {
            fs::write(dir.join(name), b"123").unwrap();
        }
        fs::File::options()
            .write(true)
            .open(owner.join("song1-high.mp3"))
            .unwrap()
            .set_modified(SystemTime::UNIX_EPOCH)
            .unwrap();
        let files = entries(&owner).unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].mid, "song1");
        trim(&owner, 4).unwrap();
        assert!(!files[0].path.exists());
        assert!(files[1].path.exists());
        trim(&owner, 0).unwrap();
        assert!(entries(&owner).unwrap().is_empty());
        assert!(owner.join("new.part").exists());
        assert!(other.join("song3-standard.mp3").exists());
        assert!(downloads.join("song1-high.mp3").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
