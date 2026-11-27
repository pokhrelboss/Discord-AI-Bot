import type { FastifyPluginAsync } from 'fastify';
import {
  prisma,
  localStore,
  withDbFallback,
  createDefaultTicketConfig,
  TicketStatus,
  TicketCategory,
  TicketPriority,
  TicketSystemConfig,
  AuditAction,
} from '@discord-ai/db';
import { memoryService } from '@discord-ai/ai';
import { buildTicketTranscript } from '@discord-ai/shared';
import { PERMISSIONS } from '@discord-ai/security';
import { z } from 'zod';
import {
  fetchBotControl,
  notifyBotReload,
  recordAuditMutation,
  requirePermission,
} from '../utils/adminContext.js';

const createTicketSchema = z.object({
  guildId: z.string(),
  ownerId: z.string(),
  ownerUsername: z.string().optional(),
  channelId: z.string().optional(),
  threadId: z.string().optional(),
  category: z.nativeEnum(TicketCategory).default(TicketCategory.GENERAL_QUESTION),
  priority: z.nativeEnum(TicketPriority).default(TicketPriority.NORMAL),
  subject: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
});

const formFieldSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(45),
  placeholder: z.string().max(100).nullable().optional(),
  style: z.enum(['short', 'paragraph']).default('short'),
  required: z.boolean().default(true),
  maxLength: z.number().int().min(10).max(1000).optional(),
});

const categoryConfigSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  description: z.string().max(100).default('Support ticket'),
  emoji: z.string().max(16).default('🎫'),
  enabled: z.boolean().default(true),
  pingRoleIds: z.array(z.string()).optional(),
  welcomeMessage: z.string().max(1500).nullable().optional(),
  defaultPriority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
  formFields: z.array(formFieldSchema).max(5).optional(),
});

const panelConfigSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  title: z.string().min(1).max(120),
  description: z.string().min(1).max(2000),
  color: z.number().int().min(0).max(0xffffff).default(0x6366f1),
  buttonLabel: z.string().max(80).optional(),
  buttonEmoji: z.string().max(16).optional(),
  displayStyle: z.enum(['dropdown_and_button', 'buttons_only', 'dropdown_only']).default('dropdown_and_button'),
  websiteUrl: z.string().max(500).nullable().optional(),
  websiteButtonLabel: z.string().max(80).nullable().optional(),
  supportCategoryId: z.string().nullable().optional(),
  closedCategoryId: z.string().nullable().optional(),
  categoryIds: z.array(z.string()).default([]),
  publishedLocations: z
    .array(
      z.object({
        channelId: z.string(),
        messageId: z.string(),
        publishedAt: z.string().optional(),
      })
    )
    .optional(),
});

const ticketSettingsSchema = z.object({
  panelTitle: z.string().min(1).max(120).optional(),
  panelDescription: z.string().min(1).max(2000).optional(),
  panelColor: z.number().int().min(0).max(0xffffff).optional(),
  websiteUrl: z.string().max(500).nullable().optional(),
  websiteButtonLabel: z.string().max(80).nullable().optional(),
  ticketMode: z.enum(['channel', 'thread']).optional(),
  threadParentChannelId: z.string().nullable().optional(),
  closedCategoryId: z.string().nullable().optional(),
  namingFormat: z.string().min(1).max(60).optional(),
  closedPrefix: z.string().max(24).optional(),
  requireIntakeModal: z.boolean().optional(),
  aiAutoRespondOnOpen: z.boolean().optional(),
  aiEnabledInTickets: z.boolean().optional(),
  pingStaffOnCreate: z.boolean().optional(),
  pingStaffOnEscalate: z.boolean().optional(),
  claimRestrictsOtherStaff: z.boolean().optional(),
  confirmClose: z.boolean().optional(),
  deleteOnCloseSeconds: z.number().int().min(0).max(86400).nullable().optional(),
  dmTranscriptOnClose: z.boolean().optional(),
  requestFeedbackOnClose: z.boolean().optional(),
  autoCloseInactiveHours: z.number().int().min(0).max(720).optional(),
  blacklistedUserIds: z.array(z.string()).optional(),
  blacklistedRoleIds: z.array(z.string()).optional(),
  categories: z.array(categoryConfigSchema).min(1).max(25).optional(),
  panels: z.array(panelConfigSchema).min(1).max(20).optional(),
  supportCategoryId: z.string().nullable().optional(),
  transcriptsChannelId: z.string().nullable().optional(),
  maxOpenTicketsPerUser: z.number().int().min(1).max(10).optional(),
  staffRoleIds: z.array(z.string()).optional(),
});

