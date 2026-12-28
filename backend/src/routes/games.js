import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultCatalogPath = path.resolve(__dirname, '..', '..', '..', 'catalog', 'games.json');

function loadCatalog() {
  const catalogPath = process.env.GAMES_CATALOG_PATH || defaultCatalogPath;
  const raw = fs.readFileSync(catalogPath, 'utf8');
  return JSON.parse(raw);
}

export default async function gameRoutes(fastify) {
  // Full multi-game catalog manifest consumed by the Rust launcher and web UI.
  fastify.get('/', async (request, reply) => {
    try {
      const catalog = loadCatalog();
      return reply.send(catalog);
    } catch (err) {
      request.log.error({ err }, 'Failed to load games catalog');
      return reply.code(500).send({ error: 'Games catalog unavailable' });
    }
  });

  // Lookup a single game entry by slug.
  fastify.get('/:slug', async (request, reply) => {
    const slug = String(request.params.slug || '').trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(slug)) {
      return reply.code(400).send({ error: 'Invalid game slug' });
    }

    try {
      const catalog = loadCatalog();
      const game = (catalog.games || []).find((g) => g.slug === slug);
      if (!game) {
        return reply.code(404).send({ error: 'Game not found' });
      }
      return reply.send(game);
    } catch (err) {
      request.log.error({ err }, 'Failed to load games catalog');
      return reply.code(500).send({ error: 'Games catalog unavailable' });
    }
  });
}
