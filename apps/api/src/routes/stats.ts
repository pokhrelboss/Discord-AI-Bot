import type { FastifyPluginAsync } from 'fastify';
import { localStore, prisma, withDbFallback } from '@discord-ai/db';
import { PERMISSIONS } from '@discord-ai/security';
import {
  BOT_CONTROL_URL,
  fetchBotControl,
  syncGuildConfigIfMoved,
  requirePermission,
  recordAuditMutation,
  notifyBotReload,
} from '../utils/adminContext.js';

const statsRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/stats/:guildId - Member stats, role counts, configured counter channels, & live metadata
  fastify.get('/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const store = localStore.getData();

    let botMeta: any = null;
    const metaRes = await fetchBotControl<any>(`/guilds/${guildId}/metadata`, 2500);
    if (metaRes.ok && metaRes.data) {
      botMeta = metaRes.data;
    } else if (metaRes.status === 404) {
      const statusRes = await fetchBotControl<any>('/status', 2000);
      if (statusRes.ok && statusRes.data) {
        await syncGuildConfigIfMoved(statusRes.data);
        const activeId = statusRes.data.activeGuildId || statusRes.data.guilds?.[0]?.id;
        if (activeId) {
          const fallbackMeta = await fetchBotControl<any>(`/guilds/${activeId}/metadata`, 2500);
          if (fallbackMeta.ok && fallbackMeta.data) {
            botMeta = fallbackMeta.data;
          }
        }
      }
    }

    return reply.send({
      config: store.guildConfig.statsConfig || {
        enabled: true,
        updateIntervalMinutes: 10,
        perChannelCooldownSeconds: 330,
        trackedRoleIds: [],
        counterChannels: [],
      },
      snapshot: store.serverStatsSnapshot || null,
      discordChannels: botMeta?.channels || [],
      discordRoles: botMeta?.roles || [],
      botOnline: Boolean(botMeta),
    });
  });

  // PUT /api/v1/stats/:guildId - Update counter channels, intervals, tracked roles & rate-limit floor
  fastify.put('/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.STATS_CONFIGURE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as Partial<{
      enabled: boolean;
      updateIntervalMinutes: number;
      perChannelCooldownSeconds: number;
      trackedRoleIds: string[];
      counterChannels: Array<{
        id?: string;
        channelId: string;
        channelName?: string | null;
        type:
          'total_members' | 'humans' | 'bots' | 'online_members' | 'voice_members' | 'role_count';
        roleId?: string | null;
        template: string;
        enabled?: boolean;
      }>;
    }>;

    const prevCfg = localStore.getData().guildConfig.statsConfig;

    let nextCfg: any = null;
    localStore.updateData((d) => {
      const prev = d.guildConfig.statsConfig || {
        enabled: true,
        updateIntervalMinutes: 10,
        perChannelCooldownSeconds: 330,
        trackedRoleIds: [],
        counterChannels: [],
      };
      nextCfg = {
        enabled: body.enabled ?? prev.enabled,
        // Enforce safe >= 5m update cadence and >= 330s (5.5m) per-channel cooldown to respect Discord 2-edits/10m rate limit
        updateIntervalMinutes: Math.max(
          5,
          Number(body.updateIntervalMinutes ?? prev.updateIntervalMinutes ?? 10)
        ),
        perChannelCooldownSeconds: Math.max(
          330,
          Number(body.perChannelCooldownSeconds ?? prev.perChannelCooldownSeconds ?? 330)
        ),
        trackedRoleIds: body.trackedRoleIds ?? prev.trackedRoleIds ?? [],
        counterChannels: Array.isArray(body.counterChannels)
          ? body.counterChannels.map((c, idx) => ({
              id: c.id || `stat_${Date.now()}_${idx}`,
              channelId: c.channelId,
              channelName: c.channelName ?? null,
              type: c.type,
              roleId: c.roleId ?? null,
              template: c.template || 'Members: {count}',
              enabled: c.enabled ?? true,
              lastUpdatedAt:
                prev.counterChannels?.find((p) => p.id === c.id)?.lastUpdatedAt ?? null,
              lastValue: prev.counterChannels?.find((p) => p.id === c.id)?.lastValue ?? null,
            }))
          : prev.counterChannels || [],
      };
      d.guildConfig.statsConfig = nextCfg;
    });

    void withDbFallback(
      () =>
        prisma.guildConfig.update({
          where: { guildId },
          data: { statsConfig: nextCfg },
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'ServerStatsConfig',
      resourceId: guildId,
      before: prevCfg || {},
      after: nextCfg,
      ip: request.ip,
    });

    const botReloaded = await notifyBotReload('stats', guildId);
    return reply.send({ config: nextCfg, botReloaded });
  });

  // POST /api/v1/stats/:guildId/refresh - Immediately recompute member/role counts and optionally sync counter channels
  fastify.post('/:guildId/refresh', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.STATS_CONFIGURE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = (request.body || {}) as { syncChannels?: boolean };

    try {
      const res = await fetch(`${BOT_CONTROL_URL}/stats/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId, syncChannels: Boolean(body.syncChannels) }),
        signal: AbortSignal.timeout(6000),
      });
      const json: any = await res.json();
      return reply.send(json);
    } catch {
      return reply.send({
        ok: false,
        error: 'Bot control offline — showing last persisted stats snapshot.',
        snapshot: localStore.getData().serverStatsSnapshot || null,
        channelSyncReport: [],
      });
    }
  });
};

export default statsRoute;
