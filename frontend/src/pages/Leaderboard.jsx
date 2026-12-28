import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api.js';

const PAGE_SIZE = 20;

export default function Leaderboard({ user }) {
  const [data, setData] = useState({ rows: [], total: 0, classes: [] });
  const [heroClass, setHeroClass] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: PAGE_SIZE, offset });
      if (heroClass) params.set('class', heroClass);
      if (search) params.set('q', search);
      const res = await apiFetch(`/api/leaderboard?${params}`);
      setData(res);
      setError('');
    } catch {
      setError('Could not load leaderboard (is the Companion API running?)');
    }
  }, [heroClass, search, offset]);

  useEffect(() => {
    load();
  }, [load]);

  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));

  return (
    <div className="panel narrow-panel">
      <h1>Leaderboard</h1>
      {error && <p className="error">{error}</p>}

      <div className="lb-controls">
        <input
          type="search"
          placeholder="Search hero or player…"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOffset(0); }}
        />
        <select value={heroClass} onChange={(e) => { setHeroClass(e.target.value); setOffset(0); }}>
          <option value="">All classes</option>
          {data.classes.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      <table className="lb">
        <thead>
          <tr><th>#</th><th>Hero</th><th>Player</th><th>Class</th><th>Level</th><th>Score</th></tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={r.id} className={user && r.username === user.username ? 'lb-me' : ''}>
              <td>{offset + i + 1}</td>
              <td>{r.heroName}</td>
              <td>{r.username}</td>
              <td>{r.heroClass}</td>
              <td>{r.heroLevel}</td>
              <td>{r.heroScore}</td>
            </tr>
          ))}
          {data.rows.length === 0 && (
            <tr><td colSpan="6" className="muted">No heroes yet.</td></tr>
          )}
        </tbody>
      </table>

      <div className="lb-controls">
        <span className="muted small">{data.total} hero{data.total === 1 ? '' : 'es'} · page {page}/{pages}</span>
        <div className="form-row">
          <button className="btn-secondary btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
            ← Prev
          </button>
          <button className="btn-secondary btn-sm" disabled={offset + PAGE_SIZE >= data.total} onClick={() => setOffset(offset + PAGE_SIZE)}>
            Next →
          </button>
        </div>
      </div>
    </div>
  );
}
