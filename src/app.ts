import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { env } from './config/env';
import { registerRoutes } from './routes';

let _app: FastifyInstance | null = null;

export async function buildApp(): Promise<FastifyInstance> {
  if (_app) return _app;

  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: (origin, cb) => {
      const allowed = [
        env.CORS_ORIGIN,
        'http://localhost:3000',
        'http://localhost:3001',
      ].filter(Boolean);
      if (!origin || allowed.some((o) => origin.startsWith(o))) {
        cb(null, true);
      } else {
        cb(new Error('Not allowed by CORS'), false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(helmet, { contentSecurityPolicy: false });

  await registerRoutes(app);

  app.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));

  await app.ready();
  _app = app;
  return app;
}
