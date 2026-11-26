import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const ModerationActionSchema = z.enum([
  'WARN',
  'MUTE',
  'KICK',
  'SOFTBAN',
  'BAN',
  'UNBAN',
  'UNMUTE',
  'TIMEOUT',
  'NOTE',
  'ROLE_ADD',
  'ROLE_REMOVE',
  'CHANNEL_LOCK',
  'SLOWMODE',
]);

export const CreateModerationCaseSchema = z.object({
  guildId: DiscordSnowflakeSchema,
  moderatorId: DiscordSnowflakeSchema,
  targetId: DiscordSnowflakeSchema,
  action: ModerationActionSchema,
  reason: z.string().max(1000).optional(),
  evidence: z.array(z.string().url()).default([]),
  duration: z.number().int().positive().optional(), // seconds
  dmUser: z.boolean().default(true),
});

export type CreateModerationCase = z.infer<typeof CreateModerationCaseSchema>;

export const UpdateModerationCaseSchema = z.object({
  reason: z.string().max(1000).optional(),
  active: z.boolean().optional(),
  appealStatus: z.enum(['pending', 'approved', 'denied']).nullable().optional(),
  appealNote: z.string().max(1000).optional(),
});

export type UpdateModerationCase = z.infer<typeof UpdateModerationCaseSchema>;

export const AutomodRuleSchema = z.object({
  guildId: DiscordSnowflakeSchema,
  name: z.string().min(1).max(100),
  enabled: z.boolean().default(true),
  triggerType: z.enum([
    'spam',
    'badwords',
    'links',
    'caps',
    'zalgo',
    'mass_mention',
    'raid',
    'invite',
    'regex',
  ]),
  patterns: z.array(z.string()).default([]),
  threshold: z.number().int().positive().optional(),
  windowSeconds: z.number().int().positive().optional(),
  ignoredChannels: z.array(DiscordSnowflakeSchema).default([]),
  ignoredRoles: z.array(DiscordSnowflakeSchema).default([]),
  actions: z.array(z.enum(['DELETE', 'WARN', 'MUTE', 'KICK', 'BAN', 'LOG', 'REACT'])).min(1),
  muteDuration: z.number().int().positive().optional(),
  deleteMessage: z.boolean().default(true),
  logChannelId: DiscordSnowflakeSchema.optional(),
});

export type AutomodRule = z.infer<typeof AutomodRuleSchema>;

export const AppealSchema = z.object({
  caseId: z.string(),
  userId: DiscordSnowflakeSchema,
  text: z.string().min(50).max(2000),
});

export type Appeal = z.infer<typeof AppealSchema>;
