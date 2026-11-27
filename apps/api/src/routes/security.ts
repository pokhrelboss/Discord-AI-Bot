import type { FastifyPluginAsync } from 'fastify';
import {
  createDefaultSecurityConfig,
  localStore,
  SecurityConfig,
  SecurityWhitelistScope,
} from '@discord-ai/db';
import { PERMISSIONS } from '@discord-ai/security';
import { z } from 'zod';
import {
  fetchBotControl,
  notifyBotReload,
  recordAuditMutation,
  requirePermission,
} from '../utils/adminContext.js';

const WHITELIST_SCOPES = [
  'all',
  'ban',
  'kick',
  'channel',
  'role',
  'bot',
  'webhook',
  'guild',
  'emoji',
  'prune',
  'mention',
  'raid',
] as const;

const whitelistEntrySchema = z.object({
  targetId: z.string().regex(/^\d{15,22}$/),
  targetType: z.enum(['user', 'role']).default('user'),
  permissions: z.array(z.enum(WHITELIST_SCOPES)).min(1).default(['all']),
  label: z.string().max(100).nullable().optional(),
  addedBy: z.string().nullable().optional(),
  addedAt: z.string().optional(),
});

const modulesSchema = z
  .object({
    antiBan: z.boolean(),
    antiKick: z.boolean(),
    antiChannelCreate: z.boolean(),
    antiChannelDelete: z.boolean(),
    antiChannelUpdate: z.boolean(),
    antiRoleCreate: z.boolean(),
    antiRoleDelete: z.boolean(),
    antiRoleUpdate: z.boolean(),
    antiBotAdd: z.boolean(),
    antiWebhook: z.boolean(),
    antiGuildUpdate: z.boolean(),
    antiEmojiSticker: z.boolean(),
    antiPrune: z.boolean(),
    antiMentionEveryone: z.boolean(),
    antiRaidJoinGate: z.boolean(),
    antiAltAccount: z.boolean(),
    antiLinkInvite: z.boolean(),
  })
  .partial();

const securitySettingsSchema = z.object({
  enabled: z.boolean().optional(),
  panicMode: z.boolean().optional(),
  punishment: z.enum(['quarantine', 'ban', 'kick', 'strip_roles', 'timeout']).optional(),
  actionThreshold: z.number().int().min(1).max(10).optional(),
  windowSeconds: z.number().int().min(5).max(120).optional(),
  autoRestore: z.boolean().optional(),
  quarantineRoleId: z.string().nullable().optional(),
  quarantineRestoreRoles: z.boolean().optional(),
  logsChannelId: z.string().nullable().optional(),
  extraOwnerIds: z.array(z.string().regex(/^\d{15,22}$/)).optional(),
  whitelistEntries: z.array(whitelistEntrySchema).optional(),
  raidThresholdCount: z.number().int().min(3).max(50).optional(),
  raidWindowSeconds: z.number().int().min(5).max(60).optional(),
  raidAction: z.enum(['quarantine', 'kick', 'ban', 'lockdown']).optional(),
  minAccountAgeDays: z.number().int().min(0).max(365).optional(),
  antiAltAction: z.enum(['quarantine', 'kick', 'ban']).optional(),
  maxMentionsPerMessage: z.number().int().min(2).max(50).optional(),
  allowedInviteCodes: z.array(z.string().max(64)).optional(),
  allowedLinkDomains: z.array(z.string().max(128)).optional(),
  vanityCodeBackup: z.string().max(64).nullable().optional(),
  modules: modulesSchema.optional(),
});

function buildNormalizedSecurityConfig(): SecurityConfig {
  const defaults = createDefaultSecurityConfig();
  const raw = localStore.getData().guildConfig.securityConfig;
  if (!raw) return defaults;
  return {
    ...defaults,
    ...raw,
    modules: {
      ...defaults.modules,
      ...(raw.modules || {}),
    },
  };
}

const securityRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/security/settings/:guildId
  fastify.get('/settings/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_READ);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const cfg = buildNormalizedSecurityConfig();
    const store = localStore.getData();
    const quarantinedUsers = (store.quarantinedUsers || []).filter(
      (q) => !guildId || q.guildId === guildId
    );
    const events = (store.securityEvents || []).filter(
      (e) => !guildId || e.guildId === guildId
    );

    const moduleValues = Object.values(cfg.modules);
    return reply.send({
      guildId,
      securityConfig: cfg,
      quarantinedUsers,
      summary: {
        activeModules: moduleValues.filter(Boolean).length,
        totalModules: moduleValues.length,
        whitelistedCount: cfg.whitelistEntries.length,
        extraOwnerCount: cfg.extraOwnerIds.length,
        quarantinedCount: quarantinedUsers.length,
        totalAlerts: events.length,
        criticalAlerts: events.filter((e) => e.severity === 'critical').length,
      },
    });
  });

  // PUT /api/v1/security/settings/:guildId
  fastify.put('/settings/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const parse = securitySettingsSchema.safeParse(request.body || {});
    if (!parse.success) {
      return reply.status(400).send({ error: parse.error.format() });
    }

    const d = parse.data;
    const before = buildNormalizedSecurityConfig();
    let updatedCfg: SecurityConfig = before;

    localStore.updateData((s) => {
      const current = s.guildConfig.securityConfig || createDefaultSecurityConfig();
      const merged: SecurityConfig = {
        ...current,
        ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
        ...(d.panicMode !== undefined ? { panicMode: d.panicMode } : {}),
        ...(d.punishment !== undefined ? { punishment: d.punishment } : {}),
        ...(d.actionThreshold !== undefined ? { actionThreshold: d.actionThreshold } : {}),
        ...(d.windowSeconds !== undefined ? { windowSeconds: d.windowSeconds } : {}),
        ...(d.autoRestore !== undefined ? { autoRestore: d.autoRestore } : {}),
        ...(d.quarantineRoleId !== undefined ? { quarantineRoleId: d.quarantineRoleId } : {}),
        ...(d.quarantineRestoreRoles !== undefined
          ? { quarantineRestoreRoles: d.quarantineRestoreRoles }
          : {}),
        ...(d.logsChannelId !== undefined ? { logsChannelId: d.logsChannelId } : {}),
        ...(d.extraOwnerIds !== undefined ? { extraOwnerIds: d.extraOwnerIds } : {}),
        ...(d.whitelistEntries !== undefined
          ? {
              whitelistEntries: d.whitelistEntries.map((w) => ({
                targetId: w.targetId,
                targetType: w.targetType,
                permissions: w.permissions as SecurityWhitelistScope[],
                label: w.label ?? null,
                addedBy: w.addedBy ?? actor.userId,
                addedAt: w.addedAt || new Date().toISOString(),
              })),
            }
          : {}),
        ...(d.raidThresholdCount !== undefined
          ? { raidThresholdCount: d.raidThresholdCount }
          : {}),
        ...(d.raidWindowSeconds !== undefined ? { raidWindowSeconds: d.raidWindowSeconds } : {}),
        ...(d.raidAction !== undefined ? { raidAction: d.raidAction } : {}),
        ...(d.minAccountAgeDays !== undefined ? { minAccountAgeDays: d.minAccountAgeDays } : {}),
        ...(d.antiAltAction !== undefined ? { antiAltAction: d.antiAltAction } : {}),
        ...(d.maxMentionsPerMessage !== undefined
          ? { maxMentionsPerMessage: d.maxMentionsPerMessage }
          : {}),
        ...(d.allowedInviteCodes !== undefined
          ? { allowedInviteCodes: d.allowedInviteCodes }
          : {}),
        ...(d.allowedLinkDomains !== undefined
          ? { allowedLinkDomains: d.allowedLinkDomains }
          : {}),
        ...(d.vanityCodeBackup !== undefined ? { vanityCodeBackup: d.vanityCodeBackup } : {}),
        modules: {
          ...current.modules,
          ...(d.modules
            ? (Object.fromEntries(
                Object.entries(d.modules).filter(([, v]) => typeof v === 'boolean')
              ) as Partial<SecurityConfig['modules']>)
            : {}),
        },
      };
      s.guildConfig.securityConfig = merged;
      updatedCfg = merged;
    });

    recordAuditMutation({
      guildId,
      actor,
      action: 'SECURITY_CONFIG_UPDATED',
      resourceType: 'SecurityConfig',
      resourceId: guildId,
      before,
      after: updatedCfg,
      ip: request.ip,
    });

    await notifyBotReload('security', guildId);
    return reply.send({ ok: true, guildId, securityConfig: updatedCfg });
  });

  // GET /api/v1/security/events
  fastify.get('/events', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_READ);
    if (!actor) return;

    const q = request.query as {
      guildId?: string;
      module?: string;
      severity?: string;
      limit?: string;
    };
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 100));
    let events = localStore.getData().securityEvents || [];
    if (q.guildId) events = events.filter((e) => !e.guildId || e.guildId === q.guildId);
    if (q.module) events = events.filter((e) => e.module === q.module);
    if (q.severity) events = events.filter((e) => e.severity === q.severity);

    return reply.send({ events: events.slice(0, limit), total: events.length });
  });

  // POST /api/v1/security/panic/:guildId
  fastify.post('/panic/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_ACTION);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = (request.body || {}) as { enabled?: boolean; reason?: string };
    const enabled = Boolean(body.enabled);
    const reason = body.reason?.trim() || 'Emergency Panic Toggle via Dashboard';

    localStore.updateData((s) => {
      const cfg = s.guildConfig.securityConfig || createDefaultSecurityConfig();
      cfg.panicMode = enabled;
      s.guildConfig.securityConfig = cfg;
    });

    const botRes = await fetchBotControl('/security/panic', 5000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId, enabled, actorId: actor.userId, reason }),
    });

    recordAuditMutation({
      guildId,
      actor,
      action: enabled ? 'SECURITY_PANIC_ENABLED' : 'SECURITY_PANIC_DISABLED',
      resourceType: 'SecurityPanic',
      resourceId: guildId,
      after: { panicMode: enabled, reason, botSynced: botRes.ok },
      ip: request.ip,
    });

    return reply.send({
      ok: true,
      panicMode: enabled,
      botSynced: botRes.ok,
      lockedChannels: botRes.data?.lockedChannels ?? 0,
    });
  });

  // POST /api/v1/security/quarantine/:guildId
  fastify.post('/quarantine/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_ACTION);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = (request.body || {}) as { userId?: string; reason?: string };
    const userId = body.userId?.trim();
    if (!userId || !/^\d{15,22}$/.test(userId)) {
      return reply.status(400).send({ error: 'Valid Discord userId is required.' });
    }

    const botRes = await fetchBotControl('/security/quarantine', 5000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guildId,
        userId,
        actorId: actor.userId,
        reason: body.reason?.trim() || 'Quarantined via Dashboard',
      }),
    });

    if (botRes.status === 0) {
      return reply.status(503).send({ error: 'Bot control server is offline.' });
    }
    if (!botRes.ok || botRes.data?.ok === false) {
      return reply.status(400).send({ error: botRes.data?.error || 'Could not quarantine user.' });
    }
    return reply.send(botRes.data);
  });

  // POST /api/v1/security/unquarantine/:guildId/:userId
  fastify.post('/unquarantine/:guildId/:userId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.MODERATION_ACTION);
    if (!actor) return;

    const { guildId, userId } = request.params as { guildId: string; userId: string };
    const botRes = await fetchBotControl('/security/unquarantine', 5000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId, userId, actorId: actor.userId }),
    });

    if (botRes.status === 0) {
      return reply.status(503).send({ error: 'Bot control server is offline.' });
    }
    if (!botRes.ok || botRes.data?.ok === false) {
      return reply.status(400).send({ error: botRes.data?.error || 'Could not release user.' });
    }
    return reply.send(botRes.data);
  });

  // POST /api/v1/security/whitelist/:guildId
  fastify.post('/whitelist/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = (request.body || {}) as {
      action?: 'add' | 'remove';
      targetId?: string;
      targetType?: 'user' | 'role';
      permissions?: SecurityWhitelistScope[];
      label?: string;
    };
    const targetId = body.targetId?.trim();
    if (!targetId || !/^\d{15,22}$/.test(targetId)) {
      return reply.status(400).send({ error: 'Valid Discord user or role ID is required.' });
    }

    let nextCfg = buildNormalizedSecurityConfig();
    localStore.updateData((s) => {
      const cfg = s.guildConfig.securityConfig || createDefaultSecurityConfig();
      if (body.action === 'remove') {
        cfg.whitelistEntries = (cfg.whitelistEntries || []).filter((e) => e.targetId !== targetId);
      } else {
        const targetType = body.targetType === 'role' ? 'role' : 'user';
        const filtered = (cfg.whitelistEntries || []).filter(
          (e) => !(e.targetId === targetId && e.targetType === targetType)
        );
        const scopes =
          Array.isArray(body.permissions) && body.permissions.length > 0
            ? body.permissions
            : (['all'] as SecurityWhitelistScope[]);
        filtered.unshift({
          targetId,
          targetType,
          permissions: scopes,
          label: body.label || null,
          addedBy: actor.userId,
          addedAt: new Date().toISOString(),
        });
        cfg.whitelistEntries = filtered;
      }
      s.guildConfig.securityConfig = cfg;
      nextCfg = cfg;
    });

    recordAuditMutation({
      guildId,
      actor,
      action: body.action === 'remove' ? 'SECURITY_WHITELIST_REMOVED' : 'SECURITY_WHITELIST_ADDED',
      resourceType: 'SecurityWhitelist',
      resourceId: targetId,
      after: { targetId, targetType: body.targetType, permissions: body.permissions },
      ip: request.ip,
    });

    await notifyBotReload('security', guildId);
    return reply.send({ ok: true, whitelistEntries: nextCfg.whitelistEntries });
  });

  // POST /api/v1/security/extraowner/:guildId
  fastify.post('/extraowner/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = (request.body || {}) as { action?: 'add' | 'remove'; userId?: string };
    const userId = body.userId?.trim();
    if (!userId || !/^\d{15,22}$/.test(userId)) {
      return reply.status(400).send({ error: 'Valid Discord user ID is required.' });
    }

    let extraOwnerIds: string[] = [];
    localStore.updateData((s) => {
      const cfg = s.guildConfig.securityConfig || createDefaultSecurityConfig();
      const set = new Set(cfg.extraOwnerIds || []);
      if (body.action === 'remove') set.delete(userId);
      else set.add(userId);
      cfg.extraOwnerIds = Array.from(set);
      s.guildConfig.securityConfig = cfg;
      extraOwnerIds = cfg.extraOwnerIds;
    });

    recordAuditMutation({
      guildId,
      actor,
      action: body.action === 'remove' ? 'SECURITY_EXTRAOWNER_REMOVED' : 'SECURITY_EXTRAOWNER_ADDED',
      resourceType: 'SecurityExtraOwner',
      resourceId: userId,
      after: { userId, action: body.action || 'add' },
      ip: request.ip,
    });

    await notifyBotReload('security', guildId);
    return reply.send({ ok: true, extraOwnerIds });
  });
};

export default securityRoute;
