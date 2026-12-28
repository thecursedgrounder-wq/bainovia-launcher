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
    return <div className="app-loading">Loading Bainovia Launcher&hellip;</div>;
  }

  const runningCount = Object.keys(snapshot?.running || {}).length;

  return (
    <div className="shell">
      <aside className="rail">
        <div className="rail-brand">
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-title">Bainovia</div>
            <div className="brand-sub">{isTauri() ? 'Rust Launcher' : 'Web Preview'}</div>
          </div>
        </div>

        <nav className="rail-nav">
          <NavLink to="/" end>
            Library
          </NavLink>
          <NavLink to="/dashboard">Cloud Saves</NavLink>
          <NavLink to="/leaderboard">Leaderboard</NavLink>
          <NavLink to="/settings">Settings</NavLink>
        </nav>

        <div className="rail-footer">
          {runningCount > 0 && (
            <div className="running-chip">
              <span className="pulse-dot" />
              {runningCount} playing
            </div>
          )}

          {user ? (
            <div className="account-box">
              <div className="account-name">{user.username}</div>
              <button className="link-btn" onClick={logout}>
                Log out
              </button>
            </div>
          ) : (
            <NavLink to="/login" className="btn-secondary account-signin">
              Sign in
            </NavLink>
          )}
        </div>
      </aside>

      <main className="content">
        <Routes>
          <Route
            path="/"
            element={
              <Library
                snapshot={snapshot}
                setSnapshot={setSnapshot}
                progressBySlug={progressBySlug}
                onRefreshSnapshot={loadSnapshot}
              />
            }
          />
          <Route
            path="/settings"
            element={<Settings snapshot={snapshot} setSnapshot={setSnapshot} />}
          />
          <Route
            path="/login"
            element={user ? <Navigate to="/dashboard" /> : <Login onLogin={setUser} />}
          />
          <Route
            path="/register"
            element={user ? <Navigate to="/dashboard" /> : <Register onLogin={setUser} />}
          />
          <Route
            path="/dashboard"
            element={user ? <Dashboard user={user} /> : <Navigate to="/login" />}
          />
          <Route path="/leaderboard" element={<Leaderboard />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
