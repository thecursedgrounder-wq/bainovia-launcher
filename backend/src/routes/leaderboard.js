import { db } from '../db/database.js';

export default async function leaderboardRoutes(fastify, opts) {
  // Public leaderboard: top heroes by score, with optional class/search/pagination filters.
  fastify.get('/', async (request, reply) => {
    const rawClass = request.query?.class ?? request.query?.heroClass;
    const heroClass = typeof rawClass === 'string' ? rawClass.trim() : '';
    const q = typeof request.query?.q === 'string' ? request.query.q.trim() : '';
    const rawLimit = Number(request.query?.limit ?? 100);
    const rawOffset = Number(request.query?.offset ?? 0);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 100;
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const conditions = [];
    const params = [];

    if (heroClass && heroClass.toLowerCase() !== 'all') {
      conditions.push('s.hero_class = ?');
      params.push(heroClass);
    }
    if (q) {
      conditions.push('(s.hero_name LIKE ? COLLATE NOCASE OR u.username LIKE ? COLLATE NOCASE)');
      const pattern = `%${q}%`;
      params.push(pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const total = db
      .prepare(`
        SELECT COUNT(*) AS count
        FROM saves s
        JOIN users u ON u.id = s.user_id
        ${whereClause}
      `)
      .get(...params).count;

    const rows = db
      .prepare(`
        SELECT s.id AS id, s.hero_name AS heroName, s.hero_level AS heroLevel, s.hero_score AS heroScore,
               s.hero_class AS heroClass, u.username, s.updated_at AS updatedAt
        FROM saves s
        JOIN users u ON u.id = s.user_id
        ${whereClause}
        ORDER BY s.hero_score DESC, s.updated_at DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    const classes = db
      .prepare('SELECT DISTINCT hero_class AS heroClass FROM saves ORDER BY hero_class')
      .all()
      .map((r) => r.heroClass);

    return reply.send({ rows, total, limit, offset, classes });
  });
}
