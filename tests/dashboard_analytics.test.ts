import Fastify from '../apps/api/node_modules/fastify/fastify.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ store: {} as any, online: false }));
vi.mock('@discord-ai/db', () => ({
  localStore: { getData: () => fixture.store },
  prisma: {},
  withDbFallback: async (_database: unknown, fallback: () => unknown) => fallback(),
  getDbHealthStatus: () => ({ available: false }),
  TicketStatus: {},
}));
vi.mock('../apps/api/src/utils/adminContext.js', () => ({
  fetchBotControl: async () => ({ ok: fixture.online, data: { online: fixture.online } }),
  requirePermission: vi.fn(),
  recordAuditMutation: vi.fn(),
}));
vi.mock('@discord-ai/ai', async () => ({
  ...(await import('../packages/ai/src/metrics/telemetry.js')),
  aiOrchestrator: { getHealth: () => ({}) },
}));
import analyticsRoute from '../apps/api/src/routes/analytics.js';

describe('Dashboard metric accuracy', () => {
  beforeEach(() => {
    fixture.online = false;
    const now = new Date().toISOString();
    fixture.store = {
      tickets: [
        { guildId: 'server-a', status: 'NEW' },
        { guildId: 'server-b', status: 'ESCALATION_REQUESTED' },
      ],
      aiUsageRecords: [
        { guildId: 'server-a', createdAt: now, totalTokens: 12, estimatedCost: 0.1 },
        { guildId: 'server-b', createdAt: now, totalTokens: 100, estimatedCost: 5 },
      ],
      moderationEvents: [{ guildId: 'server-b', createdAt: now }],
      guildConfig: { aiProviderConfig: { dailyCostCeiling: 10, monthlyCostCeiling: 100 } },
      telemetryTraces: ['server-a', 'server-b'].map((guildId, index) => ({
        id: guildId,
        guildId,
        path: 'kb_rag',
        success: true,
        spans: { totalMs: (index + 1) * 100 },
        model: 'model',
      })),
      serverStatsSnapshot: { guildId: 'server-b', totalMembers: 99 },
    };
  });
  async function request(url: string) {
    const app = Fastify();
    await app.register(analyticsRoute, { prefix: '/analytics' });
    try {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(200);
      return response.json();
    } finally {
      await app.close();
    }
  }
  it('reports bot connection status from the live control service', async () => {
    expect((await request('/analytics/overview?guildId=server-a')).botOnline).toBe(false);
    fixture.online = true;
    expect((await request('/analytics/overview?guildId=server-a')).botOnline).toBe(true);
  });
  it('isolates fallback tickets, AI spend, moderation, and latency to the selected server', async () => {
    const data = await request('/analytics/overview?guildId=server-a');
    expect(data).toMatchObject({
      activeTickets: 1,
      totalTickets: 1,
      escalatedTickets: 0,
      aiInteractionsToday: 1,
      aiTokensToday: 12,
      aiCostTodayUSD: 0.1,
      moderationEventsToday: 0,
      p50LatencyMs: 100,
      serverStats: null,
    });
  });
  it('filters performance traces by server while retaining unfiltered API compatibility', async () => {
    const scoped = await request('/analytics/performance?guildId=server-a');
    expect(scoped.totalTraces).toBe(1);
    expect(scoped.recent.map((trace: any) => trace.guildId)).toEqual(['server-a']);
    expect((await request('/analytics/performance')).totalTraces).toBe(2);
  });
});
