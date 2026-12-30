import { Routes, Route, Navigate, NavLink, useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useState } from 'react';
import {
  apiUrl,
  getLauncherSnapshot,
  isTauri,
  onDownloadProgress,
  onGameExited,
  refreshCatalog,
  setCompanionApiBase,
} from './launcherApi.js';
import Library from './pages/Library.jsx';
import Settings from './pages/Settings.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Leaderboard from './pages/Leaderboard.jsx';

export default function App() {
  const [snapshot, setSnapshot] = useState(null);
  const [user, setUser] = useState(null);
  const [apiOnline, setApiOnline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [progressBySlug, setProgressBySlug] = useState({});
  const navigate = useNavigate();

  const loadSnapshot = useCallback(async () => {
    const snap = await getLauncherSnapshot();
    if (snap?.settings?.companionApiUrl) {
      setCompanionApiBase(snap.settings.companionApiUrl);
    }
    setSnapshot(snap);
    return snap;
  }, []);

  useEffect(() => {
    let unlistenProgress = () => {};
    let unlistenExited = () => {};

    (async () => {
      try {
        await loadSnapshot();
        if (isTauri()) {
          refreshCatalog()
            .then((fresh) => setSnapshot(fresh))
            .catch(() => {});
        }
      } finally {
        setLoading(false);
      }

      fetch(apiUrl('/api/health'))
        .then((res) => setApiOnline(res.ok))
        .catch(() => setApiOnline(false));

      fetch(apiUrl('/api/auth/me'), { credentials: 'include' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => setUser(data))
        .catch(() => setUser(null));

      unlistenProgress = await onDownloadProgress((payload) => {
        setProgressBySlug((prev) => ({ ...prev, [payload.slug]: payload }));
      });

      unlistenExited = await onGameExited(() => {
        loadSnapshot().catch(() => {});
      });
    })();

    return () => {
      unlistenProgress();
      unlistenExited();
    };
  }, [loadSnapshot]);

  const logout = async () => {
    await fetch(apiUrl('/api/auth/logout'), { method: 'POST', credentials: 'include' }).catch(() => {});
    setUser(null);
    navigate('/');
  };

  if (loading) {
    return <div className="app-loading">Loading Bainovia Companion&hellip;</div>;
  }

  const runningCount = Object.keys(snapshot?.running || {}).length;

  return (
    <div className="riot-shell">
      <aside className="icon-rail" aria-label="Primary Navigation">
        <NavLink to="/" end className="rail-emblem" title="Bainovia Companion">
          B
        </NavLink>

        <nav className="rail-icons">
          <NavLink to="/" end title="Games Library" aria-label="Games Library">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
          </NavLink>

          <NavLink to="/dashboard" title="Cloud Saves" aria-label="Cloud Saves">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
              <path d="M6.5 19h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 9.6 3.8 3.8 0 0 0 6.5 19Z" />
            </svg>
          </NavLink>

          <NavLink to="/leaderboard" title="Leaderboard" aria-label="Leaderboard">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
              <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
              <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
            </svg>
          </NavLink>

          <NavLink to="/settings" title="Settings" aria-label="Settings">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 .9-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5.9H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1Z" />
            </svg>
          </NavLink>
        </nav>

        <div className="rail-bottom">
          {runningCount > 0 && (
            <div className="rail-live-dot" title={`${runningCount} game running`} />
          )}

          {user ? (
            <button
              className="rail-avatar"
              onClick={logout}
              title={`Signed in as ${user.username} (click to log out)`}
            >
              {user.username.slice(0, 1).toUpperCase()}
            </button>
          ) : (
            <NavLink to="/login" className="rail-signin" title="Sign in">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6" />
              </svg>
            </NavLink>
          )}
        </div>
      </aside>

      <main className="riot-stage">
        <Routes>
          <Route
            path="/"
            element={
              <Library
                snapshot={snapshot}
                setSnapshot={setSnapshot}
                progressBySlug={progressBySlug}
                onRefreshSnapshot={loadSnapshot}
                user={user}
                apiOnline={apiOnline}
              />
            }
          />
          <Route
            path="/settings"
            element={
              <div className="subpage-wrap">
                <Settings
                  snapshot={snapshot}
                  setSnapshot={setSnapshot}
                  user={user}
                  onAccountDeleted={() => {
                    setUser(null);
                    navigate('/');
                  }}
                />
              </div>
            }
          />
          <Route
            path="/login"
            element={
              <div className="subpage-wrap">
                {user ? <Navigate to="/dashboard" /> : <Login onLogin={setUser} />}
              </div>
            }
          />
          <Route
            path="/register"
            element={
              <div className="subpage-wrap">
                {user ? <Navigate to="/dashboard" /> : <Register onLogin={setUser} />}
              </div>
            }
          />
          <Route
            path="/dashboard"
            element={
              <div className="subpage-wrap">
                {user ? <Dashboard user={user} /> : <Navigate to="/login" />}
              </div>
            }
          />
          <Route
            path="/leaderboard"
            element={
              <div className="subpage-wrap">
                <Leaderboard />
              </div>
            }
          />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
