import type { FastifyPluginAsync } from 'fastify';
import { prisma, localStore, withDbFallback, ModerationAction } from '@discord-ai/db';
import { PERMISSIONS } from '@discord-ai/security';
import { z } from 'zod';
import { requirePermission, recordAuditMutation, notifyBotReload } from '../utils/adminContext.js';

const ruleSchema = z.object({
  guildId: z.string(),
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  ruleType: z.string().default('keyword'),
  pattern: z.string().optional(),
  patternFlags: z.string().optional(),
  domains: z.array(z.string()).default([]),
  keywords: z.array(z.string()).default([]),
  severity: z.number().int().min(1).max(5).default(1),
  action: z.nativeEnum(ModerationAction).default(ModerationAction.LOG_ONLY),
  exemptRoles: z.array(z.string()).default([]),
  exemptChannels: z.array(z.string()).default([]),
  confidenceThreshold: z.number().min(0).max(1).default(0.8),
  isDryRun: z.boolean().default(false),
  isEnabled: z.boolean().default(true),
});

const moderationRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/moderation/rules - List rules
  fastify.get('/rules', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_READ);
    if (!actor) return;

    const query = request.query as { guildId?: string };
    const where: any = {};
    if (query.guildId) where.guildId = query.guildId;

    const rules = await withDbFallback<any[]>(
      () => prisma.moderationRule.findMany({ where, orderBy: { severity: 'desc' } }),
      () => localStore.getData().moderationRules || []
    );

    return reply.send({ rules, total: rules.length });
  });

  // POST /api/v1/moderation/rules - Create rule
  fastify.post('/rules', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_RULES);
    if (!actor) return;

    const parse = ruleSchema.safeParse(request.body);
    if (!parse.success) return reply.status(400).send({ error: parse.error.format() });

    const d = parse.data;
    const ruleRecord = {
      id: `rule_${Date.now()}`,
      guildId: d.guildId,
      name: d.name,
      description: d.description ?? null,
      ruleType: d.ruleType,
      pattern: d.pattern ?? null,
      patternFlags: d.patternFlags ?? null,
      domains: d.domains,
      keywords: d.keywords,
      severity: d.severity,
      action: d.action,
      exemptRoles: d.exemptRoles,
      exemptChannels: d.exemptChannels,
      isDryRun: d.isDryRun,
      isEnabled: d.isEnabled,
    };

    localStore.updateData((s) => {
      if (!s.moderationRules) s.moderationRules = [];
      s.moderationRules.unshift(ruleRecord);
    });

    void withDbFallback(
      () =>
        prisma.moderationRule.create({
          data: {
            id: ruleRecord.id,
            guildId: d.guildId,
            name: d.name,
            description: d.description ?? null,
            ruleType: d.ruleType,
            pattern: d.pattern ?? null,
            patternFlags: d.patternFlags ?? null,
            domains: d.domains,
            keywords: d.keywords,
            severity: d.severity,
            action: d.action,
            exemptRoles: d.exemptRoles,
            exemptChannels: d.exemptChannels,
            confidenceThreshold: d.confidenceThreshold,
            isDryRun: d.isDryRun,
            isEnabled: d.isEnabled,
          },
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId: d.guildId,
      actor,
      action: 'MOD_ACTION',
      resourceType: 'ModerationRule',
      resourceId: ruleRecord.id,
      after: ruleRecord,
      ip: request.ip,
    });

    await notifyBotReload('all', d.guildId);
    return reply.status(201).send(ruleRecord);
  });

  // PUT /api/v1/moderation/rules/:id - Update rule
  fastify.put('/rules/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_RULES);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as any;
    const beforeRule = (localStore.getData().moderationRules || []).find((r) => r.id === id);

    let updatedRule: any = null;
    localStore.updateData((s) => {
      const idx = (s.moderationRules || []).findIndex((r) => r.id === id);
      if (idx >= 0) {
        s.moderationRules[idx] = { ...s.moderationRules[idx], ...body };
        updatedRule = s.moderationRules[idx];
      }
    });

    const dbRes = await withDbFallback(
      () => prisma.moderationRule.update({ where: { id }, data: body }),
      () => updatedRule
    );

    recordAuditMutation({
      guildId: updatedRule?.guildId || localStore.getData().guildConfig.guildId,
      actor,
      action: 'MOD_ACTION',
      resourceType: 'ModerationRule',
      resourceId: id,
      before: beforeRule || {},
      after: body,
      ip: request.ip,
    });

    await notifyBotReload('all', updatedRule?.guildId);
    return reply.send(dbRes || { id, ...body });
  });

  // DELETE /api/v1/moderation/rules/:id - Delete rule
  fastify.delete('/rules/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_RULES);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const beforeRule = (localStore.getData().moderationRules || []).find((r) => r.id === id);
    localStore.updateData((s) => {
      s.moderationRules = (s.moderationRules || []).filter((r) => r.id !== id);
    });
    void withDbFallback(
      () => prisma.moderationRule.delete({ where: { id } }),
      () => undefined
    );

    recordAuditMutation({
      guildId: beforeRule?.guildId || localStore.getData().guildConfig.guildId,
      actor,
      action: 'MOD_ACTION',
      resourceType: 'ModerationRule',
      resourceId: id,
      before: beforeRule || {},
      after: { deleted: true },
      ip: request.ip,
    });

    await notifyBotReload('all');
    return reply.send({ success: true, deletedId: id });
  });

  // POST /api/v1/moderation/test - Dry run a rule against text
  fastify.post('/test', async (request, reply) => {
    const body = request.body as { guildId: string; text: string; ruleId?: string };
    if (!body?.text || !body?.guildId) {
      return reply.status(400).send({ error: 'guildId and text are required' });
    }

    const rules = await withDbFallback<any[]>(
      () => {
        const where: any = { guildId: body.guildId, isEnabled: true };
        if (body.ruleId) where.id = body.ruleId;
        return prisma.moderationRule.findMany({ where });
      },
      () =>
        (localStore.getData().moderationRules || []).filter(
          (r) => r.isEnabled && (!body.ruleId || r.id === body.ruleId)
        )
    );

    const matches: Array<{ ruleName: string; action: string; matched: string }> = [];

    for (const rule of rules) {
      for (const kw of rule.keywords || []) {
        if (body.text.toLowerCase().includes(kw.toLowerCase())) {
          matches.push({ ruleName: rule.name, action: rule.action, matched: kw });
          break;
        }
      }
      for (const dom of rule.domains || []) {
        if (body.text.toLowerCase().includes(dom.toLowerCase())) {
          matches.push({ ruleName: rule.name, action: rule.action, matched: dom });
          break;
        }
      }
      if (rule.pattern) {
        try {
          const regex = new RegExp(rule.pattern, rule.patternFlags || 'i');
          if (regex.test(body.text)) {
            matches.push({ ruleName: rule.name, action: rule.action, matched: rule.pattern });
          }
        } catch {
          // ignore malformed regex
        }
      }
    }

    return reply.send({
      testedText: body.text,
      matched: matches.length > 0,
      matches,
    });
  });

  // GET /api/v1/moderation/events - Audit log of moderation events
  fastify.get('/events', async (request, reply) => {
    const query = request.query as { guildId?: string; limit?: string; offset?: string };
    const where: any = {};
    if (query.guildId) where.guildId = query.guildId;

    const take = query.limit ? parseInt(query.limit, 10) : 50;
    const skip = query.offset ? parseInt(query.offset, 10) : 0;

    const res = await withDbFallback(
      async () => {
        const [events, total] = await Promise.all([
          prisma.moderationEvent.findMany({
            where,
            take,
            skip,
            orderBy: { createdAt: 'desc' },
            include: { rule: { select: { name: true } }, appeals: true },
          }),
          prisma.moderationEvent.count({ where }),
        ]);
        return { events, total };
      },
      () => {
        const events = localStore.getData().moderationEvents || [];
        return { events: events.slice(skip, skip + take), total: events.length };
      }
    );

    return reply.send({ ...res, limit: take, offset: skip });
  });

  // POST /api/v1/moderation/events/:id/reverse - Reverse / appeal action
  fastify.post('/events/:id/reverse', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_APPEALS);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as { reversedBy?: string; reason?: string };
    const who = body.reversedBy || actor.username;

    localStore.updateData((s) => {
      const ev = (s.moderationEvents || []).find((e: any) => e.id === id);
      if (ev) {
        ev.isReversed = true;
        ev.reversedAt = new Date().toISOString();
        ev.reversedBy = who;
      }
    });

    const event = await withDbFallback(
      () =>
        prisma.moderationEvent.update({
          where: { id },
          data: {
            isReversed: true,
            reversedAt: new Date(),
            reversedBy: who,
          },
        }),
      () => (localStore.getData().moderationEvents || []).find((e: any) => e.id === id)
    );

    recordAuditMutation({
      actor,
      action: 'MOD_APPEAL',
      resourceType: 'ModerationEvent',
      resourceId: id,
      after: { isReversed: true, reversedBy: who },
      ip: request.ip,
    });

    return reply.send(event);
  });
};

export default moderationRoute;
