import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const IntegrationProviderSchema = z.enum([
  'WEBSITE_CHECKER',
  'CUSTOM_WEBHOOK',
  'RSS_FEED',
  'GITHUB',
  'STRIPE',
  'PAYPAL',
  'CUSTOM',
]);

export const CreateIntegrationSchema = z.object({
  guildId: DiscordSnowflakeSchema,
  name: z.string().min(1).max(100),
  provider: IntegrationProviderSchema,
  config: z.record(z.unknown()).default({}),
  notifyChannelId: DiscordSnowflakeSchema.optional(),
  notifyRoleIds: z.array(DiscordSnowflakeSchema).default([]),
  mentionOnAlert: z.boolean().default(true),

  // Website checker
  checkUrl: z.string().url().optional(),
  checkIntervalMin: z.number().int().min(1).max(1440).default(5),
});

export type CreateIntegration = z.infer<typeof CreateIntegrationSchema>;

export const UpdateIntegrationSchema = CreateIntegrationSchema.partial().omit({
  guildId: true,
  provider: true,
});
export type UpdateIntegration = z.infer<typeof UpdateIntegrationSchema>;

export const WebhookPayloadSchema = z.object({
  integrationId: z.string(),
  event: z.string(),
  data: z.record(z.unknown()),
  timestamp: z.string().datetime(),
  signature: z.string().optional(),
});

export type WebhookPayload = z.infer<typeof WebhookPayloadSchema>;

export const WebsiteStatusSchema = z.object({
  url: z.string().url(),
  isUp: z.boolean(),
  statusCode: z.number().int().optional(),
  responseTimeMs: z.number().int().optional(),
  error: z.string().optional(),
  checkedAt: z.string().datetime(),
});

export type WebsiteStatus = z.infer<typeof WebsiteStatusSchema>;
