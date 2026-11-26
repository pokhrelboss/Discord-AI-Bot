import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';

// Mock database operations for Fastify API route unit/integration testing
vi.mock('@discord-ai/db', async () => {
  const actual = await vi.importActual<any>('@discord-ai/db');
  return {
    ...actual,
    prisma: {
      webhookReceipt: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi
          .fn()
          .mockResolvedValue({ id: 'wh_1', idempotencyKey: 'idem_key_2', signatureValid: true }),
      },
      staffSession: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'session_1',
          userId: 'admin_dev_1',
          username: 'Discord AI Bot Administrator',
          sessionToken: 'test_token',
        }),
      },
      ticket: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockResolvedValue({ id: 't_1', ticketNumber: 1 }),
      },
      guildConfig: {
        findUnique: vi.fn().mockResolvedValue({
          guildId: '900000000000000001',
          aiKillSwitch: false,
          salesKillSwitch: false,
          moderationKillSwitch: false,
          dmKillSwitch: false,
        }),
      },
      aiUsageRecord: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: 'ai_1' }),
      },
      moderationEvent: {
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn(async (callback: any) =>
        callback({
          ticket: {
            create: vi.fn().mockResolvedValue({ id: 't_1', ticketNumber: 1 }),
          },
          ticketEvent: {
            create: vi.fn().mockResolvedValue({ id: 'te_1' }),
          },
          auditLog: {
            create: vi.fn().mockResolvedValue({ id: 'al_1' }),
          },
        })
      ),
    },
  };
});

import { buildApp } from '../apps/api/src/index.js';

describe('Fastify REST API Integration Tests', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns 200 and healthy status payload', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.status).toBe('ok');
    expect(body.service).toBe('Discord AI Bot Fastify API');
    expect(body.version).toBe('1.0.0');
    expect(body.timestamp).toBeDefined();
  });

  it('GET /health/ready returns 200 ready state', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health/ready',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.status).toBe('ready');
  });

  it('GET /api/v1/auth/me returns default staff session in dev environment', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.authenticated).toBe(true);
    expect(body.user.role).toBe('ADMIN');
    expect(body.user.username).toBe('Discord AI Bot Administrator');
  });

  it('POST /api/v1/ai/ask rejects invalid input with 400 Bad Request', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/ai/ask',
      payload: {
        // Missing required 'guildId' and 'question'
      },
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.payload);
    expect(body.error).toBeDefined();
  });

  it('POST /api/v1/tickets rejects invalid ticket creation schema with 400', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/tickets',
      payload: {
        // Missing required 'guildId' and 'ownerId'
      },
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.payload);
    expect(body.error).toBeDefined();
  });

  it('GET /api/v1/analytics/overview returns real KPI statistics payload', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/overview',
      query: { guildId: '900000000000000001' },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body.botOnline).toBe(false); // Isolated tests have no live Discord control service.
    expect(body.activeTickets).toBeDefined();
    expect(body.killSwitches).toBeDefined();
    expect(body.budget).toBeDefined();
  });

  it('POST /api/v1/webhooks/bot/orders verifies valid HMAC signature and rejects forged payloads', async () => {
    const secret = process.env.BOT_WEBSITE_SECRET || 'bot_webhook_secret_default';
    const payload = { orderId: 'ord_12345', amount: 49.99, status: 'completed' };
    const rawBody = JSON.stringify(payload);

    const validSignature = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    // Test with invalid signature -> 401 Unauthorized
    const forgedResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/bot/orders',
      headers: {
        'x-bot-signature': 'tampered_invalid_signature',
        'x-idempotency-key': 'idem_key_1',
      },
      payload,
    });

    expect(forgedResponse.statusCode).toBe(401);
    const forgedBody = JSON.parse(forgedResponse.payload);
    expect(forgedBody.status).toBe('unauthorized');

    // Test with valid signature -> 200 OK
    const validResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/bot/orders',
      headers: {
        'x-bot-signature': validSignature,
        'x-idempotency-key': 'idem_key_2',
      },
      payload,
    });

    expect(validResponse.statusCode).toBe(200);
    const validBody = JSON.parse(validResponse.payload);
    expect(validBody.status).toBe('success');
    expect(validBody.processed).toBe(true);
  });
});
