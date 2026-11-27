import type { FastifyPluginAsync } from 'fastify';
import {
  prisma,
  KnowledgeStatus,
  localStore,
  withDbFallback,
  migrateKnowledgeToV2,
  applyKnifeBabyPresetToStore,
} from '@discord-ai/db';
import { PERMISSIONS } from '@discord-ai/security';
import { debugRetrieveKnowledge, aiOrchestrator, invalidateKnowledgeCache } from '@discord-ai/ai';
import { z } from 'zod';
import {
  BOT_CONTROL_URL,
  requirePermission,
  recordAuditMutation,
  notifyBotReload,
} from '../utils/adminContext.js';

const createDocSchema = z.object({
  guildId: z.string(),
  topic: z.string().optional(),
  title: z.string().min(1).max(200),
  content: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  sourceType: z.string().default('admin_approved'),
  sourceUrl: z.string().url().optional().or(z.literal('')),
  product: z.string().nullable().optional(),
  visibility: z.enum(['public', 'staff_only']).default('public'),
  tags: z.array(z.string()).default([]),
  status: z.nativeEnum(KnowledgeStatus).default(KnowledgeStatus.DRAFT),
});

const knowledgeRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/knowledge - List knowledge base articles with filters
  fastify.get('/', async (request, reply) => {
    if (!(await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_READ))) return;
    const query = request.query as {
      guildId?: string;
      status?: KnowledgeStatus;
      visibility?: string;
      search?: string;
    };

    const docs = await withDbFallback<any[]>(
      async () => {
        const where: any = {};
        if (query.guildId) where.guildId = query.guildId;
        if (query.status) where.status = query.status;
        if (query.visibility) where.visibility = query.visibility;
        if (query.search) {
          where.OR = [
            { title: { contains: query.search, mode: 'insensitive' } },
            { content: { contains: query.search, mode: 'insensitive' } },
          ];
        }
        return prisma.knowledgeDocument.findMany({
          where,
          orderBy: { updatedAt: 'desc' },
          include: { _count: { select: { revisions: true } } },
        });
      },
      () => {
        const store = localStore.getData();
        let list = store.knowledgeDocuments;
        if (query.guildId) list = list.filter((doc) => doc.guildId === query.guildId);
        if (query.status) list = list.filter((d) => d.status === query.status);
        if (query.visibility)
          list = list.filter((d) => (d.visibility || 'public') === query.visibility);
        if (query.search) {
          const s = query.search.toLowerCase();
          list = list.filter(
            (d) =>
              d.title.toLowerCase().includes(s) ||
              d.content.toLowerCase().includes(s) ||
              (d.topic || '').toLowerCase().includes(s) ||
              d.tags.some((t) => t.toLowerCase().includes(s)) ||
              (d.aliases || []).some((a) => a.toLowerCase().includes(s))
          );
        }
        return list.map((d) => ({
          ...d,
          _count: {
            revisions:
              (store.knowledgeRevisions || []).filter((r) => r.documentId === d.id).length ||
              d.version ||
              1,
          },
        }));
      }
    );

    return reply.send({ documents: docs, total: docs.length });
  });

  // POST /api/v1/knowledge - Create new knowledge article
  fastify.post('/', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_WRITE);
    if (!actor) return;

    const parse = createDocSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send({ error: parse.error.format() });
    }

    const d = parse.data;
    const now = new Date().toISOString();
    const id = `kb2_${Date.now()}`;

    const newDoc: any = {
      id,
      guildId: d.guildId,
      topic: d.topic || null,
      title: d.title,
      content: d.content,
      aliases: d.aliases,
      sourceType: d.sourceType,
      sourceUrl: d.sourceUrl || null,
      product: d.product || null,
      visibility: d.visibility,
      approvalStatus: d.status === KnowledgeStatus.PUBLISHED ? 'APPROVED' : 'DRAFT',
      tags: d.tags,
      status: d.status,
      verifiedAt: now,
      isStale: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    localStore.updateData((store) => {
      store.knowledgeDocuments.unshift(newDoc);
      if (!store.knowledgeRevisions) store.knowledgeRevisions = [];
      store.knowledgeRevisions.unshift({
        id: `rev_${Date.now()}`,
        documentId: id,
        title: d.title,
        content: d.content,
        changedBy: actor.username || 'dashboard_admin',
        changeNote: 'Initial creation',
        version: 1,
        createdAt: now,
      });
    });

    invalidateKnowledgeCache(d.guildId);

    void withDbFallback(
      () =>
        prisma.$transaction(async (tx) => {
          await tx.knowledgeDocument.create({
            data: {
              id,
              guildId: d.guildId,
              topic: d.topic ?? null,
              title: d.title,
              content: d.content,
              aliases: d.aliases,
              sourceType: d.sourceType,
              sourceUrl: d.sourceUrl || null,
              productId: d.product ?? null,
              visibility: d.visibility,
              tags: d.tags,
              status: d.status,
              approvalStatus: d.status === KnowledgeStatus.PUBLISHED ? 'APPROVED' : 'DRAFT',
              verifiedAt: new Date(),
              publishedAt: d.status === KnowledgeStatus.PUBLISHED ? new Date() : null,
            },
          });
          await tx.knowledgeRevision.create({
            data: {
              documentId: id,
              content: d.content,
              changedBy: actor.username || 'dashboard_admin',
              changeNote: 'Initial creation',
            },
          });
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId: d.guildId,
      actor,
      action: 'KNOWLEDGE_PUBLISH',
      resourceType: 'KnowledgeDocument',
      resourceId: id,
      after: { title: d.title, status: d.status, visibility: d.visibility },
      ip: request.ip,
    });
    await notifyBotReload('all', d.guildId);

    return reply.status(201).send(newDoc);
  });

  // POST /api/v1/knowledge/debug-query - Relevance debug & AI preview answer
  fastify.post('/debug-query', async (request, reply) => {
    if (!(await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_READ))) return;
    const body = request.body as {
      guildId?: string;
      query: string;
      includeStaffOnly?: boolean;
      generatePreview?: boolean;
    };
    if (!body?.query?.trim()) {
      return reply.status(400).send({ error: 'query is required' });
    }
    const guildId = body.guildId || localStore.getData().guildConfig.guildId;
    const retrieval = await debugRetrieveKnowledge(guildId, body.query, {
      limit: 4,
      maxTotalChars: 2400,
      includeStaffOnly: Boolean(body.includeStaffOnly),
    });

    let preview: any = null;
    if (body.generatePreview) {
      preview = await aiOrchestrator.generate({
        guildId,
        channelId: 'kb-debug',
        userId: 'admin_kb_debug',
        promptType: body.includeStaffOnly ? 'STAFF_COPILOT' : 'COMMUNITY_RESPONDER',
        userInput: body.query,
      });
    }

    return reply.send({ retrieval, preview });
  });

  // POST /api/v1/knowledge/sync-server - Trigger live Discord server channels/roles/rules sync into KB
  fastify.post('/sync-server', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_WRITE);
    if (!actor) return;

    const body = (request.body || {}) as { guildId?: string };
    const guildId = body.guildId || localStore.getData().guildConfig.guildId;

    try {
      const res = await fetch(`${BOT_CONTROL_URL}/knowledge/sync-server`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId }),
        signal: AbortSignal.timeout(8000),
      });
      const json: any = await res.json();
      invalidateKnowledgeCache(guildId);

      recordAuditMutation({
        guildId,
        actor,
        action: 'KNOWLEDGE_PUBLISH',
        resourceType: 'ServerKnowledgeSync',
        resourceId: guildId,
        after: json,
        ip: request.ip,
      });

      return reply.send(json);
    } catch (err: any) {
      return reply.status(503).send({
        ok: false,
        error: `Bot control endpoint unreachable (${err?.message || 'offline'})`,
      });
    }
  });

  // POST /api/v1/knowledge/reseed-v2 - Non-destructive v2 seed / legacy cleanup
  fastify.post('/reseed-v2', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_PUBLISH);
    if (!actor) return;

    let total = 0;
    localStore.updateData((store) => {
      store.knowledgeDocuments = migrateKnowledgeToV2(store.knowledgeDocuments || []);
      store.kbVersion = 2;
      total = store.knowledgeDocuments.length;
    });
    invalidateKnowledgeCache();
    recordAuditMutation({
      actor,
      action: 'KNOWLEDGE_PUBLISH',
      resourceType: 'KnowledgeBaseReseed',
      after: { totalDocuments: total },
      ip: request.ip,
    });
    await notifyBotReload('all');
    return reply.send({ success: true, totalDocuments: total });
  });

  // POST /api/v1/knowledge/seed-knife-baby - Load full KNIFE.BABY knowledge base, products & prompts
  fastify.post('/seed-knife-baby', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_PUBLISH);
    if (!actor) return;

    const body = (request.body || {}) as { guildId?: string };
    let seeded = { docsCount: 0, productsCount: 0, guildId: body.guildId || '' };
    localStore.updateData((store) => {
      seeded = applyKnifeBabyPresetToStore(store, body.guildId);
    });
    invalidateKnowledgeCache(seeded.guildId);

    recordAuditMutation({
      guildId: seeded.guildId,
      actor,
      action: 'KNOWLEDGE_PUBLISH',
      resourceType: 'KnifeBabyPresetSeed',
      after: seeded,
      ip: request.ip,
    });
    await notifyBotReload('all', seeded.guildId);
    return reply.send({ success: true, ...seeded });
  });

  // GET /api/v1/knowledge/:id - Detail with revision history
  fastify.get('/:id', async (request, reply) => {
    if (!(await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_READ))) return;
    const { id } = request.params as { id: string };

    const doc = await withDbFallback<any>(
      () =>
        prisma.knowledgeDocument.findUnique({
          where: { id },
          include: { revisions: { orderBy: { createdAt: 'desc' } } },
        }),
      () => {
        const store = localStore.getData();
        const found = store.knowledgeDocuments.find((d) => d.id === id);
        if (!found) return null;
        const revisions = (store.knowledgeRevisions || []).filter((r) => r.documentId === id);
        return { ...found, revisions };
      }
    );

    if (!doc) return reply.status(404).send({ error: 'Document not found' });
    return reply.send(doc);
  });

  // PUT /api/v1/knowledge/:id - Update content & metadata, store revision
  fastify.put('/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_WRITE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as {
      title?: string;
      topic?: string;
      content?: string;
      tags?: string[];
      aliases?: string[];
      visibility?: 'public' | 'staff_only';
      sourceType?: string;
      sourceUrl?: string;
      isStale?: boolean;
      changeNote?: string;
      changedBy?: string;
    };

    const beforeDoc = localStore.getData().knowledgeDocuments.find((d) => d.id === id);
    let updatedDoc: any = null;
    localStore.updateData((store) => {
      const doc = store.knowledgeDocuments.find((d) => d.id === id);
      if (!doc) return;
      const now = new Date().toISOString();

      if (!store.knowledgeRevisions) store.knowledgeRevisions = [];
      store.knowledgeRevisions.unshift({
        id: `rev_${Date.now()}`,
        documentId: id,
        title: doc.title,
        content: doc.content,
        changedBy: body.changedBy || actor.username || 'dashboard_admin',
        changeNote: body.changeNote || `Revision v${doc.version}`,
        version: doc.version,
        createdAt: now,
      });

      if (body.title !== undefined) doc.title = body.title;
      if (body.topic !== undefined) doc.topic = body.topic;
      if (body.content !== undefined) doc.content = body.content;
      if (body.tags !== undefined) doc.tags = body.tags;
      if (body.aliases !== undefined) doc.aliases = body.aliases;
      if (body.visibility !== undefined) doc.visibility = body.visibility;
      if (body.sourceType !== undefined) doc.sourceType = body.sourceType;
      if (body.sourceUrl !== undefined) doc.sourceUrl = body.sourceUrl;
      doc.isStale = body.isStale ?? false;
      doc.verifiedAt = now;
      doc.version = (doc.version || 1) + 1;
      doc.updatedAt = now;
      updatedDoc = doc;
    });

    if (!updatedDoc) return reply.status(404).send({ error: 'Document not found' });
    invalidateKnowledgeCache(updatedDoc.guildId);

    void withDbFallback(
      () =>
        prisma.$transaction(async (tx) => {
          const existing = await tx.knowledgeDocument.findUnique({ where: { id } });
          if (!existing) return;
          await tx.knowledgeDocument.update({
            where: { id },
            data: {
              title: updatedDoc.title,
              topic: updatedDoc.topic,
              content: updatedDoc.content,
              tags: updatedDoc.tags,
              aliases: updatedDoc.aliases,
              visibility: updatedDoc.visibility,
              sourceType: updatedDoc.sourceType,
              sourceUrl: updatedDoc.sourceUrl,
              isStale: updatedDoc.isStale,
              version: updatedDoc.version,
              verifiedAt: new Date(),
            },
          });
          await tx.knowledgeRevision.create({
            data: {
              documentId: id,
              content: updatedDoc.content,
              changedBy: body.changedBy || actor.username || 'dashboard_admin',
              changeNote: body.changeNote || 'Document edited',
            },
          });
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId: updatedDoc.guildId,
      actor,
      action: 'KNOWLEDGE_PUBLISH',
      resourceType: 'KnowledgeDocument',
      resourceId: id,
      before: beforeDoc
        ? { title: beforeDoc.title, visibility: beforeDoc.visibility, status: beforeDoc.status }
        : {},
      after: {
        title: updatedDoc.title,
        visibility: updatedDoc.visibility,
        version: updatedDoc.version,
      },
      ip: request.ip,
    });
    await notifyBotReload('all', updatedDoc.guildId);

    return reply.send(updatedDoc);
  });

  // POST /api/v1/knowledge/:id/rollback - Rollback to a specific revision
  fastify.post('/:id/rollback', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_WRITE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as { revisionId: string };

    let rolledBack: any = null;
    localStore.updateData((store) => {
      const doc = store.knowledgeDocuments.find((d) => d.id === id);
      const rev = (store.knowledgeRevisions || []).find(
        (r) => r.id === body.revisionId && r.documentId === id
      );
      if (!doc || !rev) return;

      const now = new Date().toISOString();
      doc.title = rev.title;
      doc.content = rev.content;
      doc.version = (doc.version || 1) + 1;
      doc.updatedAt = now;
      rolledBack = doc;
    });

    if (!rolledBack) return reply.status(404).send({ error: 'Document or revision not found' });
    invalidateKnowledgeCache(rolledBack.guildId);

    recordAuditMutation({
      guildId: rolledBack.guildId,
      actor,
      action: 'KNOWLEDGE_PUBLISH',
      resourceType: 'KnowledgeRollback',
      resourceId: id,
      after: { revisionId: body.revisionId, newVersion: rolledBack.version },
      ip: request.ip,
    });
    await notifyBotReload('all', rolledBack.guildId);

    return reply.send(rolledBack);
  });

  // PATCH /api/v1/knowledge/:id/publish - Toggle publish/draft/archived
  fastify.patch('/:id/publish', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_PUBLISH);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as { status: KnowledgeStatus; isStale?: boolean };

    let updatedDoc: any = null;
    localStore.updateData((store) => {
      const doc = store.knowledgeDocuments.find((d) => d.id === id);
      if (doc) {
        if (body.status) {
          doc.status = body.status as any;
          doc.approvalStatus = body.status === KnowledgeStatus.PUBLISHED ? 'APPROVED' : body.status;
        }
        if (body.isStale !== undefined) doc.isStale = body.isStale;
        doc.updatedAt = new Date().toISOString();
        updatedDoc = doc;
      }
    });

    if (!updatedDoc) return reply.status(404).send({ error: 'Document not found' });
    invalidateKnowledgeCache(updatedDoc.guildId);

    void withDbFallback(
      () =>
        prisma.knowledgeDocument.update({
          where: { id },
          data: {
            status: updatedDoc.status,
            approvalStatus: updatedDoc.approvalStatus,
            isStale: updatedDoc.isStale,
            publishedAt: updatedDoc.status === KnowledgeStatus.PUBLISHED ? new Date() : null,
          },
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId: updatedDoc.guildId,
      actor,
      action: 'KNOWLEDGE_PUBLISH',
      resourceType: 'KnowledgeStatus',
      resourceId: id,
      after: { status: updatedDoc.status, isStale: updatedDoc.isStale },
      ip: request.ip,
    });
    await notifyBotReload('all', updatedDoc.guildId);

    return reply.send(updatedDoc);
  });

  // DELETE /api/v1/knowledge/:id - Delete doc
  fastify.delete('/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.KNOWLEDGE_WRITE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const prev = localStore.getData().knowledgeDocuments.find((d) => d.id === id);

    void withDbFallback(
      () => prisma.knowledgeDocument.delete({ where: { id } }),
      () => undefined
    );

    localStore.updateData((store) => {
      store.knowledgeDocuments = store.knowledgeDocuments.filter((d) => d.id !== id);
    });
    invalidateKnowledgeCache(prev?.guildId);

    recordAuditMutation({
      ...(prev?.guildId ? { guildId: prev.guildId } : {}),
      actor,
      action: 'KNOWLEDGE_PUBLISH',
      resourceType: 'KnowledgeDocument',
      resourceId: id,
      before: prev ? { title: prev.title } : {},
      after: { deleted: true },
      ip: request.ip,
    });
    await notifyBotReload('all', prev?.guildId);

    return reply.send({ success: true, deletedId: id });
  });
};

export default knowledgeRoute;
