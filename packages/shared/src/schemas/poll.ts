import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const PollOptionInputSchema = z.object({
  label: z.string().min(1).max(100),
  emoji: z.string().optional(),
});

export const CreatePollSchema = z.object({
  guildId: DiscordSnowflakeSchema,
  channelId: DiscordSnowflakeSchema,
  creatorId: DiscordSnowflakeSchema,
  question: z.string().min(1).max(300),
  description: z.string().max(1000).optional(),
  options: z.array(PollOptionInputSchema).min(2).max(25),
  multiSelect: z.boolean().default(false),
  anonymous: z.boolean().default(false),
  showResults: z.boolean().default(true),
  requiredRoleIds: z.array(DiscordSnowflakeSchema).default([]),
  endsAt: z.string().datetime().optional(),
});

export type CreatePoll = z.infer<typeof CreatePollSchema>;

export const SubmitVoteSchema = z.object({
  pollId: z.string(),
  optionIds: z.array(z.string()).min(1),
  userId: DiscordSnowflakeSchema,
});

export type SubmitVote = z.infer<typeof SubmitVoteSchema>;
