import type { FastifyPluginAsync } from 'fastify';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import { WebsiteAdapter } from '@discord-ai/integrations';
import { encrypt, maskSecret, PERMISSIONS } from '@discord-ai/security';
import { z } from 'zod';
import { requirePermission, recordAuditMutation, notifyBotReload } from '../utils/adminContext.js';

const productSchema = z.object({
  guildId: z.string(),
  name: z.string().min(1).max(100),
  slug: z.string().min(1).max(100),
  description: z.string().min(1),
  features: z.array(z.string()).default([]),
  supportedPlatforms: z.array(z.string()).default([]),
  requirements: z.string().optional(),
  price: z.number().positive().optional(),
  currency: z.string().default('USD'),
  stockStatus: z.string().default('in_stock'),
  purchaseUrl: z.string().url().optional().or(z.literal('')),
  isApproved: z.boolean().default(false),
  isDiscordEligible: z.boolean().default(false),
  complianceNote: z.string().optional(),
});

const adapter = new WebsiteAdapter();

const catalogRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/catalog - List products (fast circuit-breaker protected fallback)
  fastify.get('/', async (request, reply) => {
    const query = request.query as { guildId?: string; discordEligibleOnly?: string };
    const where: any = {};
    if (query.guildId) where.guildId = query.guildId;
    if (query.discordEligibleOnly === 'true') {
      where.isApproved = true;
      where.isDiscordEligible = true;
    }

    const products = await withDbFallback<any[]>(
      () =>
        prisma.productCatalogItem.findMany({
          where,
          orderBy: { name: 'asc' },
        }),
      () => {
        let list = localStore.getData().products || [];
        if (query.discordEligibleOnly === 'true') {
          list = list.filter((p) => p.isApproved && p.isDiscordEligible);
        }
        return list;
      }
    );

    return reply.send({ products, total: products.length });
  });

  // POST /api/v1/catalog - Create catalog item with localStore + DB sync
  fastify.post('/', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CATALOG_WRITE);
    if (!actor) return;

    const parse = productSchema.safeParse(request.body);
    if (!parse.success) return reply.status(400).send({ error: parse.error.format() });
    const d = parse.data;

    const localItem = {
      id: `prod_${Date.now()}`,
      guildId: d.guildId,
      productId: d.slug,
      name: d.name,
      category: d.requirements || 'Discord AI Bot Edition',
      description: d.description,
      priceUSD: d.price ?? 0,
      trialPriceUSD: null,
      supportedGames: d.features,
      hardwareRequired: /hardware|arduino|sample-team/i.test(d.requirements || ''),
      isApproved: d.isApproved,
      isDiscordEligible: d.isDiscordEligible,
      url: d.purchaseUrl || 'https://example.com/',
    };

    localStore.updateData((s) => {
      if (!s.products) s.products = [];
      s.products.unshift(localItem);
    });
    adapter.invalidateCache(d.guildId);

    const item = await withDbFallback<any>(
      () =>
        prisma.productCatalogItem.create({
          data: {
            id: localItem.id,
            guildId: d.guildId,
            name: d.name,
            slug: d.slug,
            description: d.description,
            features: d.features,
            supportedPlatforms: d.supportedPlatforms,
            requirements: d.requirements ?? null,
            price: d.price ?? null,
            currency: d.currency,
            stockStatus: d.stockStatus,
            purchaseUrl: d.purchaseUrl || null,
            isApproved: d.isApproved,
            isDiscordEligible: d.isDiscordEligible,
            complianceNote: d.complianceNote ?? null,
            lastVerifiedAt: new Date(),
          },
        }),
      () => localItem
    );

    recordAuditMutation({
      guildId: d.guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'ProductCatalogItem',
      resourceId: localItem.id,
      after: {
        name: d.name,
        price: d.price,
        isApproved: d.isApproved,
        isDiscordEligible: d.isDiscordEligible,
      },
      ip: request.ip,
    });

    return reply.status(201).send(item);
  });

  // PUT /api/v1/catalog/:id - Update product item cleanly
  fastify.put('/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CATALOG_WRITE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as any;
    const beforeItem = (localStore.getData().products || []).find((p) => p.id === id);

    let updatedLocal: any = null;
    localStore.updateData((s) => {
      const p = s.products.find((x) => x.id === id);
      if (p) {
        if (body.name !== undefined) p.name = body.name;
        if (body.description !== undefined) p.description = body.description;
        if (body.price !== undefined) p.priceUSD = Number(body.price);
        if (body.priceUSD !== undefined) p.priceUSD = Number(body.priceUSD);
        if (body.supportedGames !== undefined) p.supportedGames = body.supportedGames;
        if (body.features !== undefined) p.supportedGames = body.features;
        if (body.url !== undefined || body.purchaseUrl !== undefined)
          p.url = body.url || body.purchaseUrl;
        if (body.isApproved !== undefined) p.isApproved = Boolean(body.isApproved);
        if (body.isDiscordEligible !== undefined)
          p.isDiscordEligible = Boolean(body.isDiscordEligible);
        if (body.hardwareRequired !== undefined)
          p.hardwareRequired = Boolean(body.hardwareRequired);
        updatedLocal = p;
      }
    });
    adapter.invalidateCache();

    const item = await withDbFallback<any>(
      () =>
        prisma.productCatalogItem.update({
          where: { id },
          data: {
            ...body,
            lastVerifiedAt: new Date(),
          },
        }),
      () => updatedLocal
    );

    if (!item) return reply.status(404).send({ error: 'Product not found' });

    recordAuditMutation({
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'ProductCatalogItem',
      resourceId: id,
      before: beforeItem || {},
      after: body,
      ip: request.ip,
    });

    return reply.send(item);
  });

  // DELETE /api/v1/catalog/:id
  fastify.delete('/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CATALOG_WRITE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const prev = (localStore.getData().products || []).find((p) => p.id === id);
    localStore.updateData((s) => {
      s.products = (s.products || []).filter((p) => p.id !== id);
    });
    adapter.invalidateCache();
    void withDbFallback(
      () => prisma.productCatalogItem.delete({ where: { id } }),
      () => undefined
    );

    recordAuditMutation({
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'ProductCatalogItem',
      resourceId: id,
      before: prev || {},
      after: { deleted: true },
      ip: request.ip,
    });

    return reply.send({ success: true, deletedId: id });
  });

  // POST /api/v1/catalog/:id/approve - Approve item for Discord promotion
  fastify.post('/:id/approve', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CATALOG_APPROVE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as {
      isApproved: boolean;
      isDiscordEligible: boolean;
      complianceNote?: string;
    };

    let localItem: any = null;
    localStore.updateData((s) => {
      const p = s.products.find((x) => x.id === id);
      if (p) {
        p.isApproved = body.isApproved;
        p.isDiscordEligible = body.isDiscordEligible;
        localItem = p;
      }
    });
    adapter.invalidateCache();

    const item = await withDbFallback(
      () =>
        prisma.productCatalogItem.update({
          where: { id },
          data: {
            isApproved: body.isApproved,
            isDiscordEligible: body.isDiscordEligible,
            complianceNote: body.complianceNote || 'Approved by dashboard administrator',
            lastVerifiedAt: new Date(),
          },
        }),
      () => localItem
    );

    recordAuditMutation({
      actor,
      action: 'CATALOG_SYNC',
      resourceType: 'ProductApproval',
      resourceId: id,
      after: body,
      ip: request.ip,
    });

    return reply.send(item || { id, ...body });
  });

  // GET /api/v1/catalog/integration/:guildId - View website adapter & webhook settings (secrets masked)
  fastify.get('/integration/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const store = localStore.getData();
    const cfg = store.integrationConfig || {
      websiteBaseUrl: 'https://example.com',
      catalogEndpoint: '/internal/ai/catalog',
      webhookSecretEncrypted: null,
      isEnabled: true,
      syncIntervalMinutes: 60,
      autoSync: false,
      lastSyncAt: null,
      syncStatus: 'local_catalog',
    };

    return reply.send({
      ...cfg,
      webhookSecretEncrypted: maskSecret(cfg.webhookSecretEncrypted),
    });
  });

  // PUT /api/v1/catalog/integration/:guildId - Update website URL, webhook secret, sync cadence
  fastify.put('/integration/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.INTEGRATIONS_MANAGE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as Partial<{
      websiteBaseUrl: string;
      catalogEndpoint: string;
      webhookSecret: string;
      isEnabled: boolean;
      syncIntervalMinutes: number;
      autoSync: boolean;
    }>;

    const beforeCfg = { ...localStore.getData().integrationConfig };
    const encryptedSecret = body.webhookSecret?.trim()
      ? encrypt(body.webhookSecret.trim())
      : undefined;

    localStore.updateData((d) => {
      const prev = d.integrationConfig || {
        websiteBaseUrl: 'https://example.com',
        catalogEndpoint: '/internal/ai/catalog',
        isEnabled: true,
        syncIntervalMinutes: 60,
        autoSync: false,
      };
      d.integrationConfig = {
        ...prev,
        ...(body.websiteBaseUrl !== undefined
          ? { websiteBaseUrl: body.websiteBaseUrl.trim() }
          : {}),
        ...(body.catalogEndpoint !== undefined
          ? { catalogEndpoint: body.catalogEndpoint.trim() }
          : {}),
        ...(body.isEnabled !== undefined ? { isEnabled: Boolean(body.isEnabled) } : {}),
        ...(body.syncIntervalMinutes !== undefined
          ? { syncIntervalMinutes: Math.max(5, Number(body.syncIntervalMinutes)) }
          : {}),
        ...(body.autoSync !== undefined ? { autoSync: Boolean(body.autoSync) } : {}),
        ...(encryptedSecret !== undefined ? { webhookSecretEncrypted: encryptedSecret } : {}),
      };
    });

    adapter.invalidateCache(guildId);

    void withDbFallback(
      () =>
        prisma.integrationConfig.upsert({
          where: { guildId },
          update: {
            ...(body.websiteBaseUrl !== undefined ? { websiteBaseUrl: body.websiteBaseUrl } : {}),
            ...(body.catalogEndpoint !== undefined
              ? { catalogEndpoint: body.catalogEndpoint }
              : {}),
            ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
            ...(encryptedSecret ? { webhookSecretEncrypted: encryptedSecret } : {}),
          },
          create: {
            guildId,
            websiteBaseUrl: body.websiteBaseUrl || 'https://example.com',
            catalogEndpoint: body.catalogEndpoint || '/internal/ai/catalog',
            isEnabled: body.isEnabled ?? true,
            ...(encryptedSecret ? { webhookSecretEncrypted: encryptedSecret } : {}),
          },
        }),
      () => undefined
    );

    recordAuditMutation({
      guildId,
      actor,
      action: body.webhookSecret ? 'SECRET_ROTATE' : 'INTEGRATION_CHANGE',
      resourceType: 'WebsiteIntegration',
      resourceId: guildId,
      before: beforeCfg,
      after: { ...body, ...(body.webhookSecret ? { webhookSecretUpdated: true } : {}) },
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);

    const saved = localStore.getData().integrationConfig!;
    return reply.send({
      ...saved,
      webhookSecretEncrypted: maskSecret(saved.webhookSecretEncrypted),
    });
  });

  // POST /api/v1/catalog/sync - Trigger sync with website adapter
  fastify.post('/sync', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CATALOG_SYNC);
    if (!actor) return;

    const body = request.body as { guildId: string };
    if (!body?.guildId) return reply.status(400).send({ error: 'guildId is required' });

    try {
      const liveCatalog = await adapter.getCatalog(body.guildId, true);
      const nowIso = new Date().toISOString();
      localStore.updateDataDeferred((d) => {
        if (d.integrationConfig) {
          d.integrationConfig.lastSyncAt = nowIso;
          d.integrationConfig.syncStatus = liveCatalog.length > 0 ? 'synced' : 'fallback_empty';
        }
      });

      recordAuditMutation({
        guildId: body.guildId,
        actor,
        action: 'CATALOG_SYNC',
        resourceType: 'ProductCatalog',
        resourceId: body.guildId,
        after: { syncedItemsCount: liveCatalog.length },
        ip: request.ip,
      });

      return reply.send({
        success: true,
        syncedItemsCount: liveCatalog.length,
        items: liveCatalog,
      });
    } catch (err: any) {
      localStore.appendErrorLog({
        source: 'integration',
        level: 'error',
        code: 'CATALOG_SYNC_ERROR',
        message: err?.message || 'Website catalog sync error',
        context: { guildId: body.guildId },
      });
      return reply.status(500).send({
        success: false,
        error: err?.message || 'Sync failed',
      });
    }
  });
};

export default catalogRoute;