function getMergedTicketConfig(): TicketSystemConfig {
  const defaults = createDefaultTicketConfig();
  const raw = localStore.getData().guildConfig.ticketConfig;
  if (!raw) return defaults;
  return {
    ...defaults,
    ...raw,
    blacklistedUserIds: Array.isArray(raw.blacklistedUserIds) ? raw.blacklistedUserIds : [],
    blacklistedRoleIds: Array.isArray(raw.blacklistedRoleIds) ? raw.blacklistedRoleIds : [],
    categories:
      Array.isArray(raw.categories) && raw.categories.length > 0
        ? raw.categories
        : defaults.categories,
    panels:
      Array.isArray(raw.panels) && raw.panels.length > 0
        ? raw.panels
        : defaults.panels,
  };
}

const ticketsRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/tickets/settings/:guildId - Get ticket system & panel settings
  fastify.get('/settings/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_READ);
    if (!actor) return;

    const gc = localStore.getData().guildConfig;
    return reply.send({
      guildId: gc.guildId,
      supportCategoryId: gc.supportCategoryId || null,
      transcriptsChannelId: gc.transcriptsChannelId || null,
      maxOpenTicketsPerUser: gc.maxOpenTicketsPerUser ?? 3,
      staffRoleIds: gc.staffRoleIds || [],
      ticketConfig: getMergedTicketConfig(),
    });
  });

  // PUT /api/v1/tickets/settings/:guildId - Update ticket panel, categories, transcripts & behavior
  fastify.put('/settings/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const parsed = ticketSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.format() });
    }

    const {
      supportCategoryId,
      transcriptsChannelId,
      maxOpenTicketsPerUser,
      staffRoleIds,
      ...ticketPatch
    } = parsed.data;

    const prevCfg = getMergedTicketConfig();
    const updatedStore = localStore.updateData((d) => {
      const gc = d.guildConfig;
      if (supportCategoryId !== undefined) gc.supportCategoryId = supportCategoryId;
      if (transcriptsChannelId !== undefined) gc.transcriptsChannelId = transcriptsChannelId;
      if (maxOpenTicketsPerUser !== undefined) gc.maxOpenTicketsPerUser = maxOpenTicketsPerUser;
      if (staffRoleIds !== undefined) gc.staffRoleIds = staffRoleIds;

      const base = gc.ticketConfig || createDefaultTicketConfig();
      const nextPanels = ticketPatch.panels
        ? ticketPatch.panels
        : base.panels?.length
          ? base.panels.map((p, i) =>
              i === 0
                ? {
                    ...p,
                    ...(ticketPatch.panelTitle !== undefined ? { title: ticketPatch.panelTitle } : {}),
                    ...(ticketPatch.panelDescription !== undefined
                      ? { description: ticketPatch.panelDescription }
                      : {}),
                    ...(ticketPatch.panelColor !== undefined ? { color: ticketPatch.panelColor } : {}),
                    ...(ticketPatch.websiteUrl !== undefined ? { websiteUrl: ticketPatch.websiteUrl } : {}),
                    ...(ticketPatch.websiteButtonLabel !== undefined
                      ? { websiteButtonLabel: ticketPatch.websiteButtonLabel }
                      : {}),
                  }
                : p
            )
          : createDefaultTicketConfig().panels;

      gc.ticketConfig = {
        ...base,
        ...ticketPatch,
        ...(ticketPatch.categories ? { categories: ticketPatch.categories } : {}),
        panels: nextPanels,
      } as TicketSystemConfig;
    });

    const dbPatch: Record<string, any> = {};
    if (supportCategoryId !== undefined) dbPatch['supportCategoryId'] = supportCategoryId;
    if (maxOpenTicketsPerUser !== undefined)
      dbPatch['maxOpenTicketsPerUser'] = maxOpenTicketsPerUser;
    if (staffRoleIds !== undefined) dbPatch['staffRoleIds'] = staffRoleIds;

    if (Object.keys(dbPatch).length > 0) {
      await withDbFallback(
        () =>
          prisma.guildConfig.upsert({
            where: { guildId },
            update: dbPatch,
            create: { guildId, ...dbPatch },
          }),
        () => undefined
      );
    }

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'TicketSettings',
      resourceId: guildId,
      before: prevCfg,
      after: updatedStore.guildConfig.ticketConfig ?? null,
      ip: request.ip,
    });

    await notifyBotReload('all', guildId);

    return reply.send({
      guildId,
      supportCategoryId: updatedStore.guildConfig.supportCategoryId || null,
      transcriptsChannelId: updatedStore.guildConfig.transcriptsChannelId || null,
      maxOpenTicketsPerUser: updatedStore.guildConfig.maxOpenTicketsPerUser ?? 3,
      staffRoleIds: updatedStore.guildConfig.staffRoleIds || [],
      ticketConfig: updatedStore.guildConfig.ticketConfig,
    });
  });

  // POST /api/v1/tickets/publish-panel - Publish customized Support Panel to a Discord channel
  fastify.post('/publish-panel', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const body = (request.body || {}) as { guildId?: string; channelId?: string; panelId?: string };
    if (!body.channelId) {
      return reply.status(400).send({ error: 'channelId is required' });
    }

    const guildId = body.guildId || localStore.getData().guildConfig.guildId;
    const botRes = await fetchBotControl('/tickets/publish-panel', 5000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId, channelId: body.channelId, panelId: body.panelId }),
    });

    if (botRes.status === 0) {
      return reply.status(503).send({
        error: 'Bot control server is offline. Start the bot first to publish panels.',
      });
    }
    if (!botRes.ok) {
      return reply.status(botRes.status || 400).send({
        error: botRes.data?.error || 'Could not publish support panel.',
      });
    }

    recordAuditMutation({
      guildId,
      actor,
      action: 'CONFIG_CHANGE',
      resourceType: 'TicketPanel',
      resourceId: body.channelId,
      after: { publishedMessageId: botRes.data?.messageId, panelId: botRes.data?.panelId },
      ip: request.ip,
    });

    return reply.send({ ok: true, messageId: botRes.data?.messageId, panelId: botRes.data?.panelId });
  });

  // POST /api/v1/tickets/sync-panels - Edit previously posted Discord panels with latest settings
  fastify.post('/sync-panels', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_WRITE);
    if (!actor) return;

    const body = (request.body || {}) as { guildId?: string };
    const guildId = body.guildId || localStore.getData().guildConfig.guildId;
    const botRes = await fetchBotControl('/tickets/sync-panels', 5000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId }),
    });
    if (botRes.status === 0) {
      return reply.status(503).send({ error: 'Bot control server is offline.' });
    }
    return reply.send(botRes.data || { ok: true, updated: 0 });
  });

  // GET /api/v1/tickets - List tickets with filtering and KPI summary
  fastify.get('/', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_READ);
    if (!actor) return;

    const query = request.query as {
      guildId?: string;
      status?: TicketStatus;
      category?: TicketCategory;
      priority?: TicketPriority;
      ownerId?: string;
      search?: string;
      limit?: string;
      offset?: string;
    };

    const where: any = {};
    if (query.guildId) where.guildId = query.guildId;
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.priority) where.priority = query.priority;
    if (query.ownerId) where.ownerId = query.ownerId;
    if (query.search) {
      where.OR = [
        { subject: { contains: query.search, mode: 'insensitive' } },
        { ownerUsername: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const take = query.limit ? parseInt(query.limit, 10) : 50;
    const skip = query.offset ? parseInt(query.offset, 10) : 0;

    const res = await withDbFallback(
      async () => {
        const [tickets, total] = await Promise.all([
          prisma.ticket.findMany({
            where,
            take,
            skip,
            orderBy: { lastActivityAt: 'desc' },
            include: {
              assignments: { where: { isActive: true } },
              _count: { select: { notes: true, events: true } },
            },
          }),
          prisma.ticket.count({ where }),
        ]);
        return { tickets, total };
      },
      () => {
        let tickets = localStore.getData().tickets || [];
        if (query.guildId) tickets = tickets.filter((t: any) => t.guildId === query.guildId);
        if (query.status) tickets = tickets.filter((t: any) => t.status === query.status);
        if (query.category) tickets = tickets.filter((t: any) => t.category === query.category);
        if (query.priority) tickets = tickets.filter((t: any) => t.priority === query.priority);
        if (query.ownerId) tickets = tickets.filter((t: any) => t.ownerId === query.ownerId);
        if (query.search) {
          const s = query.search.toLowerCase();
          tickets = tickets.filter(
            (t: any) =>
              (t.subject || '').toLowerCase().includes(s) ||
              (t.ownerUsername || '').toLowerCase().includes(s) ||
              String(t.ticketNumber || '').includes(s)
          );
        }
        const sorted = [...tickets].sort(
          (a: any, b: any) =>
            new Date(b.lastActivityAt || b.createdAt).getTime() -
            new Date(a.lastActivityAt || a.createdAt).getTime()
        );
        return {
          tickets: sorted.slice(skip, skip + take).map((t: any) => ({
            ...t,
            _count: { notes: (t.notes || []).length, events: (t.events || []).length },
          })),
          total: sorted.length,
        };
      }
    );

    // Compute live summary metrics from localStore for the guild
    const allGuildTickets = (localStore.getData().tickets || []).filter(
      (t: any) => !query.guildId || t.guildId === query.guildId
    );
    const rated = allGuildTickets.filter((t: any) => typeof t.rating === 'number');
    const summary = {
      total: allGuildTickets.length,
      open: allGuildTickets.filter((t: any) =>
        ['NEW', 'AI_ACTIVE', 'WAITING_CUSTOMER', 'ESCALATION_REQUESTED', 'STAFF_CLAIMED', 'REOPENED'].includes(
          t.status
        )
      ).length,
      escalated: allGuildTickets.filter((t: any) => t.status === 'ESCALATION_REQUESTED').length,
      claimed: allGuildTickets.filter((t: any) => t.status === 'STAFF_CLAIMED').length,
      resolved: allGuildTickets.filter((t: any) => t.status === 'RESOLVED').length,
      closed: allGuildTickets.filter((t: any) => t.status === 'CLOSED').length,
      ratedCount: rated.length,
      avgRating:
        rated.length > 0
          ? Number(
              (rated.reduce((s: number, t: any) => s + Number(t.rating), 0) / rated.length).toFixed(2)
            )
          : null,
    };

    return reply.send({ ...res, summary, limit: take, offset: skip });
  });

  // POST /api/v1/tickets - Create a new ticket (respecting maxOpenTicketsPerUser)
  fastify.post('/', async (request, reply) => {
    const parseResult = createTicketSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({ error: parseResult.error.format() });
    }

    const data = parseResult.data;
    const maxOpen = Math.max(
      1,
      Math.min(10, localStore.getData().guildConfig.maxOpenTicketsPerUser ?? 1)
    );

    const activeTickets = await withDbFallback<any[]>(
      () =>
        prisma.ticket.findMany({
          where: {
            guildId: data.guildId,
            ownerId: data.ownerId,
            status: {
              in: [
                TicketStatus.NEW,
                TicketStatus.AI_ACTIVE,
                TicketStatus.WAITING_CUSTOMER,
                TicketStatus.ESCALATION_REQUESTED,
                TicketStatus.STAFF_CLAIMED,
                TicketStatus.REOPENED,
              ],
            },
          },
        }),
      () =>
        (localStore.getData().tickets || []).filter(
          (t: any) =>
            t.guildId === data.guildId &&
            t.ownerId === data.ownerId &&
            [
              'NEW',
              'AI_ACTIVE',
              'WAITING_CUSTOMER',
              'ESCALATION_REQUESTED',
              'STAFF_CLAIMED',
              'REOPENED',
            ].includes(t.status)
        )
    );

    if (activeTickets.length >= maxOpen) {
      const firstActive = activeTickets[0];
      return reply.status(409).send({
        error: `You already have ${activeTickets.length}/${maxOpen} active ticket(s) in this server.`,
        existingTicketId: firstActive?.id,
        ticketNumber: firstActive?.ticketNumber,
      });
    }

    const count = await withDbFallback<number>(
      () => prisma.ticket.count({ where: { guildId: data.guildId } }),
      () =>
        (localStore.getData().tickets || []).reduce(
          (max: number, t: any) => Math.max(max, Number(t.ticketNumber) || 0),
          0
        )
    );
    const ticketNumber = count + 1;
    const now = new Date().toISOString();

    const localTicket: any = {
      id: `ticket_${Date.now()}_${ticketNumber}`,
      guildId: data.guildId,
      ticketNumber,
      ownerId: data.ownerId,
      ownerUsername: data.ownerUsername || null,
      channelId: data.channelId || null,
      threadId: data.threadId || null,
      category: data.category,
      priority: data.priority,
      subject: data.subject || null,
      description: data.description || null,
      status: TicketStatus.AI_ACTIVE,
      notes: [],
      messages: [],
      events: [
        {
          id: `ev_${Date.now()}`,
          eventType: 'TICKET_CREATED',
          toStatus: TicketStatus.AI_ACTIVE,
          createdAt: now,
        },
      ],
      assignments: [],
      lastActivityAt: now,
      createdAt: now,
      updatedAt: now,
    };

    localStore.updateData((s) => {
      if (!s.tickets) s.tickets = [];
      s.tickets.unshift(localTicket);
    });

    const created = await withDbFallback(
      () =>
        prisma.$transaction(async (tx) => {
          const c = await tx.ticket.create({
            data: {
              id: localTicket.id,
              guildId: data.guildId,
              ticketNumber,
              ownerId: data.ownerId,
              ownerUsername: data.ownerUsername || null,
              channelId: data.channelId || null,
              threadId: data.threadId || null,
              category: data.category,
              priority: data.priority,
              subject: data.subject || null,
              status: TicketStatus.AI_ACTIVE,
            },
          });
          await tx.ticketEvent.create({
            data: {
              ticketId: c.id,
              actorId: data.ownerId,
              actorType: 'user',
              eventType: 'TICKET_CREATED',
              toStatus: TicketStatus.AI_ACTIVE,
              metadata: { initialSubject: data.subject },
            },
          });
          await tx.auditLog.create({
            data: {
              guildId: data.guildId,
              actorId: data.ownerId,
              actorType: 'user',
              action: AuditAction.TICKET_CREATE,
              resourceId: c.id,
              resourceType: 'ticket',
              details: { ticketNumber, category: data.category },
            },
          });
          return c;
        }),
      () => localTicket
    );

    return reply.status(201).send(created);
  });

  // GET /api/v1/tickets/:id - Get ticket detail with timeline, notes & messages
  fastify.get('/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_READ);
    if (!actor) return;

    const { id } = request.params as { id: string };

    const dbTicket = await withDbFallback<any>(
      () =>
        prisma.ticket.findUnique({
          where: { id },
          include: {
            events: { orderBy: { createdAt: 'asc' } },
            assignments: { orderBy: { claimedAt: 'desc' } },
            notes: { orderBy: { createdAt: 'desc' } },
          },
        }),
      () => null
    );
    const localTicket = (localStore.getData().tickets || []).find((t: any) => t.id === id) || null;
    const ticket = dbTicket
      ? {
          ...localTicket,
          ...dbTicket,
          messages: localTicket?.messages || [],
          transcriptGeneratedAt: localTicket?.transcriptGeneratedAt || null,
          transcriptMessageCount: localTicket?.transcriptMessageCount || 0,
          closeReason: localTicket?.closeReason || null,
          closedByUsername: localTicket?.closedByUsername || null,
          rating: localTicket?.rating ?? null,
          ratingFeedback: localTicket?.ratingFeedback ?? null,
          addedUserIds: localTicket?.addedUserIds || [],
        }
      : localTicket;

    if (!ticket) {
      return reply.status(404).send({ error: 'Ticket not found' });
    }

    return reply.send(ticket);
  });

  // GET /api/v1/tickets/:id/transcript - Download or inspect HTML/text transcript
  fastify.get('/:id/transcript', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_READ);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const { format = 'html', refresh = '0' } = (request.query || {}) as {
      format?: 'html' | 'text' | 'json';
      refresh?: string;
    };

    if (refresh === '1') {
      await fetchBotControl(`/tickets/${id}/sync`, 3500, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'transcript', actorId: actor.userId }),
      });
    }

    const ticket = (localStore.getData().tickets || []).find((t: any) => t.id === id);
    if (!ticket) {
      return reply.status(404).send({ error: 'Ticket not found' });
    }

    const built = buildTicketTranscript({
      guildName: localStore.getData().guildConfig.guildName || 'Discord',
      ticket,
      messages: Array.isArray(ticket.messages) ? ticket.messages : [],
      includeInternalNotes: true,
    });

    const html = ticket.transcriptHtml || built.html;
    const text = ticket.transcriptText || built.text;
    const numStr = String(ticket.ticketNumber || 0).padStart(4, '0');

    if (format === 'json') {
      return reply.send({
        ticketId: ticket.id,
        ticketNumber: ticket.ticketNumber,
        messageCount: (ticket.messages || []).length,
        messages: ticket.messages || [],
        text,
        generatedAt: ticket.transcriptGeneratedAt || new Date().toISOString(),
      });
    }
    if (format === 'text') {
      return reply
        .header('Content-Type', 'text/plain; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="ticket-${numStr}-transcript.txt"`)
        .send(text);
    }

    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="ticket-${numStr}-transcript.html"`)
      .send(html);
  });

  // POST /api/v1/tickets/:id/reply - Send staff reply directly to Discord ticket channel
  fastify.post('/:id/reply', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_CLAIM);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { content?: string; markWaitingCustomer?: boolean };
    const content = String(body.content || '').trim();
    if (!content) {
      return reply.status(400).send({ error: 'content is required' });
    }

    const botRes = await fetchBotControl(`/tickets/${id}/reply`, 4500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        staffId: actor.userId,
        staffUsername: actor.username,
        markWaitingCustomer: Boolean(body.markWaitingCustomer),
      }),
    });

    if (botRes.status === 0) {
      return reply.status(503).send({
        error: 'Bot control server is offline. Start the bot to send replies to Discord.',
      });
    }
    if (!botRes.ok) {
      return reply.status(botRes.status || 400).send({
        error: botRes.data?.error || 'Could not deliver reply to Discord ticket channel.',
      });
    }

    return reply.send({ ok: true, messageId: botRes.data?.messageId });
  });

  // PATCH /api/v1/tickets/:id - Update ticket priority, subject, or category
  fastify.patch('/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_MANAGE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as {
      priority?: TicketPriority;
      subject?: string;
      category?: TicketCategory;
    };

    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (!t) return;
      if (body.priority) t.priority = body.priority;
      if (body.subject !== undefined) t.subject = body.subject;
      if (body.category) t.category = body.category;
      t.updatedAt = new Date().toISOString();
      if (!t.events) t.events = [];
      t.events.push({
        id: `ev_${Date.now()}`,
        actorId: actor.userId,
        actorType: 'staff',
        eventType: body.priority ? 'PRIORITY_CHANGED' : 'TICKET_UPDATED',
        metadata: body,
        createdAt: t.updatedAt,
      });
      localUpdated = t;
    });

    const dbUpdated = await withDbFallback(
      () =>
        prisma.ticket.update({
          where: { id },
          data: {
            ...(body.priority ? { priority: body.priority } : {}),
            ...(body.subject !== undefined ? { subject: body.subject } : {}),
            ...(body.category ? { category: body.category } : {}),
          },
        }),
      () => localUpdated
    );

    if (!dbUpdated && !localUpdated) {
      return reply.status(404).send({ error: 'Ticket not found' });
    }

    if (body.priority) {
      void fetchBotControl(`/tickets/${id}/sync`, 2500, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'priority',
          priority: body.priority,
          actorId: actor.userId,
        }),
      });
    }

    return reply.send(dbUpdated || localUpdated);
  });

  // POST /api/v1/tickets/:id/claim - Staff claiming ticket (pauses AI)
  fastify.post('/:id/claim', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_CLAIM);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { staffId?: string; staffUsername?: string };
    const staffId = body.staffId || actor.userId;
    const staffUsername = body.staffUsername || actor.username;

    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t && t.status !== 'CLOSED') {
        t.status = 'STAFF_CLAIMED';
        t.lastActivityAt = new Date().toISOString();
        t.assignments = [{ staffId, staffUsername, isActive: true }];
        if (!t.events) t.events = [];
        t.events.push({
          id: `ev_${Date.now()}`,
          eventType: 'STAFF_CLAIMED',
          toStatus: 'STAFF_CLAIMED',
          createdAt: new Date().toISOString(),
        });
        localUpdated = t;
      }
    });

    const dbUpdated = await withDbFallback(
      async () => {
        const ticket = await prisma.ticket.findUnique({ where: { id } });
        if (!ticket || ticket.status === TicketStatus.CLOSED) return null;
        return prisma.$transaction(async (tx) => {
          await tx.ticketAssignment.updateMany({
            where: { ticketId: id, isActive: true },
            data: { isActive: false, releasedAt: new Date() },
          });
          await tx.ticketAssignment.create({
            data: { ticketId: id, staffId, staffUsername, isActive: true },
          });
          const res = await tx.ticket.update({
            where: { id },
            data: { status: TicketStatus.STAFF_CLAIMED, lastActivityAt: new Date() },
          });
          await tx.ticketEvent.create({
            data: {
              ticketId: id,
              actorId: staffId,
              actorType: 'staff',
              eventType: 'STAFF_CLAIMED',
              fromStatus: ticket.status,
              toStatus: TicketStatus.STAFF_CLAIMED,
              metadata: { staffUsername },
            },
          });
          return res;
        });
      },
      () => localUpdated
    );

    if (!dbUpdated && !localUpdated) {
      return reply.status(404).send({ error: 'Ticket not found or closed' });
    }

    void fetchBotControl(`/tickets/${id}/sync`, 2500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'claim', actorId: staffId, actorUsername: staffUsername }),
    });

    return reply.send(dbUpdated || localUpdated);
  });

  // POST /api/v1/tickets/:id/unclaim - Release staff claim back to AI / queue
  fastify.post('/:id/unclaim', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_CLAIM);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const nowIso = new Date().toISOString();
    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t && t.status !== 'CLOSED') {
        t.status = 'AI_ACTIVE';
        t.lastActivityAt = nowIso;
        t.assignments = (t.assignments || []).map((a: any) => ({
          ...a,
          isActive: false,
          releasedAt: nowIso,
        }));
        if (!t.events) t.events = [];
        t.events.push({
          id: `ev_${Date.now()}`,
          actorId: actor.userId,
          actorType: 'staff',
          eventType: 'STAFF_UNCLAIMED',
          toStatus: 'AI_ACTIVE',
          createdAt: nowIso,
        });
        localUpdated = t;
      }
    });

    const dbUpdated = await withDbFallback(
      async () => {
        const ticket = await prisma.ticket.findUnique({ where: { id } });
        if (!ticket || ticket.status === TicketStatus.CLOSED) return null;
        return prisma.$transaction(async (tx) => {
          await tx.ticketAssignment.updateMany({
            where: { ticketId: id, isActive: true },
            data: { isActive: false, releasedAt: new Date() },
          });
          return tx.ticket.update({
            where: { id },
            data: { status: TicketStatus.AI_ACTIVE, lastActivityAt: new Date(nowIso) },
          });
        });
      },
      () => localUpdated
    );

    if (!dbUpdated && !localUpdated) {
      return reply.status(404).send({ error: 'Ticket not found or closed' });
    }

    void fetchBotControl(`/tickets/${id}/sync`, 2500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'unclaim',
        actorId: actor.userId,
        actorUsername: actor.username,
      }),
    });

    return reply.send(dbUpdated || localUpdated);
  });

  // POST /api/v1/tickets/:id/reopen - Reopen closed/resolved ticket
  fastify.post('/:id/reopen', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_MANAGE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const nowIso = new Date().toISOString();
    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        t.status = 'AI_ACTIVE';
        t.closedAt = null;
        t.lastActivityAt = nowIso;
        if (!t.events) t.events = [];
        t.events.push({
          id: `ev_${Date.now()}`,
          actorId: actor.userId,
          actorType: 'staff',
          eventType: 'TICKET_REOPENED',
          toStatus: 'AI_ACTIVE',
          createdAt: nowIso,
        });
        localUpdated = t;
      }
    });

    const dbUpdated = await withDbFallback(
      () =>
        prisma.ticket.update({
          where: { id },
          data: { status: TicketStatus.AI_ACTIVE, closedAt: null, lastActivityAt: new Date(nowIso) },
        }),
      () => localUpdated
    );
    if (!dbUpdated && !localUpdated) return reply.status(404).send({ error: 'Ticket not found' });

    void fetchBotControl(`/tickets/${id}/sync`, 2500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reopen',
        actorId: actor.userId,
        actorUsername: actor.username,
      }),
    });

    return reply.send(dbUpdated || localUpdated);
  });

  // POST /api/v1/tickets/:id/resolve - Mark ticket as resolved
  fastify.post('/:id/resolve', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_RESOLVE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { actorId?: string };

    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        t.status = 'RESOLVED';
        t.resolvedAt = new Date().toISOString();
        t.lastActivityAt = new Date().toISOString();
        if (!t.events) t.events = [];
        t.events.push({
          id: `ev_${Date.now()}`,
          actorId: body?.actorId || actor.userId,
          actorType: 'staff',
          eventType: 'TICKET_RESOLVED',
          toStatus: 'RESOLVED',
          createdAt: t.resolvedAt,
        });
        localUpdated = t;
      }
    });

    const dbUpdated = await withDbFallback(
      async () => {
        const ticket = await prisma.ticket.findUnique({ where: { id } });
        if (!ticket) return null;
        return prisma.$transaction(async (tx) => {
          const res = await tx.ticket.update({
            where: { id },
            data: {
              status: TicketStatus.RESOLVED,
              resolvedAt: new Date(),
              lastActivityAt: new Date(),
            },
          });
          await tx.ticketEvent.create({
            data: {
              ticketId: id,
              actorId: body?.actorId || actor.userId,
              actorType: 'staff',
              eventType: 'TICKET_RESOLVED',
              fromStatus: ticket.status,
              toStatus: TicketStatus.RESOLVED,
            },
          });
          return res;
        });
      },
      () => localUpdated
    );

    if (!dbUpdated && !localUpdated) return reply.status(404).send({ error: 'Ticket not found' });
    const targetResolved = dbUpdated || localUpdated;
    if (targetResolved) {
      void memoryService.saveTicketResolutionFromRecord(targetResolved, 'RESOLVED');
    }

    void fetchBotControl(`/tickets/${id}/sync`, 2500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resolve', actorId: body?.actorId || actor.userId }),
    });

    return reply.send(targetResolved);
  });

  // POST /api/v1/tickets/:id/close-request - Send a Ticket Tool style close request prompt
  fastify.post('/:id/close-request', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_MANAGE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { reason?: string };
    const botRes = await fetchBotControl(`/tickets/${id}/sync`, 3500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'close_request',
        actorId: actor.userId,
        reason: body.reason,
      }),
    });
    if (botRes.status === 0) {
      return reply.status(503).send({ error: 'Bot control server is offline.' });
    }
    return reply.send(botRes.data || { ok: true });
  });

  // POST /api/v1/tickets/:id/close - Close ticket + save transcript
  fastify.post('/:id/close', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_RESOLVE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { actorId?: string; reason?: string };
    const nowIso = new Date().toISOString();

    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        t.status = 'CLOSED';
        t.closedAt = nowIso;
        t.closedBy = body?.actorId || actor.userId;
        t.closedByUsername = actor.username;
        if (body?.reason) t.closeReason = body.reason;
        t.lastActivityAt = nowIso;
        if (!t.events) t.events = [];
        t.events.push({
          id: `ev_${Date.now()}`,
          actorId: body?.actorId || actor.userId,
          actorType: 'staff',
          eventType: 'TICKET_CLOSED',
          toStatus: 'CLOSED',
          metadata: { reason: body?.reason || null },
          createdAt: nowIso,
        });
        localUpdated = t;
      }
    });

    const dbUpdated = await withDbFallback(
      async () => {
        const ticket = await prisma.ticket.findUnique({ where: { id } });
        if (!ticket) return null;
        return prisma.$transaction(async (tx) => {
          const res = await tx.ticket.update({
            where: { id },
            data: { status: TicketStatus.CLOSED, closedAt: new Date(nowIso), lastActivityAt: new Date(nowIso) },
          });
          await tx.ticketEvent.create({
            data: {
              ticketId: id,
              actorId: body?.actorId || actor.userId,
              actorType: 'staff',
              eventType: 'TICKET_CLOSED',
              fromStatus: ticket.status,
              toStatus: TicketStatus.CLOSED,
              metadata: { reason: body?.reason },
            },
          });
          return res;
        });
      },
      () => localUpdated
    );

    if (!dbUpdated && !localUpdated) return reply.status(404).send({ error: 'Ticket not found' });
    const targetClosed = dbUpdated || localUpdated;
    if (targetClosed) {
      void memoryService.saveTicketResolutionFromRecord(targetClosed, 'CLOSED');
    }

    await fetchBotControl(`/tickets/${id}/sync`, 3500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'close',
        actorId: body?.actorId || actor.userId,
        actorUsername: actor.username,
        reason: body?.reason,
      }),
    });

    return reply.send(targetClosed);
  });

  // DELETE /api/v1/tickets/:id - Delete Discord channel for closed ticket (archives transcript first)
  fastify.delete('/:id', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_MANAGE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const ticket = (localStore.getData().tickets || []).find((x: any) => x.id === id);
    if (!ticket) {
      return reply.status(404).send({ error: 'Ticket not found' });
    }

    await fetchBotControl(`/tickets/${id}/sync`, 3500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'delete',
        actorId: actor.userId,
        actorUsername: actor.username,
      }),
    });

    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        t.status = 'CLOSED';
        t.channelDeletedAt = new Date().toISOString();
      }
    });

    return reply.send({ ok: true, id });
  });

  // POST /api/v1/tickets/:id/members - Add or remove a Discord user in the ticket channel
  fastify.post('/:id/members', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_MANAGE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { action?: 'add' | 'remove'; targetUserId?: string };
    if (!body.targetUserId || !['add', 'remove'].includes(body.action || '')) {
      return reply.status(400).send({ error: 'action (add|remove) and targetUserId are required' });
    }

    const botRes = await fetchBotControl(`/tickets/${id}/sync`, 3500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: body.action === 'add' ? 'add_user' : 'remove_user',
        targetUserId: body.targetUserId,
        actorId: actor.userId,
      }),
    });
    if (botRes.status === 0) {
      return reply.status(503).send({ error: 'Bot control server is offline.' });
    }
    if (!botRes.ok || botRes.data?.ok === false) {
      return reply.status(400).send({ error: botRes.data?.error || 'Could not update ticket members.' });
    }
    return reply.send(botRes.data);
  });

  // POST /api/v1/tickets/:id/rename - Rename the Discord ticket channel
  fastify.post('/:id/rename', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_MANAGE);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { channelName?: string };
    if (!body.channelName?.trim()) {
      return reply.status(400).send({ error: 'channelName is required' });
    }

    const botRes = await fetchBotControl(`/tickets/${id}/sync`, 3500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'rename',
        channelName: body.channelName.trim(),
        actorId: actor.userId,
      }),
    });
    if (botRes.status === 0) {
      return reply.status(503).send({ error: 'Bot control server is offline.' });
    }
    if (!botRes.ok || botRes.data?.ok === false) {
      return reply.status(400).send({ error: botRes.data?.error || 'Could not rename channel.' });
    }
    return reply.send(botRes.data);
  });

  // POST /api/v1/tickets/:id/notes - Add internal staff note
  fastify.post('/:id/notes', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.TICKETS_NOTES);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const body = request.body as {
      authorId?: string;
      authorName?: string;
      content: string;
      isAiGenerated?: boolean;
    };

    if (!body?.content) {
      return reply.status(400).send({ error: 'content is required' });
    }

    const noteRecord = {
      id: `note_${Date.now()}`,
      ticketId: id,
      authorId: body.authorId || actor.userId,
      authorName: body.authorName || actor.username,
      content: body.content,
      isAiGenerated: body.isAiGenerated ?? false,
      createdAt: new Date().toISOString(),
    };

    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        if (!t.notes) t.notes = [];
        t.notes.unshift(noteRecord);
      }
    });

    const note = await withDbFallback<any>(
      () =>
        prisma.ticketInternalNote.create({
          data: {
            ticketId: id,
            authorId: noteRecord.authorId,
            authorName: noteRecord.authorName,
            content: body.content,
            isAiGenerated: body.isAiGenerated ?? false,
          },
        }),
      () => noteRecord
    );

    return reply.status(201).send(note);
  });
};

export default ticketsRoute;
