import { z } from 'zod';

export const DiscordSnowflakeSchema = z
  .string()
  .regex(/^\d{17,20}$/, 'Must be a valid Discord snowflake');

export const GuildConfigUpdateSchema = z.object({
  prefix: z.string().min(1).max(5).optional(),
  locale: z.string().optional(),
  timezone: z.string().optional(),
  botNickname: z.string().max(32).nullable().optional(),
  mainColor: z.number().int().min(0).max(0xffffff).optional(),

  logChannelId: DiscordSnowflakeSchema.nullable().optional(),
  modLogChannelId: DiscordSnowflakeSchema.nullable().optional(),
  welcomeChannelId: DiscordSnowflakeSchema.nullable().optional(),
  leaveChannelId: DiscordSnowflakeSchema.nullable().optional(),
  systemChannelId: DiscordSnowflakeSchema.nullable().optional(),
  suggestionChannelId: DiscordSnowflakeSchema.nullable().optional(),

  muteRoleId: DiscordSnowflakeSchema.nullable().optional(),
  memberRoleId: DiscordSnowflakeSchema.nullable().optional(),
  adminRoleIds: z.array(DiscordSnowflakeSchema).optional(),
  modRoleIds: z.array(DiscordSnowflakeSchema).optional(),
  helperRoleIds: z.array(DiscordSnowflakeSchema).optional(),

  enableTickets: z.boolean().optional(),
  enableModeration: z.boolean().optional(),
  enableAI: z.boolean().optional(),
  enableEconomy: z.boolean().optional(),
  enableLevels: z.boolean().optional(),
  enableWelcome: z.boolean().optional(),
  enableLogging: z.boolean().optional(),
  enableAutomod: z.boolean().optional(),
  enableVerification: z.boolean().optional(),
  enableGiveaways: z.boolean().optional(),
  enableApplications: z.boolean().optional(),
  enableReactionRoles: z.boolean().optional(),
  enableTempChannels: z.boolean().optional(),
});

export type GuildConfigUpdate = z.infer<typeof GuildConfigUpdateSchema>;

export const GuildSchema = z.object({
  id: DiscordSnowflakeSchema,
  name: z.string(),
  icon: z.string().nullable(),
  ownerId: DiscordSnowflakeSchema,
  memberCount: z.number().int().nonnegative(),
  premiumTier: z.number().int().min(0).max(3),
  premiumCount: z.number().int().nonnegative(),
  joinedAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Guild = z.infer<typeof GuildSchema>;

export const CreateGuildSchema = GuildSchema.pick({
  id: true,
  name: true,
  icon: true,
  ownerId: true,
  memberCount: true,
  premiumTier: true,
  premiumCount: true,
});

export type CreateGuild = z.infer<typeof CreateGuildSchema>;
