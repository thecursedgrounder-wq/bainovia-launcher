import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api.js';

const EMPTY_FORM = { heroName: '', heroLevel: 1, heroScore: 0, heroClass: 'Werebear', saveData: '{}' };

export default function Dashboard({ user }) {
  const [saves, setSaves] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef(null);

  const loadSaves = async () => {
    const rows = await apiFetch('/api/saves');
    setSaves(rows);
  };

  useEffect(() => {
    loadSaves().catch((err) => setError(err.message));
  }, []);

  const onSubmit = async (e) => {
    e.preventDefault();
    setMsg('');
    setError('');
    setBusy(true);
    try {
      await apiFetch('/api/saves', {
        method: 'POST',
        body: {
          heroName: form.heroName,
          heroLevel: Number(form.heroLevel),
          heroScore: Number(form.heroScore),
          heroClass: form.heroClass,
          saveData: form.saveData,
        },
      });
      setMsg('Save uploaded.');
      setForm(EMPTY_FORM);
      await loadSaves();
    } catch (err) {
      setError(err.details ? `${err.message}: ${JSON.stringify(err.details)}` : err.message);
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id) => {
    setError('');
    setMsg('');
    try {
      await apiFetch(`/api/saves/${id}`, { method: 'DELETE' });
      setMsg('Save deleted.');
      await loadSaves();
    } catch (err) {
      setError(err.message);
    }
  };

  const onLoad = async (id) => {
    setError('');
    setMsg('');
    try {
      const save = await apiFetch(`/api/saves/${id}`);
      setForm({
        heroName: save.heroName,
        heroLevel: save.heroLevel,
        heroScore: save.heroScore,
        heroClass: save.heroClass,
        saveData: save.saveData,
      });
      setMsg(`Loaded "${save.heroName}" into the form — edit and re-upload to update.`);
    } catch (err) {
      setError(err.message);
    }
  };

  const onFilePicked = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      const parsed = JSON.parse(await file.text());
      // Accept either a companion save ({heroName, ..., saveData}) or a raw
      // Unity GameSaveSystem .sav (stored verbatim inside saveData).
      if (parsed && typeof parsed === 'object' && typeof parsed.heroName === 'string') {
        setForm({
          heroName: parsed.heroName,
          heroLevel: Number(parsed.heroLevel) || 1,
          heroScore: Number(parsed.heroScore) || 0,
          heroClass: parsed.heroClass || 'Werebear',
          saveData: typeof parsed.saveData === 'string' ? parsed.saveData : JSON.stringify(parsed.saveData ?? {}),
        });
      } else {
        setForm((prev) => ({ ...prev, saveData: JSON.stringify(parsed, null, 2) }));
      }
      setMsg(`Loaded ${file.name} — review fields and press Save.`);
    } catch {
      setError(`${file.name} is not valid JSON.`);
    }
  };

  return (
    <div className="panel narrow-panel">
      <h1>Welcome, {user.username}</h1>
      <p className="muted">Sync your hero progression with the Bainovia Companion cloud.</p>

      <button className="btn-secondary" onClick={() => loadSaves().catch((err) => setError(err.message))}>
        Refresh my saves
      </button>

      {saves && saves.length > 0 && (
        <ul className="save-list">
          {saves.map((s) => (
            <li key={s.id} className="save-row">
              <div>
                <strong>{s.heroName}</strong> &mdash; Lv {s.heroLevel} {s.heroClass} &mdash; {s.heroScore} pts
                <div className="muted small">updated {s.updatedAt}</div>
              </div>
              <div className="save-actions">
                <button className="btn-secondary btn-sm" onClick={() => onLoad(s.id)}>Load</button>
                <button className="btn-ghost-danger btn-sm" onClick={() => onDelete(s.id)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {saves && saves.length === 0 && <p className="muted small">No cloud saves uploaded yet.</p>}

      <hr />
      <form onSubmit={onSubmit} className="save-form">
        <h2>Upload a save</h2>
        {msg && <p className="muted">{msg}</p>}
        {error && <p className="error">{error}</p>}
        <label>Hero name <input value={form.heroName} onChange={(e) => setForm({ ...form, heroName: e.target.value })} required /></label>
        <label>Level <input type="number" min="1" value={form.heroLevel} onChange={(e) => setForm({ ...form, heroLevel: e.target.value })} /></label>
        <label>Score <input type="number" min="0" value={form.heroScore} onChange={(e) => setForm({ ...form, heroScore: e.target.value })} /></label>
        <label>Class
          <select value={form.heroClass} onChange={(e) => setForm({ ...form, heroClass: e.target.value })}>
            <option>Werebear</option>
            <option>Rune Mage</option>
            <option>Spirit Caller</option>
            <option>Witch Hunter</option>
          </select>
        </label>
        <label>Save data (JSON) <textarea value={form.saveData} onChange={(e) => setForm({ ...form, saveData: e.target.value })} rows="3" /></label>
        <div className="form-row">
          <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn-secondary" onClick={() => fileInput.current?.click()}>
            Import .json
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={onFilePicked}
          />
        </div>
      </form>
    </div>
  );
}
