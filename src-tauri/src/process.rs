use crate::models::{GameExitedEvent, RunningGameInfo};
use crate::state::{persist_library, LauncherState, RunningHandle};
use chrono::Utc;
use std::path::Path;
use std::process::Stdio;
use std::time::Instant;
use tauri::{AppHandle, Emitter};
use tokio::process::Command;

pub async fn launch_game_process(
    app: AppHandle,
    state: LauncherState,
    slug: String,
    executable_path: String,
    args: Vec<String>,
) -> Result<RunningGameInfo, String> {
    let exe = Path::new(&executable_path);
    if !exe.exists() {
        return Err(format!("Executable not found at '{executable_path}'."));
    }

    {
        let guard = state.shared.lock().await;
        if guard.running.contains_key(&slug) {
            return Err(format!("{slug} is already running."));
        }
    }

    let mut cmd = Command::new(exe);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    if let Some(parent) = exe.parent() {
        cmd.current_dir(parent);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch '{executable_path}': {e}"))?;

    let pid = child.id().unwrap_or(0);
    let started_at = Utc::now().to_rfc3339();
    let info = RunningGameInfo {
        slug: slug.clone(),
        pid,
        started_at,
    };

    {
        let mut guard = state.shared.lock().await;
        if let Some(installed) = guard.library.installed.get_mut(&slug) {
            installed.last_played = Some(Utc::now().to_rfc3339());
            let _ = persist_library(&guard.data_dir, &guard.library);
        }
        guard.running.insert(
            slug.clone(),
            RunningHandle {
                info: info.clone(),
                pid,
            },
        );
    }

    let started = Instant::now();
    let state_clone = state.clone();
    let slug_clone = slug.clone();

    tokio::spawn(async move {
        let exit_code = child.wait().await.ok().and_then(|s| s.code());
        let session_secs = started.elapsed().as_secs();

        let total_playtime_secs = {
            let mut guard = state_clone.shared.lock().await;
            guard.running.remove(&slug_clone);
            let mut total = session_secs;
            if let Some(installed) = guard.library.installed.get_mut(&slug_clone) {
                installed.total_playtime_secs = installed.total_playtime_secs.saturating_add(session_secs);
                total = installed.total_playtime_secs;
                let _ = persist_library(&guard.data_dir, &guard.library);
            }
            total
        };

        let _ = app.emit(
            "launcher://game-exited",
            GameExitedEvent {
                slug: slug_clone,
                exit_code,
                session_secs,
                total_playtime_secs,
            },
        );
    });

    Ok(info)
}

pub async fn terminate_pid(pid: u32) -> Result<(), String> {
    if pid == 0 {
        return Err("Process ID unavailable.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let status = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status()
            .await
            .map_err(|e| format!("Failed invoking taskkill: {e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("taskkill exited with status {status}"))
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let status = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status()
            .await
            .map_err(|e| format!("Failed invoking kill: {e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("kill exited with status {status}"))
        }
    }
}

pub fn open_folder_in_os(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("Folder does not exist: {}", path.display()));
    }

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("explorer");
        c.arg(path);
        c
    };

    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(path);
        c
    };

    #[cfg(target_os = "linux")]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(path);
        c
    };

    cmd.spawn()
        .map_err(|e| format!("Could not open folder: {e}"))?;
    Ok(())
}
