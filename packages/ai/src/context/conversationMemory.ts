import {
  prisma,
  localStore,
  withDbFallback,
  LocalConversationSession,
  LocalConversationMessage,
} from '@discord-ai/db';

export interface ConversationTurn {
  role: 'user' | 'assistant';
  authorId?: string | undefined;
  authorName?: string | undefined;
  messageId?: string | undefined;
  content: string;
  timestamp: number;
}

export interface ConversationScopeOptions {
  guildId: string;
  channelId: string;
  threadId?: string | undefined;
  ticketId?: string | undefined;
  isDm?: boolean | undefined;
  userId?: string | undefined;
}

export interface AppendTurnOptions {
  guildId?: string | undefined;
  channelId?: string | undefined;
  userId?: string | undefined;
  ttlMinutes?: number | undefined;
  maxTurns?: number | undefined;
  persistNow?: boolean | undefined;
}

interface CachedSessionState {
  scopeKey: string;
  guildId: string;
  channelId: string;
  userId?: string | null;
  turns: ConversationTurn[];
  summary: string | null;
  summaryUpdatedAt: number | null;
  lastActivityAt: number;
  expiresAt: number;
  hydrated: boolean;
}

const DEFAULT_TTL_MINUTES = 120;
const MAX_STORED_MESSAGES_PER_SESSION = 30;
const SUMMARIZE_THRESHOLD = 12;

export function buildScopeKey(opts: ConversationScopeOptions): string {
  if (opts.isDm && opts.userId) return `dm:${opts.userId}`;
  if (opts.ticketId) return `ticket:${opts.ticketId}`;
  if (opts.threadId) return `thread:${opts.threadId}`;
  return `chan:${opts.guildId}:${opts.channelId}`;
}

export function parseScopeKey(
  scopeKey: string,
  fallbackGuildId?: string
): { guildId: string; channelId: string; userId?: string | null } {
  const storeGuildId = fallbackGuildId || localStore.getData().guildConfig.guildId;
  if (scopeKey.startsWith('dm:')) {
    const userId = scopeKey.slice(3);
    return { guildId: storeGuildId, channelId: `dm_${userId}`, userId };
  }
  if (scopeKey.startsWith('ticket:')) {
    return { guildId: storeGuildId, channelId: scopeKey, userId: null };
  }
  if (scopeKey.startsWith('thread:')) {
    return { guildId: storeGuildId, channelId: scopeKey.slice(7), userId: null };
  }
  if (scopeKey.startsWith('chan:')) {
    const parts = scopeKey.split(':');
    return {
      guildId: parts[1] || storeGuildId,
      channelId: parts[2] || 'unknown',
      userId: null,
    };
  }
  return { guildId: storeGuildId, channelId: scopeKey, userId: null };
}

function buildCompactExtractiveSummary(
  priorSummary: string | null,
  evictedTurns: ConversationTurn[]
): string {
  const speakers = Array.from(
    new Set(
      evictedTurns
        .filter((t) => t.role === 'user' && t.authorName)
        .map((t) => t.authorName as string)
    )
  ).slice(0, 4);

  const highlights = evictedTurns
    .filter((t) => t.content.trim().length > 4)
    .slice(-6)
    .map((t) => {
      const who = t.role === 'user' ? t.authorName || 'user' : 'Discord AI Bot';
      const snippet = t.content.replace(/\s+/g, ' ').trim().slice(0, 95);
      return `${who}: ${snippet}`;
    });

  const block = `${speakers.length > 0 ? `[Participants: ${speakers.join(', ')}] ` : ''}${highlights.join(' | ')}`;
  if (!priorSummary) return block.slice(0, 520);
  const combined = `${priorSummary} || ${block}`;
  return combined.length > 620 ? combined.slice(-620) : combined;
}

export class ConversationMemoryStore {
  private scopes = new Map<string, CachedSessionState>();

