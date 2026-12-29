import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const testDbPath = path.join(__dirname, '..', 'data', 'test-bainovia.db');

// Extract the session cookie value from a set-cookie header (string or array).
function sessionCookie(res) {
  const sc = res.headers['set-cookie'];
  const line = Array.isArray(sc) ? sc.find((c) => c.startsWith('bainovia_session=')) : String(sc);
  return line.split(';').find((c) => c.startsWith('bainovia_session='));
}

// Use a throwaway DB for tests so we don't touch dev data.
process.env.DB_PATH = testDbPath;

describe('Bainovia Companion API', () => {
  let app;
  let db;
  const base = '/api';

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
    ({ db } = await import('../src/db/database.js'));
    // Clean slate regardless of any stale WAL/db state from prior runs.
    db.exec('DELETE FROM saves; DELETE FROM sessions; DELETE FROM users;');
  });

  afterAll(async () => {
    await app.close();
    try {
      db?.close();
    } catch {}
    // Clean up test DB and any SQLite WAL/SHM sidecar files.
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.rmSync(`${testDbPath}${suffix}`, { force: true });
      } catch {}
    }
  });

  it('reports health', async () => {
    const res = await app.inject({ method: 'GET', url: `${base}/health` });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });

  it('registers a user and sets a session cookie with hashed DB token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/auth/register`,
      payload: { username: 'hero1', email: 'hero1@bainovia.test', password: 'Password1' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().username).toBe('hero1');
    const cookie = sessionCookie(res);
    expect(cookie).toBeTruthy();

    // Ensure the raw cookie token is NOT stored directly in SQLite.
    const rawToken = cookie.split('=')[1];
    const rawRow = db.prepare('SELECT token FROM sessions WHERE token = ?').get(rawToken);
    expect(rawRow).toBeUndefined();
    const count = db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
    expect(count).toBeGreaterThanOrEqual(1);
  });

  it('rejects duplicate and case-insensitive username registration with 409', async () => {
    const dup = await app.inject({
      method: 'POST',
      url: `${base}/auth/register`,
      payload: { username: 'hero1', email: 'other@bainovia.test', password: 'Password1' },
    });
    expect(dup.statusCode).toBe(409);

    const dupCase = await app.inject({
      method: 'POST',
      url: `${base}/auth/register`,
      payload: { username: 'HERO1', email: 'other2@bainovia.test', password: 'Password1' },
    });
    expect(dupCase.statusCode).toBe(409);
  });

  it('rejects a weak password', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/auth/register`,
      payload: { username: 'hero2', email: 'hero2@bainovia.test', password: 'password' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects login with wrong password', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'hero1', password: 'Wrongpass1' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('logs in case-insensitively, keeps multi-device sessions alive, and can access /me', async () => {
    const login1 = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'Hero1', password: 'Password1' },
    });
    expect(login1.statusCode).toBe(200);
    const cookie1 = sessionCookie(login1);

    const login2 = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'hero1', password: 'Password1' },
    });
    expect(login2.statusCode).toBe(200);
    const cookie2 = sessionCookie(login2);

    // Both device sessions should remain valid.
    const me1 = await app.inject({ method: 'GET', url: `${base}/auth/me`, headers: { cookie: cookie1 } });
    const me2 = await app.inject({ method: 'GET', url: `${base}/auth/me`, headers: { cookie: cookie2 } });
    expect(me1.statusCode).toBe(200);
    expect(me2.statusCode).toBe(200);
    expect(me1.json().username).toBe('hero1');
  });

  it('blocks unauthenticated /saves', async () => {
    const res = await app.inject({ method: 'GET', url: `${base}/saves` });
    expect(res.statusCode).toBe(401);
  });

  it('rejects malformed saveData JSON with 400', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'hero1', password: 'Password1' },
    });
    const cookie = sessionCookie(login);

    const bad = await app.inject({
      method: 'POST',
      url: `${base}/saves`,
      headers: { cookie },
      payload: { heroName: 'Greyvein', heroLevel: 5, heroScore: 100, heroClass: 'Werebear', saveData: '{not valid json' },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('uploads a save with camelCase GET shape and valid leaderboard id', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'hero1', password: 'Password1' },
    });
    const cookie = sessionCookie(login);

    const save = await app.inject({
      method: 'POST',
      url: `${base}/saves`,
      headers: { cookie },
      payload: { heroName: 'Greyvein', heroLevel: 12, heroScore: 3400, heroClass: 'Werebear', saveData: '{"level":12}' },
    });
    expect(save.statusCode).toBe(201);
    const saveId = save.json().id;

    const list = await app.inject({
      method: 'GET',
      url: `${base}/saves`,
      headers: { cookie },
    });
    expect(list.statusCode).toBe(200);
    const row = list.json()[0];
    expect(row.id).toBe(saveId);
    expect(row.heroName).toBe('Greyvein');
    expect(row.heroLevel).toBe(12);
    expect(row.heroScore).toBe(3400);
    expect(row.heroClass).toBe('Werebear');
    expect(row.updatedAt).toBeTruthy();

    const lb = await app.inject({ method: 'GET', url: `${base}/leaderboard` });
    expect(lb.statusCode).toBe(200);
    expect(lb.json().rows[0].id).toBe(saveId);
    expect(lb.json().rows[0].heroName).toBe('Greyvein');
    expect(lb.json().total).toBeGreaterThanOrEqual(1);
  });

  it('serves GET /saves/:id to the owner with saveData and 404s cross-user', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'hero1', password: 'Password1' },
    });
    const cookie = sessionCookie(login);

    const reg2 = await app.inject({
      method: 'POST',
      url: `${base}/auth/register`,
      payload: { username: 'hero3', email: 'hero3@bainovia.test', password: 'Password1' },
    });
    const cookie2 = sessionCookie(reg2);

    const saves = await app.inject({ method: 'GET', url: `${base}/saves`, headers: { cookie } });
    const save = saves.json()[0];
    expect(save).toBeTruthy();

    const own = await app.inject({ method: 'GET', url: `${base}/saves/${save.id}`, headers: { cookie } });
    expect(own.statusCode).toBe(200);
    expect(own.json().heroName).toBe(save.heroName);
    expect(own.json().saveData).toBe('{"level":12}');

    const other = await app.inject({ method: 'GET', url: `${base}/saves/${save.id}`, headers: { cookie: cookie2 } });
    expect(other.statusCode).toBe(404);

    const anon = await app.inject({ method: 'GET', url: `${base}/saves/${save.id}` });
    expect(anon.statusCode).toBe(401);
  });

  it('filters and paginates the leaderboard', async () => {
    const all = await app.inject({ method: 'GET', url: `${base}/leaderboard?limit=1` });
    expect(all.statusCode).toBe(200);
    const body = all.json();
    expect(body.rows.length).toBe(1);
    expect(body.limit).toBe(1);
    expect(body.total).toBeGreaterThanOrEqual(1);

    const byClass = await app.inject({ method: 'GET', url: `${base}/leaderboard?class=Werebear` });
    expect(byClass.statusCode).toBe(200);
    expect(byClass.json().rows.every((r) => r.heroClass === 'Werebear')).toBe(true);

    const byQuery = await app.inject({ method: 'GET', url: `${base}/leaderboard?q=Greyvein` });
    expect(byQuery.statusCode).toBe(200);
    expect(byQuery.json().rows.some((r) => r.heroName === 'Greyvein')).toBe(true);

    const noMatch = await app.inject({ method: 'GET', url: `${base}/leaderboard?q=zzz-no-such-hero` });
    expect(noMatch.json().total).toBe(0);
  });

  it('prevents cross-user save deletion (IDOR) and allows owner deletion', async () => {
    const reg2 = await app.inject({
      method: 'POST',
      url: `${base}/auth/register`,
      payload: { username: 'hero2', email: 'hero2@bainovia.test', password: 'Password1' },
    });
    expect(reg2.statusCode).toBe(201);
    const cookie2 = sessionCookie(reg2);

    const login1 = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'hero1', password: 'Password1' },
    });
    const cookie1 = sessionCookie(login1);

    const saves1 = await app.inject({ method: 'GET', url: `${base}/saves`, headers: { cookie: cookie1 } });
    const saveId = saves1.json()[0].id;

    // hero2 cannot delete hero1's save
    const idor = await app.inject({
      method: 'DELETE',
      url: `${base}/saves/${saveId}`,
      headers: { cookie: cookie2 },
    });
    expect(idor.statusCode).toBe(404);

    // hero1 can delete their own save
    const ownDel = await app.inject({
      method: 'DELETE',
      url: `${base}/saves/${saveId}`,
      headers: { cookie: cookie1 },
    });
    expect(ownDel.statusCode).toBe(200);
    expect(ownDel.json().success).toBe(true);
  });

  it('returns the multi-game catalog manifest', async () => {
    const res = await app.inject({ method: 'GET', url: `${base}/games` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.schemaVersion).toBe(1);
    expect(Array.isArray(body.games)).toBe(true);
    expect(body.games.some((g) => g.slug === 'bainovia')).toBe(true);
    expect(body.games.some((g) => g.slug === 'bainovia-moba' && g.genre === 'MOBA')).toBe(true);
  });

  it('returns a single game by slug and rejects invalid slugs', async () => {
    const ok = await app.inject({ method: 'GET', url: `${base}/games/bainovia` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().title).toBe('Bainovia');

    const missing = await app.inject({ method: 'GET', url: `${base}/games/does-not-exist` });
    expect(missing.statusCode).toBe(404);

    const bad = await app.inject({ method: 'GET', url: `${base}/games/bad_slug!` });
    expect(bad.statusCode).toBe(400);
  });

  it('refuses to access /me after logout', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${base}/auth/login`,
      payload: { username: 'hero1', password: 'Password1' },
    });
    const cookie = sessionCookie(login);

    const logout = await app.inject({
      method: 'POST',
      url: `${base}/auth/logout`,
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(200);

    const me = await app.inject({
      method: 'GET',
      url: `${base}/auth/me`,
      headers: { cookie },
    });
    expect(me.statusCode).toBe(401);
  });

  it('changes password, invalidates old sessions, and deletes account cleanly', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: `${base}/auth/register`,
      payload: { username: 'tempuser', email: 'temp@bainovia.test', password: 'Password1' },
    });
    expect(reg.statusCode).toBe(201);
    const oldCookie = sessionCookie(reg);

    const changed = await app.inject({
      method: 'POST',
      url: `${base}/auth/change-password`,
      headers: { cookie: oldCookie },
      payload: { currentPassword: 'Password1', newPassword: 'Password2' },
    });
    expect(changed.statusCode).toBe(200);
    const newCookie = sessionCookie(changed);

    // Old session should be invalidated after password change.
    const oldMe = await app.inject({ method: 'GET', url: `${base}/auth/me`, headers: { cookie: oldCookie } });
    expect(oldMe.statusCode).toBe(401);

    const newMe = await app.inject({ method: 'GET', url: `${base}/auth/me`, headers: { cookie: newCookie } });
    expect(newMe.statusCode).toBe(200);

    const del = await app.inject({
      method: 'DELETE',
      url: `${base}/auth/account`,
      headers: { cookie: newCookie },
      payload: { password: 'Password2' },
    });
    expect(del.statusCode).toBe(200);

    const afterDel = await app.inject({ method: 'GET', url: `${base}/auth/me`, headers: { cookie: newCookie } });
    expect(afterDel.statusCode).toBe(401);
  });
});
