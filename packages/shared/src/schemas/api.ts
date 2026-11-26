import { z } from 'zod';

// Generic API response wrappers
export const ApiSuccessSchema = <T extends z.ZodTypeAny>(dataSchema: T) =>
  z.object({
    success: z.literal(true),
    data: dataSchema,
    meta: z
      .object({
        page: z.number().int().optional(),
        limit: z.number().int().optional(),
        total: z.number().int().optional(),
        hasNext: z.boolean().optional(),
      })
      .optional(),
  });

export const ApiErrorSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export const PaginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.string().optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type Pagination = z.infer<typeof PaginationSchema>;

export const BulkActionSchema = z.object({
  ids: z.array(z.string()).min(1).max(100),
  action: z.string(),
  options: z.record(z.unknown()).optional(),
});

export type BulkAction = z.infer<typeof BulkActionSchema>;

export const WebSocketMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('guild_update'),
    guildId: z.string(),
    data: z.record(z.unknown()),
  }),
  z.object({
    type: z.literal('ticket_update'),
    ticketId: z.string(),
    guildId: z.string(),
    data: z.record(z.unknown()),
  }),
  z.object({
    type: z.literal('moderation_action'),
    guildId: z.string(),
    caseId: z.string(),
    data: z.record(z.unknown()),
  }),
  z.object({
    type: z.literal('integration_alert'),
    integrationId: z.string(),
    guildId: z.string(),
    data: z.record(z.unknown()),
  }),
  z.object({
    type: z.literal('ping'),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('pong'),
    timestamp: z.string(),
  }),
]);

export type WebSocketMessage = z.infer<typeof WebSocketMessageSchema>;
