import type { FastifyPluginAsync } from 'fastify';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import { PERMISSIONS } from '@discord-ai/security';
import { resolveActiveProviderKeys } from '@discord-ai/ai';
import {
  BOT_CONTROL_URL,
  fetchBotControl,
  syncGuildConfigIfMoved,
  requirePermission,
  recordAuditMutation,
  notifyBotReload,
} from '../utils/adminContext.js';

const voiceRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/voice/:guildId - Voice config, live connection state, transcripts & server VCs
  fastify.get('/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };

    const [statusRes, chanRes] = await Promise.all([
      fetchBotControl<any>('/status', 2000),
      fetchBotControl<any>(`/guilds/${guildId}/channels`, 2500),
    ]);

    const botStatus = statusRes.ok ? statusRes.data : null;
    if (botStatus) {
      await syncGuildConfigIfMoved(botStatus);
    }

    const store = localStore.getData();
    const g = store.guildConfig;
    const rawChannels =
      chanRes.ok && Array.isArray(chanRes.data?.channels)
        ? chanRes.data.channels
        : botStatus?.channels || [];

    const discordVoiceChannels = rawChannels.filter((c: any) => c.type === 2 || c.type === 13);
    const keys = resolveActiveProviderKeys(g.aiProviderConfig);
    const resolvedVoiceGuildId =
      g.guildId && g.guildId !== ''
        ? g.guildId
        : g.voiceGuildId && g.voiceGuildId !== ''
          ? g.voiceGuildId
          : guildId;

    return reply.send({
      config: {
        voiceEnabled: g.voiceEnabled,
        voiceAutoJoin: g.voiceAutoJoin,
        voiceGuildId: resolvedVoiceGuildId,
        voiceChannelId: g.voiceChannelId || null,
        voiceMode: g.voiceMode || 'social',
        voiceModel: g.voiceModel || 'gemini-3.1-flash-live-preview',
        voicePersona: g.voicePersona || 'Puck',
        voiceVolume: g.voiceVolume ?? 100,
        voiceSelfDeaf: g.voiceSelfDeaf ?? false,
        voiceConsentMode: g.voiceConsentMode || 'auto_with_opt_out',
        voiceResponseStyle: g.voiceResponseStyle || 'natural',
        voiceVadThreshold: g.voiceVadThreshold ?? 0.008,
        voiceBargeInHoldMs: g.voiceBargeInHoldMs ?? 240,
        voiceSilenceEndMs: g.voiceSilenceEndMs ?? 420,
        voiceWakeWordEnabled: g.voiceWakeWordEnabled ?? true,
        voiceWakeWord: g.voiceWakeWord || 'Hey Bot',
        voiceWakeWindowSeconds: g.voiceWakeWindowSeconds ?? 35,
        voiceSendPrivacyNotice: g.voiceSendPrivacyNotice ?? true,
        voiceIdleBehavior: g.voiceIdleBehavior || 'stay',
        voiceMaxSessionMinutes: g.voiceMaxSessionMinutes ?? 30,
        voiceDailyBudgetUsd: g.voiceDailyBudgetUsd ?? 5.0,
      },
      runtime: botStatus?.voiceRuntime || store.voiceRuntime,
      hasGeminiKey: Boolean(keys.geminiKey),
      discordVoiceChannels,
      consents: (store.userConsents || []).filter((u) => !guildId || u.guildId === guildId),
    });
  });

  // PUT /api/v1/voice/:guildId - Update voice settings persistently & hot-reload live bot session
  fastify.put('/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.VOICE_CONFIGURE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as Partial<{
      voiceEnabled: boolean;
      voiceAutoJoin: boolean;
      voiceGuildId: string;
      voiceChannelId: string | null;
      voiceMode: 'listen_only' | 'social' | 'push_to_talk';
      voiceModel: string;
      voicePersona: string;
      voiceVolume: number;
      voiceSelfDeaf: boolean;
      voiceConsentMode: 'opt_in_required' | 'auto_with_opt_out';
      voiceResponseStyle: 'natural' | 'concise' | 'playful' | 'staff_helper';
      voiceVadThreshold: number;
      voiceBargeInHoldMs: number;
      voiceSilenceEndMs: number;
      voiceWakeWordEnabled: boolean;
      voiceWakeWord: string;
      voiceWakeWindowSeconds: number;
      voiceSendPrivacyNotice: boolean;
      voiceIdleBehavior: 'stay' | 'leave';
      voiceMaxSessionMinutes: number;
      voiceDailyBudgetUsd: number;
    }>;

    const normalizedBody = { ...body };
    if (normalizedBody.voiceWakeWord !== undefined) {
      const trimmed = String(normalizedBody.voiceWakeWord).trim();
      normalizedBody.voiceWakeWord = trimmed || 'Hey Bot';
    }
    if (normalizedBody.voiceWakeWindowSeconds !== undefined) {
      const rawSec = Number(normalizedBody.voiceWakeWindowSeconds);
      normalizedBody.voiceWakeWindowSeconds = Number.isFinite(rawSec)
        ? Math.max(0, Math.min(180, Math.round(rawSec)))
        : 35;
    }

    const beforeCfg = { ...localStore.getData().guildConfig };

    localStore.updateData((d) => {
      d.guildConfig = {
        ...d.guildConfig,
        ...normalizedBody,
        voiceGuildId:
          normalizedBody.voiceGuildId ||
          (d.guildConfig.voiceGuildId && d.guildConfig.voiceGuildId !== ''
            ? d.guildConfig.voiceGuildId
            : guildId),
      };
    });

    const {
      voiceWakeWordEnabled: _vwwe,
      voiceWakeWord: _vww,
      voiceWakeWindowSeconds: _vwws,
      ...prismaSafeBody
    } = normalizedBody;

    void withDbFallback(
      () =>
        prisma.guildConfig.update({
          where: { guildId },
          data: prismaSafeBody as any,
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'VoiceConfig',
      resourceId: guildId,
      before: {
        voiceEnabled: beforeCfg.voiceEnabled,
        voiceChannelId: beforeCfg.voiceChannelId,
        voiceMode: beforeCfg.voiceMode,
        voiceModel: beforeCfg.voiceModel,
        voicePersona: beforeCfg.voicePersona,
        voiceConsentMode: beforeCfg.voiceConsentMode,
        voiceResponseStyle: beforeCfg.voiceResponseStyle,
        voiceSelfDeaf: beforeCfg.voiceSelfDeaf,
        voiceVolume: beforeCfg.voiceVolume,
        voiceWakeWordEnabled: beforeCfg.voiceWakeWordEnabled,
        voiceWakeWord: beforeCfg.voiceWakeWord,
        voiceWakeWindowSeconds: beforeCfg.voiceWakeWindowSeconds,
      },
      after: normalizedBody,
      ip: request.ip,
    });

    const botReloaded = await notifyBotReload('voice', guildId);
    return reply.send({ success: true, config: localStore.getData().guildConfig, botReloaded });
  });

  // POST /api/v1/voice/:guildId/action - Live control: join, leave, mute, unmute, deafen, undeafen
  fastify.post('/:guildId/action', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.VOICE_CONFIGURE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as {
      action: 'join' | 'leave' | 'mute' | 'unmute' | 'deafen' | 'undeafen';
      channelId?: string;
    };

    try {
      let json: any = null;
      if (body.action === 'join') {
        const storeCfg = localStore.getData().guildConfig;
        const targetGuildId =
          storeCfg.guildId && storeCfg.guildId !== '' ? storeCfg.guildId : guildId;
        const res = await fetch(`${BOT_CONTROL_URL}/voice/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            guildId: targetGuildId,
            channelId: body.channelId || storeCfg.voiceChannelId,
          }),
          signal: AbortSignal.timeout(10000),
        });
        json = await res.json();
      } else if (body.action === 'leave') {
        const res = await fetch(`${BOT_CONTROL_URL}/voice/leave`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(3000),
        });
        json = await res.json();
      } else if (body.action === 'mute' || body.action === 'unmute') {
        const res = await fetch(`${BOT_CONTROL_URL}/voice/mute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ muted: body.action === 'mute' }),
          signal: AbortSignal.timeout(3000),
        });
        json = await res.json();
      } else if (body.action === 'deafen' || body.action === 'undeafen') {
        const res = await fetch(`${BOT_CONTROL_URL}/voice/deafen`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deafened: body.action === 'deafen' }),
          signal: AbortSignal.timeout(3000),
        });
        json = await res.json();
      } else {
        return reply.status(400).send({ ok: false, error: 'Unsupported voice action' });
      }

      recordAuditMutation({
        guildId,
        actor,
        action: 'CONFIG_CHANGE',
        resourceType: 'VoiceRuntimeAction',
        resourceId: body.channelId || guildId,
        after: { action: body.action },
        ip: request.ip,
      });

      return reply.send(json);
    } catch (err: any) {
      return reply.status(503).send({
        ok: false,
        error: `Bot voice control endpoint unreachable (${err?.message || 'offline'}). Ensure the bot daemon is running.`,
      });
    }
  });
};

export default voiceRoute;
