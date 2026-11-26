import type { FastifyPluginAsync } from 'fastify';
import {
  prisma,
  localStore,
  withDbFallback,
  getDbHealthStatus,
  TicketStatus,
} from '@discord-ai/db';
import { PERMISSIONS } from '@discord-ai/security';
import { aggregateTelemetry, aiOrchestrator } from '@discord-ai/ai';
import { requirePermission, recordAuditMutation, fetchBotControl } from '../utils/adminContext.js';

const analyticsRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/analytics/overview - Real dashboard overview KPI metrics + server stats summary
  fastify.get('/overview', async (request, reply) => {
    const query = request.query as { guildId?: string };
    const where: any = {};
    if (query.guildId) where.guildId = query.guildId;

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const overviewData = await withDbFallback(
      async () => {
        const [
          activeTickets,
          escalatedTickets,
          totalTickets,
          aiRecordsToday,
          moderationEventsToday,
          guildConfig,
        ] = await Promise.all([
          prisma.ticket.count({
            where: {
              ...where,
              status: {
                in: [
                  TicketStatus.NEW,
                  TicketStatus.AI_ACTIVE,
                  TicketStatus.WAITING_CUSTOMER,
                  TicketStatus.ESCALATION_REQUESTED,
                  TicketStatus.STAFF_CLAIMED,
                ],
              },
            },
          }),
          prisma.ticket.count({
            where: {
              ...where,
              status: TicketStatus.ESCALATION_REQUESTED,
            },
          }),
          prisma.ticket.count({ where }),
          prisma.aiUsageRecord.findMany({
            where: {
              ...where,
              createdAt: { gte: startOfToday },
            },
          }),
          prisma.moderationEvent.count({
            where: {
              ...where,
              createdAt: { gte: startOfToday },
            },
          }),
          query.guildId
            ? prisma.guildConfig.findUnique({
                where: { guildId: query.guildId },
                include: { aiProviderConfig: true },
              })
            : null,
        ]);

        const totalCostToday = aiRecordsToday.reduce((sum, r) => sum + r.estimatedCost, 0);
        const totalTokensToday = aiRecordsToday.reduce((sum, r) => sum + r.totalTokens, 0);

        return {
          activeTickets,
          escalatedTickets,
          totalTickets,
          aiInteractionsToday: aiRecordsToday.length,
          aiTokensToday: totalTokensToday,
          aiCostTodayUSD: Number(totalCostToday.toFixed(4)),
          moderationEventsToday,
          killSwitches: {
            aiKillSwitch: guildConfig?.aiKillSwitch ?? false,
            salesKillSwitch: guildConfig?.salesKillSwitch ?? false,
            moderationKillSwitch: guildConfig?.moderationKillSwitch ?? false,
            dmKillSwitch: guildConfig?.dmKillSwitch ?? false,
          },
          budget: {
            dailyCeiling: guildConfig?.aiProviderConfig?.dailyCostCeiling ?? 10,
            monthlyCeiling: guildConfig?.aiProviderConfig?.monthlyCostCeiling ?? 100,
            currentDayCost: guildConfig?.aiProviderConfig?.currentDayCost ?? totalCostToday,
            currentMonthCost: guildConfig?.aiProviderConfig?.currentMonthCost ?? totalCostToday,
          },
        };
      },
      () => {
        const store = localStore.getData();
        const belongsToGuild = (record: { guildId?: string }) =>
          !query.guildId || record.guildId === query.guildId;
        const tickets = (store.tickets || []).filter(belongsToGuild);
        const activeTickets = tickets.filter((t: any) =>
          [
            'NEW',
            'AI_ACTIVE',
            'WAITING_CUSTOMER',
            'ESCALATION_REQUESTED',
            'STAFF_CLAIMED',
          ].includes(t.status)
        ).length;
        const escalatedTickets = tickets.filter(
          (t: any) => t.status === 'ESCALATION_REQUESTED'
        ).length;

        const todayRecords = (store.aiUsageRecords || []).filter(
          (r: any) => belongsToGuild(r) && new Date(r.createdAt) >= startOfToday
        );
        const totalCostToday = todayRecords.reduce(
          (s: number, r: any) => s + (r.estimatedCost || 0),
          0
        );
        const totalTokensToday = todayRecords.reduce(
          (s: number, r: any) => s + (r.totalTokens || 0),
          0
        );
        const modToday = (store.moderationEvents || []).filter(
          (m: any) => belongsToGuild(m) && new Date(m.createdAt) >= startOfToday
        ).length;

        return {
          activeTickets,
          escalatedTickets,
          totalTickets: tickets.length,
          aiInteractionsToday: todayRecords.length,
          aiTokensToday: totalTokensToday,
          aiCostTodayUSD: Number(totalCostToday.toFixed(4)),
          moderationEventsToday: modToday,
          killSwitches: {
            aiKillSwitch: store.guildConfig.aiKillSwitch,
            salesKillSwitch: store.guildConfig.salesKillSwitch,
            moderationKillSwitch: store.guildConfig.moderationKillSwitch,
            dmKillSwitch: store.guildConfig.dmKillSwitch,
          },
          budget: {
            dailyCeiling: store.guildConfig.aiProviderConfig.dailyCostCeiling,
            monthlyCeiling: store.guildConfig.aiProviderConfig.monthlyCostCeiling,
            currentDayCost: store.guildConfig.aiProviderConfig.currentDayCost,
            currentMonthCost: store.guildConfig.aiProviderConfig.currentMonthCost,
          },
        };
      }
    );

    const store = localStore.getData();
    const traces = (store.telemetryTraces || []).filter(
      (trace) => !query.guildId || trace.guildId === query.guildId
    );
    const perf = aggregateTelemetry(traces);
    const bot = await fetchBotControl('/status', 1200);
    const stats = store.serverStatsSnapshot;

    return reply.send({
      timestamp: new Date().toISOString(),
      botOnline: bot.ok && Boolean(bot.data?.online),
      voiceStatus: store.voiceRuntime?.status || 'disconnected',
      p50LatencyMs: perf.overall.p50FirstVisibleMs || perf.overall.p50TotalMs,
      serverStats: stats && (!query.guildId || stats.guildId === query.guildId) ? stats : null,
      messagingMetrics: store.messagingMetrics || null,
      errorCount: (store.errorLogs || []).length,
      ...overviewData,
    });
  });

  // GET /api/v1/analytics/performance - Monotonic p50/p95 telemetry & trace explorer
  fastify.get('/performance', async (request, reply) => {
    const store = localStore.getData();
    const { guildId } = request.query as { guildId?: string };
    const traces = (store.telemetryTraces || []).filter(
      (trace) => !guildId || trace.guildId === guildId
    );
    const aggregated = aggregateTelemetry(traces);

    return reply.send({
      ...aggregated,
      totalTraces: traces.length,
      messagingMetrics: store.messagingMetrics || null,
      providerHealth: aiOrchestrator.getHealth(),
      dbHealth: getDbHealthStatus(),
      activeModel:
        store.guildConfig.aiProviderConfig.fastModelId ||
        store.guildConfig.aiProviderConfig.modelId,
      strongModel:
        store.guildConfig.aiProviderConfig.strongModelId ||
        store.guildConfig.aiProviderConfig.modelId,
      activeProvider: store.guildConfig.aiProviderConfig.providerName,
    });
  });

  // GET /api/v1/analytics/audit - Searchable audit logs
  fastify.get('/audit', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.AUDIT_READ);
    if (!actor) return;

    const query = request.query as {
      guildId?: string;
      limit?: string;
      offset?: string;
      action?: string;
      actorId?: string;
      search?: string;
    };
    const where: any = {};
    if (query.guildId) where.guildId = query.guildId;
    if (query.action) where.action = query.action;
    if (query.actorId) where.actorId = query.actorId;

    const take = query.limit ? parseInt(query.limit, 10) : 50;
    const skip = query.offset ? parseInt(query.offset, 10) : 0;
    const q = query.search?.trim().toLowerCase() || '';

    const result = await withDbFallback(
      async () => {
        const [logs, total] = await Promise.all([
          prisma.auditLog.findMany({
            where,
            take: q ? 200 : take,
            skip: q ? 0 : skip,
            orderBy: { createdAt: 'desc' },
          }),
          prisma.auditLog.count({ where }),
        ]);
        if (!q) return { logs, total };
        const filtered = logs.filter((l: any) => JSON.stringify(l).toLowerCase().includes(q));
        return { logs: filtered.slice(skip, skip + take), total: filtered.length };
      },
      () => {
        let logs = localStore.getData().auditLogs || [];
        if (query.action) logs = logs.filter((l: any) => l.action === query.action);
        if (query.actorId) logs = logs.filter((l: any) => l.actorId === query.actorId);
        if (q) logs = logs.filter((l: any) => JSON.stringify(l).toLowerCase().includes(q));
        return { logs: logs.slice(skip, skip + take), total: logs.length };
      }
    );

    return reply.send({ ...result, limit: take, offset: skip });
  });

  // GET /api/v1/analytics/errors - Searchable structured runtime error/rate-limit logs
  fastify.get('/errors', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.ERRORS_READ);
    if (!actor) return;

    const query = request.query as {
      source?: string;
      level?: string;
      search?: string;
      limit?: string;
    };
    let errors = localStore.getData().errorLogs || [];
    if (query.source) errors = errors.filter((e) => e.source === query.source);
    if (query.level) errors = errors.filter((e) => e.level === query.level);
    if (query.search?.trim()) {
      const q = query.search.trim().toLowerCase();
      errors = errors.filter(
        (e) =>
          e.message.toLowerCase().includes(q) ||
          (e.code || '').toLowerCase().includes(q) ||
          e.source.toLowerCase().includes(q)
      );
    }
    const take = query.limit ? parseInt(query.limit, 10) : 100;
    return reply.send({ errors: errors.slice(0, take), total: errors.length });
  });

  // DELETE /api/v1/analytics/errors - Clear resolved runtime error log buffer
  fastify.delete('/errors', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const prevCount = (localStore.getData().errorLogs || []).length;
    localStore.updateData((d) => {
      d.errorLogs = [];
    });

    recordAuditMutation({
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'ErrorLogs',
      after: { clearedCount: prevCount },
      ip: request.ip,
    });

    return reply.send({ success: true, clearedCount: prevCount });
  });
};

export default analyticsRoute;
