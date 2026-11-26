import type { FastifyPluginAsync } from 'fastify';
import {
  prisma,
  localStore,
  withDbFallback,
  TicketStatus,
  TicketCategory,
  TicketPriority,
  AuditAction,
} from '@discord-ai/db';
import { memoryService } from '@discord-ai/ai';
import { z } from 'zod';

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

const ticketsRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/tickets - List tickets with filtering
  fastify.get('/', async (request, reply) => {
    const query = request.query as {
      guildId?: string;
      status?: TicketStatus;
      category?: TicketCategory;
      ownerId?: string;
      search?: string;
      limit?: string;
      offset?: string;
    };

    const where: any = {};
    if (query.guildId) where.guildId = query.guildId;
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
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
        if (query.status) tickets = tickets.filter((t: any) => t.status === query.status);
        if (query.category) tickets = tickets.filter((t: any) => t.category === query.category);
        if (query.ownerId) tickets = tickets.filter((t: any) => t.ownerId === query.ownerId);
        if (query.search) {
          const s = query.search.toLowerCase();
          tickets = tickets.filter(
            (t: any) =>
              (t.subject || '').toLowerCase().includes(s) ||
              (t.ownerUsername || '').toLowerCase().includes(s)
          );
        }
        return {
          tickets: tickets.slice(skip, skip + take).map((t: any) => ({
            ...t,
            _count: { notes: (t.notes || []).length, events: (t.events || []).length },
          })),
          total: tickets.length,
        };
      }
    );

    return reply.send({ ...res, limit: take, offset: skip });
  });

  // POST /api/v1/tickets - Create a new ticket (with duplicate prevention)
  fastify.post('/', async (request, reply) => {
    const parseResult = createTicketSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({ error: parseResult.error.format() });
    }

    const data = parseResult.data;

    const activeTicket = await withDbFallback<any>(
      () =>
        prisma.ticket.findFirst({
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
              ],
            },
          },
        }),
      () =>
        (localStore.getData().tickets || []).find(
          (t: any) =>
            t.guildId === data.guildId &&
            t.ownerId === data.ownerId &&
            [
              'NEW',
              'AI_ACTIVE',
              'WAITING_CUSTOMER',
              'ESCALATION_REQUESTED',
              'STAFF_CLAIMED',
            ].includes(t.status)
        ) || null
    );

    if (activeTicket) {
      return reply.status(409).send({
        error: 'You already have an active ticket in this server.',
        existingTicketId: activeTicket.id,
        ticketNumber: activeTicket.ticketNumber,
      });
    }

    const count = await withDbFallback<number>(
      () => prisma.ticket.count({ where: { guildId: data.guildId } }),
      () => (localStore.getData().tickets || []).length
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
      status: TicketStatus.AI_ACTIVE,
      notes: [],
      events: [
        {
          id: `ev_${Date.now()}`,
          eventType: 'TICKET_CREATED',
          toStatus: TicketStatus.AI_ACTIVE,
          createdAt: now,
        },
      ],
      assignments: [],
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

  // GET /api/v1/tickets/:id - Get ticket detail with full event timeline
  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };

    const ticket = await withDbFallback<any>(
      () =>
        prisma.ticket.findUnique({
          where: { id },
          include: {
            events: { orderBy: { createdAt: 'asc' } },
            assignments: { orderBy: { claimedAt: 'desc' } },
            notes: { orderBy: { createdAt: 'desc' } },
          },
        }),
      () => (localStore.getData().tickets || []).find((t: any) => t.id === id) || null
    );

    if (!ticket) {
      return reply.status(404).send({ error: 'Ticket not found' });
    }

    return reply.send(ticket);
  });

  // POST /api/v1/tickets/:id/claim - Staff claiming ticket (pauses AI)
  fastify.post('/:id/claim', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { staffId: string; staffUsername?: string };

    if (!body?.staffId) {
      return reply.status(400).send({ error: 'staffId is required' });
    }

    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t && t.status !== 'CLOSED') {
        t.status = 'STAFF_CLAIMED';
        t.lastActivityAt = new Date().toISOString();
        t.assignments = [
          { staffId: body.staffId, staffUsername: body.staffUsername || null, isActive: true },
        ];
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
            data: {
              ticketId: id,
              staffId: body.staffId,
              staffUsername: body.staffUsername || null,
              isActive: true,
            },
          });
          const res = await tx.ticket.update({
            where: { id },
            data: { status: TicketStatus.STAFF_CLAIMED, lastActivityAt: new Date() },
          });
          await tx.ticketEvent.create({
            data: {
              ticketId: id,
              actorId: body.staffId,
              actorType: 'staff',
              eventType: 'STAFF_CLAIMED',
              fromStatus: ticket.status,
              toStatus: TicketStatus.STAFF_CLAIMED,
              metadata: { staffUsername: body.staffUsername },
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
    return reply.send(dbUpdated || localUpdated);
  });

  // POST /api/v1/tickets/:id/reopen - Reopen closed/resolved ticket
  fastify.post('/:id/reopen', async (request, reply) => {
    const { id } = request.params as { id: string };
    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        t.status = 'AI_ACTIVE';
        t.closedAt = null;
        t.lastActivityAt = new Date().toISOString();
        localUpdated = t;
      }
    });

    const dbUpdated = await withDbFallback(
      () =>
        prisma.ticket.update({
          where: { id },
          data: { status: TicketStatus.AI_ACTIVE, closedAt: null, lastActivityAt: new Date() },
        }),
      () => localUpdated
    );
    if (!dbUpdated && !localUpdated) return reply.status(404).send({ error: 'Ticket not found' });
    return reply.send(dbUpdated || localUpdated);
  });

  // POST /api/v1/tickets/:id/resolve - Mark ticket as resolved
  fastify.post('/:id/resolve', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { actorId?: string };

    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        t.status = 'RESOLVED';
        t.resolvedAt = new Date().toISOString();
        t.lastActivityAt = new Date().toISOString();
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
              actorId: body?.actorId || 'system',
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
    return reply.send(targetResolved);
  });

  // POST /api/v1/tickets/:id/close - Close ticket
  fastify.post('/:id/close', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { actorId?: string; reason?: string };

    let localUpdated: any = null;
    localStore.updateData((s) => {
      const t = (s.tickets || []).find((x: any) => x.id === id);
      if (t) {
        t.status = 'CLOSED';
        t.closedAt = new Date().toISOString();
        t.lastActivityAt = new Date().toISOString();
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
            data: { status: TicketStatus.CLOSED, closedAt: new Date(), lastActivityAt: new Date() },
          });
          await tx.ticketEvent.create({
            data: {
              ticketId: id,
              actorId: body?.actorId || 'system',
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
    return reply.send(targetClosed);
  });

  // POST /api/v1/tickets/:id/notes - Add internal staff note
  fastify.post('/:id/notes', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      authorId: string;
      authorName?: string;
      content: string;
      isAiGenerated?: boolean;
    };

    if (!body?.content || !body?.authorId) {
      return reply.status(400).send({ error: 'authorId and content are required' });
    }

    const noteRecord = {
      id: `note_${Date.now()}`,
      ticketId: id,
      authorId: body.authorId,
      authorName: body.authorName || null,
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
            authorId: body.authorId,
            authorName: body.authorName || null,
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
