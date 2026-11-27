import { prisma, localStore, withDbFallback } from '@discord-ai/db';

export interface RetrievedDocument {
  id: string;
  topic?: string | null;
  title: string;
  content: string;
  sourceUrl?: string | null;
  sourceType?: string | null;
  verifiedAt?: string | null;
  visibility?: string | null;
  score: number;
}

export interface RetrieveOptions {
  limit?: number | undefined;
  maxTotalChars?: number | undefined;
  includeStaffOnly?: boolean | undefined;
  preferredTopics?: string[] | undefined;
}

interface IndexedKbDoc {
  id: string;
  topic: string | null;
  topicLower: string;
  title: string;
  titleLower: string;
  content: string;
  contentLower: string;
  aliasesLower: string[];
  tagsLower: string[];
  sourceUrl: string | null;
  sourceType: string | null;
  verifiedAt: string | null;
  visibility: string;
  approvalStatus: string;
  tokens: Set<string>;
}

interface CachedKbIndex {
  fingerprint: string;
  expiresAt: number;
  docs: IndexedKbDoc[];
}

const kbIndexCache = new Map<string, CachedKbIndex>();

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s:]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function buildIndexedDoc(d: {
  id: string;
  topic?: string | null;
  title: string;
  content: string;
  aliases?: string[];
  tags?: string[];
  sourceUrl?: string | null;
  sourceType?: string | null;
  verifiedAt?: string | null;
  visibility?: string | null;
  approvalStatus?: string | null;
}): IndexedKbDoc {
  const titleLower = d.title.toLowerCase();
  const contentLower = d.content.toLowerCase();
  const topicLower = (d.topic || '').toLowerCase();
  const aliasesLower = (d.aliases || []).map((a) => a.toLowerCase());
  const tagsLower = (d.tags || []).map((t) => t.toLowerCase());

  const tokens = new Set<string>([
    ...tokenize(titleLower),
    ...tokenize(topicLower),
    ...aliasesLower.flatMap((a) => tokenize(a)),
    ...tagsLower.flatMap((t) => tokenize(t)),
    ...tokenize(contentLower),
  ]);

  return {
    id: d.id,
    topic: d.topic ?? null,
    topicLower,
    title: d.title,
    titleLower,
    content: d.content,
    contentLower,
    aliasesLower,
    tagsLower,
    sourceUrl: d.sourceUrl ?? null,
    sourceType: d.sourceType ?? 'owner_supplied',
    verifiedAt: d.verifiedAt ?? null,
    visibility: d.visibility ?? 'public',
    approvalStatus: d.approvalStatus ?? 'APPROVED',
    tokens,
  };
}

/**
 * Explicitly clears in-memory KB index cache after KB edits, rollbacks, or auto-sync updates.
 */
export function invalidateKnowledgeCache(guildId?: string): void {
  if (guildId) {
    kbIndexCache.delete(guildId);
  } else {
    kbIndexCache.clear();
  }
}

async function getIndexedDocuments(guildId: string): Promise<IndexedKbDoc[]> {
  const store = localStore.getData();
  const localFingerprint = store.knowledgeDocuments
    .map((d) => `${d.id}:${d.status}:${d.isStale}:${d.approvalStatus || ''}:${d.updatedAt}`)
    .join('|');

  const cached = kbIndexCache.get(guildId);
  if (cached && cached.fingerprint === localFingerprint && Date.now() < cached.expiresAt) {
    return cached.docs;
  }

  const rawDocs = await withDbFallback(
    async () => {
      const dbDocs = await prisma.knowledgeDocument.findMany({
        where: {
          guildId,
          status: 'PUBLISHED',
          isStale: false,
        },
        select: {
          id: true,
          topic: true,
          title: true,
          content: true,
          aliases: true,
          sourceUrl: true,
          sourceType: true,
          verifiedAt: true,
          visibility: true,
          approvalStatus: true,
          tags: true,
        },
      });
      return dbDocs.map((d) => ({
        id: d.id,
        topic: d.topic,
        title: d.title,
        content: d.content,
        aliases: d.aliases || [],
        sourceUrl: d.sourceUrl ?? null,
        sourceType: d.sourceType,
        verifiedAt: d.verifiedAt ? d.verifiedAt.toISOString() : null,
        visibility: d.visibility,
        approvalStatus: d.approvalStatus,
        tags: d.tags || [],
      }));
    },
    () =>
      store.knowledgeDocuments
        .filter(
          (d) =>
            d.guildId === guildId &&
            d.status === 'PUBLISHED' &&
            !d.isStale &&
            d.approvalStatus !== 'ARCHIVED'
        )
        .map((d) => ({
          id: d.id,
          topic: d.topic ?? null,
          title: d.title,
          content: d.content,
          aliases: d.aliases || [],
          sourceUrl: d.sourceUrl ?? null,
          sourceType: d.sourceType ?? 'owner_supplied',
          verifiedAt: d.verifiedAt ?? null,
          visibility: d.visibility ?? 'public',
          approvalStatus: d.approvalStatus ?? 'APPROVED',
          tags: d.tags || [],
        }))
  );

  const indexed = rawDocs.map(buildIndexedDoc);
  kbIndexCache.set(guildId, {
    fingerprint: localFingerprint,
    expiresAt: Date.now() + 30_000,
    docs: indexed,
  });

  return indexed;
}

