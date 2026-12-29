use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherMeta {
    pub name: String,
    pub publisher: String,
    pub min_launcher_version: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlatformBuild {
    #[serde(default)]
    pub executable: String,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default = "default_archive_type")]
    pub archive_type: String,
    #[serde(default)]
    pub launch_args: Vec<String>,
}

fn default_archive_type() -> String {
    "zip".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameEntry {
    pub slug: String,
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub tagline: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub developer: String,
    #[serde(default = "default_accent")]
    pub accent_color: String,
    #[serde(default)]
    pub banner_gradient: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
    #[serde(default)]
    pub repository_url: Option<String>,
    #[serde(default = "default_version")]
    pub latest_version: String,
    #[serde(default)]
    pub release_date: Option<String>,
    #[serde(default)]
    pub release_notes: String,
    #[serde(default)]
    pub platforms: HashMap<String, PlatformBuild>,
    #[serde(default)]
    pub save_paths: HashMap<String, Vec<String>>,
}

fn default_status() -> String {
    "coming_soon".to_string()
}

fn default_accent() -> String {
    "#6f8cff".to_string()
}

fn default_version() -> String {
    "0.0.0".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameCatalog {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub launcher: LauncherMeta,
    #[serde(default)]
    pub games: Vec<GameEntry>,
}

fn default_schema_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledGame {
    pub slug: String,
    pub install_dir: String,
    pub executable_path: String,
    pub installed_version: String,
    #[serde(default)]
    pub managed_install: bool,
    #[serde(default)]
    pub custom_args: Vec<String>,
    #[serde(default)]
    pub total_playtime_secs: u64,
    #[serde(default)]
    pub last_played: Option<String>,
    pub installed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherSettings {
    pub companion_api_url: String,
    pub manifest_url: Option<String>,
    pub install_root: String,
    #[serde(default)]
    pub verify_checksums: bool,
    #[serde(default)]
    pub custom_games: Vec<GameEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStore {
    #[serde(default)]
    pub installed: HashMap<String, InstalledGame>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningGameInfo {
    pub slug: String,
    pub pid: u32,
    pub started_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherSnapshot {
    pub launcher_version: String,
    pub platform: String,
    pub catalog_source: String,
    pub settings: LauncherSettings,
    pub catalog: GameCatalog,
    pub installed: HashMap<String, InstalledGame>,
    pub running: HashMap<String, RunningGameInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
    pub slug: String,
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameExitedEvent {
    pub slug: String,
    pub exit_code: Option<i32>,
    pub session_secs: u64,
    pub total_playtime_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFileEntry {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub modified_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddCustomGameRequest {
    pub title: String,
    pub subtitle: Option<String>,
    pub executable_path: String,
    pub version: Option<String>,
    pub genre: Option<String>,
    pub description: Option<String>,
}
