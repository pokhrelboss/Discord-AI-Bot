import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const CreateGiveawaySchema = z.object({
  guildId: DiscordSnowflakeSchema,
  channelId: DiscordSnowflakeSchema,
  hostId: DiscordSnowflakeSchema,
  prize: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  winnerCount: z.number().int().min(1).max(100).default(1),
  requiredRoleIds: z.array(DiscordSnowflakeSchema).default([]),
  blacklistRoleIds: z.array(DiscordSnowflakeSchema).default([]),
  minLevel: z.number().int().nonnegative().optional(),
  minMessages: z.number().int().nonnegative().optional(),
  minBalance: z.bigint().nonnegative().optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime(),
  extraEntries: z.record(z.string(), z.number().int().positive()).default({}),
});

export type CreateGiveaway = z.infer<typeof CreateGiveawaySchema>;
