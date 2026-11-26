import { prisma, localStore, withDbFallback, LocalAiMemoryItem } from '@discord-ai/db';
import { scrubSecretsFromText } from '@discord-ai/security';
import { BOT_OWNER_ID, isBotOwner } from '@discord-ai/shared';
import { sanitizeUserInput } from '../safety/injectionGuard.js';
import { conversationMemory } from '../context/conversationMemory.js';

export type MemoryType =
  'user_fact' | 'owner_knowledge' | 'server_knowledge' | 'ticket_summary' | 'voice_context';

export interface MemorySearchResult {
  item: LocalAiMemoryItem;
  similarity: number;
  score: number;
}

export interface VerifiedIdentityResult {
  userId: string | null;
  isVerifiedOwner: boolean;
  isStaff: boolean;
  ownerName: string;
  ownerHandle: string;
  ownerProject: string;
  boundOwnerId: string | null;
  identityBlock: string | null;
  warningBlock: string | null;
}

export interface SanitizeMemoryResult {
  safe: boolean;
  sanitized: string;
  reason?: string;
}

const EMBEDDING_DIMS = 192;

interface CachedGuildMemoryEntry {
  fingerprint: string;
  expiresAt: number;
  items: Array<{ item: LocalAiMemoryItem; vec: Float32Array; tokens: Set<string> }>;
}

const guildMemoryCache = new Map<string, CachedGuildMemoryEntry>();

const DISCORD_TOKEN_REGEX = /[MNO][A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{25,}/;
const PASSWORD_OR_CREDENTIAL_REGEX =
  /\b(my\s+)?(password|passcode|pin\s*code|2fa\s*code|otp|seed\s*phrase|recovery\s*phrase|private\s*key|secret\s*key|api[\s_-]?key|cvv|credit\s*card|card\s*number|social\s*security)\s*(is|=|:)?\s*\S+/i;
const PRIVATE_KEY_BLOCK_REGEX = /-----BEGIN\s+(RSA|EC|OPENSSH|PGP|PRIVATE)\s+KEY-----/i;

function fnv1aHash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function tokenizeMemoryText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s:/.-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Computes a deterministic 192-dim L2-normalized semantic vector using word unigrams,
 * word bigrams, and character 3/4-grams so semantic search stays < 0.2ms with zero API calls.
 */
export function computeTextEmbedding(text: string): Float32Array {
  const vec = new Float32Array(EMBEDDING_DIMS);
  const cleaned = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!cleaned) return vec;

  const words = tokenizeMemoryText(cleaned);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const h1 = fnv1aHash(`w:${w}`);
    const sign1 = (h1 & 1) === 0 ? 1 : -1;
    const idx1 = h1 % EMBEDDING_DIMS;
    vec[idx1] = (vec[idx1] ?? 0) + 2.0 * sign1;

    if (i + 1 < words.length) {
      const bg = `${w}_${words[i + 1]}`;
      const hb = fnv1aHash(`b:${bg}`);
      const idxb = hb % EMBEDDING_DIMS;
      vec[idxb] = (vec[idxb] ?? 0) + 1.4 * ((hb & 1) === 0 ? 1 : -1);
    }

    if (w.length >= 3) {
      for (let j = 0; j <= w.length - 3; j++) {
        const tri = w.slice(j, j + 3);
        const ht = fnv1aHash(`c:${tri}`);
        const idxt = ht % EMBEDDING_DIMS;
        vec[idxt] = (vec[idxt] ?? 0) + 0.65 * ((ht & 1) === 0 ? 1 : -1);
      }
    }
  }

  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    norm += vec[i]! * vec[i]!;
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < EMBEDDING_DIMS; i++) {
      vec[i] = vec[i]! / norm;
    }
  }
  return vec;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i]! * b[i]!;
  }
  return Math.max(0, Math.min(1, dot));
}

export function invalidateMemoryCache(guildId?: string): void {
  if (guildId) {
    guildMemoryCache.delete(guildId);
  } else {
    guildMemoryCache.clear();
  }
}

