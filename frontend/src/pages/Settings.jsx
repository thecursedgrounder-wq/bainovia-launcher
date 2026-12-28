import { useEffect, useState } from 'react';
import { isTauri, refreshCatalog, saveSettings, setCompanionApiBase } from '../launcherApi.js';

export default function Settings({ snapshot, setSnapshot }) {
  const [form, setForm] = useState({
    companionApiUrl: 'http://localhost:3000',
    manifestUrl: '',
    installRoot: '',
    verifyChecksums: true,
  });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="panel settings-panel">
      <h1>Launcher Settings</h1>
      <p className="muted">
        Configure where the Rust launcher fetches game manifests, installs builds, and connects to the Bainovia Companion API.
      </p>

      <div className="meta-bar">
        <span>Active platform: <strong>{snapshot?.platform}</strong></span>
        <span>Catalog source: <code className="mono">{snapshot?.catalogSource}</code></span>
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
    </div>
  );
}
