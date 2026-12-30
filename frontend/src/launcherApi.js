import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export const isTauri = () =>
  typeof window !== 'undefined' &&
  (Boolean(window.__TAURI_INTERNALS__) || Boolean(window.__TAURI__));

const WEB_FALLBACK_CATALOG = {
  schemaVersion: 1,
  launcher: {
    name: 'Bainovia Companion',
    publisher: 'Bainovia Studio',
    minLauncherVersion: '0.1.0',
    updatedAt: '2026-12-28T00:00:00Z',
  },
  games: [
    {
      slug: 'bainovia',
      title: 'Bainovia',
      subtitle: 'Werebear Action-RPG',
      tagline: 'Unleash the rune-forged beast across shattered northern wilds.',
      description:
        'A third-person werebear action-RPG built in Unity featuring visceral shape-shifting combat, rune magic, faction allegiances, and relentless mythical foes.',
      status: 'alpha',
      genre: 'Action RPG',
      tags: ['Action-RPG', 'Werebear', 'Unity', 'Dark Fantasy'],
      developer: 'Bainovia Studio',
      accentColor: '#6f8cff',
      bannerGradient: 'linear-gradient(135deg, #1b2447 0%, #2a1d44 55%, #111625 100%)',
      coverUrl: '/assets/bainovia-hero.jpg',
      repositoryUrl: 'https://github.com/thecursedgrounder-wq/bainovia',
      latestVersion: '0.1.0-alpha',
      releaseDate: null,
      releaseNotes:
        'Browser preview mode. Open the desktop Rust launcher (cargo tauri dev / built binary) to install, link local builds, launch games, and track playtime.',
      platforms: {
        windows: { executable: 'Bainovia.exe', downloadUrl: null, sha256: null, sizeBytes: null, archiveType: 'zip', launchArgs: [] },
        linux: { executable: 'Bainovia.x86_64', downloadUrl: null, sha256: null, sizeBytes: null, archiveType: 'zip', launchArgs: [] },
      },
      savePaths: {},
    },
    {
      slug: 'bainovia-moba',
      title: 'Bainovia MOBA',
      subtitle: 'Competitive MOBA · Title TBA',
      tagline: 'Fast, tactical team battles coming to the Bainovia Launcher.',
      description:
        'Reserved catalog slot for the upcoming MOBA title. When the first playable build is ready, attach a downloadUrl and SHA-256 checksum or link a local build directly in the launcher.',
      status: 'coming_soon',
      genre: 'MOBA',
      tags: ['MOBA', 'Multiplayer', 'Competitive', 'Coming Soon'],
      developer: 'Bainovia Studio',
      accentColor: '#38c994',
      bannerGradient: 'linear-gradient(135deg, #102b2a 0%, #16243e 55%, #0f1320 100%)',
      coverUrl: '/assets/bainovia-moba-hero.jpg',
      repositoryUrl: null,
      latestVersion: '0.0.0',
      releaseDate: null,
      releaseNotes:
        'In planning. Add release URL, SHA-256 hash, and executable path in catalog/games.json when playtests begin.',
      platforms: {},
      savePaths: {},
    },
    {
      slug: 'upcoming-titles',
      title: 'More Games Coming',
      subtitle: 'Future Studio Releases',
      tagline: 'This launcher is built to grow with every future Bainovia Studio title.',
      description:
        'Add new games of any genre by appending entries to catalog/games.json — or click "+ Add Local Game" to register any local prototype executable immediately.',
      status: 'coming_soon',
      genre: 'Upcoming',
      tags: ['Roadmap', 'Manifest Driven'],
      developer: 'Bainovia Studio',
      accentColor: '#9d7cf7',
      bannerGradient: 'linear-gradient(135deg, #251b3d 0%, #192238 60%, #10131e 100%)',
      coverUrl: null,
      repositoryUrl: null,
      latestVersion: '0.0.0',
      releaseDate: null,
      releaseNotes: 'Drop in future titles here with zero Rust or React code changes.',
      platforms: {},
      savePaths: {},
    },
  ],
};

let apiBaseOverride = '';

export function setCompanionApiBase(url) {
  apiBaseOverride = url ? url.replace(/\/+$/, '') : '';
}