export function sanitizeMemoryContent(rawText: string): SanitizeMemoryResult {
  const trimmed = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    return { safe: false, sanitized: '', reason: 'Empty memory content' };
  }
  if (DISCORD_TOKEN_REGEX.test(trimmed)) {
    return { safe: false, sanitized: '', reason: 'Contains Discord bot token pattern' };
  }
  if (PRIVATE_KEY_BLOCK_REGEX.test(trimmed)) {
    return { safe: false, sanitized: '', reason: 'Contains private key material' };
  }
  if (PASSWORD_OR_CREDENTIAL_REGEX.test(trimmed)) {
    return {
      safe: false,
      sanitized: '',
      reason: 'Contains password, credential, or payment secret',
    };
  }

  const scrubbed = scrubSecretsFromText(trimmed);
  if (scrubbed !== trimmed && scrubbed.includes('[REDACTED]')) {
    return { safe: false, sanitized: '', reason: 'Contains API key or bearer secret' };
  }

  const inj = sanitizeUserInput(scrubbed);
  if (!inj.safe) {
    return { safe: false, sanitized: '', reason: 'Contains prompt injection directives' };
  }

  return { safe: true, sanitized: inj.sanitized.slice(0, 900) };
}

function inferCanonicalSlotKey(
  memoryType: MemoryType,
  content: string,
  explicitKey?: string
): string {
  if (explicitKey && explicitKey.trim().length > 0) {
    return explicitKey.trim().toLowerCase().slice(0, 96);
  }
  const lower = content.toLowerCase();
  if (memoryType === 'user_fact') {
    if (/(preferred name|call me|nickname)/.test(lower)) return 'profile:preferred_name';
    if (/(timezone|utc[+-]|est\b|pst\b|cet\b|ist\b|live in)/.test(lower)) return 'profile:timezone';
    if (/(mouse|logitech|razer|finalmouse|lamzu|zowie|pulsar|viper|superlight)/.test(lower))
      return 'profile:mouse';
    if (/(arduino|leonardo|rp2040|feather|esp32|host shield|board)/.test(lower))
      return 'profile:board';
    if (/\b(1pc|2pc|pc setup)\b/.test(lower)) return 'profile:pc_setup';
    if (/(favorite game|main game|game played|plays?\s+)/.test(lower)) return 'pref:favorite_game';
    if (/(coding language|program in|writes?\s+in)/.test(lower)) return 'profile:coding_language';
    if (/(reply style|short replies|detailed replies)/.test(lower)) return 'pref:reply_style';
  }
  const tokens = tokenizeMemoryText(lower).filter(
    (w) =>
      ![
        'user',
        'the',
        'is',
        'are',
        'was',
        'has',
        'have',
        'that',
        'this',
        'with',
        'for',
        'and',
      ].includes(w)
  );
  const slug = tokens.slice(0, 5).join('_') || 'note';
  return `${memoryType}:${slug}`.slice(0, 96);
}

function computeExpiryIso(memoryType: MemoryType, retentionDays?: number): string | null {
  if (memoryType === 'owner_knowledge' || memoryType === 'server_knowledge') {
    return null;
  }
  const gc = localStore.getData().guildConfig;
  const days = retentionDays ?? gc.memoryRetentionDays ?? 30;
  if (days <= 0) return null;
  return new Date(Date.now() + days * 24 * 60 * 60_000).toISOString();
}

export class MemoryService {
  public isUserMemoryAllowedSync(guildId: string, userId?: string | null): boolean {
    const data = localStore.getData();
    const gc = data.guildConfig;
    if (gc.memoryEnabled === false) return false;
    if (!userId) return false;

    const consent = (data.userConsents || []).find(
      (c) => c.guildId === guildId && c.userId === userId
    );
    if (consent) {
      if (consent.deletionRequested) return false;
      if (consent.consentState === 'OPTED_OUT') return false;
      if (consent.memoryOptIn === false) return false;
      if (consent.memoryOptIn === true) return true;
    }
    return gc.memoryDefaultOptIn !== false;
  }

  public async getUserMemoryOptIn(guildId: string, userId?: string | null): Promise<boolean> {
    if (!userId) return false;
    const gc = localStore.getData().guildConfig;
    if (gc.memoryEnabled === false) return false;

    const dbConsent = await withDbFallback(
      () =>
        prisma.userConsent.findUnique({
          where: { guildId_userId: { guildId, userId } },
        }),
      () => null
    );

    if (dbConsent) {
      if (
        dbConsent.deletionRequested ||
        dbConsent.consentState === 'OPTED_OUT' ||
        dbConsent.memoryOptIn === false
      ) {
        return false;
      }
      if (dbConsent.memoryOptIn === true) return true;
    }
    return this.isUserMemoryAllowedSync(guildId, userId);
  }

