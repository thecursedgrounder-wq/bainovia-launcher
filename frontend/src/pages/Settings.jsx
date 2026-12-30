import { useEffect, useState } from 'react';
import { apiFetch } from '../api.js';
import { isTauri, refreshCatalog, saveSettings, setCompanionApiBase } from '../launcherApi.js';

export default function Settings({ snapshot, setSnapshot, user, onAccountDeleted }) {
  const [form, setForm] = useState({
    companionApiUrl: 'http://localhost:3000',
    manifestUrl: '',
    installRoot: '',
    verifyChecksums: true,
  });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });
  const [delPassword, setDelPassword] = useState('');
  const [acctMsg, setAcctMsg] = useState('');
  const [acctErr, setAcctErr] = useState('');
  const [acctBusy, setAcctBusy] = useState(false);
  const [updateMsg, setUpdateMsg] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => {
    if (snapshot?.settings) {
      setForm({
        companionApiUrl: snapshot.settings.companionApiUrl || 'http://localhost:3000',
        manifestUrl: snapshot.settings.manifestUrl || '',
        installRoot: snapshot.settings.installRoot || '',
        verifyChecksums: snapshot.settings.verifyChecksums ?? true,
      });
    }
  }, [snapshot]);

  const onSave = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const next = await saveSettings({
        companionApiUrl: form.companionApiUrl.trim(),
        manifestUrl: form.manifestUrl.trim() || null,
        installRoot: form.installRoot.trim(),
        verifyChecksums: Boolean(form.verifyChecksums),
        customGames: snapshot?.settings?.customGames || [],
      });
      setCompanionApiBase(next.settings.companionApiUrl);
      const refreshed = await refreshCatalog();
      setSnapshot(refreshed);
      setMsg('Settings saved and catalog refreshed.');
    } catch (error) {
      setErr(typeof error === 'string' ? error : error?.message || 'Could not save settings.');
    } finally {
      setBusy(false);
    }
  };

  const onChangePassword = async (e) => {
    e.preventDefault();
    setAcctBusy(true);
    setAcctMsg('');
    setAcctErr('');
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: pwForm,
      });
      setPwForm({ currentPassword: '', newPassword: '' });
      setAcctMsg('Password updated. Other devices have been signed out.');
    } catch (error) {
      setAcctErr(error?.message || 'Could not update password.');
    } finally {
      setAcctBusy(false);
    }
  };

  const onDeleteAccount = async (e) => {
    e.preventDefault();
    setAcctBusy(true);
    setAcctMsg('');
    setAcctErr('');
    try {
      await apiFetch('/api/auth/account', {
        method: 'DELETE',
        body: { password: delPassword },
      });
      setDelPassword('');
      onAccountDeleted?.();
    } catch (error) {
      setAcctErr(error?.message || 'Could not delete account.');
    } finally {
      setAcctBusy(false);
    }
  };

  const checkLauncherUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateMsg('');
    try {
      const res = await fetch('https://api.github.com/repos/thecursedgrounder-wq/bainovia-companion/releases/latest');
      if (res.status === 404) {
        setUpdateMsg(`You are on v${snapshot?.launcherVersion || '0.1.0'} (no GitHub releases published yet).`);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rel = await res.json();
      const latest = String(rel.tag_name || '').replace(/^launcher-v?/, '');
      const current = snapshot?.launcherVersion || '0.1.0';
      if (latest && latest !== current) {
        setUpdateMsg(`New version available: ${rel.tag_name} (you have v${current}).`);
      } else {
        setUpdateMsg(`Bainovia Companion v${current} is up to date.`);
      }
    } catch {
      setUpdateMsg('Could not check GitHub Releases right now.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="panel settings-panel">
      <h1>Bainovia Companion Settings</h1>
      <p className="muted">
        Configure where the Rust launcher fetches game manifests, installs builds, and connects to the Bainovia Companion API.
      </p>

      <div className="meta-bar">
        <span>Version: <strong>v{snapshot?.launcherVersion || '0.1.0'}</strong></span>
        <span>Active platform: <strong>{snapshot?.platform}</strong></span>
        <span>Catalog source: <code className="mono">{snapshot?.catalogSource}</code></span>
      </div>

      <div className="form-row" style={{ marginBottom: 16 }}>
        <button className="btn-secondary btn-sm" type="button" onClick={checkLauncherUpdate} disabled={checkingUpdate}>
          {checkingUpdate ? 'Checking…' : 'Check for Bainovia Companion Updates'}
        </button>
        {updateMsg && <span className="muted small">{updateMsg}</span>}
      </div>

      {err && <div className="alert-error">{err}</div>}
      {msg && <div className="alert-notice">{msg}</div>}

      <form onSubmit={onSave}>
        <label>
          Companion API URL
          <input
            value={form.companionApiUrl}
            onChange={(e) => setForm({ ...form, companionApiUrl: e.target.value })}
            placeholder="http://localhost:3000"
            required
          />
        </label>

        <label>
          Remote Manifest URL (optional override)
          <input
            value={form.manifestUrl}
            onChange={(e) => setForm({ ...form, manifestUrl: e.target.value })}
            placeholder="https://raw.githubusercontent.com/thecursedgrounder-wq/bainovia-companion/master/catalog/games.json"
          />
        </label>

        <label>
          Default Games Install Directory
          <input
            value={form.installRoot}
            onChange={(e) => setForm({ ...form, installRoot: e.target.value })}
            required
          />
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.verifyChecksums}
            onChange={(e) => setForm({ ...form, verifyChecksums: e.target.checked })}
          />
          Verify SHA-256 checksums before extracting game builds
        </label>

        <div className="form-row">
          <button className="btn-primary" type="submit" disabled={busy || !isTauri()}>
            Save &amp; Refresh Catalog
          </button>
          {!isTauri() && <span className="muted small">Editing launcher settings requires the desktop app.</span>}
        </div>
      </form>

      {user && (
        <>
          <hr />
          <h2>Account Security ({user.username})</h2>
          {acctErr && <div className="alert-error" style={{ marginBottom: 12 }}>{acctErr}</div>}
          {acctMsg && <div className="alert-notice" style={{ marginBottom: 12 }}>{acctMsg}</div>}

          <form onSubmit={onChangePassword} style={{ maxWidth: 420 }}>
            <label>
              Current password
              <input
                type="password"
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              New password (8+ chars, letter + number)
              <input
                type="password"
                value={pwForm.newPassword}
                onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                autoComplete="new-password"
                required
              />
            </label>
            <button className="btn-secondary" type="submit" disabled={acctBusy}>
              Update Password
            </button>
          </form>

          <hr />
          <h2>Danger Zone</h2>
          <p className="muted small">
            Permanently delete your Bainovia Companion account, sessions, and cloud saves.
          </p>
          <form onSubmit={onDeleteAccount} style={{ maxWidth: 420 }}>
            <label>
              Confirm password to delete account
              <input
                type="password"
                value={delPassword}
                onChange={(e) => setDelPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            <button className="util-btn danger-outline" type="submit" disabled={acctBusy}>
              Delete Account
            </button>
          </form>
        </>
      )}
    </div>
  );
}