export function apiUrl(path) {
  // In dev browser (Vite proxy) or same-origin Nginx, keep relative /api paths.
  if (!isTauri()) return path;
  const base = apiBaseOverride || 'http://localhost:3000';
  return `${base}${path}`;
}

export async function getLauncherSnapshot() {
  if (isTauri()) {
    return invoke('get_launcher_snapshot');
  }
  let catalog = WEB_FALLBACK_CATALOG;
  let catalogSource = 'web-fallback';
  try {
    const res = await fetch(apiUrl('/api/games'), { credentials: 'include' });
    if (res.ok) {
      catalog = await res.json();
      catalogSource = 'api:/api/games';
    }
  } catch {
    // Offline preview fallback
  }
  return {
    launcherVersion: '0.1.0',
    platform: navigator.userAgent.toLowerCase().includes('win')
      ? 'windows'
      : navigator.userAgent.toLowerCase().includes('mac')
        ? 'macos'
        : 'linux',
    catalogSource,
    settings: {
      companionApiUrl: 'http://localhost:3000',
      manifestUrl: null,
      installRoot: 'Run desktop launcher to configure',
      verifyChecksums: true,
      customGames: [],
    },
    catalog,
    installed: {},
    running: {},
  };
}

export async function refreshCatalog() {
  if (isTauri()) return invoke('refresh_catalog');
  return getLauncherSnapshot();
}

export async function saveSettings(settings) {
  if (isTauri()) return invoke('save_settings', { settings });
  throw new Error('Settings persistence requires the desktop Rust launcher.');
}

export async function linkLocalGame(slug, executablePath, version) {
  if (isTauri()) return invoke('link_local_game', { slug, executablePath, version: version || null });
  throw new Error('Linking local game builds requires the desktop Rust launcher.');
}

export async function unlinkGame(slug) {
  if (isTauri()) return invoke('unlink_game', { slug });
  throw new Error('Desktop launcher required.');
}

export async function setGameLaunchArgs(slug, args) {
  if (isTauri()) return invoke('set_game_launch_args', { slug, args });
  throw new Error('Desktop launcher required.');
}

export async function installGame(slug) {
  if (isTauri()) return invoke('install_game', { slug });
  throw new Error('Installing games requires the desktop Rust launcher.');
}

export async function cancelInstall(slug) {
  if (isTauri()) return invoke('cancel_install', { slug });
}

export async function uninstallGame(slug) {
  if (isTauri()) return invoke('uninstall_game', { slug });
  throw new Error('Uninstalling games requires the desktop Rust launcher.');
}

export async function launchGame(slug) {
  if (isTauri()) return invoke('launch_game', { slug });
  throw new Error('Launching games requires the desktop Rust launcher.');
}

export async function stopGame(slug) {
  if (isTauri()) return invoke('stop_game', { slug });
  throw new Error('Stopping games requires the desktop Rust launcher.');
}

export async function openInstallFolder(slug) {
  if (isTauri()) return invoke('open_install_folder', { slug });
  throw new Error('Opening folders requires the desktop Rust launcher.');
}

export async function addCustomGame(req) {
  if (isTauri()) return invoke('add_custom_game', { req });
  throw new Error('Adding custom games requires the desktop Rust launcher.');
}

export async function scanGameSaves(slug) {
  if (isTauri()) return invoke('scan_game_saves', { slug });
  return [];
}

export async function readSaveFile(slug, filePath) {
  if (isTauri()) return invoke('read_save_file', { slug, filePath });
  throw new Error('Reading local save files requires the desktop Rust launcher.');
}

export async function onDownloadProgress(handler) {
  if (!isTauri()) return () => {};
  return listen('launcher://download-progress', (event) => handler(event.payload));
}

export async function onGameExited(handler) {
  if (!isTauri()) return () => {};
  return listen('launcher://game-exited', (event) => handler(event.payload));
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatPlaytime(secs) {
  if (!secs || secs < 60) return secs ? `${secs}s` : 'Never played';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = (secs / 3600).toFixed(1);
  return `${hrs}h`;
}

export function splitArgs(raw) {
  const out = [];
  const regex = /"([^"]+)"|'([^']+)'|(\S+)/g;
  let m;
  while ((m = regex.exec(raw || '')) !== null) {
    out.push(m[1] || m[2] || m[3]);
  }
  return out;
}