  public async setUserMemoryOptIn(guildId: string, userId: string, optIn: boolean): Promise<void> {
    const now = new Date().toISOString();
    localStore.updateData((d) => {
      if (!d.userConsents) d.userConsents = [];
      const existing = d.userConsents.find((c) => c.guildId === guildId && c.userId === userId);
      if (existing) {
        existing.memoryOptIn = optIn;
        if (optIn && existing.consentState === 'OPTED_OUT') {
          existing.consentState = 'OPTED_IN';
          existing.deletionRequested = false;
        }
        existing.updatedAt = now;
      } else {
        d.userConsents.push({
          guildId,
          userId,
          consentState: optIn ? 'OPTED_IN' : 'OPTED_OUT',
          dmOptIn: false,
          salesOptIn: false,
          voiceOptIn: false,
          memoryOptIn: optIn,
          updatedAt: now,
        });
      }
    });

    await withDbFallback(
      () =>
        prisma.userConsent.upsert({
          where: { guildId_userId: { guildId, userId } },
          create: {
            guildId,
            userId,
            consentState: optIn ? 'OPTED_IN' : 'OPTED_OUT',
            memoryOptIn: optIn,
          },
          update: {
            memoryOptIn: optIn,
            ...(optIn ? { deletionRequested: false } : {}),
          },
        }),
      () => null
    );
    invalidateMemoryCache(guildId);
  }

  public async deleteUserMemoryData(
    guildId: string,
    userId: string
  ): Promise<{ deletedMemories: number; clearedSessions: number }> {
    let deletedMemories = 0;
    localStore.updateData((d) => {
      const before = (d.aiMemories || []).length;
      d.aiMemories = (d.aiMemories || []).filter(
        (m) => !(m.guildId === guildId && m.userId === userId)
      );
      deletedMemories = Math.max(0, before - d.aiMemories.length);

      const consent = (d.userConsents || []).find(
        (c) => c.guildId === guildId && c.userId === userId
      );
      if (consent) {
        consent.memoryOptIn = false;
        consent.updatedAt = new Date().toISOString();
      }
    });

    await withDbFallback(
      async () => {
        const res = await prisma.aiMemoryItem.deleteMany({
          where: { guildId, userId },
        });
        deletedMemories = Math.max(deletedMemories, res.count);
        await prisma.userConsent.updateMany({
          where: { guildId, userId },
          data: { memoryOptIn: false },
        });
      },
      () => null
    );

    const clearedSessions = await conversationMemory.clearUserSessions(guildId, userId);
    invalidateMemoryCache(guildId);
    return { deletedMemories, clearedSessions };
  }

  public async resolveVerifiedIdentity(
    guildId: string,
    userId?: string | null,
    authorName?: string | null,
    memberRoleIds?: string[]
  ): Promise<VerifiedIdentityResult> {
    const data = localStore.getData();
    const gc = data.guildConfig;

    const boundOwnerId = BOT_OWNER_ID;
    const isVerifiedOwner = isBotOwner(userId);
    const staffRoleSet = new Set(gc.staffRoleIds || []);
    const isStaff = isVerifiedOwner || Boolean(memberRoleIds?.some((id) => staffRoleSet.has(id)));

    return {
      userId: userId ?? null,
      isVerifiedOwner,
      isStaff,
      ownerName: '',
      ownerHandle: '',
      ownerProject: '',
      boundOwnerId: boundOwnerId || null,
      identityBlock: null,
      warningBlock: null,
    };
  }

