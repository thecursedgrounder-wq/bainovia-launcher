import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { env } from './config/env.js';
import securityPlugin from './plugins/security.js';
import authPlugin from './plugins/auth.js';
import authRoutes from './routes/auth.js';
import saveRoutes from './routes/saves.js';
import leaderboardRoutes from './routes/leaderboard.js';
import gameRoutes from './routes/games.js';

export async function buildApp(opts = {}) {
  const app = Fastify({
    logger: opts.logger ?? true,
    trustProxy: true,
  });

  await app.register(cookie);

  const allowedOrigins = env.isProduction
    ? [
        env.frontendOrigin,
        'http://tauri.localhost',
        'https://tauri.localhost',
        'tauri://localhost',
      ]
    : [
        env.frontendOrigin,
        'http://localhost:5173',
        'http://tauri.localhost',
        'https://tauri.localhost',
        'tauri://localhost',
      ];

  await app.register(cors, {
    origin: allowedOrigins,
    credentials: true,
  });

  await app.register(securityPlugin);
  await app.register(authPlugin);

  await app.register(async (api) => {
    await api.register(authRoutes, { prefix: '/auth' });
    await api.register(saveRoutes, { prefix: '/saves' });
    await api.register(leaderboardRoutes, { prefix: '/leaderboard' });
    await api.register(gameRoutes, { prefix: '/games' });
  }, { prefix: '/api' });

  app.get('/api/health', async () => ({ status: 'ok', service: 'bainovia-companion' }));

  return app;
}
