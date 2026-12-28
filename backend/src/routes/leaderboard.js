import { db } from '../db/database.js';

const CLASSES = ['Werebear', 'Rune Mage', 'Spirit Caller', 'Witch Hunter'];
const MAX_LIMIT = 100;

export default async function leaderboardRoutes(fastify, opts) {
  // Public leaderboard: top heroes by score.
  // Query params: class (heroClass filter), q (hero/player name search),
  // limit (default 50, max 100), offset (default 0).
  fastify.get('/', async (request, reply) => {
    const { class: heroClass, q, limit, offset } = request.query;

    const where = [];
    const params = [];
    if (heroClass && CLASSES.includes(heroClass)) {
      where.push('s.hero_class = ?');
      params.push(heroClass);
    }
    if (q && String(q).trim()) {
      where.push('(s.hero_name LIKE ? OR u.username LIKE ?)');
      const like = `%${String(q).trim()}%`;
      params.push(like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const lim = Math.min(Math.max(Number(limit) || 50, 1), MAX_LIMIT);
    const off = Math.max(Number(offset) || 0, 0);

    const total = db
      .prepare(`
        SELECT COUNT(*) AS n
        FROM saves s
        JOIN users u ON u.id = s.user_id
        ${whereSql}
      `)
      .get(...params).n;

    const rows = db
      .prepare(`
        SELECT s.id AS id, s.hero_name AS heroName, s.hero_level AS heroLevel, s.hero_score AS heroScore,
               s.hero_class AS heroClass, u.username, s.updated_at AS updatedAt
        FROM saves s
        JOIN users u ON u.id = s.user_id
        ${whereSql}
        ORDER BY s.hero_score DESC, s.updated_at DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, lim, off);

    return reply.send({ rows, total, limit: lim, offset: off, classes: CLASSES });
  });
}
