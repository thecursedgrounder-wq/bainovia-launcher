use crate::catalog::{current_platform, fetch_catalog, slugify};
use crate::installer::{download_and_install, safe_remove_managed_dir};
use crate::models::{
    AddCustomGameRequest, GameEntry, InstalledGame, LauncherSettings, LauncherSnapshot,
    PlatformBuild, RunningGameInfo, SaveFileEntry,
};
use crate::process::{launch_game_process, open_folder_in_os, terminate_pid};
use crate::state::{merge_custom_games, persist_library, persist_settings, upsert_installed, LauncherState};
use chrono::{DateTime, Utc};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, State};

fn build_snapshot(guard: &crate::state::LauncherInner) -> LauncherSnapshot {
    let running: HashMap<String, RunningGameInfo> = guard
        .running
        .iter()
        .map(|(k, v)| (k.clone(), v.info.clone()))
        .collect();

    LauncherSnapshot {
        launcher_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: current_platform().to_string(),
        catalog_source: guard.catalog_source.clone(),
        settings: guard.settings.clone(),
        catalog: merge_custom_games(guard.catalog.clone(), &guard.settings.custom_games),
        installed: guard.library.installed.clone(),
        running,
    }
}

#[tauri::command]
pub async fn get_launcher_snapshot(state: State<'_, LauncherState>) -> Result<LauncherSnapshot, String> {
    let guard = state.shared.lock().await;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn refresh_catalog(state: State<'_, LauncherState>) -> Result<LauncherSnapshot, String> {
    let settings = {
        let guard = state.shared.lock().await;
        guard.settings.clone()
    };

    let (catalog, source) = fetch_catalog(&settings).await;

    let mut guard = state.shared.lock().await;
    guard.catalog = catalog;
    guard.catalog_source = source;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn save_settings(
    state: State<'_, LauncherState>,
    settings: LauncherSettings,
) -> Result<LauncherSnapshot, String> {
    fs::create_dir_all(&settings.install_root)
        .map_err(|e| format!("Invalid install root directory: {e}"))?;

    let mut guard = state.shared.lock().await;
    persist_settings(&guard.data_dir, &settings)?;
    guard.settings = settings;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn link_local_game(
    state: State<'_, LauncherState>,
    slug: String,
    executable_path: String,
    version: Option<String>,
) -> Result<LauncherSnapshot, String> {
    let trimmed = executable_path.trim().trim_matches('"');
    let exe = PathBuf::from(trimmed);
    if !exe.exists() || !exe.is_file() {
        return Err(format!("Executable file not found: {trimmed}"));
    }

    let install_dir = exe
        .parent()
        .ok_or_else(|| "Could not determine parent folder of executable.".to_string())?
        .to_string_lossy()
        .to_string();

    let mut guard = state.shared.lock().await;
    let catalog_version = merge_custom_games(guard.catalog.clone(), &guard.settings.custom_games)
        .games
        .into_iter()
        .find(|g| g.slug == slug)
        .map(|g| g.latest_version)
        .unwrap_or_else(|| "local".to_string());

    let prev = guard.library.installed.get(&slug).cloned();
    let entry = InstalledGame {
        slug: slug.clone(),
        install_dir,
        executable_path: exe.to_string_lossy().to_string(),
        installed_version: version.filter(|v| !v.trim().is_empty()).unwrap_or(catalog_version),
        managed_install: false,
        custom_args: prev.as_ref().map(|p| p.custom_args.clone()).unwrap_or_default(),
        total_playtime_secs: prev.as_ref().map(|p| p.total_playtime_secs).unwrap_or(0),
        last_played: prev.and_then(|p| p.last_played),
        installed_at: Utc::now().to_rfc3339(),
    };

    upsert_installed(&mut guard.library, entry);
    persist_library(&guard.data_dir, &guard.library)?;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn unlink_game(
    state: State<'_, LauncherState>,
    slug: String,
) -> Result<LauncherSnapshot, String> {
    let mut guard = state.shared.lock().await;
    if guard.running.contains_key(&slug) {
        return Err("Stop the game before removing it from your library.".to_string());
    }
    guard.library.installed.remove(&slug);
    persist_library(&guard.data_dir, &guard.library)?;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn set_game_launch_args(
    state: State<'_, LauncherState>,
    slug: String,
    args: Vec<String>,
) -> Result<LauncherSnapshot, String> {
    let mut guard = state.shared.lock().await;
    let entry = guard
        .library
        .installed
        .get_mut(&slug)
        .ok_or_else(|| format!("Game '{slug}' is not linked or installed yet."))?;
    entry.custom_args = args;
    persist_library(&guard.data_dir, &guard.library)?;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn install_game(
    app: AppHandle,
    state: State<'_, LauncherState>,
    slug: String,
) -> Result<LauncherSnapshot, String> {
    let platform = current_platform();
    let (game, build, install_root, verify_checksums, cancel_flag) = {
        let mut guard = state.shared.lock().await;
        if guard.install_cancellations.contains_key(&slug) {
            return Err("An installation for this game is already in progress.".to_string());
        }

        let catalog = merge_custom_games(guard.catalog.clone(), &guard.settings.custom_games);
        let game = catalog
            .games
            .into_iter()
            .find(|g| g.slug == slug)
            .ok_or_else(|| format!("Game '{slug}' not found in catalog."))?;

        let build = game
            .platforms
            .get(platform)
            .cloned()
            .ok_or_else(|| format!("No build metadata found for platform '{platform}'."))?;

        let flag = Arc::new(AtomicBool::new(false));
        guard.install_cancellations.insert(slug.clone(), flag.clone());

        (
            game,
            build,
            PathBuf::from(&guard.settings.install_root),
            guard.settings.verify_checksums,
            flag,
        )
    };

    let result = download_and_install(
        app,
        game,
        build,
        install_root,
        verify_checksums,
        cancel_flag,
    )
    .await;

    let mut guard = state.shared.lock().await;
    guard.install_cancellations.remove(&slug);

    match result {
        Ok(installed) => {
            upsert_installed(&mut guard.library, installed);
            persist_library(&guard.data_dir, &guard.library)?;
            Ok(build_snapshot(&guard))
        }
        Err(err) => Err(err),
    }
}

#[tauri::command]
pub async fn cancel_install(state: State<'_, LauncherState>, slug: String) -> Result<(), String> {
    let guard = state.shared.lock().await;
    if let Some(flag) = guard.install_cancellations.get(&slug) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub async fn uninstall_game(
    state: State<'_, LauncherState>,
    slug: String,
) -> Result<LauncherSnapshot, String> {
    let mut guard = state.shared.lock().await;
    if guard.running.contains_key(&slug) {
        return Err("Stop the game before uninstalling it.".to_string());
    }
    let Some(installed) = guard.library.installed.get(&slug).cloned() else {
        return Err(format!("Game '{slug}' is not installed."));
    };

    if installed.managed_install {
        safe_remove_managed_dir(
            Path::new(&guard.settings.install_root),
            Path::new(&installed.install_dir),
        )?;
    }

    guard.library.installed.remove(&slug);
    persist_library(&guard.data_dir, &guard.library)?;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn launch_game(
    app: AppHandle,
    state: State<'_, LauncherState>,
    slug: String,
) -> Result<RunningGameInfo, String> {
    let (exe_path, args) = {
        let guard = state.shared.lock().await;
        let entry = guard
            .library
            .installed
            .get(&slug)
            .ok_or_else(|| format!("Game '{slug}' is not installed or linked yet."))?;
        (entry.executable_path.clone(), entry.custom_args.clone())
    };

    launch_game_process(app, state.inner().clone(), slug, exe_path, args).await
}

#[tauri::command]
pub async fn stop_game(state: State<'_, LauncherState>, slug: String) -> Result<(), String> {
    let pid = {
        let guard = state.shared.lock().await;
        guard
            .running
            .get(&slug)
            .map(|h| h.pid)
            .ok_or_else(|| format!("Game '{slug}' is not currently running."))?
    };

    terminate_pid(pid).await
}

#[tauri::command]
pub async fn open_install_folder(state: State<'_, LauncherState>, slug: String) -> Result<(), String> {
    let dir = {
        let guard = state.shared.lock().await;
        guard
            .library
            .installed
            .get(&slug)
            .map(|e| PathBuf::from(&e.install_dir))
            .ok_or_else(|| format!("Game '{slug}' is not installed or linked."))?
    };
    open_folder_in_os(&dir)
}

#[tauri::command]
pub async fn add_custom_game(
    state: State<'_, LauncherState>,
    req: AddCustomGameRequest,
) -> Result<LauncherSnapshot, String> {
    let title = req.title.trim();
    if title.is_empty() {
        return Err("Game title is required.".to_string());
    }
    let slug = slugify(title);
    if slug.is_empty() {
        return Err("Could not generate a valid slug from title.".to_string());
    }

    let trimmed_exe = req.executable_path.trim().trim_matches('"');
    let exe = PathBuf::from(trimmed_exe);
    if !exe.exists() || !exe.is_file() {
        return Err(format!("Executable file not found: {trimmed_exe}"));
    }

    let platform = current_platform().to_string();
    let version = req.version.filter(|v| !v.trim().is_empty()).unwrap_or_else(|| "local".to_string());

    let mut platforms = HashMap::new();
    platforms.insert(
        platform,
        PlatformBuild {
            executable: exe
                .file_name()
                .map(|f| f.to_string_lossy().to_string())
                .unwrap_or_default(),
            download_url: None,
            sha256: None,
            size_bytes: None,
            archive_type: "none".to_string(),
            launch_args: Vec::new(),
        },
    );

    let custom_entry = GameEntry {
        slug: slug.clone(),
        title: title.to_string(),
        subtitle: req.subtitle.unwrap_or_else(|| "Local Build".to_string()),
        tagline: "Locally added title".to_string(),
        description: req
            .description
            .unwrap_or_else(|| "Registered directly in this Bainovia Companion instance.".to_string()),
        status: "playable".to_string(),
        genre: req.genre.unwrap_or_else(|| "Custom".to_string()),
        tags: vec!["Local".to_string()],
        developer: "Local".to_string(),
        accent_color: "#52d1a0".to_string(),
        banner_gradient: Some("linear-gradient(135deg, #132d2b 0%, #162238 60%, #10131e 100%)".to_string()),
        cover_url: None,
        repository_url: None,
        latest_version: version.clone(),
        release_date: None,
        release_notes: "Added via Add Local Game.".to_string(),
        platforms,
        save_paths: HashMap::new(),
    };

    let installed_entry = InstalledGame {
        slug: slug.clone(),
        install_dir: exe
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
        executable_path: exe.to_string_lossy().to_string(),
        installed_version: version,
        managed_install: false,
        custom_args: Vec::new(),
        total_playtime_secs: 0,
        last_played: None,
        installed_at: Utc::now().to_rfc3339(),
    };

    let mut guard = state.shared.lock().await;
    guard.settings.custom_games.retain(|g| g.slug != slug);
    guard.settings.custom_games.push(custom_entry);
    upsert_installed(&mut guard.library, installed_entry);
    persist_settings(&guard.data_dir, &guard.settings)?;
    persist_library(&guard.data_dir, &guard.library)?;
    Ok(build_snapshot(&guard))
}

#[tauri::command]
pub async fn scan_game_saves(
    state: State<'_, LauncherState>,
    slug: String,
) -> Result<Vec<SaveFileEntry>, String> {
    let platform = current_platform();
    let paths = {
        let guard = state.shared.lock().await;
        let catalog = merge_custom_games(guard.catalog.clone(), &guard.settings.custom_games);
        let game = catalog
            .games
            .into_iter()
            .find(|g| g.slug == slug)
            .ok_or_else(|| format!("Game '{slug}' not found."))?;
        game.save_paths.get(platform).cloned().unwrap_or_default()
    };

    let mut found = Vec::new();
    for raw in paths {
        let expanded = expand_env_path(&raw);
        if !expanded.exists() || !expanded.is_dir() {
            continue;
        }
        collect_save_files_recursive(&expanded, &expanded, 0, &mut found);
    }

    found.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(found)
}

const MAX_SAVE_SCAN_DEPTH: usize = 6;

fn collect_save_files_recursive(root: &Path, dir: &Path, depth: usize, out: &mut Vec<SaveFileEntry>) {
    if depth > MAX_SAVE_SCAN_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = fs::symlink_metadata(&p) {
            // Skip symlinks to avoid directory loops.
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                collect_save_files_recursive(root, &p, depth + 1, out);
            } else if meta.is_file() {
                let rel_name = p
                    .strip_prefix(root)
                    .map(|r| r.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|_| entry.file_name().to_string_lossy().to_string());
                let modified_at = meta
                    .modified()
                    .ok()
                    .map(|t| DateTime::<Utc>::from(t).to_rfc3339());
                out.push(SaveFileEntry {
                    path: p.to_string_lossy().to_string(),
                    name: rel_name,
                    size_bytes: meta.len(),
                    modified_at,
                });
            }
        }
    }
}

/// Reads a save file's contents only if it resides inside one of the game's configured `savePaths`.
#[tauri::command]
pub async fn read_save_file(
    state: State<'_, LauncherState>,
    slug: String,
    file_path: String,
) -> Result<String, String> {
    let platform = current_platform();
    let paths = {
        let guard = state.shared.lock().await;
        let catalog = merge_custom_games(guard.catalog.clone(), &guard.settings.custom_games);
        let game = catalog
            .games
            .into_iter()
            .find(|g| g.slug == slug)
            .ok_or_else(|| format!("Game '{slug}' not found."))?;
        game.save_paths.get(platform).cloned().unwrap_or_default()
    };

    read_save_file_within_roots(&paths, Path::new(&file_path))
}

fn read_save_file_within_roots(raw_roots: &[String], target: &Path) -> Result<String, String> {
    let canon_target = fs::canonicalize(target)
        .map_err(|e| format!("Save file not accessible: {e}"))?;
    if !canon_target.is_file() {
        return Err("Target path is not a file.".to_string());
    }

    let allowed = raw_roots.iter().any(|raw| {
        let root = expand_env_path(raw);
        fs::canonicalize(&root)
            .map(|canon_root| canon_target.starts_with(&canon_root))
            .unwrap_or(false)
    });

    if !allowed {
        return Err("Refusing to read file outside configured savePaths.".to_string());
    }

    let meta = fs::metadata(&canon_target)
        .map_err(|e| format!("Could not stat save file: {e}"))?;
    if meta.len() > 200_000 {
        return Err("Save file exceeds 200 KB cloud save limit.".to_string());
    }

    fs::read_to_string(&canon_target)
        .map_err(|e| format!("Could not read save file as UTF-8: {e}"))
}

fn expand_env_path(input: &str) -> PathBuf {
    let mut s = input.to_string();
    if let Some(home) = dirs::home_dir() {
        let home_str = home.to_string_lossy();
        if s.starts_with("~/") {
            s = format!("{home_str}/{}", &s[2..]);
        }
        s = s.replace("%USERPROFILE%", &home_str);
    }
    if let Some(local) = dirs::data_local_dir() {
        s = s.replace("%LOCALAPPDATA%", &local.to_string_lossy());
    }
    if let Some(roaming) = dirs::config_dir() {
        s = s.replace("%APPDATA%", &roaming.to_string_lossy());
    }
    PathBuf::from(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collect_save_files_recursive_finds_nested_unity_saves() {
        let base = std::env::temp_dir().join(format!("bainovia_save_scan_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let nested = base.join("Saves");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("slot1.sav"), br#"{"health":100}"#).unwrap();

        let mut found = Vec::new();
        collect_save_files_recursive(&base, &base, 0, &mut found);

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "Saves/slot1.sav");
        assert_eq!(found[0].size_bytes, 14);

        let roots = vec![base.to_string_lossy().to_string()];
        let content = read_save_file_within_roots(&roots, &nested.join("slot1.sav")).unwrap();
        assert_eq!(content, r#"{"health":100}"#);

        let outside = std::env::temp_dir().join(format!("bainovia_outside_{}.txt", std::process::id()));
        fs::write(&outside, b"secret").unwrap();
        assert!(read_save_file_within_roots(&roots, &outside).is_err());
        let _ = fs::remove_file(&outside);

        let _ = fs::remove_dir_all(&base);
    }
}
