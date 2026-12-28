import { useEffect, useMemo, useState } from 'react';
import {
  addCustomGame,
  cancelInstall,
  formatBytes,
  formatPlaytime,
  installGame,
  isTauri,
  launchGame,
  linkLocalGame,
  openInstallFolder,
  refreshCatalog,
  scanGameSaves,
  setGameLaunchArgs,
  splitArgs,
  stopGame,
  uninstallGame,
  unlinkGame,
} from '../launcherApi.js';

export default function Library({ snapshot, setSnapshot, progressBySlug, onRefreshSnapshot }) {
  const games = snapshot?.catalog?.games || [];
  const [selectedSlug, setSelectedSlug] = useState(games[0]?.slug || 'bainovia');
  const [genreFilter, setGenreFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [linkPath, setLinkPath] = useState('');
  const [linkVersion, setLinkVersion] = useState('');
  const [showArgsForm, setShowArgsForm] = useState(false);
  const [argsInput, setArgsInput] = useState('');
  const [showAddGame, setShowAddGame] = useState(false);
  const [customForm, setCustomForm] = useState({ title: '', subtitle: '', executablePath: '', version: 'local', genre: '' });
  const [saves, setSaves] = useState([]);

  const filterOptions = useMemo(() => {
    const genres = Array.from(new Set(games.map((g) => g.genre).filter(Boolean)));
    return ['All', 'Installed', ...genres];
  }, [games]);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return games.filter((g) => {
      if (genreFilter === 'Installed' && !snapshot?.installed?.[g.slug]) return false;
      if (genreFilter !== 'All' && genreFilter !== 'Installed' && g.genre !== genreFilter) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        (g.subtitle || '').toLowerCase().includes(q) ||
        (g.genre || '').toLowerCase().includes(q) ||
        (g.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [games, genreFilter, searchQuery, snapshot?.installed]);

  useEffect(() => {
    if (games.length > 0 && !games.some((g) => g.slug === selectedSlug)) {
      setSelectedSlug(games[0].slug);
    }
  }, [games, selectedSlug]);

  const game = useMemo(
    () => games.find((g) => g.slug === selectedSlug) || games[0] || null,
    [games, selectedSlug]
  );

  const installed = game ? snapshot?.installed?.[game.slug] : null;
  const running = game ? snapshot?.running?.[game.slug] : null;
  const progress = game ? progressBySlug?.[game.slug] : null;
  const platform = snapshot?.platform || 'windows';
  const platformBuild = game?.platforms?.[platform] || null;
  const hasDownload = Boolean(platformBuild?.downloadUrl);
  const hasUpdate = Boolean(
    installed &&
      hasDownload &&
      installed.installedVersion &&
      game.latestVersion &&
      installed.installedVersion !== game.latestVersion
  );

  useEffect(() => {
    setError('');
    setNotice('');
    setShowLinkForm(false);
    setShowArgsForm(false);
    setArgsInput(installed?.customArgs?.join(' ') || '');
    setSaves([]);
  }, [selectedSlug]);

  const runAction = async (fn, okMsg) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await fn();
      if (result && result.catalog) {
        setSnapshot(result);
      } else {
        await onRefreshSnapshot();
      }
      if (okMsg) setNotice(okMsg);
    } catch (err) {
      setError(typeof err === 'string' ? err : err?.message || 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const handleScanSaves = async () => {
    if (!game) return;
    setError('');
    try {
      const found = await scanGameSaves(game.slug);
      setSaves(found || []);
      if (!found || found.length === 0) {
        setNotice('No local save files found in configured savePaths.');
      }
    } catch (err) {
      setError(typeof err === 'string' ? err : err?.message || 'Save scan failed');
    }
  };

  const handleLinkSubmit = async (e) => {
    e.preventDefault();
    if (!game) return;
    await runAction(
      () => linkLocalGame(game.slug, linkPath, linkVersion),
      `Linked local build for ${game.title}.`
    );
    setShowLinkForm(false);
    setLinkPath('');
    setLinkVersion('');
  };

  const handleArgsSubmit = async (e) => {
    e.preventDefault();
    if (!game) return;
    await runAction(
      () => setGameLaunchArgs(game.slug, splitArgs(argsInput)),
      'Launch arguments saved.'
    );
    setShowArgsForm(false);
  };

  const handleAddGameSubmit = async (e) => {
    e.preventDefault();
    await runAction(
      async () => {
        const next = await addCustomGame(customForm);
        setShowAddGame(false);
        setCustomForm({ title: '', subtitle: '', executablePath: '', version: 'local', genre: '' });
        const created = next.catalog.games[next.catalog.games.length - 1];
        if (created) setSelectedSlug(created.slug);
        return next;
      },
      'Added custom game to your library.'
    );
  };

  if (!game) {
    return (
      <div className="panel">
        <p className="muted">No games found in the catalog manifest.</p>
      </div>
    );
  }

  const activeProgress =
    progress && (progress.phase === 'downloading' || progress.phase === 'verifying' || progress.phase === 'extracting');

  return (
    <div className="library-layout">
      <aside className="game-shelf">
        <div className="shelf-header">
          <span className="section-label">Library ({filteredGames.length}/{games.length})</span>
          <button
            className="btn-icon"
            title="Refresh game catalog"
            onClick={() => runAction(() => refreshCatalog(), 'Catalog refreshed.')}
            disabled={busy}
          >
            ↻
          </button>
        </div>

        <input
          className="shelf-search"
          type="search"
          placeholder="Search games or genres..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />

        <div className="filter-pills">
          {filterOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              className={`filter-pill ${genreFilter === opt ? 'active' : ''}`}
              onClick={() => setGenreFilter(opt)}
            >
              {opt}
            </button>
          ))}
        </div>

        <div className="shelf-list">
          {filteredGames.map((g) => {
            const isInst = Boolean(snapshot?.installed?.[g.slug]);
            const isRun = Boolean(snapshot?.running?.[g.slug]);
            return (
              <button
                key={g.slug}
                className={`shelf-item ${g.slug === game.slug ? 'active' : ''}`}
                onClick={() => setSelectedSlug(g.slug)}
                style={{ '--accent': g.accentColor || '#6f8cff' }}
              >
                <div className="shelf-avatar" style={{ background: g.coverUrl ? '#0f1320' : undefined }}>
                  {g.coverUrl ? (
                    <img src={g.coverUrl} alt="" loading="lazy" />
                  ) : (
                    g.title.slice(0, 1).toUpperCase()
                  )}
                </div>
                <div className="shelf-meta">
                  <div className="shelf-title">{g.title}</div>
                  <div className="shelf-sub">
                    {isRun ? (
                      <span className="dot-running">Running</span>
                    ) : isInst ? (
                      'Installed'
                    ) : g.status === 'coming_soon' ? (
                      'Coming soon'
                    ) : (
                      g.subtitle || g.genre
                    )}
                  </div>
                </div>
              </button>
            );
          })}
          {filteredGames.length === 0 && (
            <p className="muted small">No games match this filter.</p>
          )}
        </div>

        <button className="btn-secondary shelf-add" onClick={() => setShowAddGame((v) => !v)}>
          + Add Local Game
        </button>
      </aside>

      <section className="game-detail">
        {!isTauri() && (
          <div className="banner-info">
            Browser preview mode &mdash; catalog synced from <code>{snapshot?.catalogSource}</code>. Run the Rust Tauri desktop app for installs, process launching, and playtime tracking.
          </div>
        )}

        <div
          className="hero-banner"
          style={{
            background: game.coverUrl
              ? `linear-gradient(rgba(8, 12, 24, 0.62), rgba(8, 12, 24, 0.78)), url(${game.coverUrl}) center / cover no-repeat, ${game.bannerGradient || 'linear-gradient(135deg, #1b2447, #111625)'}`
              : game.bannerGradient || 'linear-gradient(135deg, #1b2447, #111625)',
            '--accent': game.accentColor || '#6f8cff',
          }}
        >
          <div className="hero-badges">
            <span className={`badge status-${running ? 'running' : game.status}`}>
              {running ? 'RUNNING' : game.status.replace('_', ' ').toUpperCase()}
            </span>
            <span className="badge badge-ghost">v{installed?.installedVersion || game.latestVersion}</span>
            {game.genre && <span className="badge badge-ghost">{game.genre}</span>}
          </div>

          <h1 className="hero-title">{game.title}</h1>
          {game.subtitle && <p className="hero-subtitle">{game.subtitle}</p>}
          {game.tagline && <p className="hero-tagline">{game.tagline}</p>}

          <div className="action-bar">
            {running ? (
              <>
                <button
                  className="btn-danger btn-lg"
                  disabled={busy}
                  onClick={() => runAction(() => stopGame(game.slug), `Stopped ${game.title}.`)}
                >
                  Stop
                </button>
                <span className="meta-pill">PID {running.pid}</span>
              </>
            ) : installed ? (
              <>
                <button
                  className="btn-primary btn-lg"
                  disabled={busy}
                  onClick={() => runAction(() => launchGame(game.slug), `Launched ${game.title}.`)}
                >
                  ▶ Play
                </button>
                {hasUpdate && (
                  <button
                    className="btn-secondary btn-lg"
                    disabled={busy}
                    onClick={() => runAction(() => installGame(game.slug), `Updated ${game.title}.`)}
                  >
                    Update to v{game.latestVersion}
                  </button>
                )}
                <button
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => runAction(() => openInstallFolder(game.slug))}
                >
                  Open Folder
                </button>
                <button className="btn-secondary" onClick={() => setShowArgsForm((v) => !v)}>
                  Launch Args
                </button>
                <button
                  className="btn-ghost-danger"
                  disabled={busy}
                  onClick={() =>
                    runAction(
                      () => (installed.managedInstall ? uninstallGame(game.slug) : unlinkGame(game.slug)),
                      installed.managedInstall ? 'Uninstalled game files.' : 'Removed local link.'
                    )
                  }
                >
                  {installed.managedInstall ? 'Uninstall' : 'Unlink'}
                </button>
              </>
            ) : activeProgress ? (
              <button
                className="btn-danger btn-lg"
                onClick={() => cancelInstall(game.slug)}
              >
                Cancel Install
              </button>
            ) : (
              <>
                {hasDownload && (
                  <button
                    className="btn-primary btn-lg"
                    disabled={busy || !isTauri()}
                    onClick={() => runAction(() => installGame(game.slug), `Installed ${game.title}.`)}
                  >
                    Install ({platformBuild.sizeBytes ? formatBytes(platformBuild.sizeBytes) : platform})
                  </button>
                )}
                <button
                  className={hasDownload ? 'btn-secondary btn-lg' : 'btn-primary btn-lg'}
                  disabled={!isTauri()}
                  onClick={() => setShowLinkForm((v) => !v)}
                >
                  Link Local Build
                </button>
                {game.repositoryUrl && (
                  <a className="btn-secondary link-btn-anchor" href={game.repositoryUrl} target="_blank" rel="noreferrer">
                    GitHub Repo ↗
                  </a>
                )}
              </>
            )}
          </div>

          {activeProgress && (
            <div className="progress-wrap">
              <div className="progress-meta">
                <span>{progress.message}</span>
                <span>
                  {formatBytes(progress.downloadedBytes)}
                  {progress.totalBytes ? ` / ${formatBytes(progress.totalBytes)}` : ''}
                  {progress.percent != null ? ` (${progress.percent.toFixed(0)}%)` : ''}
                </span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.min(100, progress.percent ?? 15)}%` }} />
              </div>
            </div>
          )}
        </div>

        {error && <div className="alert-error">{error}</div>}
        {notice && <div className="alert-notice">{notice}</div>}

        {showLinkForm && (
          <form className="panel inline-form" onSubmit={handleLinkSubmit}>
            <h3>Link existing local executable</h3>
            <p className="muted">Point this launcher slot to a compiled {platform} build (for example a Unity build output).</p>
            <label>
              Executable path
              <input
                value={linkPath}
                onChange={(e) => setLinkPath(e.target.value)}
                placeholder={platform === 'windows' ? 'C:\\Games\\Bainovia\\Bainovia.exe' : '/home/user/Games/Bainovia/Bainovia.x86_64'}
                required
              />
            </label>
            <label>
              Version label (optional)
              <input value={linkVersion} onChange={(e) => setLinkVersion(e.target.value)} placeholder={game.latestVersion} />
            </label>
            <div className="form-row">
              <button className="btn-primary" type="submit" disabled={busy}>Save Link</button>
              <button className="btn-secondary" type="button" onClick={() => setShowLinkForm(false)}>Cancel</button>
            </div>
          </form>
        )}

        {showArgsForm && (
          <form className="panel inline-form" onSubmit={handleArgsSubmit}>
            <h3>Custom launch arguments</h3>
            <label>
              Arguments
              <input
                value={argsInput}
                onChange={(e) => setArgsInput(e.target.value)}
                placeholder="-screen-fullscreen 0 -logFile player.log"
              />
            </label>
            <div className="form-row">
              <button className="btn-primary" type="submit" disabled={busy}>Save Args</button>
              <button className="btn-secondary" type="button" onClick={() => setShowArgsForm(false)}>Cancel</button>
            </div>
          </form>
        )}

        {showAddGame && (
          <form className="panel inline-form" onSubmit={handleAddGameSubmit}>
            <h3>Add a local / future game</h3>
            <p className="muted">Register any local executable directly in your launcher without editing the manifest.</p>
            <div className="form-grid">
              <label>
                Title
                <input value={customForm.title} onChange={(e) => setCustomForm({ ...customForm, title: e.target.value })} required />
              </label>
              <label>
                Subtitle
                <input value={customForm.subtitle} onChange={(e) => setCustomForm({ ...customForm, subtitle: e.target.value })} placeholder="Prototype Build" />
              </label>
              <label>
                Genre
                <input value={customForm.genre} onChange={(e) => setCustomForm({ ...customForm, genre: e.target.value })} placeholder="Action RPG" />
              </label>
              <label>
                Version
                <input value={customForm.version} onChange={(e) => setCustomForm({ ...customForm, version: e.target.value })} />
              </label>
            </div>
            <label>
              Executable path
              <input
                value={customForm.executablePath}
                onChange={(e) => setCustomForm({ ...customForm, executablePath: e.target.value })}
                placeholder="C:\Games\NewGame\NewGame.exe"
                required
              />
            </label>
            <div className="form-row">
              <button className="btn-primary" type="submit" disabled={busy || !isTauri()}>Add Game</button>
              <button className="btn-secondary" type="button" onClick={() => setShowAddGame(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="detail-grid">
          <div className="panel">
            <h2>About</h2>
            <p className="muted">{game.description || 'No description provided yet.'}</p>
            {game.tags?.length > 0 && (
              <div className="tag-row">
                {game.tags.map((t) => (
                  <span key={t} className="tag-chip">{t}</span>
                ))}
              </div>
            )}
            <hr />
            <h2>Release Notes</h2>
            <p className="muted">{game.releaseNotes || 'No release notes yet.'}</p>
          </div>

          <div className="panel">
            <h2>Build &amp; Activity</h2>
            <dl className="kv-list">
              <dt>Platform</dt>
              <dd>{platform}</dd>
              <dt>Catalog version</dt>
              <dd>{game.latestVersion}</dd>
              <dt>Installed</dt>
              <dd>{installed ? (installed.managedInstall ? 'Managed install' : 'Linked local build') : 'Not installed'}</dd>
              <dt>Playtime</dt>
              <dd>{installed ? formatPlaytime(installed.totalPlaytimeSecs) : '—'}</dd>
              <dt>Executable</dt>
              <dd className="mono">{installed?.executablePath || platformBuild?.executable || 'TBA'}</dd>
            </dl>
            <hr />
            <div className="saves-header">
              <h2>Local Saves</h2>
              <button className="btn-secondary btn-sm" onClick={handleScanSaves} disabled={!isTauri()}>
                Scan
              </button>
            </div>
            {saves.length > 0 ? (
              <ul className="save-list">
                {saves.map((s) => (
                  <li key={s.path}>
                    <strong>{s.name}</strong> <span className="muted">({formatBytes(s.sizeBytes)})</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">
                {isTauri() ? 'Click Scan to check configured save folders for this game.' : 'Available in the desktop launcher.'}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
