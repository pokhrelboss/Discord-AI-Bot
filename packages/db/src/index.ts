export { PrismaClient } from '@prisma/client';
export type {
  GuildConfig,
  ChannelConfig,
  StaffRoleMapping,
  UserConsent,
  AiProviderConfig,
  KnowledgeDocument,
  KnowledgeRevision,
  ProductCatalogItem,
  ConversationSession,
  ConversationMessage,
  AiMemoryItem,
  Ticket,
  TicketEvent,
  TicketAssignment,
  TicketInternalNote,
  ModerationRule,
  ModerationEvent,
  ModerationAppeal,
  AuditLog,
  IntegrationConfig,
  WebhookReceipt,
  AiUsageRecord,
  SystemJob,
  StaffSession,
  Prisma,
} from '@prisma/client';

export {
  ChannelMode,
  TicketStatus,
  TicketCategory,
  TicketPriority,
  ModerationAction,
  KnowledgeStatus,
  ConsentState,
  AuditAction,
} from '@prisma/client';

import { PrismaClient } from '@prisma/client';

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

export function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: process.env['NODE_ENV'] === 'development' ? ['warn', 'error'] : ['error'],
  });
}

// Singleton for server-side use
export const prisma: PrismaClient = globalThis.__prisma ?? createPrismaClient();

if (process.env['NODE_ENV'] !== 'production') {
  globalThis.__prisma = prisma;
}

export * from './localStore.js';
export * from './kbV2Seed.js';
export * from './knifeBabyPreset.js';
export * from './dbHealth.js';
