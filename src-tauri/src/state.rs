use crate::models::{GameCatalog, InstalledGame, LauncherSettings, LibraryStore, RunningGameInfo};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tokio::sync::Mutex;

pub struct RunningHandle {
    pub info: RunningGameInfo,
    pub pid: u32,
}

pub struct LauncherInner {
    pub data_dir: PathBuf,
    pub settings: LauncherSettings,
    pub library: LibraryStore,
    pub catalog: GameCatalog,
    pub catalog_source: String,
    pub running: HashMap<String, RunningHandle>,
    pub install_cancellations: HashMap<String, Arc<AtomicBool>>,
}

#[derive(Clone)]
pub struct LauncherState {
    pub shared: Arc<Mutex<LauncherInner>>,
}

impl LauncherState {
    pub fn init(initial_catalog: GameCatalog) -> Self {
        let data_dir = default_data_dir();
        let _ = fs::create_dir_all(&data_dir);

        let settings = load_json::<LauncherSettings>(&settings_path(&data_dir))
            .unwrap_or_else(default_settings);
        let _ = fs::create_dir_all(&settings.install_root);

        let library = load_json::<LibraryStore>(&library_path(&data_dir)).unwrap_or_default();

        Self {
            shared: Arc::new(Mutex::new(LauncherInner {
                data_dir,
                settings,
                library,
                catalog: initial_catalog,
                catalog_source: "bundled".to_string(),
                running: HashMap::new(),
                install_cancellations: HashMap::new(),
            })),
        }
    }
}

pub fn default_data_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("BainoviaLauncher")
}

pub fn default_install_root() -> String {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("BainoviaLauncher")
        .join("Games")
        .to_string_lossy()
        .to_string()
}

pub fn default_settings() -> LauncherSettings {
    LauncherSettings {
        companion_api_url: "http://localhost:3000".to_string(),
        manifest_url: None,
        install_root: default_install_root(),
        verify_checksums: true,
        custom_games: Vec::new(),
    }
}

pub fn settings_path(data_dir: &Path) -> PathBuf {
    data_dir.join("settings.json")
}

pub fn library_path(data_dir: &Path) -> PathBuf {
    data_dir.join("library.json")
}

fn load_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn persist_settings(data_dir: &Path, settings: &LauncherSettings) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| format!("Failed to create launcher dir: {e}"))?;
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(settings_path(data_dir), json)
        .map_err(|e| format!("Failed to write settings.json: {e}"))
}

pub fn persist_library(data_dir: &Path, library: &LibraryStore) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| format!("Failed to create launcher dir: {e}"))?;
    let json = serde_json::to_string_pretty(library)
        .map_err(|e| format!("Failed to serialize library: {e}"))?;
    fs::write(library_path(data_dir), json)
        .map_err(|e| format!("Failed to write library.json: {e}"))
}

pub fn merge_custom_games(mut catalog: GameCatalog, custom_games: &[crate::models::GameEntry]) -> GameCatalog {
    for custom in custom_games {
        if !catalog.games.iter().any(|g| g.slug == custom.slug) {
            catalog.games.push(custom.clone());
        }
    }
    catalog
}

pub fn upsert_installed(library: &mut LibraryStore, entry: InstalledGame) {
    library.installed.insert(entry.slug.clone(), entry);
}