/**
 * Searches approved, published, non-stale knowledge chunks using RAM-cached pre-tokenized docs (< 0.2ms).
 * Enforces visibility separation so `staff_only` documents never leak into public chat.
 */
export async function retrieveRelevantKnowledge(
  guildId: string,
  query: string,
  limitOrOptions: number | RetrieveOptions = 3
): Promise<RetrievedDocument[]> {
  if (!query || query.trim().length === 0) {
    return [];
  }

  const opts: RetrieveOptions =
    typeof limitOrOptions === 'number' ? { limit: limitOrOptions } : limitOrOptions;

  const limit = opts.limit ?? 3;
  const maxTotalChars = opts.maxTotalChars ?? 1800;
  const includeStaffOnly = opts.includeStaffOnly ?? false;
  const preferredTopics = opts.preferredTopics ?? [];

  const docs = await getIndexedDocuments(guildId);

  // Strict staff-only boundary enforcement
  const visibleDocs = docs.filter((d) => {
    if (d.approvalStatus !== 'APPROVED') return false;
    if (!includeStaffOnly && d.visibility !== 'public') return false;
    return true;
  });

  if (visibleDocs.length === 0) {
    return [];
  }

  const queryLower = query.toLowerCase();
  const rawTerms = tokenize(queryLower);

  if (rawTerms.length === 0) {
    return [];
  }

  const queryTerms = new Set<string>();
  const isPricingQuery =
    /\b(price|prices|pricing|cost|costs|rate|rates|how\s*much|subscription|sub|plans?|buy|purchase|editions?|catalog)\b/i.test(
      query
    );

  for (const term of rawTerms) {
    if (term.length >= 3 || ['1:1', 'ai', 'vc', 'pc', 'xp', 'cs', 'y'].includes(term)) {
      queryTerms.add(term);
    }
    if (['price', 'prices', 'pricing', 'cost', 'costs'].includes(term)) {
      queryTerms.add('price');
      queryTerms.add('pricing');
      queryTerms.add('cost');
      queryTerms.add('plans');
    }
    if (term.endsWith('ing') && term.length > 4) queryTerms.add(term.slice(0, -3));
    if (term.endsWith('es') && term.length > 4) queryTerms.add(term.slice(0, -2));
    else if (term.endsWith('s') && term.length > 3) queryTerms.add(term.slice(0, -1));
  }

  const scored = visibleDocs.map((doc) => {
    let score = 0;

    // Exact phrase alias hits get top score
    for (const alias of doc.aliasesLower) {
      if (queryLower.includes(alias)) {
        score += 10;
      }
    }

    for (const term of queryTerms) {
      if (!doc.tokens.has(term) && !doc.contentLower.includes(term)) {
        continue;
      }
      if (doc.aliasesLower.some((a) => a.includes(term))) score += 7;
      if (doc.titleLower.includes(term) || doc.topicLower.includes(term)) score += 5;
      if (doc.tagsLower.some((t) => t.includes(term) || term.includes(t))) score += 3;
      if (doc.contentLower.includes(term)) score += 1;
    }

    if (preferredTopics.length > 0 && doc.topic && preferredTopics.includes(doc.topic)) {
      score += 6;
    }

    if (isPricingQuery) {
      if (doc.id === 'kb2_editions_overview' || doc.topic === 'catalog_overview') score += 10;
      if (doc.id.startsWith('kb2_product_') || doc.topic?.startsWith('product_')) score += 4;
    }

    return {
      id: doc.id,
      topic: doc.topic,
      title: doc.title,
      content: doc.content,
      sourceUrl: doc.sourceUrl,
      sourceType: doc.sourceType,
      verifiedAt: doc.verifiedAt,
      visibility: doc.visibility,
      score,
    };
  });

  const ranked = scored.filter((d) => d.score > 0).sort((a, b) => b.score - a.score);

  // Respect both topK and character budget
  const selected: RetrievedDocument[] = [];
  let accumulatedChars = 0;
  for (const item of ranked) {
    if (selected.length >= limit) break;
    if (selected.length > 0 && accumulatedChars + item.content.length > maxTotalChars) {
      break;
    }
    selected.push(item);
    accumulatedChars += item.content.length;
  }

  return selected;
}

export async function debugRetrieveKnowledge(
  guildId: string,
  query: string,
  options: RetrieveOptions = {}
) {
  const start = performance.now();
  const docs = await retrieveRelevantKnowledge(guildId, query, options);
  return {
    query,
    latencyMs: Number((performance.now() - start).toFixed(2)),
    count: docs.length,
    matches: docs,
  };
}

/**
 * Formats retrieved documents into a compact context block for system prompt injection
 */
export function formatKnowledgeContext(docs: RetrievedDocument[]): string {
  if (docs.length === 0) {
    return 'NO APPROVED KNOWLEDGE BASE ARTICLES MATCHED THIS QUERY.';
  }

  return docs
    .map(
      (doc, i) =>
        `[DOCUMENT ${i + 1}: "${doc.title}"${doc.sourceType ? ` | ${doc.sourceType}` : ''}${doc.verifiedAt ? ` | verified:${doc.verifiedAt.slice(0, 10)}` : ''}]\n${doc.content}\n${
          doc.sourceUrl ? `Source: ${doc.sourceUrl}\n` : ''
        }`
    )
    .join('\n---\n');
}
