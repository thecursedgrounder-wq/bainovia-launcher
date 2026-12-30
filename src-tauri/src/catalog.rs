use crate::models::{GameCatalog, LauncherSettings};
use std::time::Duration;

const BUNDLED_CATALOG_JSON: &str = include_str!("../../catalog/games.json");

pub fn current_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

pub fn bundled_catalog() -> GameCatalog {
    serde_json::from_str(BUNDLED_CATALOG_JSON).expect("bundled catalog/games.json must be valid JSON")
}

/// Returns true if a remote URL uses an allowed scheme.
/// Always permits `https://`. Plain `http://` is allowed in debug builds,
/// and strictly restricted to loopback (`localhost` / `127.0.0.1`) in release builds.
pub fn is_allowed_remote_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.starts_with("https://") {
        return true;
    }
    if cfg!(debug_assertions) && trimmed.starts_with("http://") {
        return true;
    }
    trimmed.starts_with("http://localhost:")
        || trimmed.starts_with("http://localhost/")
        || trimmed == "http://localhost"
        || trimmed.starts_with("http://127.0.0.1:")
        || trimmed.starts_with("http://127.0.0.1/")
        || trimmed == "http://127.0.0.1"
}

/// Fetches the multi-game catalog manifest with graceful fallback:
/// 1. Explicit `manifest_url` in settings (e.g. GitHub raw or CDN)
/// 2. Companion API `<companion_api_url>/api/games`
/// 3. Bundled `catalog/games.json` compiled into the launcher binary
pub async fn fetch_catalog(settings: &LauncherSettings) -> (GameCatalog, String) {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("BainoviaCompanion/0.1.0")
        .build()
    {
        Ok(c) => c,
        Err(_) => return (bundled_catalog(), "bundled".to_string()),
    };

    if let Some(url) = settings.manifest_url.as_deref().map(str::trim) {
        if !url.is_empty() && is_allowed_remote_url(url) {
            if let Ok(resp) = client.get(url).send().await {
                if resp.status().is_success() {
                    if let Ok(catalog) = resp.json::<GameCatalog>().await {
                        return (catalog, format!("manifest:{url}"));
                    }
                }
            }
        }
    }

    let api_base = settings.companion_api_url.trim().trim_end_matches('/');
    if !api_base.is_empty() && is_allowed_remote_url(api_base) {
        let api_url = format!("{api_base}/api/games");
        if let Ok(resp) = client.get(&api_url).send().await {
            if resp.status().is_success() {
                if let Ok(catalog) = resp.json::<GameCatalog>().await {
                    return (catalog, format!("api:{api_url}"));
                }
            }
        }
    }

    (bundled_catalog(), "bundled".to_string())
}

pub fn slugify(input: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in input.chars().flat_map(|c| c.to_lowercase()) {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    out.trim_end_matches('-').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_catalog_parses_with_expected_games() {
        let cat = bundled_catalog();
        assert_eq!(cat.schema_version, 1);
        assert!(cat.games.iter().any(|g| g.slug == "bainovia"));
        assert!(cat.games.iter().any(|g| g.slug == "bainovia-moba" && g.genre == "MOBA"));
    }

    #[test]
    fn slugify_normalizes_titles() {
        assert_eq!(slugify("Bainovia MOBA!"), "bainovia-moba");
        assert_eq!(slugify("  Hello   World 2 "), "hello-world-2");
    }

    #[test]
    fn remote_url_scheme_rules() {
        assert!(is_allowed_remote_url("https://example.com/games.json"));
        assert!(is_allowed_remote_url("http://localhost:3000/api/games"));
        assert!(is_allowed_remote_url("http://127.0.0.1:3000"));
        assert!(!is_allowed_remote_url("ftp://example.com/file.zip"));
        assert!(!is_allowed_remote_url("file:///C:/evil.exe"));
    }
}
