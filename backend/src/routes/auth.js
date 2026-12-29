import { z } from 'zod';
import { db } from '../db/database.js';

const registerSchema = z.object({
  username: z.string().min(3).max(32).regex(/^[a-zA-Z0-9_]+$/, 'username may only contain letters, numbers, and underscores'),
  email: z.string().email(),
  password: z
    .string()
    .min(8)
    .max(128)
    .regex(/[a-zA-Z]/, 'password must contain a letter')
    .regex(/[0-9]/, 'password must contain a number'),
});

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[a-zA-Z]/, 'password must contain a letter')
    .regex(/[0-9]/, 'password must contain a number'),
});

// A dummy bcrypt hash to equalize login timing for nonexistent users,
// mitigating username enumeration via response timing.
const DUMMY_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEe.ENY1nZtI0kGvE0vU0n0h3dH5eF0a7Wq';

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

const AUTH_RATE_LIMIT = {
  max: 10,
  timeWindow: '15 minutes',
};

function isUniqueConstraintError(err) {
  return Boolean(err && (err.errcode === 2067 || err.errcode === 1555 || /UNIQUE constraint failed/i.test(String(err.message))));
}

export default async function authRoutes(fastify, opts) {
  // Register
  fastify.post('/register', {
    config: { rateLimit: AUTH_RATE_LIMIT },
  }, async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation failed', details: parsed.error.issues });
    }
    const { username, email, password } = parsed.data;
    const normalizedEmail = normalizeEmail(email);

    const existing = db
      .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE')
      .get(username, normalizedEmail);
    if (existing) {
      return reply.code(409).send({ error: 'Username or email already in use' });
    }

    const passwordHash = await fastify.hashPassword(password);
    let info;
    try {
      info = db
        .prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)')
        .run(username, normalizedEmail, passwordHash);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return reply.code(409).send({ error: 'Username or email already in use' });
      }
      throw err;
    }

    await fastify.createSession(request, reply, {
      userId: Number(info.lastInsertRowid),
      username,
    });

    return reply.code(201).send({ id: Number(info.lastInsertRowid), username });
  });

  // Login
  fastify.post('/login', {
    config: { rateLimit: AUTH_RATE_LIMIT },
  }, async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation failed', details: parsed.error.issues });
    }
    const { username, password } = parsed.data;

    const user = db
      .prepare('SELECT id, username, password_hash FROM users WHERE username = ? COLLATE NOCASE')
      .get(username);

    // Always run a bcrypt compare (real or dummy) to normalize timing.
    const ok = user
      ? await fastify.verifyPassword(password, user.password_hash)
      : await fastify.verifyPassword(password, DUMMY_HASH);

    if (!user || !ok) {
      return reply.code(401).send({ error: 'Invalid username or password' });
    }

    await fastify.createSession(request, reply, {
      userId: user.id,
      username: user.username,
    });

    return reply.send({ id: user.id, username: user.username });
  });

  // Logout
  fastify.post('/logout', {
    preHandler: fastify.authenticate,
  }, async (request, reply) => {
    await fastify.destroySession(request, reply);
    return reply.send({ success: true });
  });

  // Current user
  fastify.get('/me', {
    preHandler: fastify.authenticate,
  }, async (request, reply) => {
    return reply.send(request.user);
  });

  // Change password (invalidates all existing sessions and issues a fresh one)
  fastify.post('/change-password', {
    preHandler: fastify.authenticate,
    config: { rateLimit: AUTH_RATE_LIMIT },
  }, async (request, reply) => {
    const parsed = changePasswordSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation failed', details: parsed.error.issues });
    }
    const { currentPassword, newPassword } = parsed.data;
    const row = db
      .prepare('SELECT id, username, password_hash FROM users WHERE id = ?')
      .get(request.user.id);
    if (!row) {
      return reply.code(404).send({ error: 'User not found' });
    }
    const ok = await fastify.verifyPassword(currentPassword, row.password_hash);
    if (!ok) {
      return reply.code(401).send({ error: 'Current password is incorrect' });
    }

    const newHash = await fastify.hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, row.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
    await fastify.createSession(request, reply, { userId: row.id, username: row.username });

    return reply.send({ success: true });
  });

  // Delete account and cascade-delete sessions + saves
  fastify.delete('/account', {
    preHandler: fastify.authenticate,
    config: { rateLimit: AUTH_RATE_LIMIT },
  }, async (request, reply) => {
    const password = typeof request.body?.password === 'string' ? request.body.password : '';
    if (!password) {
      return reply.code(400).send({ error: 'Password confirmation is required' });
    }
    const row = db
      .prepare('SELECT id, password_hash FROM users WHERE id = ?')
      .get(request.user.id);
    if (!row) {
      return reply.code(404).send({ error: 'User not found' });
    }
    const ok = await fastify.verifyPassword(password, row.password_hash);
    if (!ok) {
      return reply.code(401).send({ error: 'Password is incorrect' });
    }

    await fastify.destroySession(request, reply);
    db.prepare('DELETE FROM users WHERE id = ?').run(row.id);
    return reply.send({ success: true });
  });
}
