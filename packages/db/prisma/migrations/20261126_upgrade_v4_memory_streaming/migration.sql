-- Upgrade v4: Persistent AI Memory, Short-Term Sessions, Streaming Edit Interval Controls & Message Reliability
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "memoryEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "memoryDefaultOptIn" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "memoryRetentionDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "memoryMaxItemsPerUser" INTEGER NOT NULL DEFAULT 25;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "memorySemanticTopK" INTEGER NOT NULL DEFAULT 4;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "shortTermContextTurns" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "shortTermTtlMinutes" INTEGER NOT NULL DEFAULT 120;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "voiceMemoryEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "streamUpdateIntervalMs" INTEGER NOT NULL DEFAULT 850;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "streamInitialDelayMs" INTEGER NOT NULL DEFAULT 500;
ALTER TABLE "guild_configs" ADD COLUMN IF NOT EXISTS "streamMinChunkChars" INTEGER NOT NULL DEFAULT 48;

ALTER TABLE "user_consents" ADD COLUMN IF NOT EXISTS "memoryOptIn" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "conversation_sessions" ADD COLUMN IF NOT EXISTS "scopeKey" TEXT;
ALTER TABLE "conversation_sessions" ADD COLUMN IF NOT EXISTS "summary" TEXT;
ALTER TABLE "conversation_sessions" ADD COLUMN IF NOT EXISTS "summaryUpdatedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "conversation_sessions_scopeKey_key" ON "conversation_sessions"("scopeKey");

ALTER TABLE "conversation_messages" ADD COLUMN IF NOT EXISTS "authorId" TEXT;
ALTER TABLE "conversation_messages" ADD COLUMN IF NOT EXISTS "authorName" TEXT;
ALTER TABLE "conversation_messages" ADD COLUMN IF NOT EXISTS "messageId" TEXT;

CREATE TABLE IF NOT EXISTS "ai_memory_items" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "userId" TEXT,
  "scopeKey" TEXT,
  "memoryType" TEXT NOT NULL DEFAULT 'user_fact',
  "category" TEXT NOT NULL DEFAULT 'general',
  "content" TEXT NOT NULL,
  "normalizedKey" TEXT NOT NULL,
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.85,
  "source" TEXT NOT NULL DEFAULT 'chat',
  "isApproved" BOOLEAN NOT NULL DEFAULT true,
  "expiresAt" TIMESTAMP(3),
  "lastAccessedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_memory_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ai_memory_items_guildId_userId_idx" ON "ai_memory_items"("guildId", "userId");
CREATE INDEX IF NOT EXISTS "ai_memory_items_guildId_memoryType_idx" ON "ai_memory_items"("guildId", "memoryType");
CREATE INDEX IF NOT EXISTS "ai_memory_items_guildId_normalizedKey_idx" ON "ai_memory_items"("guildId", "normalizedKey");
