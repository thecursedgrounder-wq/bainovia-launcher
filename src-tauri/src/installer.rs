use crate::catalog::is_allowed_remote_url;
use crate::models::{DownloadProgressEvent, GameEntry, InstalledGame, PlatformBuild};
use chrono::Utc;
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

fn emit_progress(app: &AppHandle, event: DownloadProgressEvent) {
    let _ = app.emit("launcher://download-progress", event);
}

pub async fn download_and_install(
    app: AppHandle,
    game: GameEntry,
    build: PlatformBuild,
    install_root: PathBuf,
    verify_checksums: bool,
    cancel_flag: Arc<AtomicBool>,
) -> Result<InstalledGame, String> {
    let url = build
        .download_url
        .clone()
        .filter(|u| !u.trim().is_empty())
        .ok_or_else(|| format!("{} has no published download URL for this platform yet.", game.title))?;

    if !is_allowed_remote_url(&url) {
        return Err(if cfg!(debug_assertions) {
            "Download URL must use http:// or https://".to_string()
        } else {
            "Download URL must use https:// in release builds (http:// is only allowed for localhost).".to_string()
        });
    }

    let game_dir = install_root.join(&game.slug);
    let temp_dir = install_root.join(".downloads");
    tokio::fs::create_dir_all(&temp_dir)
        .await
        .map_err(|e| format!("Could not create download directory: {e}"))?;

    let archive_ext = if build.archive_type == "zip" { "zip" } else { "bin" };
    let temp_file_path = temp_dir.join(format!("{}-{}.{}", game.slug, game.latest_version, archive_ext));

    emit_progress(
        &app,
        DownloadProgressEvent {
            slug: game.slug.clone(),
            phase: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes: build.size_bytes,
            percent: Some(0.0),
            message: format!("Connecting to download {} {}...", game.title, game.latest_version),
        },
    );

    let client = reqwest::Client::builder()
        .user_agent("BainoviaCompanion/0.1.0")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("Download failed with HTTP {}", response.status()));
    }

    let total_bytes = response.content_length().or(build.size_bytes);
    let mut file = tokio::fs::File::create(&temp_file_path)
        .await
        .map_err(|e| format!("Could not create temp file: {e}"))?;

    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut stream = response.bytes_stream();
    let mut last_reported_pct: i64 = -1;

    while let Some(chunk_res) = stream.next().await {
        if cancel_flag.load(Ordering::Relaxed) {
            drop(file);
            let _ = tokio::fs::remove_file(&temp_file_path).await;
            emit_progress(
                &app,
                DownloadProgressEvent {
                    slug: game.slug.clone(),
                    phase: "cancelled".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: None,
                    message: "Install cancelled.".to_string(),
                },
            );
            return Err("Install cancelled by user".to_string());
        }

        let chunk = chunk_res.map_err(|e| format!("Stream error during download: {e}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Failed writing download chunk: {e}"))?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        let pct = total_bytes.map(|t| if t > 0 { (downloaded as f64 / t as f64) * 100.0 } else { 0.0 });
        let pct_bucket = pct.map(|p| p.floor() as i64).unwrap_or(-2);
        if pct_bucket != last_reported_pct {
            last_reported_pct = pct_bucket;
            emit_progress(
                &app,
                DownloadProgressEvent {
                    slug: game.slug.clone(),
                    phase: "downloading".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: pct,
                    message: format!("Downloading {}...", game.title),
                },
            );
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed flushing downloaded file: {e}"))?;
    drop(file);

    if verify_checksums {
        if let Some(expected_hash) = build.sha256.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            emit_progress(
                &app,
                DownloadProgressEvent {
                    slug: game.slug.clone(),
                    phase: "verifying".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: Some(100.0),
                    message: "Verifying SHA-256 checksum...".to_string(),
                },
            );
            let actual_hash = hex::encode(hasher.finalize());
            if !actual_hash.eq_ignore_ascii_case(expected_hash) {
                let _ = tokio::fs::remove_file(&temp_file_path).await;
                return Err(format!(
                    "Checksum mismatch! Expected {expected_hash}, got {actual_hash}."
                ));
            }
        }
    }

    emit_progress(
        &app,
        DownloadProgressEvent {
            slug: game.slug.clone(),
            phase: "extracting".to_string(),
            downloaded_bytes: downloaded,
            total_bytes,
            percent: Some(100.0),
            message: format!("Installing {} to disk...", game.title),
        },
    );

    let exe_rel = build.executable.clone();
    let archive_type = build.archive_type.clone();
    let temp_clone = temp_file_path.clone();
    let game_dir_clone = game_dir.clone();

    let final_exe_path = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
        if game_dir_clone.exists() {
            fs::remove_dir_all(&game_dir_clone)
                .map_err(|e| format!("Could not clean previous install directory: {e}"))?;
        }
        fs::create_dir_all(&game_dir_clone)
            .map_err(|e| format!("Could not create game directory: {e}"))?;

        if archive_type == "zip" {
            extract_zip_safely(&temp_clone, &game_dir_clone)?;
            let _ = fs::remove_file(&temp_clone);
        } else {
            let file_name = if exe_rel.is_empty() {
                "game-binary".to_string()
            } else {
                exe_rel.clone()
            };
            let dest = game_dir_clone.join(&file_name);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Could not create parent dir: {e}"))?;
            }
            fs::rename(&temp_clone, &dest)
                .or_else(|_| fs::copy(&temp_clone, &dest).map(|_| ()))
                .map_err(|e| format!("Could not move game binary: {e}"))?;
            let _ = fs::remove_file(&temp_clone);
        }

        let candidate = game_dir_clone.join(&exe_rel);
        set_executable_bit_if_unix(&candidate);
        Ok(candidate)
    })
    .await
    .map_err(|e| format!("Install task failed: {e}"))??;

    if !final_exe_path.exists() {
        return Err(format!(
            "Install finished, but executable was not found at '{}'. Check the manifest's platforms.<os>.executable path.",
            final_exe_path.display()
        ));
    }

    emit_progress(
        &app,
        DownloadProgressEvent {
            slug: game.slug.clone(),
            phase: "complete".to_string(),
            downloaded_bytes: downloaded,
            total_bytes,
            percent: Some(100.0),
            message: format!("{} {} installed and ready.", game.title, game.latest_version),
        },
    );

    Ok(InstalledGame {
        slug: game.slug,
        install_dir: game_dir.to_string_lossy().to_string(),
        executable_path: final_exe_path.to_string_lossy().to_string(),
        installed_version: game.latest_version,
        managed_install: true,
        custom_args: build.launch_args,
        total_playtime_secs: 0,
        last_played: None,
        installed_at: Utc::now().to_rfc3339(),
    })
}

