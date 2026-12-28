import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fp from 'fastify-plugin';
import { db } from '../db/database.js';
import { env } from '../config/env.js';
import { COOKIE_NAME, cookieBaseOptions } from '../config/cookies.js';

const BCRYPT_ROUNDS = 12;
const MAX_SESSIONS_PER_USER = 10;

// Hash raw session tokens before storing/looking up in SQLite so a DB dump
// cannot be replayed directly as session cookies.
function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Auth plugin: bcrypt hashing + DB-backed session cookies (SHA-256 hashed at rest).
 */
async function authPlugin(fastify, opts) {
  // bcrypt: never store plaintext passwords
  fastify.decorate('hashPassword', async (plain) => bcrypt.hash(plain, BCRYPT_ROUNDS));
  fastify.decorate('verifyPassword', async (plain, hash) => {
    if (!plain || !hash) return false;
    try {
      return await bcrypt.compare(plain, hash);
    } catch {
      return false;
    }
  });

  // Create a server-side session for a user and set an httpOnly cookie.
  // Allows multi-device logins by pruning expired rows and capping total active sessions.
  fastify.decorate('createSession', async (request, reply, { userId, username }) => {
    const now = Date.now();
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').run(userId, now);

    // Keep at most MAX_SESSIONS_PER_USER - 1 prior active sessions before inserting the new one.
    const existing = db
      .prepare('SELECT token FROM sessions WHERE user_id = ? ORDER BY expires_at DESC')
      .all(userId);
    if (existing.length >= MAX_SESSIONS_PER_USER) {
      const toRemove = existing.slice(MAX_SESSIONS_PER_USER - 1);
      const del = db.prepare('DELETE FROM sessions WHERE token = ?');
      for (const row of toRemove) del.run(row.token);
    }

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(token);
    const expiresAt = now + env.sessionTtlMs;
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(tokenHash, userId, expiresAt);

    reply.setCookie(COOKIE_NAME, token, {
      ...cookieBaseOptions(),
      maxAge: Math.floor(env.sessionTtlMs / 1000),
    });
  });

  // Destroy the current session and clear the cookie.
  fastify.decorate('destroySession', async (request, reply) => {
    const token = request.cookies?.[COOKIE_NAME];
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(hashSessionToken(token));
    }
    reply.clearCookie(COOKIE_NAME, cookieBaseOptions());
  });

  // Resolve the current user from the session cookie, pruning expired sessions.
  fastify.decorate('loadUser', async (request) => {
    const token = request.cookies?.[COOKIE_NAME];
    if (!token) return null;

    const tokenHash = hashSessionToken(token);
    const session = db
      .prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?')
      .get(tokenHash);
    if (!session) return null;

    if (session.expires_at < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash);
      return null;
    }

    const user = db
      .prepare('SELECT id, username FROM users WHERE id = ?')
      .get(session.user_id);
    return user || null;
  });

  // Guard: requires a valid session. Attaches `request.user`.
  const authenticate = async (request, reply) => {
    const user = await fastify.loadUser(request);
    if (!user) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    request.user = user;
    return undefined;
  };
  fastify.decorate('authenticate', authenticate);
}

export default fp(authPlugin, { name: 'bainovia-auth' });
