import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { z } from 'zod';

import authRoute from './routes/auth.js';
import guildsRoute from './routes/guilds.js';
import ticketsRoute from './routes/tickets.js';
import aiRoute from './routes/ai.js';
import knowledgeRoute from './routes/knowledge.js';
import moderationRoute from './routes/moderation.js';
import catalogRoute from './routes/catalog.js';
import webhooksRoute from './routes/webhooks.js';
import analyticsRoute from './routes/analytics.js';
import usersRoute from './routes/users.js';
import voiceRoute from './routes/voice.js';
import statsRoute from './routes/stats.js';
import memoryRoute from './routes/memory.js';
import securityRoute from './routes/security.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().url().optional(),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  JWT_SECRET: z.string().min(16).default(randomBytes(32).toString('hex')),
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://localhost:3001'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
});

export const env = envSchema.parse(process.env);

export async function buildApp(): Promise<FastifyInstance> {
  const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

  const server = Fastify({
    logger: isTest ? false : { level: env.LOG_LEVEL },
  });

  // Security
  await server.register(helmet, { global: true });
  await server.register(cors, {
    origin: env.CORS_ORIGIN.split(',')
      .map((origin) => origin.trim())
      .concat(
        env.NODE_ENV === 'development' ? ['http://localhost:3003', 'http://127.0.0.1:3003'] : []
      ),
    credentials: true,
  });
  await server.register(rateLimit, {
    global: true,
    max: 200,
    timeWindow: '1 minute',
  });

  // Auth
  await server.register(jwt, {
    secret: env.JWT_SECRET,
  });

  // WebSocket
  await server.register(websocket);

  // Health check endpoints
  server.get('/health', async () => ({
    status: 'ok',
    service: 'Discord AI Bot Fastify API',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
  }));

  server.get('/health/ready', async () => ({
    status: 'ready',
    timestamp: new Date().toISOString(),
  }));

  // Core API Routes
  await server.register(authRoute, { prefix: '/api/v1/auth' });
  await server.register(guildsRoute, { prefix: '/api/v1/guilds' });
  await server.register(ticketsRoute, { prefix: '/api/v1/tickets' });
  await server.register(aiRoute, { prefix: '/api/v1/ai' });
  await server.register(knowledgeRoute, { prefix: '/api/v1/knowledge' });
  await server.register(moderationRoute, { prefix: '/api/v1/moderation' });
  await server.register(catalogRoute, { prefix: '/api/v1/catalog' });
  await server.register(webhooksRoute, { prefix: '/api/v1/webhooks' });
  await server.register(analyticsRoute, { prefix: '/api/v1/analytics' });
  await server.register(usersRoute, { prefix: '/api/v1/users' });
  await server.register(voiceRoute, { prefix: '/api/v1/voice' });
  await server.register(statsRoute, { prefix: '/api/v1/stats' });
  await server.register(memoryRoute, { prefix: '/api/v1/memory' });
  await server.register(securityRoute, { prefix: '/api/v1/security' });

  // Direct alias route /api/ai
  await server.register(aiRoute, { prefix: '/api/ai' });

  return server;
}

// Auto-start in non-test runtime
if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  buildApp()
    .then(async (server) => {
      await server.listen({ port: env.PORT, host: env.HOST });
      server.log.info(`Discord AI Bot API listening on ${env.HOST}:${env.PORT}`);
    })
    .catch((err) => {
      console.error('Fatal error starting API:', err);
      process.exit(1);
    });
}
