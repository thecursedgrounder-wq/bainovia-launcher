import { useEffect, useMemo, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  addCustomGame,
  apiUrl,
  cancelInstall,
  formatBytes,
  formatPlaytime,
  installGame,
  isTauri,
  launchGame,
  linkLocalGame,
  openInstallFolder,
  readSaveFile,
  refreshCatalog,
  scanGameSaves,
  setGameLaunchArgs,
  splitArgs,
  stopGame,
  uninstallGame,
  unlinkGame,
} from '../launcherApi.js';

export default function Library({ snapshot, setSnapshot, progressBySlug, onRefreshSnapshot, user, apiOnline }) {
  const games = snapshot?.catalog?.games || [];
  const [selectedSlug, setSelectedSlug] = useState(games[0]?.slug || 'bainovia');
  const [genreFilter, setGenreFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modalMode, setModalMode] = useState(null); // 'link' | 'args' | 'add' | null
  const [linkPath, setLinkPath] = useState('');
  const [linkVersion, setLinkVersion] = useState('');
  const [argsInput, setArgsInput] = useState('');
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
    setModalMode(null);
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

  const handleUploadLocalSave = async (saveEntry) => {
    if (!game || !user) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const rawText = await readSaveFile(game.slug, saveEntry.path);
      const parsed = JSON.parse(rawText);
      const payload = {
        heroName: typeof parsed.heroName === 'string' && parsed.heroName.trim() ? parsed.heroName.trim() : user.username,
        heroLevel: Number(parsed.heroLevel) || 1,
        heroScore: Number(parsed.heroScore) || 0,
        heroClass: typeof parsed.heroClass === 'string' && parsed.heroClass.trim() ? parsed.heroClass.trim() : 'Werebear',
        saveData: rawText,
      };
      const res = await fetch(apiUrl('/api/saves'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Cloud upload failed');
      }
      setNotice(`Synced ${saveEntry.name} to Cloud Saves.`);
    } catch (err) {
      setError(typeof err === 'string' ? err : err?.message || 'Could not upload local save');
    } finally {
      setBusy(false);
    }
  };

  const handleLinkSubmit = async (e) => {
    e.preventDefault();
    if (!game) return;
    await runAction(
      () => linkLocalGame(game.slug, linkPath, linkVersion),
      `Linked local build for ${game.title}.`
    );
    setModalMode(null);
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
    setModalMode(null);
  };

  const handleAddGameSubmit = async (e) => {
    e.preventDefault();
    await runAction(
      async () => {
        const next = await addCustomGame(customForm);
        setModalMode(null);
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
      <div className="subpage-wrap">
        <div className="panel">
          <p className="muted">No games found in the catalog manifest.</p>
        </div>
      </div>
    );
  }

  const activeProgress =
    progress && (progress.phase === 'downloading' || progress.phase === 'verifying' || progress.phase === 'extracting');

  const heroBgStyle = game.coverUrl
    ? {
        backgroundImage: `linear-gradient(90deg, #090b10 0%, rgba(9,11,16,0.92) 34%, rgba(9,11,16,0.45) 68%, rgba(9,11,16,0.65) 100%), linear-gradient(180deg, rgba(9,11,16,0.55) 0%, rgba(9,11,16,0.0) 24%, rgba(9,11,16,0.92) 86%, #090b10 100%), url("${game.coverUrl}")`,
      }
    : {
        background: game.bannerGradient || 'linear-gradient(135deg, #1b2447, #090b10)',
      };

  return (
    <div className="riot-library" style={{ '--accent': game.accentColor || '#6f8cff' }}>
      <div className="hero-backdrop" style={heroBgStyle} />

      <header className="topbar">
        <div className="game-tabs">
          {filteredGames.map((g) => {
            const isInst = Boolean(snapshot?.installed?.[g.slug]);
            const isRun = Boolean(snapshot?.running?.[g.slug]);
            return (
              <button
                key={g.slug}
                type="button"
                className={`game-tab ${g.slug === game.slug ? 'active' : ''}`}
                onClick={() => setSelectedSlug(g.slug)}
                style={{ '--tab-accent': g.accentColor || '#6f8cff' }}
              >
                <span className="tab-dot" />
                <span className="tab-title">{g.title}</span>
                {isRun && <span className="tab-tag live">LIVE</span>}
                {!isRun && isInst && <span className="tab-tag inst">READY</span>}
              </button>
            );
          })}
          {filteredGames.length === 0 && (
            <span className="muted small">No matching games</span>
          )}
        </div>

        <div className="topbar-controls">
          {showSearch && (
            <input
              className="top-search"
              type="search"
              autoFocus
              placeholder="Filter games..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          )}
          <button
            type="button"
            className={`top-icon-btn ${showSearch ? 'active' : ''}`}
            title="Search library"
            aria-label="Search library"
            onClick={() => {
              setShowSearch((v) => !v);
              if (showSearch) setSearchQuery('');
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="15" height="15">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>
          <button
            type="button"
            className="top-icon-btn"
            title="Refresh catalog"
            disabled={busy}
            onClick={() => runAction(() => refreshCatalog(), 'Catalog refreshed.')}
          >
            ↻
          </button>
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => setModalMode('add')}
          >
            + Add Game
          </button>
          {user ? (
            <NavLink to="/dashboard" className="player-chip">
              <span className="player-dot" />
              {user.username}
            </NavLink>
          ) : (
            <NavLink to="/login" className="player-chip guest">
              Sign In
            </NavLink>
          )}
        </div>
      </header>

      <div className="genre-strip">
        {filterOptions.map((opt) => (
          <button
            key={opt}
            type="button"
            className={`genre-pill ${genreFilter === opt ? 'active' : ''}`}
            onClick={() => setGenreFilter(opt)}
          >
            {opt}
          </button>
        ))}
        <span className="catalog-source-tag">
          <span className={`api-dot ${apiOnline === true ? 'online' : apiOnline === false ? 'offline' : ''}`} />
          {apiOnline === true ? 'Companion API Online' : apiOnline === false ? 'Offline Mode' : 'Checking API…'} ·{' '}
          {isTauri() ? `Desktop (${platform})` : 'Web Preview'} · {snapshot?.catalogSource}
        </span>
      </div>

      <section className="hero-stage">
        <div className="hero-lockup">
          <div className="hero-meta-row">
            <span className={`riot-badge status-${running ? 'running' : game.status}`}>
              {running ? 'RUNNING' : game.status.replace('_', ' ').toUpperCase()}
            </span>
            <span className="riot-version">v{installed?.installedVersion || game.latestVersion}</span>
            {game.genre && <span className="riot-genre">{game.genre}</span>}
          </div>

          <h1 className="riot-title">{game.title}</h1>
          {game.subtitle && <p className="riot-subtitle">{game.subtitle}</p>}
          {game.tagline && <p className="riot-tagline">{game.tagline}</p>}

          <div className="riot-cta-row">
            {running ? (
              <>
                <button
                  className="riot-cta danger"
                  disabled={busy}
                  onClick={() => runAction(() => stopGame(game.slug), `Stopped ${game.title}.`)}
                >
                  STOP GAME
                </button>
                <span className="meta-pill">PID {running.pid}</span>
              </>
            ) : installed ? (
              <>
                <button
                  className="riot-cta play"
                  disabled={busy}
                  onClick={() => runAction(() => launchGame(game.slug), `Launched ${game.title}.`)}
                >
                  ▶ PLAY
                </button>
                {hasUpdate && (
                  <button
                    className="riot-cta secondary"
                    disabled={busy}
                    onClick={() => runAction(() => installGame(game.slug), `Updated ${game.title}.`)}
                  >
                    UPDATE v{game.latestVersion}
                  </button>
                )}
                <button
                  className="util-btn"
                  disabled={busy}
                  title="Open install folder"
                  onClick={() => runAction(() => openInstallFolder(game.slug))}
                >
                  Folder
                </button>
                <button
                  className="util-btn"
                  title="Launch arguments"
                  onClick={() => setModalMode('args')}
                >
                  Args
                </button>
                <button
                  className="util-btn danger-outline"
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
              <button className="riot-cta danger" onClick={() => cancelInstall(game.slug)}>
                CANCEL INSTALL
              </button>
            ) : (
              <>
                {hasDownload && (
                  <button
                    className="riot-cta play"
                    disabled={busy || !isTauri()}
                    onClick={() => runAction(() => installGame(game.slug), `Installed ${game.title}.`)}
                  >
                    INSTALL {platformBuild.sizeBytes ? `(${formatBytes(platformBuild.sizeBytes)})` : ''}
                  </button>
                )}
                <button
                  className={hasDownload ? 'util-btn' : 'riot-cta primary'}
                  disabled={!isTauri()}
                  onClick={() => setModalMode('link')}
                  title={isTauri() ? 'Point to a local game executable' : 'Available in the desktop app'}
                >
                  {hasDownload ? 'Link Local Build' : 'LINK LOCAL BUILD'}
                </button>
                {game.repositoryUrl && (
                  <a className="util-btn link-anchor" href={game.repositoryUrl} target="_blank" rel="noreferrer">
                    GitHub ↗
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

          {error && <div className="alert-error hero-alert">{error}</div>}
          {notice && <div className="alert-notice hero-alert">{notice}</div>}
        </div>
      </section>

      <section className="bottom-cards">
        <article className="riot-card">
          <div className="card-kicker">OVERVIEW</div>
          <h3>About {game.title}</h3>
          <p className="muted small">{game.description || 'No description provided yet.'}</p>
          {game.tags?.length > 0 && (
            <div className="tag-row">
              {game.tags.map((t) => (
                <span key={t} className="tag-chip">{t}</span>
              ))}
            </div>
          )}
        </article>

        <article className="riot-card">
          <div className="card-kicker">PATCH NOTES</div>
          <h3>Latest Build Info</h3>
          <p className="muted small">{game.releaseNotes || 'No release notes yet.'}</p>
        </article>

        <article className="riot-card">
          <div className="card-kicker">LOCAL STATUS</div>
          <div className="saves-header">
            <h3>Installation &amp; Saves</h3>
            <div className="form-row" style={{ marginTop: 0 }}>
              <NavLink to="/dashboard" className="btn-secondary btn-sm link-anchor">
                Cloud
              </NavLink>
              <button className="btn-secondary btn-sm" onClick={handleScanSaves} disabled={!isTauri()}>
                Scan Saves
              </button>
            </div>
          </div>
          <dl className="kv-compact">
            <dt>State</dt>
            <dd>{installed ? (installed.managedInstall ? 'Managed Install' : 'Linked Build') : 'Not Installed'}</dd>
            <dt>Playtime</dt>
            <dd>{installed ? formatPlaytime(installed.totalPlaytimeSecs) : '—'}</dd>
            <dt>Binary</dt>
            <dd className="mono">{installed?.executablePath || platformBuild?.executable || 'TBA'}</dd>
          </dl>
          {saves.length > 0 && (
            <ul className="save-list compact">
              {saves.map((s) => (
                <li key={s.path} className="save-item-row">
                  <span>
                    <strong>{s.name}</strong> <span className="muted">({formatBytes(s.sizeBytes)})</span>
                  </span>
                  {user && apiOnline && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => handleUploadLocalSave(s)}
                    >
                      Sync
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>

      {modalMode && (
        <div className="modal-backdrop" onClick={() => setModalMode(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            {modalMode === 'link' && (
              <form onSubmit={handleLinkSubmit}>
                <h3>Link Local Build &mdash; {game.title}</h3>
                <p className="muted small">Point this slot to a compiled {platform} executable.</p>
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
                  <button className="btn-secondary" type="button" onClick={() => setModalMode(null)}>Cancel</button>
                </div>
              </form>
            )}

            {modalMode === 'args' && (
              <form onSubmit={handleArgsSubmit}>
                <h3>Launch Arguments &mdash; {game.title}</h3>
                <label>
                  CLI Flags
                  <input
                    value={argsInput}
                    onChange={(e) => setArgsInput(e.target.value)}
                    placeholder="-screen-fullscreen 0 -logFile player.log"
                  />
                </label>
                <div className="form-row">
                  <button className="btn-primary" type="submit" disabled={busy}>Save Args</button>
                  <button className="btn-secondary" type="button" onClick={() => setModalMode(null)}>Cancel</button>
                </div>
              </form>
            )}

            {modalMode === 'add' && (
              <form onSubmit={handleAddGameSubmit}>
                <h3>Add Local / Future Game</h3>
                <p className="muted small">Register any local executable directly in your launcher.</p>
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
                    <input value={customForm.genre} onChange={(e) => setCustomForm({ ...customForm, genre: e.target.value })} placeholder="MOBA / Action RPG" />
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
                  <button className="btn-secondary" type="button" onClick={() => setModalMode(null)}>Cancel</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
