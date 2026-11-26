import { prisma, localStore, withDbFallback } from '@discord-ai/db';

const MODEL_PRICING: Record<string, { prompt: number; completion: number }> = {
  'gemini-2.5-flash-lite': { prompt: 0.1, completion: 0.4 },
  'gemini-2.5-flash': { prompt: 0.3, completion: 2.5 },
  'gemini-2.0-flash': { prompt: 0.1, completion: 0.4 },
  'gpt-4o': { prompt: 2.5, completion: 10.0 },
  'gpt-4o-mini': { prompt: 0.15, completion: 0.6 },
  'gpt-4-turbo': { prompt: 10.0, completion: 30.0 },
  'claude-3-5-sonnet': { prompt: 3.0, completion: 15.0 },
  'claude-3-haiku': { prompt: 0.25, completion: 1.25 },
  'gemini-1.5-flash': { prompt: 0.075, completion: 0.3 },
  'gemini-1.5-pro': { prompt: 1.25, completion: 5.0 },
};

export function estimateCost(
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  if (model.endsWith(':free')) return 0;
  const pricing = MODEL_PRICING[model] || { prompt: 0.2, completion: 0.8 };
  const promptCost = (promptTokens / 1_000_000) * pricing.prompt;
  const completionCost = (completionTokens / 1_000_000) * pricing.completion;
  return Number((promptCost + completionCost).toFixed(6));
}

export async function checkBudgetAvailable(guildId: string): Promise<{
  allowed: boolean;
  reason?: string | undefined;
}> {
  const config = await withDbFallback<any>(
    () => prisma.aiProviderConfig.findUnique({ where: { guildId } }),
    () => localStore.getData().guildConfig.aiProviderConfig
  );

  if (!config) {
    return { allowed: true };
  }

  if (config.currentDayCost >= config.dailyCostCeiling) {
    return {
      allowed: false,
      reason: `Daily cost ceiling of $${config.dailyCostCeiling} reached`,
    };
  }

  if (config.currentMonthCost >= config.monthlyCostCeiling) {
    return {
      allowed: false,
      reason: `Monthly cost ceiling of $${config.monthlyCostCeiling} reached`,
    };
  }

  return { allowed: true };
}

export async function recordAiUsage(params: {
  guildId?: string | undefined;
  channelId?: string | undefined;
  userId?: string | undefined;
  sessionId?: string | undefined;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  success: boolean;
  errorType?: string | undefined;
}): Promise<void> {
  const totalTokens = params.promptTokens + params.completionTokens;
  const estimatedCost = estimateCost(params.model, params.promptTokens, params.completionTokens);

  // Record in localStore asynchronously without stalling hot path
  localStore.updateDataDeferred((data) => {
    if (!data.aiUsageRecords) data.aiUsageRecords = [];
    data.aiUsageRecords.push({
      id: `usage_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      guildId: params.guildId ?? null,
      channelId: params.channelId ?? null,
      userId: params.userId ?? null,
      model: params.model,
      promptTokens: params.promptTokens,
      completionTokens: params.completionTokens,
      totalTokens,
      estimatedCost,
      latencyMs: params.latencyMs,
      success: params.success,
      errorType: params.errorType ?? null,
      createdAt: new Date().toISOString(),
    });
    if (data.aiUsageRecords.length > 500) {
      data.aiUsageRecords = data.aiUsageRecords.slice(-500);
    }
    if (estimatedCost > 0) {
      data.guildConfig.aiProviderConfig.currentDayCost += estimatedCost;
      data.guildConfig.aiProviderConfig.currentMonthCost += estimatedCost;
    }
  });

  // Persist to PostgreSQL non-blocking only when circuit is healthy
  void withDbFallback(
    async () => {
      await prisma.aiUsageRecord.create({
        data: {
          guildId: params.guildId ?? null,
          channelId: params.channelId ?? null,
          userId: params.userId ?? null,
          sessionId: params.sessionId ?? null,
          model: params.model,
          promptTokens: params.promptTokens,
          completionTokens: params.completionTokens,
          totalTokens,
          estimatedCost,
          latencyMs: params.latencyMs,
          success: params.success,
          errorType: params.errorType ?? null,
        },
      });
      if (params.guildId && estimatedCost > 0) {
        await prisma.aiProviderConfig.updateMany({
          where: { guildId: params.guildId },
          data: {
            currentDayCost: { increment: estimatedCost },
            currentMonthCost: { increment: estimatedCost },
          },
        });
      }
    },
    () => undefined
  );
}
