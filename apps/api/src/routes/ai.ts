import type { FastifyPluginAsync } from 'fastify';
import { prisma, localStore, withDbFallback, AiCredentialEntry } from '@discord-ai/db';
import { encrypt, decrypt, maskSecret, PERMISSIONS } from '@discord-ai/security';
import {
  aiOrchestrator,
  listSupportedGeminiModels,
  PROMPTS,
  resolveActiveProviderKeys,
} from '@discord-ai/ai';
import { z } from 'zod';
import { requirePermission, recordAuditMutation, notifyBotReload } from '../utils/adminContext.js';

const askSchema = z.object({
  guildId: z.string(),
  channelId: z.string().optional(),
  userId: z.string().optional(),
  question: z.string().min(1).max(2000),
  context: z.string().max(4000).optional(),
  promptType: z
    .enum([
      'COMMUNITY_RESPONDER',
      'SUPPORT_ASSISTANT',
      'CATALOG_ASSISTANT',
      'STAFF_COPILOT',
      'MODERATION_CLASSIFIER',
    ])
    .default('COMMUNITY_RESPONDER'),
});

function isDeprecatedOrForeignForGemini(m?: string | null): boolean {
  return (
    !m ||
    m.includes('/') ||
    !m.toLowerCase().includes('gemini') ||
    m === 'gemini-2.5-flash' ||
    m === 'gemini-2.5-flash-lite'
  );
}

function applySelectedCredentialToAiConfig(
  ai: ReturnType<typeof localStore.getData>['guildConfig']['aiProviderConfig'],
  opts: { provider: string; apiKeyEncrypted: string; baseUrl?: string | null | undefined }
): void {
  ai.apiKeyEncrypted = opts.apiKeyEncrypted;
  if (opts.provider === 'gemini') {
    ai.providerName = 'gemini';
    const nextFast = isDeprecatedOrForeignForGemini(ai.fastModelId)
      ? 'gemini-3.5-flash-lite'
      : ai.fastModelId || 'gemini-3.5-flash-lite';
    const nextStrong = isDeprecatedOrForeignForGemini(ai.strongModelId)
      ? 'gemini-3.8-flash'
      : ai.strongModelId || 'gemini-3.8-flash';
    ai.fastModelId = nextFast;
    ai.strongModelId = nextStrong;
    if (isDeprecatedOrForeignForGemini(ai.geminiModelId)) ai.geminiModelId = nextFast;
    if (isDeprecatedOrForeignForGemini(ai.modelId)) ai.modelId = nextFast;
    if (!ai.voiceModelId || ai.voiceModelId.includes('/')) {
      ai.voiceModelId = 'gemini-3.1-flash-live-preview';
    }
  } else {
    ai.providerName = opts.provider === 'custom' ? 'custom' : 'openai';
    if (opts.baseUrl) ai.baseUrl = opts.baseUrl;
  }
}

function sanitizeCredentialForView(c: AiCredentialEntry) {
  return {
    id: c.id,
    label: c.label,
    provider: c.provider,
    baseUrl: c.baseUrl || null,
    keyHint: c.keyHint || maskSecret(c.apiKeyEncrypted),
    isActive: c.isActive,
    isDefault: c.isDefault,
    createdAt: c.createdAt,
    rotatedAt: c.rotatedAt || null,
    revokedAt: c.revokedAt || null,
    lastTestedAt: c.lastTestedAt || null,
    lastTestOk: c.lastTestOk ?? null,
  };
}

