import type { FastifyPluginAsync } from 'fastify';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import { encrypt, maskSecret, PERMISSIONS } from '@discord-ai/security';
import { conversationMemory } from '@discord-ai/ai';
import {
  BOT_CONTROL_URL,
  buildBotInviteUrl,
  fetchBotControl,
  syncGuildConfigIfMoved,
  requirePermission,
  recordAuditMutation,
  notifyBotReload,
} from '../utils/adminContext.js';

const guildsRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/guilds/active - Active guild id, available servers, invite URL & live bot channels/roles/stats
  fastify.get('/active', async (_request, reply) => {
    const statusRes = await fetchBotControl('/status', 2500);
    const botStatus: any = statusRes.ok ? statusRes.data : null;

    if (botStatus) {
      await syncGuildConfigIfMoved(botStatus);
    }

    const store = localStore.getData();
    const activeGuildId =
      botStatus?.activeGuildId &&
      Array.isArray(botStatus?.guilds) &&
      !botStatus.guilds.some((g: any) => g.id === store.guildConfig.guildId)
        ? botStatus.activeGuildId
        : store.guildConfig.guildId || process.env['DISCORD_GUILD_ID'] || '';

    const matchedGuild = Array.isArray(botStatus?.guilds)
      ? botStatus.guilds.find((g: any) => g.id === activeGuildId)
      : null;

    return reply.send({
      guildId: activeGuildId,
      guildName: matchedGuild?.name || store.guildConfig.guildName,
      botOnline: Boolean(botStatus?.online),
      botTag: botStatus?.tag || null,
      clientId: botStatus?.clientId || process.env['DISCORD_CLIENT_ID'] || null,
      inviteUrl: buildBotInviteUrl(botStatus?.clientId || process.env['DISCORD_CLIENT_ID'] || null),
      pingMs: botStatus?.pingMs ?? null,
      availableGuilds: Array.isArray(botStatus?.guilds) ? botStatus.guilds : [],
      discordChannels: botStatus?.channels || [],
      discordRoles: botStatus?.roles || [],
      serverStats: botStatus?.serverStats || store.serverStatsSnapshot || null,
    });
  });

  // GET /api/v1/guilds/available - All Discord servers the bot is connected to + OAuth2 invite URL
  fastify.get('/available', async (_request, reply) => {
    const statusRes = await fetchBotControl('/status', 2000);
    const botStatus: any = statusRes.ok ? statusRes.data : null;
    if (botStatus) {
      await syncGuildConfigIfMoved(botStatus);
    }
    const store = localStore.getData();
    const activeGuildId = store.guildConfig.guildId;
    const guilds = (Array.isArray(botStatus?.guilds) ? botStatus.guilds : []).map((g: any) => ({
      ...g,
      isActive: g.id === activeGuildId,
    }));

    return reply.send({
      activeGuildId,
      activeGuildName: store.guildConfig.guildName,
      botOnline: Boolean(botStatus?.online),
      botTag: botStatus?.tag || null,
      clientId: botStatus?.clientId || process.env['DISCORD_CLIENT_ID'] || null,
      inviteUrl: buildBotInviteUrl(botStatus?.clientId || process.env['DISCORD_CLIENT_ID'] || null),
      guilds,
    });
  });

  // GET /api/v1/guilds/invite-url - Return bot OAuth2 invite link
  fastify.get('/invite-url', async (request, reply) => {
    const query = (request.query || {}) as { guildId?: string };
    const statusRes = await fetchBotControl('/status', 1200);
    const clientId = statusRes.data?.clientId || process.env['DISCORD_CLIENT_ID'] || null;
    return reply.send({
      clientId,
      inviteUrl: buildBotInviteUrl(clientId, query.guildId || null),
    });
  });

  // POST /api/v1/guilds/switch - Switch active Discord server, re-sync channels/KB & deploy slash commands
  fastify.post('/switch', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const body = (request.body || {}) as { guildId?: string; deployCommands?: boolean };
    if (!body.guildId) {
      return reply.status(400).send({ error: 'guildId is required' });
    }

    const beforeId = localStore.getData().guildConfig.guildId;
    const botRes = await fetchBotControl('/guilds/switch', 6000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guildId: body.guildId,
        deployCommands: body.deployCommands !== false,
      }),
    });

    if (botRes.status === 0) {
      return reply.status(503).send({
        error:
          'Bot control server is offline. Start the bot daemon first so live channels and servers can be loaded.',
      });
    }

    if (!botRes.ok) {
      return reply.status(botRes.status || 400).send({
        error: botRes.data?.error || 'Could not switch Discord server.',
      });
    }

    // Ensure API process picks up updated local_store.json immediately
    const store = localStore.getData();

    recordAuditMutation({
      guildId: body.guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'ActiveGuildSwitch',
      resourceId: body.guildId,
      before: { guildId: beforeId },
      after: {
        guildId: body.guildId,
        guildName: botRes.data?.guildName || store.guildConfig.guildName,
        commandsDeployed: Boolean(botRes.data?.commandsDeployed),
      },
      ip: request.ip,
    });

    return reply.send({
      ok: true,
      guildId: body.guildId,
      guildName: botRes.data?.guildName || store.guildConfig.guildName,
      commandsDeployed: Boolean(botRes.data?.commandsDeployed),
      channelsCount: Array.isArray(botRes.data?.channels) ? botRes.data.channels.length : 0,
      rolesCount: Array.isArray(botRes.data?.roles) ? botRes.data.roles.length : 0,
    });
  });

  // POST /api/v1/guilds/:guildId/deploy-commands - Re-register slash commands on active Discord guild
  fastify.post('/:guildId/deploy-commands', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const botRes = await fetchBotControl('/deploy-commands', 6000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId }),
    });

    if (botRes.status === 0) {
      return reply.status(503).send({ error: 'Bot control server is offline.' });
    }
    if (!botRes.ok) {
      return reply.status(botRes.status || 500).send({
        error: botRes.data?.error || 'Failed to deploy slash commands.',
      });
    }

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'DeployCommands',
      resourceId: guildId,
      after: { count: botRes.data?.count },
      ip: request.ip,
    });

    return reply.send(botRes.data);
  });

  // GET /api/v1/guilds/:guildId/config - Load guild config + AI provider config (secrets masked)
  fastify.get('/:guildId/config', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };

    const guild = await withDbFallback<any>(
      async () => {
        let g = await prisma.guildConfig.findUnique({
          where: { guildId },
          include: { aiProviderConfig: true, channelConfigs: true },
        });
        if (!g) {
          g = await prisma.guildConfig.create({
            data: {
              guildId,
              guildName: 'Discord AI Bot Community',
              aiProviderConfig: {
                create: {
                  providerName: 'gemini',
                  baseUrl: process.env['DEFAULT_AI_BASE_URL'] || 'https://openrouter.ai/api/v1',
                  modelId: process.env['DEFAULT_AI_MODEL'] || 'gemini-2.5-flash-lite',
                },
              },
            },
            include: { aiProviderConfig: true, channelConfigs: true },
          });
        }
        return g;
      },
      () => localStore.getData().guildConfig
    );

    const safeAiConfig = guild?.aiProviderConfig
      ? {
          ...guild.aiProviderConfig,
          apiKeyEncrypted: maskSecret(guild.aiProviderConfig.apiKeyEncrypted ?? ''),
          fallbackApiKeyEncrypted: maskSecret(guild.aiProviderConfig.fallbackApiKeyEncrypted ?? ''),
          credentials: (guild.aiProviderConfig.credentials || []).map((c: any) => ({
            id: c.id,
            label: c.label,
            provider: c.provider,
            baseUrl: c.baseUrl,
            keyHint: c.keyHint || maskSecret(c.apiKeyEncrypted),
            isActive: c.isActive,
            isDefault: c.isDefault,
            createdAt: c.createdAt,
            rotatedAt: c.rotatedAt,
            revokedAt: c.revokedAt,
            lastTestedAt: c.lastTestedAt,
            lastTestOk: c.lastTestOk,
          })),
        }
      : null;

    return reply.send({
      ...guild,
      aiProviderConfig: safeAiConfig,
    });
  });

  // PUT /api/v1/guilds/:guildId/config - Update guild bindings, bot presence, commands & server KB sync
  fastify.put('/:guildId/config', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as any;
    const beforeSnap = { ...localStore.getData().guildConfig };

    const updatedLocal = localStore.updateData((data) => {
      data.guildConfig = {
        ...data.guildConfig,
        ...body,
        ...(body.enableCommands
          ? {
              enableCommands: {
                ...(data.guildConfig.enableCommands || {}),
                ...body.enableCommands,
              },
            }
          : {}),
      };
    });

    const { ticketConfig: _ignoredTicketCfg, ...prismaSafeBody } = body || {};
    const dbUpdated = await withDbFallback<any>(
      () =>
        prisma.guildConfig.upsert({
          where: { guildId },
          update: prismaSafeBody,
          create: { guildId, ...prismaSafeBody },
        }),
      () => updatedLocal.guildConfig
    );

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'GuildConfig',
      resourceId: guildId,
      before: {
        guildName: beforeSnap.guildName,
        ownerDiscordId: beforeSnap.ownerDiscordId,
        generalChannelId: beforeSnap.generalChannelId,
        botStatusText: beforeSnap.botStatusText,
        botActivityType: beforeSnap.botActivityType,
        botPresenceStatus: beforeSnap.botPresenceStatus,
        commandPrefix: beforeSnap.commandPrefix,
        respondToNameTriggers: beforeSnap.respondToNameTriggers,
        serverKbAutoSync: beforeSnap.serverKbAutoSync,
        serverKbAutoApprove: beforeSnap.serverKbAutoApprove,
        staffRoleIds: beforeSnap.staffRoleIds,
        memoryEnabled: beforeSnap.memoryEnabled,
        memoryRetentionDays: beforeSnap.memoryRetentionDays,
        streamUpdateIntervalMs: beforeSnap.streamUpdateIntervalMs,
      },
      after: body,
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);
    return reply.send(dbUpdated);
  });

  // PUT /api/v1/guilds/:guildId/ai-provider - Update AI providers, fast/strong/voice models, prompts & budgets
  fastify.put('/:guildId/ai-provider', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.AI_CONFIGURE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as {
      providerName?: string;
      baseUrl?: string;
      modelId?: string;
      fastModelId?: string;
      strongModelId?: string;
      geminiModelId?: string;
      fallbackModelId?: string;
      fallbackProviderName?: string;
      fallbackBaseUrl?: string;
      fallbackApiKey?: string;
      voiceModelId?: string;
      apiKey?: string;
      dailyCostCeiling?: number;
      monthlyCostCeiling?: number;
      systemPrompt?: string;
      promptOverrides?: Record<string, string>;
      requestTimeout?: number;
      maxTokens?: number;
      temperature?: number;
      thinkingBudget?: number;
      streamingEnabled?: boolean;
      humorLevel?: 'neutral' | 'balanced' | 'playful';
      replyLength?: 'short' | 'balanced' | 'detailed';
      retrievalTopK?: number;
      retrievalMaxChars?: number;
    };

    const beforeCfg = { ...localStore.getData().guildConfig.aiProviderConfig };
    const updateData: any = {};

    if (body.providerName !== undefined) updateData.providerName = body.providerName;
    if (body.baseUrl !== undefined) updateData.baseUrl = body.baseUrl;
    if (body.modelId !== undefined) updateData.modelId = body.modelId;
    if (body.fastModelId !== undefined) {
      updateData.fastModelId = body.fastModelId;
      if (body.modelId === undefined) updateData.modelId = body.fastModelId;
    }
    if (body.strongModelId !== undefined) updateData.strongModelId = body.strongModelId;
    if (body.geminiModelId !== undefined) updateData.geminiModelId = body.geminiModelId;
    if (body.fallbackModelId !== undefined) updateData.fallbackModelId = body.fallbackModelId;
    if (body.fallbackProviderName !== undefined)
      updateData.fallbackProviderName = body.fallbackProviderName;
    if (body.fallbackBaseUrl !== undefined) updateData.fallbackBaseUrl = body.fallbackBaseUrl;
    if (body.fallbackApiKey) updateData.fallbackApiKeyEncrypted = encrypt(body.fallbackApiKey);
    if (body.voiceModelId !== undefined) updateData.voiceModelId = body.voiceModelId;
    if (body.apiKey) updateData.apiKeyEncrypted = encrypt(body.apiKey);
    if (body.dailyCostCeiling !== undefined)
      updateData.dailyCostCeiling = Number(body.dailyCostCeiling);
    if (body.monthlyCostCeiling !== undefined)
      updateData.monthlyCostCeiling = Number(body.monthlyCostCeiling);
    if (body.systemPrompt !== undefined) updateData.systemPrompt = body.systemPrompt;
    if (body.promptOverrides !== undefined) updateData.promptOverrides = body.promptOverrides;
    if (body.requestTimeout !== undefined) updateData.requestTimeout = Number(body.requestTimeout);
    if (body.maxTokens !== undefined) updateData.maxTokens = Number(body.maxTokens);
    if (body.temperature !== undefined) updateData.temperature = Number(body.temperature);
    if (body.thinkingBudget !== undefined) updateData.thinkingBudget = Number(body.thinkingBudget);
    if (body.streamingEnabled !== undefined)
      updateData.streamingEnabled = Boolean(body.streamingEnabled);
    if (body.humorLevel !== undefined) updateData.humorLevel = body.humorLevel;
    if (body.replyLength !== undefined) updateData.replyLength = body.replyLength;
    if (body.retrievalTopK !== undefined) updateData.retrievalTopK = Number(body.retrievalTopK);
    if (body.retrievalMaxChars !== undefined)
      updateData.retrievalMaxChars = Number(body.retrievalMaxChars);

    localStore.updateData((data) => {
      data.guildConfig.aiProviderConfig = {
        ...data.guildConfig.aiProviderConfig,
        ...updateData,
      };
      if (body.voiceModelId !== undefined) {
        data.guildConfig.voiceModel = body.voiceModelId;
      }
      // Also mirror newly entered inline API key into Credential Vault if present
      if (body.apiKey) {
        const hint = maskSecret(body.apiKey);
        const prov = (body.providerName ||
          data.guildConfig.aiProviderConfig.providerName ||
          'openai') as any;
        if (!data.guildConfig.aiProviderConfig.credentials) {
          data.guildConfig.aiProviderConfig.credentials = [];
        }
        for (const c of data.guildConfig.aiProviderConfig.credentials) {
          if (c.provider === prov) c.isDefault = false;
        }
        data.guildConfig.aiProviderConfig.credentials.unshift({
          id: `cred_${Date.now()}`,
          label: `Primary (${prov})`,
          provider: prov,
          baseUrl: body.baseUrl || data.guildConfig.aiProviderConfig.baseUrl || null,
          apiKeyEncrypted: updateData.apiKeyEncrypted,
          keyHint: hint,
          isActive: true,
          isDefault: true,
          createdAt: new Date().toISOString(),
        });
      }
    });

    const updated = await withDbFallback<any>(
      () =>
        prisma.aiProviderConfig.upsert({
          where: { guildId },
          update: updateData,
          create: { guildId, ...updateData },
        }),
      () => localStore.getData().guildConfig.aiProviderConfig
    );

    recordAuditMutation({
      guildId,
      actor,
      action: body.apiKey || body.fallbackApiKey ? 'SECRET_ROTATE' : 'CONFIG_CHANGE',
      resourceType: 'AiProviderConfig',
      resourceId: guildId,
      before: beforeCfg,
      after: { ...updateData, ...(body.apiKey ? { apiKeyChanged: true } : {}) },
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);

    return reply.send({
      ...updated,
      apiKeyEncrypted: maskSecret(updated?.apiKeyEncrypted ?? ''),
      fallbackApiKeyEncrypted: maskSecret(updated?.fallbackApiKeyEncrypted ?? ''),
    });
  });

  // POST /api/v1/guilds/:guildId/kill-switch - Toggle kill switches immediately
  fastify.post('/:guildId/kill-switch', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KILL_SWITCH);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as {
      aiKillSwitch?: boolean;
      salesKillSwitch?: boolean;
      moderationKillSwitch?: boolean;
      dmKillSwitch?: boolean;
    };

    const beforeSwitches = {
      aiKillSwitch: localStore.getData().guildConfig.aiKillSwitch,
      salesKillSwitch: localStore.getData().guildConfig.salesKillSwitch,
      moderationKillSwitch: localStore.getData().guildConfig.moderationKillSwitch,
      dmKillSwitch: localStore.getData().guildConfig.dmKillSwitch,
    };

    localStore.updateData((data) => {
      data.guildConfig = { ...data.guildConfig, ...body };
    });

    await withDbFallback(
      () => prisma.guildConfig.update({ where: { guildId }, data: body }),
      () => undefined
    );

    const g = localStore.getData().guildConfig;
    const afterSwitches = {
      aiKillSwitch: g.aiKillSwitch,
      salesKillSwitch: g.salesKillSwitch,
      moderationKillSwitch: g.moderationKillSwitch,
      dmKillSwitch: g.dmKillSwitch,
    };

    recordAuditMutation({
      guildId,
      actor,
      action: 'AI_KILL_SWITCH',
      resourceType: 'KillSwitch',
      resourceId: guildId,
      before: beforeSwitches,
      after: afterSwitches,
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);

    return reply.send({
      success: true,
      killSwitches: afterSwitches,
    });
  });

  // GET /api/v1/guilds/:guildId/channels - List configured channels + ALL live Discord channels & roles
  fastify.get('/:guildId/channels', async (request, reply) => {
    const { guildId } = request.params as { guildId: string };

    const channels = await withDbFallback<any[]>(
      () =>
        prisma.channelConfig.findMany({
          where: { guildId },
          orderBy: { channelId: 'asc' },
        }),
      () => localStore.getData().guildConfig.channelConfigs || []
    );

    let discordChannels: any[] = [];
    let discordRoles: any[] = [];
    let resolvedGuildId = guildId;

    const chanRes = await fetchBotControl<any>(`/guilds/${guildId}/channels`, 3000);
    if (chanRes.ok && chanRes.data) {
      discordChannels = chanRes.data.channels || [];
      discordRoles = chanRes.data.roles || [];
    } else if (chanRes.status === 404) {
      // Self-heal if caller still held an old removed guildId while bot is live in a new guild
      const statusRes = await fetchBotControl<any>('/status', 2000);
      if (statusRes.ok && statusRes.data) {
        await syncGuildConfigIfMoved(statusRes.data);
        const activeId = statusRes.data.activeGuildId || statusRes.data.guilds?.[0]?.id;
        if (activeId && activeId !== guildId) {
          resolvedGuildId = activeId;
          const fallbackChan = await fetchBotControl<any>(`/guilds/${activeId}/channels`, 3000);
          if (fallbackChan.ok && fallbackChan.data) {
            discordChannels = fallbackChan.data.channels || [];
            discordRoles = fallbackChan.data.roles || [];
          }
        }
      }
    }

    return reply.send({
      guildId: resolvedGuildId,
      channels,
      discordChannels,
      discordRoles,
      generalChannelId: localStore.getData().guildConfig.generalChannelId || null,
    });
  });

  // DELETE /api/v1/guilds/:guildId/channels/:channelId - Remove an obsolete or custom channel policy
  fastify.delete('/:guildId/channels/:channelId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId, channelId } = request.params as { guildId: string; channelId: string };
    const prevEntry = localStore
      .getData()
      .guildConfig.channelConfigs.find((c) => c.channelId === channelId);

    localStore.updateData((store) => {
      store.guildConfig.channelConfigs = (store.guildConfig.channelConfigs || []).filter(
        (c) => c.channelId !== channelId
      );
    });

    await withDbFallback(
      () =>
        prisma.channelConfig.deleteMany({
          where: { guildId, channelId },
        }),
      () => undefined
    );

    if (prevEntry) {
      recordAuditMutation({
        guildId,
        actor,
        action: 'CONFIG_CHANGE',
        resourceType: 'ChannelConfig',
        resourceId: channelId,
        before: prevEntry,
        after: { deleted: true },
        ip: request.ip,
      });
    }

    await notifyBotReload('all', guildId);
    return reply.send({ success: true, deletedChannelId: channelId });
  });

  // PUT /api/v1/guilds/:guildId/channels/:channelId - Update or set channel mode & chat controls
  fastify.put('/:guildId/channels/:channelId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId, channelId } = request.params as { guildId: string; channelId: string };
    const body = request.body as {
      channelName?: string;
      mode?: string;
      cooldownSeconds?: number;
      maxConcurrent?: number;
      humorLevel?: 'neutral' | 'balanced' | 'playful';
      replyLength?: 'short' | 'balanced' | 'detailed';
      ignoreRoleIds?: string[];
      streamingEnabled?: boolean;
    };

    const prevEntry = localStore
      .getData()
      .guildConfig.channelConfigs.find((c) => c.channelId === channelId);

    let savedEntry: any = null;
    localStore.updateData((store) => {
      const idx = store.guildConfig.channelConfigs.findIndex((c) => c.channelId === channelId);
      const prev = idx >= 0 ? store.guildConfig.channelConfigs[idx] : undefined;
      const entry = {
        id: prev?.id || `ch_${channelId}`,
        channelId,
        channelName: body.channelName ?? prev?.channelName ?? `#${channelId.slice(-4)}`,
        mode: body.mode ?? prev?.mode ?? 'MENTION_ONLY',
        cooldownSeconds: body.cooldownSeconds ?? prev?.cooldownSeconds ?? 3,
        maxConcurrent: body.maxConcurrent ?? prev?.maxConcurrent ?? 3,
        humorLevel: body.humorLevel ?? prev?.humorLevel ?? 'balanced',
        replyLength: body.replyLength ?? prev?.replyLength ?? 'short',
        ignoreRoleIds: body.ignoreRoleIds ?? prev?.ignoreRoleIds ?? [],
        streamingEnabled: body.streamingEnabled ?? prev?.streamingEnabled ?? true,
      };
      if (idx >= 0) {
        store.guildConfig.channelConfigs[idx] = entry;
      } else {
        store.guildConfig.channelConfigs.push(entry);
      }
      savedEntry = entry;
    });

    await withDbFallback(
      () =>
        prisma.channelConfig.upsert({
          where: { guildId_channelId: { guildId, channelId } },
          update: {
            channelName: savedEntry.channelName,
            mode: savedEntry.mode as any,
            cooldownSeconds: savedEntry.cooldownSeconds,
            maxConcurrent: savedEntry.maxConcurrent,
            humorLevel: savedEntry.humorLevel,
            replyLength: savedEntry.replyLength,
            ignoreRoleIds: savedEntry.ignoreRoleIds,
            streamingEnabled: savedEntry.streamingEnabled,
          },
          create: {
            guildId,
            channelId,
            channelName: savedEntry.channelName,
            mode: savedEntry.mode as any,
            cooldownSeconds: savedEntry.cooldownSeconds,
            maxConcurrent: savedEntry.maxConcurrent,
            humorLevel: savedEntry.humorLevel,
            replyLength: savedEntry.replyLength,
            ignoreRoleIds: savedEntry.ignoreRoleIds,
            streamingEnabled: savedEntry.streamingEnabled,
          },
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'ChannelConfig',
      resourceId: channelId,
      before: prevEntry || {},
      after: savedEntry,
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);
    return reply.send(savedEntry);
  });

  // GET /api/v1/guilds/:guildId/conversations - Channel activity, active scopes & user opt-outs
  fastify.get('/:guildId/conversations', async (request, reply) => {
    const { guildId } = request.params as { guildId: string };
    const store = localStore.getData();

    let botScopes: any[] = [];
    try {
      const res = await fetch(`${BOT_CONTROL_URL}/status`, { signal: AbortSignal.timeout(600) });
      if (res.ok) {
        const json: any = await res.json();
        botScopes = json.activeConversationScopes || [];
      }
    } catch {
      botScopes = conversationMemory.getActiveScopeStats();
    }

    const traces = (store.telemetryTraces || []).filter((t) => !guildId || t.guildId === guildId);
    const channelStats = new Map<string, { channelId: string; count: number; lastAt: string }>();
    for (const t of traces) {
      const prev = channelStats.get(t.channelId);
      if (!prev) {
        channelStats.set(t.channelId, { channelId: t.channelId, count: 1, lastAt: t.timestamp });
      } else {
        prev.count += 1;
        prev.lastAt = t.timestamp;
      }
    }

    return reply.send({
      activeScopes: botScopes,
      channelActivity: Array.from(channelStats.values()),
      userConsents: (store.userConsents || []).filter((u) => !guildId || u.guildId === guildId),
      recentTraces: traces.slice(-30).reverse(),
    });
  });

  // POST /api/v1/guilds/:guildId/conversations/clear - Clear channel/scope context
  fastify.post('/:guildId/conversations/clear', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as { scopeKey?: string };
    if (body?.scopeKey) {
      conversationMemory.clearScope(body.scopeKey);
      try {
        await fetch(`${BOT_CONTROL_URL}/conversations/clear`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scopeKey: body.scopeKey }),
          signal: AbortSignal.timeout(700),
        });
      } catch {
        // bot offline
      }
      recordAuditMutation({
        guildId,
        actor,
        action: 'CONFIG_CHANGE',
        resourceType: 'ConversationMemory',
        resourceId: body.scopeKey,
        after: { cleared: true },
        ip: request.ip,
      });
    }
    return reply.send({ success: true });
  });

  // PUT /api/v1/guilds/:guildId/consents/:userId - Toggle opt-out / voice consent cleanly
  fastify.put('/:guildId/consents/:userId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId, userId } = request.params as { guildId: string; userId: string };
    const body = request.body as {
      consentState?: 'UNKNOWN' | 'OPTED_IN' | 'OPTED_OUT';
      voiceOptIn?: boolean;
      memoryOptIn?: boolean;
      clearStop?: boolean;
    };

    let updated: any = null;
    localStore.updateData((d) => {
      if (!d.userConsents) d.userConsents = [];
      let rec = d.userConsents.find((u) => u.guildId === guildId && u.userId === userId);
      if (!rec) {
        rec = {
          guildId,
          userId,
          consentState: 'UNKNOWN',
          dmOptIn: false,
          salesOptIn: false,
          voiceOptIn: false,
          memoryOptIn: true,
          updatedAt: new Date().toISOString(),
        };
        d.userConsents.push(rec);
      }
      if (body.consentState) rec.consentState = body.consentState;
      if (body.voiceOptIn !== undefined) rec.voiceOptIn = body.voiceOptIn;
      if (body.memoryOptIn !== undefined) rec.memoryOptIn = body.memoryOptIn;
      if (body.clearStop) rec.chatStoppedUntil = null;
      rec.updatedAt = new Date().toISOString();
      updated = rec;
    });

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'UserConsent',
      resourceId: userId,
      after: body,
      ip: request.ip,
    });

    return reply.send(updated);
  });
};

export default guildsRoute;
