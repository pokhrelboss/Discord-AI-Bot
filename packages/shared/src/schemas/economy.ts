import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const EconomyTransactionTypeSchema = z.enum([
  'EARN',
  'SPEND',
  'TRANSFER',
  'BONUS',
  'DEDUCT',
  'REFUND',
]);

export const TransferSchema = z.object({
  fromUserId: DiscordSnowflakeSchema,
  toUserId: DiscordSnowflakeSchema,
  guildId: DiscordSnowflakeSchema,
  amount: z.bigint().positive(),
  description: z.string().max(200).optional(),
});

export type Transfer = z.infer<typeof TransferSchema>;

export const EconomyConfigUpdateSchema = z.object({
  currencyName: z.string().min(1).max(32).optional(),
  currencySymbol: z.string().min(1).max(8).optional(),
  startingBalance: z.number().int().nonnegative().optional(),
  messageEarnMin: z.number().int().nonnegative().optional(),
  messageEarnMax: z.number().int().nonnegative().optional(),
  voiceEarnPerMin: z.number().int().nonnegative().optional(),
  dailyAmount: z.number().int().positive().optional(),
  weeklyAmount: z.number().int().positive().optional(),
  dailyCooldown: z.number().int().positive().optional(),
  weeklyCooldown: z.number().int().positive().optional(),
  messageCooldown: z.number().int().nonnegative().optional(),
  maxBalance: z.bigint().positive().nullable().optional(),
  maxTransfer: z.number().int().positive().nullable().optional(),
});

export type EconomyConfigUpdate = z.infer<typeof EconomyConfigUpdateSchema>;