  private async getGuildActiveItems(
    guildId: string
  ): Promise<Array<{ item: LocalAiMemoryItem; vec: Float32Array; tokens: Set<string> }>> {
    const now = Date.now();
    const localItems = (localStore.getData().aiMemories || []).filter(
      (m) => m.guildId === guildId && (!m.expiresAt || new Date(m.expiresAt).getTime() > now)
    );
    const fp = `${localItems.length}:${localItems[0]?.updatedAt || ''}:${localItems[localItems.length - 1]?.updatedAt || ''}`;
    const cached = guildMemoryCache.get(guildId);
    if (cached && cached.fingerprint === fp && cached.expiresAt > now) {
      return cached.items;
    }

    // Hydrate from PostgreSQL if localStore cache is empty (e.g., fresh container with external Postgres)
    let sourceItems = localItems;
    if (sourceItems.length === 0) {
      const dbRows = await withDbFallback(
        () =>
          prisma.aiMemoryItem.findMany({
            where: {
              guildId,
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
            orderBy: { updatedAt: 'desc' },
            take: 400,
          }),
        () => []
      );
      if (dbRows.length > 0) {
        sourceItems = dbRows.map((r) => ({
          id: r.id,
          guildId: r.guildId,
          userId: r.userId,
          scopeKey: r.scopeKey,
          memoryType: r.memoryType as MemoryType,
          category: r.category,
          content: r.content,
          normalizedKey: r.normalizedKey,
          confidence: r.confidence,
          source: r.source,
          isApproved: r.isApproved,
          expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
          lastAccessedAt: r.lastAccessedAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        }));
        localStore.updateData((d) => {
          const others = (d.aiMemories || []).filter((x) => x.guildId !== guildId);
          d.aiMemories = [...sourceItems, ...others].slice(0, 1000);
        });
      }
    }

    const compiled = sourceItems.map((item) => ({
      item,
      vec: computeTextEmbedding(`${item.category} ${item.content}`),
      tokens: new Set(tokenizeMemoryText(item.content)),
    }));
    guildMemoryCache.set(guildId, {
      fingerprint: fp,
      expiresAt: now + 30_000,
      items: compiled,
    });
    return compiled;
  }

  public async upsertMemoryItem(params: {
    guildId: string;
    userId?: string | null;
    scopeKey?: string | null;
    memoryType: MemoryType;
    category?: string;
    content: string;
    normalizedKey?: string;
    confidence?: number;
    source?: string;
    isApproved?: boolean;
    retentionDays?: number;
    bypassConsentCheck?: boolean;
  }): Promise<{
    stored: boolean;
    action?: 'created' | 'updated';
    item?: LocalAiMemoryItem;
    reason?: string;
  }> {
    const check = sanitizeMemoryContent(params.content);
    if (!check.safe) {
      return { stored: false, reason: check.reason || 'Content rejected by memory safety filter' };
    }

    const gc = localStore.getData().guildConfig;
    if (gc.memoryEnabled === false && !params.bypassConsentCheck) {
      return { stored: false, reason: 'Memory system is disabled' };
    }

    if (
      !params.bypassConsentCheck &&
      (params.memoryType === 'user_fact' || params.memoryType === 'voice_context')
    ) {
      const allowed = await this.getUserMemoryOptIn(params.guildId, params.userId);
      if (!allowed) {
        return { stored: false, reason: 'User has opted out of AI memory' };
      }
    }

    const nowIso = new Date().toISOString();
    const normKey = inferCanonicalSlotKey(params.memoryType, check.sanitized, params.normalizedKey);
    const expiresAt = computeExpiryIso(params.memoryType, params.retentionDays);
    const confidence = Math.max(0.1, Math.min(1.0, params.confidence ?? 0.85));
    const newVec = computeTextEmbedding(check.sanitized);

    let action: 'created' | 'updated' = 'created';
    let savedItem: LocalAiMemoryItem | undefined;

    localStore.updateData((d) => {
      if (!d.aiMemories) d.aiMemories = [];

      // Find exact slot key match or strong semantic duplicate for the same owner/scope/type
      const existing = d.aiMemories.find((m) => {
        if (m.guildId !== params.guildId || m.memoryType !== params.memoryType) return false;
        if ((m.userId || null) !== (params.userId || null)) return false;
        if (m.normalizedKey === normKey) return true;
        const sim = cosineSimilarity(newVec, computeTextEmbedding(m.content));
        return sim >= 0.78;
      });

      if (existing) {
        action = 'updated';
        existing.content = check.sanitized;
        existing.category = params.category || existing.category;
        existing.normalizedKey = normKey;
        existing.confidence = Math.max(existing.confidence, confidence);
        existing.source = params.source || existing.source;
        existing.scopeKey = params.scopeKey ?? existing.scopeKey ?? null;
        existing.isApproved = params.isApproved ?? existing.isApproved;
        existing.expiresAt = expiresAt;
        existing.lastAccessedAt = nowIso;
        existing.updatedAt = nowIso;
        savedItem = existing;
      } else {
        const created: LocalAiMemoryItem = {
          id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          guildId: params.guildId,
          userId: params.userId ?? null,
          scopeKey: params.scopeKey ?? null,
          memoryType: params.memoryType,
          category: params.category || 'general',
          content: check.sanitized,
          normalizedKey: normKey,
          confidence,
          source: params.source || 'chat',
          isApproved: params.isApproved ?? true,
          expiresAt,
          lastAccessedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        d.aiMemories.unshift(created);
        savedItem = created;

        // Enforce per-user cap on user_fact items
        if (params.memoryType === 'user_fact' && params.userId) {
          const cap = Math.max(5, gc.memoryMaxItemsPerUser ?? 25);
          const userFacts = d.aiMemories.filter(
            (m) =>
              m.guildId === params.guildId &&
              m.userId === params.userId &&
              m.memoryType === 'user_fact'
          );
          if (userFacts.length > cap) {
            const overflow = userFacts
              .sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime())
              .slice(0, userFacts.length - cap)
              .map((x) => x.id);
            const dropSet = new Set(overflow);
            d.aiMemories = d.aiMemories.filter((m) => !dropSet.has(m.id));
          }
        }
      }
      d.aiMemories = d.aiMemories.slice(0, 1000);
    });

    if (savedItem) {
      const target = savedItem;
      void withDbFallback(
        async () => {
          const found = await prisma.aiMemoryItem.findFirst({
            where: {
              guildId: params.guildId,
              userId: params.userId ?? null,
              memoryType: params.memoryType,
              normalizedKey: normKey,
            },
          });
          if (found) {
            await prisma.aiMemoryItem.update({
              where: { id: found.id },
              data: {
                content: target.content,
                category: target.category,
                confidence: target.confidence,
                source: target.source,
                isApproved: target.isApproved,
                expiresAt: target.expiresAt ? new Date(target.expiresAt) : null,
                lastAccessedAt: new Date(nowIso),
              },
            });
          } else {
            await prisma.aiMemoryItem.create({
              data: {
                id: target.id,
                guildId: target.guildId,
                userId: target.userId ?? null,
                scopeKey: target.scopeKey ?? null,
                memoryType: target.memoryType,
                category: target.category,
                content: target.content,
                normalizedKey: target.normalizedKey,
                confidence: target.confidence,
                source: target.source,
                isApproved: target.isApproved,
                expiresAt: target.expiresAt ? new Date(target.expiresAt) : null,
              },
            });
          }
        },
        () => null
      );
    }

    invalidateMemoryCache(params.guildId);
    return {
      stored: true,
      action,
      ...(savedItem ? { item: savedItem } : {}),
    };
  }

  public async retrieveRelevantMemories(params: {
    guildId: string;
    query: string;
    userId?: string | null | undefined;
    limit?: number | undefined;
    includeTypes?: MemoryType[] | undefined;
    includeAllGuildTickets?: boolean | undefined;
  }): Promise<MemorySearchResult[]> {
    const gc = localStore.getData().guildConfig;
    if (gc.memoryEnabled === false) return [];

    const userAllowed = params.userId
      ? this.isUserMemoryAllowedSync(params.guildId, params.userId)
      : false;
    const compiled = await this.getGuildActiveItems(params.guildId);
    if (compiled.length === 0) return [];

    const queryVec = computeTextEmbedding(params.query);
    const queryTokens = tokenizeMemoryText(params.query);
    const topK = params.limit ?? gc.memorySemanticTopK ?? 4;
    const now = Date.now();
    const results: MemorySearchResult[] = [];

    for (const entry of compiled) {
      const m = entry.item;
      if (params.includeTypes && !params.includeTypes.includes(m.memoryType)) continue;
      if (!m.isApproved) continue;

      // Strict per-user memory isolation
      if (m.memoryType === 'user_fact' || m.memoryType === 'voice_context') {
        if (!params.userId || !userAllowed || m.userId !== params.userId) continue;
      } else if (m.memoryType === 'ticket_summary') {
        if (!params.includeAllGuildTickets && (!params.userId || m.userId !== params.userId)) {
          continue;
        }
      }

      const sim = cosineSimilarity(queryVec, entry.vec);
      let overlap = 0;
      if (queryTokens.length > 0) {
        let hits = 0;
        for (const qt of queryTokens) {
          if (entry.tokens.has(qt)) hits++;
        }
        overlap = hits / queryTokens.length;
      }

      const ageHours = Math.max(0, (now - new Date(m.updatedAt).getTime()) / 3_600_000);
      const recency = 1 / (1 + ageHours / 168); // 7-day half-life boost
      const typeBoost =
        m.memoryType === 'user_fact' ? 0.12 : m.memoryType === 'ticket_summary' ? 0.08 : 0.05;

      // Include recent user_fact items naturally even on general greetings if personal context fits
      const score = sim * 0.58 + overlap * 0.25 + recency * 0.1 + m.confidence * 0.07 + typeBoost;
      if (score >= 0.18 || (m.memoryType === 'user_fact' && score >= 0.14)) {
        results.push({ item: m, similarity: sim, score });
      }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  public formatMemoriesForPrompt(results: MemorySearchResult[]): string {
    if (results.length === 0) return '';
    return results
      .map((r) => {
        const tag =
          r.item.memoryType === 'user_fact'
            ? 'Remembered User Fact'
            : r.item.memoryType === 'ticket_summary'
              ? 'Past Ticket Summary'
              : r.item.memoryType === 'voice_context'
                ? 'Recent Voice Context'
                : r.item.memoryType === 'server_knowledge'
                  ? 'Approved Server Info'
                  : 'Owner Knowledge';
        return `- [${tag}] ${r.item.content}`;
      })
      .join('\n');
  }

  /**
   * Fast, deterministic post-turn extraction of durable user preferences/facts and corrections.
   * Never stores secrets, passwords, API keys, or injection strings.
   */
  public async extractAndPersistUserFacts(params: {
    guildId: string;
    userId?: string | null | undefined;
    scopeKey?: string | null | undefined;
    userInput: string;
    source?: string | undefined;
  }): Promise<number> {
    if (!params.userId) return 0;
    const gc = localStore.getData().guildConfig;
    if (gc.memoryEnabled === false) return 0;
    if (!(await this.getUserMemoryOptIn(params.guildId, params.userId))) return 0;

    const text = (params.userInput || '').trim();
    if (text.length < 5 || text.length > 500) return 0;

    const safety = sanitizeMemoryContent(text);
    if (!safety.safe) return 0;

    // Handle explicit forget/correction ("don't call me X" / "forget my mouse")
    const forgetMatch = text.match(
      /\b(?:forget|stop calling me|no longer use|don'?t use)\s+(?:my\s+)?(mouse|board|arduino|game|name|nickname|timezone|[a-z0-9 _-]{2,24})/i
    );
    if (forgetMatch?.[1]) {
      const targetTerm = forgetMatch[1].toLowerCase().trim();
      localStore.updateData((d) => {
        d.aiMemories = (d.aiMemories || []).filter(
          (m) =>
            !(
              m.guildId === params.guildId &&
              m.userId === params.userId &&
              m.memoryType === 'user_fact' &&
              (m.content.toLowerCase().includes(targetTerm) ||
                m.normalizedKey.toLowerCase().includes(targetTerm))
            )
        );
      });
      invalidateMemoryCache(params.guildId);
    }

    const candidates: Array<{
      category: string;
      normalizedKey: string;
      content: string;
      confidence: number;
    }> = [];

    const nameMatch = text.match(/\b(?:call me|my name is)\s+([A-Za-z][A-Za-z0-9_-]{1,20})\b/i);
    if (
      nameMatch?.[1] &&
      !['owner', 'Owner', 'admin', 'owner'].includes(nameMatch[1].toLowerCase())
    ) {
      candidates.push({
        category: 'profile',
        normalizedKey: 'profile:preferred_name',
        content: `User prefers to be called ${nameMatch[1]}`,
        confidence: 0.9,
      });
    }

    const gameMatch = text.match(
      /\b(?:my\s+(?:main|favorite)\s+game\s+is|i\s+mainly\s+play|i\s+play)\s+([A-Za-z0-9 .-]{2,28})/i
    );
    if (gameMatch?.[1]) {
      const g = gameMatch[1].replace(/[.!?]+$/, '').trim();
      if (g.length >= 2) {
        candidates.push({
          category: 'gaming',
          normalizedKey: 'pref:favorite_game',
          content: `Plays / favorite game: ${g}`,
          confidence: 0.85,
        });
      }
    }

    const mouseMatch = text.match(
      /\b(?:my\s+mouse\s+is|i\s+(?:use|switched\s+to)\s+(?:a|an)?)\s*([A-Za-z0-9 +.-]{3,32}?\b(?:mouse|superlight|viper|deathadder|g\s*pro|finalmouse|lamzu|zowie|pulsar)[A-Za-z0-9 +.-]{0,16})/i
    );
    if (mouseMatch?.[1]) {
      candidates.push({
        category: 'hardware',
        normalizedKey: 'profile:mouse',
        content: `User mouse hardware: ${mouseMatch[1].trim()}`,
        confidence: 0.9,
      });
    }

    const boardMatch = text.match(
      /\b(?:i\s+(?:have|use|switched\s+to)\s+(?:a|an)?|my\s+board\s+is)\s*(arduino\s+(?:leonardo|due|uno|micro)|rp2040|esp32|usb\s+host\s+shield)/i
    );
    if (boardMatch?.[1]) {
      candidates.push({
        category: 'hardware',
        normalizedKey: 'profile:board',
        content: `User hardware board: ${boardMatch[1].trim()}`,
        confidence: 0.9,
      });
    }

    const pcMatch = text.match(/\b(1\s*pc|2\s*pc|single\s*pc|dual\s*pc)\b/i);
    if (pcMatch?.[1] && /\b(use|have|run|on|setup)\b/i.test(text)) {
      candidates.push({
        category: 'hardware',
        normalizedKey: 'profile:pc_setup',
        content: `User setup: ${pcMatch[1].toUpperCase()}`,
        confidence: 0.86,
      });
    }

    const tzMatch = text.match(
      /\b(?:my\s+timezone\s+is|i'?m\s+in)\s+(utc[+-]\d{1,2}|[a-z]{2,4}t\b|[a-z]+\/[a-z_]+)/i
    );
    if (tzMatch?.[1]) {
      candidates.push({
        category: 'profile',
        normalizedKey: 'profile:timezone',
        content: `User timezone: ${tzMatch[1].toUpperCase()}`,
        confidence: 0.88,
      });
    }

    const rememberMatch = text.match(/\bremember\s+(?:that\s+)?(.{5,140})$/i);
    if (rememberMatch?.[1]) {
      candidates.push({
        category: 'preference',
        normalizedKey: `explicit_${tokenizeMemoryText(rememberMatch[1]).slice(0, 4).join('_')}`,
        content: `User asked to remember: ${rememberMatch[1].trim()}`,
        confidence: 0.95,
      });
    }

    let storedCount = 0;
    for (const c of candidates.slice(0, 2)) {
      const res = await this.upsertMemoryItem({
        guildId: params.guildId,
        userId: params.userId,
        scopeKey: params.scopeKey ?? null,
        memoryType: 'user_fact',
        category: c.category,
        content: c.content,
        normalizedKey: c.normalizedKey,
        confidence: c.confidence,
        source: params.source || 'chat',
      });
      if (res.stored) storedCount++;
    }
    return storedCount;
  }

  public async saveTicketSummary(params: {
    guildId: string;
    ticketId: string;
    ticketNumber: number;
    userId: string;
    category: string;
    subject?: string | null;
    status: string;
    summaryText: string;
  }): Promise<void> {
    const clean = `Ticket #${params.ticketNumber} (${params.category}, ${params.status})${
      params.subject ? ` — ${params.subject}` : ''
    }: ${params.summaryText}`;
    await this.upsertMemoryItem({
      guildId: params.guildId,
      userId: params.userId,
      scopeKey: `ticket:${params.ticketId}`,
      memoryType: 'ticket_summary',
      category: 'ticket',
      content: clean,
      normalizedKey: `ticket:${params.ticketId}`,
      confidence: 0.95,
      source: 'ticket_resolution',
      bypassConsentCheck: true,
    });
  }

  public async saveTicketResolutionFromRecord(
    ticket: {
      id: string;
      guildId?: string | null;
      ticketNumber: number;
      ownerId: string;
      category?: string | null;
      subject?: string | null;
    },
    statusLabel: string
  ): Promise<void> {
    const guildId = ticket.guildId || localStore.getData().guildConfig.guildId;
    const { turns, summary } = await conversationMemory.getHistoryAsync(`ticket:${ticket.id}`, 8);
    const snippetTurns = turns
      .slice(-4)
      .map((t) => `${t.role === 'user' ? 'User' : 'AI'}: ${t.content.slice(0, 80)}`)
      .join(' | ');
    const summaryText =
      summary || snippetTurns || ticket.subject || `Support ticket marked ${statusLabel}.`;

    await this.saveTicketSummary({
      guildId,
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      userId: ticket.ownerId,
      category: ticket.category || 'GENERAL_QUESTION',
      subject: ticket.subject ?? null,
      status: statusLabel,
      summaryText,
    });
  }

  public async saveVoiceContextSummary(params: {
    guildId: string;
    userId: string;
    speakerName: string;
    channelId: string;
    topicSummary: string;
  }): Promise<boolean> {
    const gc = localStore.getData().guildConfig;
    if (gc.voiceMemoryEnabled === false || gc.memoryEnabled === false) return false;
    const consent = (localStore.getData().userConsents || []).find(
      (c) => c.guildId === params.guildId && c.userId === params.userId
    );
    // Strict privacy: require both voice opt-in & memory opt-in before storing voice topic context
    if (!consent || !consent.voiceOptIn) return false;
    if (!(await this.getUserMemoryOptIn(params.guildId, params.userId))) return false;

    const clean = `Voice chat topic (${params.speakerName}): ${params.topicSummary}`;
    const res = await this.upsertMemoryItem({
      guildId: params.guildId,
      userId: params.userId,
      scopeKey: `voice:${params.channelId}`,
      memoryType: 'voice_context',
      category: 'voice',
      content: clean,
      normalizedKey: `voice:${params.channelId}:${params.userId}`,
      confidence: 0.82,
      source: 'voice',
    });
    return res.stored;
  }

  public listMemories(filters: {
    guildId: string;
    memoryType?: MemoryType;
    userId?: string;
    search?: string;
    limit?: number;
  }): LocalAiMemoryItem[] {
    const now = Date.now();
    const q = filters.search?.trim().toLowerCase() || '';
    return (localStore.getData().aiMemories || [])
      .filter((m) => {
        if (m.guildId !== filters.guildId) return false;
        if (m.expiresAt && new Date(m.expiresAt).getTime() <= now) return false;
        if (filters.memoryType && m.memoryType !== filters.memoryType) return false;
        if (filters.userId && m.userId !== filters.userId) return false;
        if (
          q &&
          !m.content.toLowerCase().includes(q) &&
          !m.category.toLowerCase().includes(q) &&
          !(m.userId || '').toLowerCase().includes(q) &&
          !m.normalizedKey.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, filters.limit ?? 100);
  }

  public async updateMemoryById(
    id: string,
    patch: { content?: string; category?: string; isApproved?: boolean; confidence?: number }
  ): Promise<LocalAiMemoryItem | null> {
    let nextContent: string | undefined;
    if (patch.content !== undefined) {
      const check = sanitizeMemoryContent(patch.content);
      if (!check.safe) {
        throw new Error(check.reason || 'Unsafe memory content rejected');
      }
      nextContent = check.sanitized;
    }

    let updated: LocalAiMemoryItem | null = null;
    localStore.updateData((d) => {
      const item = (d.aiMemories || []).find((m) => m.id === id);
      if (!item) return;
      if (nextContent !== undefined) item.content = nextContent;
      if (patch.category !== undefined) item.category = patch.category;
      if (patch.isApproved !== undefined) item.isApproved = patch.isApproved;
      if (patch.confidence !== undefined) item.confidence = patch.confidence;
      item.updatedAt = new Date().toISOString();
      updated = item;
    });

    if (updated) {
      const guildId = (updated as LocalAiMemoryItem).guildId;
      await withDbFallback(
        () =>
          prisma.aiMemoryItem.updateMany({
            where: { id },
            data: {
              ...(nextContent !== undefined ? { content: nextContent } : {}),
              ...(patch.category !== undefined ? { category: patch.category } : {}),
              ...(patch.isApproved !== undefined ? { isApproved: patch.isApproved } : {}),
              ...(patch.confidence !== undefined ? { confidence: patch.confidence } : {}),
            },
          }),
        () => null
      );
      invalidateMemoryCache(guildId);
    }

    return updated;
  }

  public async deleteMemoryById(id: string): Promise<boolean> {
    let foundGuild: string | undefined;
    localStore.updateData((d) => {
      const target = (d.aiMemories || []).find((m) => m.id === id);
      if (target) {
        foundGuild = target.guildId;
        d.aiMemories = (d.aiMemories || []).filter((m) => m.id !== id);
      }
    });
    if (!foundGuild) return false;
    await withDbFallback(
      () => prisma.aiMemoryItem.deleteMany({ where: { id } }),
      () => null
    );
    invalidateMemoryCache(foundGuild);
    return true;
  }

  public async pruneExpiredMemories(guildId?: string): Promise<number> {
    const now = Date.now();
    let pruned = 0;
    localStore.updateData((d) => {
      const before = (d.aiMemories || []).length;
      d.aiMemories = (d.aiMemories || []).filter((m) => {
        if (guildId && m.guildId !== guildId) return true;
        return !m.expiresAt || new Date(m.expiresAt).getTime() > now;
      });
      pruned = Math.max(0, before - d.aiMemories.length);
    });
    await withDbFallback(
      () =>
        prisma.aiMemoryItem.deleteMany({
          where: {
            ...(guildId ? { guildId } : {}),
            expiresAt: { lt: new Date(now) },
          },
        }),
      () => null
    );
    invalidateMemoryCache(guildId);
    return pruned;
  }
}

export const memoryService = new MemoryService();
