import { z } from 'zod';
import { DiscordSnowflakeSchema } from './guild.js';

export const TicketStatusSchema = z.enum([
  'OPEN',
  'PENDING',
  'ON_HOLD',
  'RESOLVED',
  'CLOSED',
  'CANCELLED',
]);
export const TicketPrioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL']);

export const CreateTicketSchema = z.object({
  guildId: DiscordSnowflakeSchema,
  categoryId: z.string().optional(),
  creatorId: DiscordSnowflakeSchema,
  subject: z.string().max(200).optional(),
  description: z.string().max(4000).optional(),
  priority: TicketPrioritySchema.default('MEDIUM'),
  tags: z.array(z.string()).default([]),
});

export type CreateTicket = z.infer<typeof CreateTicketSchema>;

export const UpdateTicketSchema = z.object({
  status: TicketStatusSchema.optional(),
  priority: TicketPrioritySchema.optional(),
  subject: z.string().max(200).optional(),
  assigneeId: DiscordSnowflakeSchema.nullable().optional(),
  claimedById: DiscordSnowflakeSchema.nullable().optional(),
  tags: z.array(z.string()).optional(),
});

export type UpdateTicket = z.infer<typeof UpdateTicketSchema>;

export const TicketMessageSchema = z.object({
  ticketId: z.string(),
  authorId: DiscordSnowflakeSchema,
  content: z.string().min(1).max(4000),
  attachments: z.array(z.string().url()).default([]),
  isInternal: z.boolean().default(false),
  isAI: z.boolean().default(false),
});

export type TicketMessage = z.infer<typeof TicketMessageSchema>;

export const TicketRatingSchema = z.object({
  ticketId: z.string(),
  userId: DiscordSnowflakeSchema,
  rating: z.number().int().min(1).max(5),
  feedback: z.string().max(1000).optional(),
});

export type TicketRating = z.infer<typeof TicketRatingSchema>;

export const TicketCategorySchema = z.object({
  guildId: DiscordSnowflakeSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  emoji: z.string().optional(),
  channelId: DiscordSnowflakeSchema.optional(),
  roleIds: z.array(DiscordSnowflakeSchema).default([]),
  logChannelId: DiscordSnowflakeSchema.optional(),
  maxOpen: z.number().int().min(1).max(10).default(1),
  closeOnInactive: z.number().int().optional(),
  requireTopic: z.boolean().default(false),
  pingRoles: z.boolean().default(true),
  allowClose: z.boolean().default(true),
  transcriptMode: z.enum(['full', 'summary', 'none']).default('full'),
  welcomeMessage: z.string().max(2000).optional(),
  closeMessage: z.string().max(2000).optional(),
  defaultPriority: TicketPrioritySchema.default('MEDIUM'),
  position: z.number().int().default(0),
  enabled: z.boolean().default(true),
});

export type TicketCategory = z.infer<typeof TicketCategorySchema>;