/// Extracts a zip archive while rejecting path-traversal entries ("zip slip").
fn extract_zip_safely(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("Failed opening archive: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed reading zip entry: {e}"))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err("Archive rejected: unsafe path traversal entry detected.".to_string());
        };
        let out_path = dest_dir.join(rel_path);

        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("Failed creating directory '{}': {e}", out_path.display()))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating parent dir '{}': {e}", parent.display()))?;
            }
            let mut out_file = File::create(&out_path)
                .map_err(|e| format!("Failed creating file '{}': {e}", out_path.display()))?;
            io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("Failed extracting '{}': {e}", out_path.display()))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if let Some(mode) = entry.unix_mode() {
                    let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(mode));
                }
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
fn set_executable_bit_if_unix(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = fs::metadata(path) {
        let mut perms = meta.permissions();
        perms.set_mode(perms.mode() | 0o755);
        let _ = fs::set_permissions(path, perms);
    }
}

#[cfg(not(unix))]
fn set_executable_bit_if_unix(_path: &Path) {}

pub fn safe_remove_managed_dir(install_root: &Path, target_dir: &Path) -> Result<(), String> {
    let canon_root = fs::canonicalize(install_root)
        .map_err(|e| format!("Could not resolve install root: {e}"))?;
    let canon_target = fs::canonicalize(target_dir)
        .map_err(|e| format!("Could not resolve install directory: {e}"))?;

    if !canon_target.starts_with(&canon_root) || canon_target == canon_root {
        return Err("Refusing to delete directory outside the launcher's Games folder.".to_string());
    }

    fs::remove_dir_all(&canon_target)
        .map_err(|e| format!("Failed deleting game files: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn temp_test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bainovia_test_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn extract_zip_safely_extracts_valid_entries() {
        let base = temp_test_dir("zip_ok");
        let zip_path = base.join("ok.zip");
        let out_dir = base.join("out");
        fs::create_dir_all(&out_dir).unwrap();

        {
            let f = File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            zw.start_file("sub/hello.txt", SimpleFileOptions::default()).unwrap();
            zw.write_all(b"bainovia").unwrap();
            zw.finish().unwrap();
        }

        extract_zip_safely(&zip_path, &out_dir).unwrap();
        assert_eq!(fs::read_to_string(out_dir.join("sub/hello.txt")).unwrap(), "bainovia");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn extract_zip_safely_rejects_zip_slip() {
        let base = temp_test_dir("zip_slip");
        let zip_path = base.join("evil.zip");
        let out_dir = base.join("out");
        fs::create_dir_all(&out_dir).unwrap();

        {
            let f = File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            zw.start_file("../escape.txt", SimpleFileOptions::default()).unwrap();
            zw.write_all(b"bad").unwrap();
            zw.finish().unwrap();
        }

        let err = extract_zip_safely(&zip_path, &out_dir).unwrap_err();
        assert!(err.contains("path traversal"));
        assert!(!base.join("escape.txt").exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn safe_remove_managed_dir_refuses_root_or_outside() {
        let base = temp_test_dir("uninstall_guard");
        let games_root = base.join("Games");
        let outside = base.join("Other");
        let valid_game = games_root.join("bainovia");
        fs::create_dir_all(&valid_game).unwrap();
        fs::create_dir_all(&outside).unwrap();

        assert!(safe_remove_managed_dir(&games_root, &games_root).is_err());
        assert!(safe_remove_managed_dir(&games_root, &outside).is_err());
        assert!(outside.exists());

        safe_remove_managed_dir(&games_root, &valid_game).unwrap();
        assert!(!valid_game.exists());
        let _ = fs::remove_dir_all(&base);
    }
}
