import type { FastifyPluginAsync } from 'fastify';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import { PERMISSIONS } from '@discord-ai/security';
import {
  conversationMemory,
  memoryService,
  MemoryType,
  sanitizeMemoryContent,
} from '@discord-ai/ai';
import { requirePermission, recordAuditMutation, notifyBotReload } from '../utils/adminContext.js';

const memoryRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/memory/:guildId - Search & list persistent memories, active/persisted sessions & settings
  fastify.get('/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const query = request.query as {
      type?: MemoryType;
      userId?: string;
      search?: string;
      limit?: string;
    };

    const items = memoryService.listMemories({
      guildId,
      ...(query.type ? { memoryType: query.type } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.search ? { search: query.search } : {}),
      limit: query.limit ? Math.min(200, Math.max(1, parseInt(query.limit, 10) || 100)) : 100,
    });

    const store = localStore.getData();
    const gc = store.guildConfig;

    return reply.send({
      items,
      sessions: conversationMemory.getPersistedSessions(guildId, 30),
      userConsents: (store.userConsents || []).filter((c) => c.guildId === guildId),
      messagingMetrics: store.messagingMetrics,
      settings: {
        ownerDiscordId: gc.ownerDiscordId ?? null,
        memoryEnabled: gc.memoryEnabled ?? true,
        memoryDefaultOptIn: gc.memoryDefaultOptIn ?? true,
        memoryRetentionDays: gc.memoryRetentionDays ?? 30,
        memoryMaxItemsPerUser: gc.memoryMaxItemsPerUser ?? 25,
        memorySemanticTopK: gc.memorySemanticTopK ?? 4,
        shortTermContextTurns: gc.shortTermContextTurns ?? 10,
        shortTermTtlMinutes: gc.shortTermTtlMinutes ?? 120,
        voiceMemoryEnabled: gc.voiceMemoryEnabled ?? true,
        streamUpdateIntervalMs: gc.streamUpdateIntervalMs ?? 850,
        streamInitialDelayMs: gc.streamInitialDelayMs ?? 500,
        streamMinChunkChars: gc.streamMinChunkChars ?? 48,
      },
    });
  });

  // POST /api/v1/memory/:guildId - Create or deduplicate/update an approved memory entry
  fastify.post('/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as {
      memoryType: MemoryType;
      category?: string;
      userId?: string | null;
      content: string;
      normalizedKey?: string;
      isApproved?: boolean;
      confidence?: number;
    };

    const check = sanitizeMemoryContent(body?.content || '');
    if (!check.safe) {
      return reply.status(400).send({ error: check.reason || 'Unsafe memory content rejected' });
    }

    const memType = body.memoryType || 'server_knowledge';
    const isAdminCurated = memType === 'owner_knowledge' || memType === 'server_knowledge';

    const res = await memoryService.upsertMemoryItem({
      guildId,
      userId: isAdminCurated ? null : (body.userId ?? null),
      memoryType: memType,
      category: body.category || 'manual',
      content: check.sanitized,
      ...(body.normalizedKey ? { normalizedKey: body.normalizedKey } : {}),
      confidence: body.confidence ?? 0.95,
      source: 'admin_dashboard',
      isApproved: body.isApproved ?? true,
      bypassConsentCheck: true,
    });

    if (!res.stored) {
      return reply.status(400).send({ error: res.reason || 'Could not store memory' });
    }

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'AiMemory',
      ...(res.item?.id ? { resourceId: res.item.id } : {}),
      after: {
        action: res.action,
        memoryType: memType,
        category: body.category || 'manual',
        userId: isAdminCurated ? null : (body.userId ?? null),
      },
      ip: request.ip,
    });

    await notifyBotReload('memory', guildId);
    return reply.send({ success: true, ...res });
  });

  // PUT /api/v1/memory/:guildId/settings - Persist memory, retention, owner ID & streaming speed settings
  fastify.put('/:guildId/settings', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as {
      ownerDiscordId?: string | null;
      memoryEnabled?: boolean;
      memoryDefaultOptIn?: boolean;
      memoryRetentionDays?: number;
      memoryMaxItemsPerUser?: number;
      memorySemanticTopK?: number;
      shortTermContextTurns?: number;
      shortTermTtlMinutes?: number;
      voiceMemoryEnabled?: boolean;
      streamUpdateIntervalMs?: number;
      streamInitialDelayMs?: number;
      streamMinChunkChars?: number;
    };

    const before = { ...localStore.getData().guildConfig };
    const patch: Record<string, any> = {};

    if (body.ownerDiscordId !== undefined)
      patch['ownerDiscordId'] = body.ownerDiscordId?.trim() || null;
    if (body.memoryEnabled !== undefined) patch['memoryEnabled'] = Boolean(body.memoryEnabled);
    if (body.memoryDefaultOptIn !== undefined)
      patch['memoryDefaultOptIn'] = Boolean(body.memoryDefaultOptIn);
    if (body.memoryRetentionDays !== undefined) {
      patch['memoryRetentionDays'] = Math.max(
        1,
        Math.min(3650, Math.round(Number(body.memoryRetentionDays)))
      );
    }
    if (body.memoryMaxItemsPerUser !== undefined) {
      patch['memoryMaxItemsPerUser'] = Math.max(
        5,
        Math.min(200, Math.round(Number(body.memoryMaxItemsPerUser)))
      );
    }
    if (body.memorySemanticTopK !== undefined) {
      patch['memorySemanticTopK'] = Math.max(
        1,
        Math.min(12, Math.round(Number(body.memorySemanticTopK)))
      );
    }
    if (body.shortTermContextTurns !== undefined) {
      patch['shortTermContextTurns'] = Math.max(
        2,
        Math.min(30, Math.round(Number(body.shortTermContextTurns)))
      );
    }
    if (body.shortTermTtlMinutes !== undefined) {
      patch['shortTermTtlMinutes'] = Math.max(
        5,
        Math.min(1440, Math.round(Number(body.shortTermTtlMinutes)))
      );
    }
    if (body.voiceMemoryEnabled !== undefined)
      patch['voiceMemoryEnabled'] = Boolean(body.voiceMemoryEnabled);
    if (body.streamUpdateIntervalMs !== undefined) {
      patch['streamUpdateIntervalMs'] = Math.max(
        250,
        Math.min(3000, Math.round(Number(body.streamUpdateIntervalMs)))
      );
    }
    if (body.streamInitialDelayMs !== undefined) {
      patch['streamInitialDelayMs'] = Math.max(
        150,
        Math.min(2000, Math.round(Number(body.streamInitialDelayMs)))
      );
    }
    if (body.streamMinChunkChars !== undefined) {
      patch['streamMinChunkChars'] = Math.max(
        16,
        Math.min(300, Math.round(Number(body.streamMinChunkChars)))
      );
    }

    const updated = localStore.updateData((d) => {
      d.guildConfig = {
        ...d.guildConfig,
        ...patch,
      };
    });

    await withDbFallback<any>(
      () =>
        prisma.guildConfig.upsert({
          where: { guildId },
          update: patch,
          create: { guildId, ...patch },
        }),
      () => updated.guildConfig
    );

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'MemoryAndStreamingSettings',
      resourceId: guildId,
      before: {
        ownerDiscordId: before.ownerDiscordId,
        memoryEnabled: before.memoryEnabled,
        memoryDefaultOptIn: before.memoryDefaultOptIn,
        memoryRetentionDays: before.memoryRetentionDays,
        memoryMaxItemsPerUser: before.memoryMaxItemsPerUser,
        memorySemanticTopK: before.memorySemanticTopK,
        shortTermContextTurns: before.shortTermContextTurns,
        shortTermTtlMinutes: before.shortTermTtlMinutes,
        voiceMemoryEnabled: before.voiceMemoryEnabled,
        streamUpdateIntervalMs: before.streamUpdateIntervalMs,
        streamInitialDelayMs: before.streamInitialDelayMs,
        streamMinChunkChars: before.streamMinChunkChars,
      },
      after: patch,
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);
    const gc = updated.guildConfig;
    return reply.send({
      success: true,
      settings: {
        ownerDiscordId: gc.ownerDiscordId ?? null,
        memoryEnabled: gc.memoryEnabled ?? true,
        memoryDefaultOptIn: gc.memoryDefaultOptIn ?? true,
        memoryRetentionDays: gc.memoryRetentionDays ?? 30,
        memoryMaxItemsPerUser: gc.memoryMaxItemsPerUser ?? 25,
        memorySemanticTopK: gc.memorySemanticTopK ?? 4,
        shortTermContextTurns: gc.shortTermContextTurns ?? 10,
        shortTermTtlMinutes: gc.shortTermTtlMinutes ?? 120,
        voiceMemoryEnabled: gc.voiceMemoryEnabled ?? true,
        streamUpdateIntervalMs: gc.streamUpdateIntervalMs ?? 850,
        streamInitialDelayMs: gc.streamInitialDelayMs ?? 500,
        streamMinChunkChars: gc.streamMinChunkChars ?? 48,
      },
    });
  });

  // PUT /api/v1/memory/:guildId/:id - Edit/approve a stored memory item
  fastify.put('/:guildId/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId, id } = request.params as { guildId: string; id: string };
    const body = request.body as {
      content?: string;
      category?: string;
      isApproved?: boolean;
      confidence?: number;
    };

    try {
      const updated = await memoryService.updateMemoryById(id, body);
      if (!updated) {
        return reply.status(404).send({ error: 'Memory item not found' });
      }

      recordAuditMutation({
        guildId,
        actor,
        action: 'CONFIG_CHANGE',
        resourceType: 'AiMemory',
        resourceId: id,
        after: {
          category: updated.category,
          isApproved: updated.isApproved,
          confidence: updated.confidence,
        },
        ip: request.ip,
      });

      await notifyBotReload('memory', guildId);
      return reply.send({ success: true, item: updated });
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || 'Could not update memory' });
    }
  });

  // DELETE /api/v1/memory/:guildId/:id - Delete a specific memory entry
  fastify.delete('/:guildId/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId, id } = request.params as { guildId: string; id: string };
    const ok = await memoryService.deleteMemoryById(id);
    if (!ok) {
      return reply.status(404).send({ error: 'Memory item not found' });
    }

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'AiMemory',
      resourceId: id,
      after: { deleted: true },
      ip: request.ip,
    });

    await notifyBotReload('memory', guildId);
    return reply.send({ success: true });
  });

  // DELETE /api/v1/memory/:guildId/user/:userId - Wipe a specific user's personal memory & sessions
  fastify.delete('/:guildId/user/:userId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId, userId } = request.params as { guildId: string; userId: string };
    const purged = await memoryService.deleteUserMemoryData(guildId, userId);

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'UserMemoryWipe',
      resourceId: userId,
      after: purged,
      ip: request.ip,
    });

    await notifyBotReload('memory', guildId);
    return reply.send({ success: true, ...purged });
  });

  // PUT /api/v1/memory/:guildId/user/:userId/consent - Toggle user memory opt-in
  fastify.put('/:guildId/user/:userId/consent', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId, userId } = request.params as { guildId: string; userId: string };
    const body = request.body as { memoryOptIn: boolean };
    await memoryService.setUserMemoryOptIn(guildId, userId, Boolean(body.memoryOptIn));

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'UserMemoryConsent',
      resourceId: userId,
      after: { memoryOptIn: Boolean(body.memoryOptIn) },
      ip: request.ip,
    });

    await notifyBotReload('memory', guildId);
    return reply.send({ success: true, memoryOptIn: Boolean(body.memoryOptIn) });
  });

  // POST /api/v1/memory/:guildId/prune - Remove expired memories now
  fastify.post('/:guildId/prune', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const pruned = await memoryService.pruneExpiredMemories(guildId);

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'AiMemoryPrune',
      resourceId: guildId,
      after: { prunedCount: pruned },
      ip: request.ip,
    });

    return reply.send({ success: true, prunedCount: pruned });
  });
};

export default memoryRoute;
