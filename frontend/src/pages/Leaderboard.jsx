import { useEffect, useState } from 'react';
import { apiUrl } from '../launcherApi.js';

export default function Leaderboard() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(apiUrl('/api/leaderboard'), { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : []))
      .then(setRows)
      .catch(() => setError('Could not load leaderboard (is the Companion API running?)'));
  }, []);

  return (
    <div className="panel narrow-panel">
      <h1>Leaderboard</h1>
      {error && <p className="error">{error}</p>}
      <table className="lb">
        <thead>
          <tr><th>#</th><th>Hero</th><th>Player</th><th>Class</th><th>Level</th><th>Score</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id}>
              <td>{i + 1}</td>
              <td>{r.heroName}</td>
              <td>{r.username}</td>
              <td>{r.heroClass}</td>
              <td>{r.heroLevel}</td>
              <td>{r.heroScore}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan="6" className="muted">No heroes yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
