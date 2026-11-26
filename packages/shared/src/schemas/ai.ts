import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const AIProviderSchema = z.enum(['OPENAI', 'ANTHROPIC', 'GOOGLE', 'COHERE', 'CUSTOM']);

export const AIConfigUpdateSchema = z.object({
  provider: AIProviderSchema.optional(),
  model: z.string().optional(),
  apiKey: z.string().optional(), // will be encrypted
  systemPrompt: z.string().max(8000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(32000).optional(),
  contextWindow: z.number().int().min(1).max(100).optional(),
  enableTicketSummary: z.boolean().optional(),
  enableAutoResponse: z.boolean().optional(),
  enableModerationAI: z.boolean().optional(),
  enableConversations: z.boolean().optional(),
  enableImageAnalysis: z.boolean().optional(),
  dailyTokenLimit: z.number().int().positive().optional(),
  perUserDailyLimit: z.number().int().positive().optional(),
  cooldownSeconds: z.number().int().nonnegative().optional(),
  enabledChannels: z.array(DiscordSnowflakeSchema).optional(),
  disabledChannels: z.array(DiscordSnowflakeSchema).optional(),
});

export type AIConfigUpdate = z.infer<typeof AIConfigUpdateSchema>;

export const AIChatRequestSchema = z.object({
  guildId: DiscordSnowflakeSchema.optional(),
  userId: DiscordSnowflakeSchema,
  conversationId: z.string().optional(),
  channelId: DiscordSnowflakeSchema.optional(),
  message: z.string().min(1).max(8000),
  attachmentUrls: z.array(z.string().url()).default([]),
  feature: z.enum(['ticket_summary', 'autoresponse', 'moderation', 'conversation']),
});

export type AIChatRequest = z.infer<typeof AIChatRequestSchema>;

export const AIChatResponseSchema = z.object({
  conversationId: z.string(),
  content: z.string(),
  promptTokens: z.number().int(),
  outputTokens: z.number().int(),
  totalTokens: z.number().int(),
  model: z.string(),
  provider: AIProviderSchema,
  latencyMs: z.number().int(),
});

export type AIChatResponse = z.infer<typeof AIChatResponseSchema>;

export const AIModerationResultSchema = z.object({
  safe: z.boolean(),
  confidence: z.number().min(0).max(1),
  flags: z.array(
    z.object({
      category: z.string(),
      score: z.number().min(0).max(1),
      flagged: z.boolean(),
    })
  ),
  recommendation: z.enum(['allow', 'review', 'delete', 'ban']),
});

export type AIModerationResult = z.infer<typeof AIModerationResultSchema>;