  private getConfigLimits(
    overrideTtl?: number,
    overrideMaxTurns?: number
  ): {
    ttlMs: number;
    maxTurns: number;
  } {
    const gc = localStore.getData().guildConfig;
    const ttlMinutes = Math.max(5, overrideTtl ?? gc.shortTermTtlMinutes ?? DEFAULT_TTL_MINUTES);
    const maxTurns = Math.max(4, overrideMaxTurns ?? gc.shortTermContextTurns ?? 10);
    return {
      ttlMs: ttlMinutes * 60_000,
      maxTurns,
    };
  }

  private pruneExpiredRam(): void {
    const now = Date.now();
    for (const [k, sess] of this.scopes.entries()) {
      if (sess.expiresAt <= now) {
        this.scopes.delete(k);
      }
    }
  }

  private loadFromLocalStoreSync(scopeKey: string): CachedSessionState | null {
    const data = localStore.getData();
    const session = (data.conversationSessions || []).find((s) => s.scopeKey === scopeKey);
    if (!session) return null;

    const now = Date.now();
    const expMs = session.expiresAt
      ? new Date(session.expiresAt).getTime()
      : now + DEFAULT_TTL_MINUTES * 60_000;
    if (expMs <= now) {
      return null;
    }

    const turns: ConversationTurn[] = (session.messages || [])
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        ...(m.authorId ? { authorId: m.authorId } : {}),
        ...(m.authorName ? { authorName: m.authorName } : {}),
        ...(m.messageId ? { messageId: m.messageId } : {}),
        content: m.content,
        timestamp: new Date(m.createdAt).getTime() || now,
      }));

    const cached: CachedSessionState = {
      scopeKey,
      guildId: session.guildId,
      channelId: session.channelId,
      userId: session.userId ?? null,
      turns,
      summary: session.summary ?? null,
      summaryUpdatedAt: session.summaryUpdatedAt
        ? new Date(session.summaryUpdatedAt).getTime()
        : null,
      lastActivityAt: new Date(session.lastActivityAt).getTime() || now,
      expiresAt: expMs,
      hydrated: true,
    };
    this.scopes.set(scopeKey, cached);
    return cached;
  }

  public append(scopeKey: string, turn: ConversationTurn, opts?: AppendTurnOptions): void {
    const { ttlMs } = this.getConfigLimits(opts?.ttlMinutes, opts?.maxTurns);
    const now = Date.now();
    const parsed = parseScopeKey(scopeKey, opts?.guildId);
    const guildId = opts?.guildId || parsed.guildId;
    const channelId = opts?.channelId || parsed.channelId;
    const userId = opts?.userId ?? turn.authorId ?? parsed.userId ?? null;

    let session = this.scopes.get(scopeKey);
    if (!session || session.expiresAt <= now) {
      session = this.loadFromLocalStoreSync(scopeKey) ?? {
        scopeKey,
        guildId,
        channelId,
        userId,
        turns: [],
        summary: null,
        summaryUpdatedAt: null,
        lastActivityAt: now,
        expiresAt: now + ttlMs,
        hydrated: true,
      };
    }

    // Deduplicate same messageId or exact duplicate consecutive turn
    const lastTurn = session.turns[session.turns.length - 1];
    if (
      turn.messageId &&
      session.turns.some(
        (t) => t.messageId && t.messageId === turn.messageId && t.role === turn.role
      )
    ) {
      return;
    }
    if (
      lastTurn &&
      lastTurn.role === turn.role &&
      lastTurn.content === turn.content &&
      lastTurn.authorId === turn.authorId &&
      Math.abs(turn.timestamp - lastTurn.timestamp) < 4000
    ) {
      return;
    }

    const sanitizedTurn: ConversationTurn = {
      ...turn,
      content: turn.content.slice(0, 1800),
    };
    session.turns.push(sanitizedTurn);
    session.lastActivityAt = now;
    session.expiresAt = now + ttlMs;
    if (!session.userId && userId) session.userId = userId;

    // Compact older turns into running session summary cleanly
    if (session.turns.length > MAX_STORED_MESSAGES_PER_SESSION) {
      const overflowCount = session.turns.length - SUMMARIZE_THRESHOLD;
      if (overflowCount > 0) {
        const evicted = session.turns.splice(0, overflowCount);
        session.summary = buildCompactExtractiveSummary(session.summary, evicted);
        session.summaryUpdatedAt = now;
      }
    }

    this.scopes.set(scopeKey, session);

    const persistUpdater = (data: ReturnType<typeof localStore.getData>) => {
      if (!data.conversationSessions) data.conversationSessions = [];
      const existingIdx = data.conversationSessions.findIndex((s) => s.scopeKey === scopeKey);
      const localMessages: LocalConversationMessage[] = session!.turns.map((t, idx) => ({
        id: `cmsg_${t.timestamp}_${idx}`,
        role: t.role,
        authorId: t.authorId ?? null,
        authorName: t.authorName ?? null,
        messageId: t.messageId ?? null,
        content: t.content,
        createdAt: new Date(t.timestamp).toISOString(),
      }));

      const nextRecord: LocalConversationSession = {
        id:
          existingIdx >= 0
            ? data.conversationSessions[existingIdx]!.id
            : `csess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        guildId: session!.guildId,
        channelId: session!.channelId,
        userId: session!.userId ?? null,
        scopeKey,
        summary: session!.summary,
        summaryUpdatedAt: session!.summaryUpdatedAt
          ? new Date(session!.summaryUpdatedAt).toISOString()
          : null,
        messageCount: localMessages.length,
        lastActivityAt: new Date(now).toISOString(),
        expiresAt: new Date(session!.expiresAt).toISOString(),
        createdAt:
          existingIdx >= 0
            ? data.conversationSessions[existingIdx]!.createdAt
            : new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        messages: localMessages,
      };

      if (existingIdx >= 0) {
        data.conversationSessions[existingIdx] = nextRecord;
      } else {
        data.conversationSessions.unshift(nextRecord);
      }

      // Prune expired & cap at 120 persisted sessions
      data.conversationSessions = data.conversationSessions
        .filter((s) => !s.expiresAt || new Date(s.expiresAt).getTime() > now)
        .sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime())
        .slice(0, 120);
    };

    if (opts?.persistNow || turn.role === 'assistant') {
      localStore.updateData(persistUpdater);
    } else {
      localStore.updateDataDeferred(persistUpdater);
    }

    // Best-effort non-blocking PostgreSQL write
    void withDbFallback(
      async () => {
        const upserted = await prisma.conversationSession.upsert({
          where: { scopeKey },
          create: {
            guildId: session!.guildId,
            channelId: session!.channelId,
            userId: session!.userId || 'shared',
            scopeKey,
            summary: session!.summary,
            summaryUpdatedAt: session!.summaryUpdatedAt
              ? new Date(session!.summaryUpdatedAt)
              : null,
            messageCount: session!.turns.length,
            lastActivityAt: new Date(now),
            expiresAt: new Date(session!.expiresAt),
          },
          update: {
            summary: session!.summary,
            summaryUpdatedAt: session!.summaryUpdatedAt
              ? new Date(session!.summaryUpdatedAt)
              : null,
            messageCount: session!.turns.length,
            lastActivityAt: new Date(now),
            expiresAt: new Date(session!.expiresAt),
          },
        });
        await prisma.conversationMessage.create({
          data: {
            sessionId: upserted.id,
            role: sanitizedTurn.role,
            authorId: sanitizedTurn.authorId ?? null,
            authorName: sanitizedTurn.authorName ?? null,
            messageId: sanitizedTurn.messageId ?? null,
            content: sanitizedTurn.content,
            createdAt: new Date(sanitizedTurn.timestamp),
          },
        });
      },
      () => null
    );
  }

  public getHistory(scopeKey: string, limit?: number): ConversationTurn[] {
    const { maxTurns } = this.getConfigLimits(undefined, limit);
    const effectiveLimit = limit ?? maxTurns;
    const now = Date.now();
    let session = this.scopes.get(scopeKey);
    if (!session || session.expiresAt <= now) {
      if (session && session.expiresAt <= now) this.scopes.delete(scopeKey);
      session = this.loadFromLocalStoreSync(scopeKey) ?? undefined;
    }
    if (!session) return [];
    return session.turns.slice(-effectiveLimit);
  }

  public async getHistoryAsync(
    scopeKey: string,
    limit?: number,
    ttlMinutes?: number
  ): Promise<{ turns: ConversationTurn[]; summary: string | null }> {
    const { maxTurns } = this.getConfigLimits(ttlMinutes, limit);
    const effectiveLimit = limit ?? maxTurns;
    const now = Date.now();

    const ramHit = this.scopes.get(scopeKey);
    if (ramHit && ramHit.expiresAt > now && ramHit.hydrated) {
      return {
        turns: ramHit.turns.slice(-effectiveLimit),
        summary: ramHit.summary,
      };
    }

    const dbSession = await withDbFallback(
      async () => {
        const s = await prisma.conversationSession.findUnique({
          where: { scopeKey },
          include: {
            messages: {
              orderBy: { createdAt: 'asc' },
              take: MAX_STORED_MESSAGES_PER_SESSION,
            },
          },
        });
        if (!s) return null;
        if (s.expiresAt && s.expiresAt.getTime() <= now) return null;
        return s;
      },
      () => null
    );

    if (dbSession) {
      const hydratedTurns: ConversationTurn[] = dbSession.messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          ...(m.authorId ? { authorId: m.authorId } : {}),
          ...(m.authorName ? { authorName: m.authorName } : {}),
          ...(m.messageId ? { messageId: m.messageId } : {}),
          content: m.content,
          timestamp: m.createdAt.getTime(),
        }));
      const cached: CachedSessionState = {
        scopeKey,
        guildId: dbSession.guildId,
        channelId: dbSession.channelId ?? 'unknown',
        userId: dbSession.userId,
        turns: hydratedTurns,
        summary: dbSession.summary,
        summaryUpdatedAt: dbSession.summaryUpdatedAt ? dbSession.summaryUpdatedAt.getTime() : null,
        lastActivityAt: dbSession.lastActivityAt.getTime(),
        expiresAt: dbSession.expiresAt
          ? dbSession.expiresAt.getTime()
          : now + DEFAULT_TTL_MINUTES * 60_000,
        hydrated: true,
      };
      this.scopes.set(scopeKey, cached);
      return {
        turns: hydratedTurns.slice(-effectiveLimit),
        summary: dbSession.summary,
      };
    }

    const local = this.loadFromLocalStoreSync(scopeKey);
    if (!local) return { turns: [], summary: null };
    return {
      turns: local.turns.slice(-effectiveLimit),
      summary: local.summary,
    };
  }

  public toChatMessages(
    scopeKey: string,
    maxTurns?: number
  ): Array<{ role: 'user' | 'assistant'; content: string }> {
    const turns = this.getHistory(scopeKey, maxTurns);
    return turns.map((t) => ({
      role: t.role,
      content:
        t.role === 'user' && t.authorName
          ? `[${t.authorName}${t.authorId ? ` (id:${t.authorId})` : ''}]: ${t.content}`
          : t.content,
    }));
  }

  public async getPromptContextAsync(
    scopeKey: string,
    maxTurns?: number,
    ttlMinutes?: number
  ): Promise<{
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    summary: string | null;
  }> {
    const { turns, summary } = await this.getHistoryAsync(scopeKey, maxTurns, ttlMinutes);
    return {
      messages: turns.map((t) => ({
        role: t.role,
        content:
          t.role === 'user' && t.authorName
            ? `[${t.authorName}${t.authorId ? ` (id:${t.authorId})` : ''}]: ${t.content}`
            : t.content,
      })),
      summary,
    };
  }

  public async updateSummaryAsync(scopeKey: string, summary: string): Promise<void> {
    const trimmed = summary.trim().slice(0, 800);
    const now = Date.now();
    const cached = this.scopes.get(scopeKey);
    if (cached) {
      cached.summary = trimmed;
      cached.summaryUpdatedAt = now;
    }

    localStore.updateData((d) => {
      const target = (d.conversationSessions || []).find((s) => s.scopeKey === scopeKey);
      if (target) {
        target.summary = trimmed;
        target.summaryUpdatedAt = new Date(now).toISOString();
        target.updatedAt = new Date(now).toISOString();
      }
    });

    await withDbFallback(
      () =>
        prisma.conversationSession.updateMany({
          where: { scopeKey },
          data: { summary: trimmed, summaryUpdatedAt: new Date(now) },
        }),
      () => null
    );
  }

  public clearScope(scopeKey: string): void {
    this.scopes.delete(scopeKey);
    localStore.updateData((d) => {
      if (d.conversationSessions) {
        d.conversationSessions = d.conversationSessions.filter((s) => s.scopeKey !== scopeKey);
      }
    });
    void withDbFallback(
      () => prisma.conversationSession.deleteMany({ where: { scopeKey } }),
      () => null
    );
  }

  public async clearUserSessions(guildId: string, userId: string): Promise<number> {
    let removed = 0;
    const dmKey = `dm:${userId}`;
    this.scopes.delete(dmKey);
    for (const [k, s] of this.scopes.entries()) {
      if (s.guildId === guildId && s.userId === userId) {
        this.scopes.delete(k);
        removed++;
      } else if (s.guildId === guildId) {
        s.turns = s.turns.filter((t) => t.authorId !== userId);
      }
    }

    localStore.updateData((d) => {
      const before = (d.conversationSessions || []).length;
      d.conversationSessions = (d.conversationSessions || [])
        .filter((s) => !(s.scopeKey === dmKey || (s.guildId === guildId && s.userId === userId)))
        .map((s) => {
          if (s.guildId !== guildId) return s;
          const kept = s.messages.filter((m) => m.authorId !== userId);
          return {
            ...s,
            messages: kept,
            messageCount: kept.length,
          };
        });
      removed += Math.max(0, before - d.conversationSessions.length);
    });

    await withDbFallback(
      async () => {
        await prisma.conversationSession.deleteMany({
          where: {
            OR: [{ scopeKey: dmKey }, { guildId, userId }],
          },
        });
        await prisma.conversationMessage.deleteMany({
          where: {
            authorId: userId,
            session: { guildId },
          },
        });
      },
      () => null
    );

    return removed;
  }

  /** Clears ONLY the in-memory cache (for testing restart hydration). Keeps persisted storage intact. */
  public clearRamCacheOnly(): void {
    this.scopes.clear();
  }

  public getPersistedSessions(guildId: string, limit = 50): LocalConversationSession[] {
    const now = Date.now();
    return (localStore.getData().conversationSessions || [])
      .filter(
        (s) =>
          (s.guildId === guildId || s.scopeKey.startsWith('dm:')) &&
          (!s.expiresAt || new Date(s.expiresAt).getTime() > now)
      )
      .sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime())
      .slice(0, limit);
  }

  public getActiveScopeStats(): Array<{
    scopeKey: string;
    turns: number;
    lastActivity: number;
    hasSummary?: boolean;
  }> {
    this.pruneExpiredRam();
    const persisted = localStore.getData().conversationSessions || [];
    const merged = new Map<
      string,
      { scopeKey: string; turns: number; lastActivity: number; hasSummary: boolean }
    >();

    for (const s of persisted) {
      if (s.expiresAt && new Date(s.expiresAt).getTime() <= Date.now()) continue;
      merged.set(s.scopeKey, {
        scopeKey: s.scopeKey,
        turns: s.messages?.length ?? s.messageCount,
        lastActivity: new Date(s.lastActivityAt).getTime() || Date.now(),
        hasSummary: Boolean(s.summary),
      });
    }

    for (const [k, s] of this.scopes.entries()) {
      merged.set(k, {
        scopeKey: k,
        turns: s.turns.length,
        lastActivity: s.lastActivityAt,
        hasSummary: Boolean(s.summary),
      });
    }

    return Array.from(merged.values()).sort((a, b) => b.lastActivity - a.lastActivity);
  }
}

export const conversationMemory = new ConversationMemoryStore();