const aiRoute: FastifyPluginAsync = async (fastify) => {
  // POST /api/v1/ai/ask - Real AI execution pipeline
  fastify.post('/ask', async (request, reply) => {
    if (!(await requirePermission(request, reply, PERMISSIONS.AI_TEST))) return;
    const parse = askSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send({ error: parse.error.format() });
    }

    const { guildId, channelId, userId, question, context, promptType } = parse.data;

    try {
      const result = await aiOrchestrator.generate({
        guildId,
        channelId,
        userId,
        promptType,
        userInput: question,
        customContext: context,
      });

      return reply.send(result);
    } catch (err: any) {
      request.log.error(err, 'AI Generation Error');
      return reply.status(500).send({
        error: 'Failed to process AI response',
        details: err?.message || 'Unknown error',
      });
    }
  });

  // POST /api/v1/ai/test - Test configured model from admin dashboard with full span breakdown
  fastify.post('/test', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.AI_TEST);
    if (!actor) return;

    const body = request.body as {
      guildId: string;
      testMessage?: string;
      forceTier?: 'fast' | 'strong';
    };
    if (!body?.guildId) {
      return reply.status(400).send({ error: 'guildId is required' });
    }

    const testQuestion = body.testMessage || 'hey';
    const startTime = Date.now();
    try {
      const result = await aiOrchestrator.generate({
        guildId: body.guildId,
        channelId: 'dashboard-playground',
        userId: 'admin_playground',
        authorName: actor.username || 'Admin',
        promptType: 'COMMUNITY_RESPONDER',
        userInput: testQuestion,
        forceTier: body.forceTier,
      });

      return reply.send({
        success: result.model !== 'unavailable',
        response: result.text,
        model: result.model,
        provider: result.provider,
        intent: result.intent,
        modelTier: result.modelTier,
        path: result.path,
        sources: result.sources,
        matchedDocIds: result.matchedDocIds,
        spans: result.spans,
        latencyMs: result.latencyMs || Date.now() - startTime,
        tokens: result.tokens,
      });
    } catch (err: any) {
      return reply.send({
        success: false,
        error: err?.message || 'AI Test failed',
        latencyMs: Date.now() - startTime,
      });
    }
  });

  // POST /api/v1/ai/discover-models - Live verification of supported Gemini or OpenRouter models
  fastify.post('/discover-models', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.AI_TEST);
    if (!actor) return;

    const body = request.body as { providerName?: string; apiKey?: string; baseUrl?: string };
    const cfg = localStore.getData().guildConfig.aiProviderConfig;
    const provider = (body?.providerName || cfg.providerName || 'gemini').toLowerCase();
    const keys = resolveActiveProviderKeys(cfg);

    if (provider === 'gemini') {
      const gemKey = body?.apiKey?.trim() || keys.geminiKey;
      const result = await listSupportedGeminiModels(gemKey);
      return reply.send({ provider: 'gemini', ...result });
    }

    const baseUrl = (body?.baseUrl || keys.openaiBaseUrl || 'https://openrouter.ai/api/v1').replace(
      /\/+$/,
      ''
    );
    const oaKey = body?.apiKey?.trim() || keys.openaiKey;
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: oaKey ? { Authorization: `Bearer ${oaKey}` } : {},
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return reply.send({
          ok: false,
          error: `HTTP ${res.status}`,
          textModels: [],
          liveModels: [],
        });
      }
      const json: any = await res.json();
      const models = (json.data || [])
        .slice(0, 80)
        .map((m: any) => ({ id: m.id, displayName: m.name || m.id }));
      return reply.send({ ok: true, provider: 'openai', textModels: models, liveModels: [] });
    } catch (err: any) {
      return reply.send({
        ok: false,
        error: err?.message || 'Model lookup failed',
        textModels: [],
        liveModels: [],
      });
    }
  });

  // GET /api/v1/ai/prompts/:guildId - View default & custom system prompts per conversation mode
  fastify.get('/prompts/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const aiCfg = localStore.getData().guildConfig.aiProviderConfig;
    return reply.send({
      defaults: {
        CASUAL_COMPANION: PROMPTS.CASUAL_COMPANION,
        COMMUNITY_RESPONDER: PROMPTS.COMMUNITY_RESPONDER,
        SUPPORT_ASSISTANT: PROMPTS.SUPPORT_ASSISTANT,
        CATALOG_ASSISTANT: PROMPTS.CATALOG_ASSISTANT,
        STAFF_COPILOT: PROMPTS.STAFF_COPILOT,
        VOICE_COMPANION: PROMPTS.VOICE_COMPANION,
      },
      overrides: aiCfg.promptOverrides || {},
      systemPrompt: aiCfg.systemPrompt || '',
    });
  });

  // === Encrypted Credential Vault Endpoints (Add, Test, Activate, Rotate, Revoke) ===

  fastify.get('/credentials/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const cfg = localStore.getData().guildConfig.aiProviderConfig;
    const creds = (cfg.credentials || []).map(sanitizeCredentialForView);
    return reply.send({
      credentials: creds,
      envDetected: {
        hasGeminiEnvKey: Boolean(process.env['GEMINI_API_KEY'] || process.env['GOOGLE_AI_API_KEY']),
        hasOpenaiEnvKey: Boolean(process.env['OPENAI_API_KEY']),
      },
    });
  });

  fastify.post('/credentials/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.SECRET_ROTATE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as {
      label: string;
      provider: 'gemini' | 'openai' | 'openrouter' | 'custom';
      baseUrl?: string;
      apiKey: string;
      setDefault?: boolean;
    };

    if (!body?.label?.trim() || !body?.apiKey?.trim() || !body?.provider) {
      return reply.status(400).send({ error: 'label, provider, and apiKey are required' });
    }

    const encrypted = encrypt(body.apiKey.trim());
    const hint = maskSecret(body.apiKey.trim());
    const entry: AiCredentialEntry = {
      id: `cred_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: body.label.trim(),
      provider: body.provider,
      baseUrl: body.baseUrl?.trim() || null,
      apiKeyEncrypted: encrypted,
      keyHint: hint,
      isActive: true,
      isDefault: body.setDefault ?? true,
      createdAt: new Date().toISOString(),
    };

    localStore.updateData((d) => {
      const ai = d.guildConfig.aiProviderConfig;
      if (!ai.credentials) ai.credentials = [];
      if (entry.isDefault) {
        for (const c of ai.credentials) {
          if (c.provider === entry.provider) c.isDefault = false;
        }
        applySelectedCredentialToAiConfig(ai, {
          provider: entry.provider,
          apiKeyEncrypted: encrypted,
          baseUrl: entry.baseUrl,
        });
      }
      ai.credentials.unshift(entry);
    });

    void withDbFallback(
      () =>
        prisma.aiProviderConfig.update({
          where: { guildId },
          data: {
            credentials: localStore.getData().guildConfig.aiProviderConfig.credentials as any,
          },
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId,
      actor,
      action: 'SECRET_ROTATE',
      resourceType: 'AiCredentialVault',
      resourceId: entry.id,
      after: { action: 'added', label: entry.label, provider: entry.provider, keyHint: hint },
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);
    return reply.status(201).send({ credential: sanitizeCredentialForView(entry) });
  });

  fastify.post('/credentials/:guildId/:credId/test', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.AI_TEST);
    if (!actor) return;

    const { credId } = request.params as { guildId: string; credId: string };
    const creds = localStore.getData().guildConfig.aiProviderConfig.credentials || [];
    const target = creds.find((c) => c.id === credId);
    if (!target || target.revokedAt) {
      return reply.status(404).send({ error: 'Active credential not found' });
    }

    const raw = decrypt(target.apiKeyEncrypted);
    if (!raw) {
      return reply.status(400).send({ error: 'Stored credential could not be decrypted cleanly.' });
    }

    const result = await aiOrchestrator.testCredential({
      provider: target.provider,
      apiKey: raw,
      ...(target.baseUrl ? { baseUrl: target.baseUrl } : {}),
    });

    localStore.updateData((d) => {
      const c = d.guildConfig.aiProviderConfig.credentials?.find((x) => x.id === credId);
      if (c) {
        c.lastTestedAt = new Date().toISOString();
        c.lastTestOk = result.ok;
      }
    });

    return reply.send(result);
  });

  fastify.post('/credentials/:guildId/:credId/activate', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.AI_CONFIGURE);
    if (!actor) return;

    const { guildId, credId } = request.params as { guildId: string; credId: string };
    let activated: AiCredentialEntry | null = null;

    localStore.updateData((d) => {
      const ai = d.guildConfig.aiProviderConfig;
      const target = ai.credentials?.find((x) => x.id === credId && !x.revokedAt);
      if (!target) return;
      for (const c of ai.credentials || []) {
        if (c.provider === target.provider) c.isDefault = c.id === credId;
      }
      target.isActive = true;
      target.isDefault = true;
      applySelectedCredentialToAiConfig(ai, {
        provider: target.provider,
        apiKeyEncrypted: target.apiKeyEncrypted,
        baseUrl: target.baseUrl,
      });
      activated = target;
    });

    if (!activated) return reply.status(404).send({ error: 'Credential not found or revoked' });

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'AiCredentialVault',
      resourceId: credId,
      after: {
        action: 'activated',
        label: (activated as AiCredentialEntry).label,
        provider: (activated as AiCredentialEntry).provider,
      },
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);
    return reply.send({ credential: sanitizeCredentialForView(activated) });
  });

  fastify.post('/credentials/:guildId/:credId/rotate', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.SECRET_ROTATE);
    if (!actor) return;

    const { guildId, credId } = request.params as { guildId: string; credId: string };
    const body = request.body as { apiKey: string; baseUrl?: string };
    if (!body?.apiKey?.trim()) {
      return reply.status(400).send({ error: 'New apiKey is required for rotation' });
    }

    const encrypted = encrypt(body.apiKey.trim());
    const hint = maskSecret(body.apiKey.trim());
    let rotated: AiCredentialEntry | null = null;

    localStore.updateData((d) => {
      const ai = d.guildConfig.aiProviderConfig;
      const target = ai.credentials?.find((x) => x.id === credId);
      if (!target) return;
      target.apiKeyEncrypted = encrypted;
      target.keyHint = hint;
      target.isActive = true;
      target.revokedAt = null;
      target.rotatedAt = new Date().toISOString();
      if (body.baseUrl !== undefined) target.baseUrl = body.baseUrl || null;
      if (target.isDefault) {
        ai.apiKeyEncrypted = encrypted;
        if (target.baseUrl) ai.baseUrl = target.baseUrl;
      }
      rotated = target;
    });

    if (!rotated) return reply.status(404).send({ error: 'Credential not found' });

    recordAuditMutation({
      guildId,
      actor,
      action: 'SECRET_ROTATE',
      resourceType: 'AiCredentialVault',
      resourceId: credId,
      after: { action: 'rotated', label: (rotated as AiCredentialEntry).label, keyHint: hint },
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);
    return reply.send({ credential: sanitizeCredentialForView(rotated) });
  });

  fastify.post('/credentials/:guildId/:credId/revoke', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.SECRET_ROTATE);
    if (!actor) return;

    const { guildId, credId } = request.params as { guildId: string; credId: string };
    let revoked: AiCredentialEntry | null = null;

    localStore.updateData((d) => {
      const ai = d.guildConfig.aiProviderConfig;
      const target = ai.credentials?.find((x) => x.id === credId);
      if (!target) return;
      target.isActive = false;
      target.isDefault = false;
      target.revokedAt = new Date().toISOString();
      if (ai.apiKeyEncrypted === target.apiKeyEncrypted) {
        ai.apiKeyEncrypted = null;
      }
      target.apiKeyEncrypted = '';
      revoked = target;
    });

    if (!revoked) return reply.status(404).send({ error: 'Credential not found' });

    recordAuditMutation({
      guildId,
      actor,
      action: 'SECRET_ROTATE',
      resourceType: 'AiCredentialVault',
      resourceId: credId,
      after: { action: 'revoked', label: (revoked as AiCredentialEntry).label },
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);
    return reply.send({ credential: sanitizeCredentialForView(revoked) });
  });

  // GET /api/v1/ai/usage - Usage records & cost breakdown
  fastify.get('/usage', async (request, reply) => {
    const query = request.query as { guildId?: string; days?: string };
    const days = query.days ? parseInt(query.days, 10) : 7;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const where: any = { createdAt: { gte: since } };
    if (query.guildId) where.guildId = query.guildId;

    const [records, config] = await Promise.all([
      withDbFallback<any[]>(
        () =>
          prisma.aiUsageRecord.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: 100,
          }),
        () =>
          (localStore.getData().aiUsageRecords || [])
            .filter((r) => new Date(r.createdAt) >= since)
            .slice(-100)
            .reverse()
      ),
      withDbFallback<any>(
        () =>
          query.guildId
            ? prisma.aiProviderConfig.findUnique({ where: { guildId: query.guildId } })
            : Promise.resolve(null),
        () => localStore.getData().guildConfig.aiProviderConfig
      ),
    ]);

    const totalCost = records.reduce((acc, r) => acc + (r.estimatedCost || 0), 0);
    const totalTokens = records.reduce((acc, r) => acc + (r.totalTokens || 0), 0);

    return reply.send({
      summary: {
        totalRequests: records.length,
        totalTokens,
        totalCostUSD: Number(totalCost.toFixed(4)),
        currentDayCost: config?.currentDayCost || 0,
        currentMonthCost: config?.currentMonthCost || 0,
        dailyCeiling: config?.dailyCostCeiling || 10,
        monthlyCeiling: config?.monthlyCostCeiling || 100,
      },
      records,
    });
  });
};

export default aiRoute;
