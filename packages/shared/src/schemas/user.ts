import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const UserSchema = z.object({
  id: DiscordSnowflakeSchema,
  username: z.string().min(1).max(32),
  discriminator: z.string().default('0'),
  globalName: z.string().nullable().optional(),
  avatar: z.string().nullable().optional(),
  bot: z.boolean().default(false),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type User = z.infer<typeof UserSchema>;

export const GuildMemberSchema = z.object({
  id: z.string(),
  guildId: DiscordSnowflakeSchema,
  userId: DiscordSnowflakeSchema,
  nickname: z.string().nullable().optional(),
  roleIds: z.array(DiscordSnowflakeSchema).default([]),
  role: z
    .enum(['OWNER', 'ADMIN', 'MODERATOR', 'HELPER', 'MEMBER', 'MUTED', 'BANNED'])
    .default('MEMBER'),
  isBanned: z.boolean().default(false),
  isMuted: z.boolean().default(false),
  xp: z.number().int().nonnegative().default(0),
  level: z.number().int().nonnegative().default(0),
  messages: z.number().int().nonnegative().default(0),
  voiceTime: z.number().int().nonnegative().default(0),
  joinedAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type GuildMember = z.infer<typeof GuildMemberSchema>;

export const CreateUserSchema = UserSchema.omit({ createdAt: true, updatedAt: true });
export type CreateUser = z.infer<typeof CreateUserSchema>;
