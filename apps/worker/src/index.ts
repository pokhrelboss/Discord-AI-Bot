import 'dotenv/config';
import { Worker, Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { z } from 'zod';
import { prisma, TicketStatus } from '@discord-ai/db';
import { OpenAIAdapter } from '@discord-ai/ai';

const logger = pino({
  level: process.env['LOG_LEVEL'] ?? 'info',
});

const envSchema = z.object({
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  DATABASE_URL: z
    .string()
    .url()
    .default('postgresql://discord_ai_bot:changeme@localhost:5432/discord_ai_bot'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  WORKER_CONCURRENCY: z.coerce.number().default(5),
});

const env = envSchema.parse(process.env);

const connection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

const aiAdapter = new OpenAIAdapter();

// Queues
export const queues = {
  aiJobs: new Queue('ai-jobs', { connection }),
  ticketJobs: new Queue('ticket-jobs', { connection }),
  summaryJobs: new Queue('summary-jobs', { connection }),
};

// 1. AI Response Processor (with Ticket State & Kill Switch Re-checking)
const aiWorker = new Worker(
  'ai-jobs',
  async (job) => {
    logger.info({ jobId: job.id, type: job.name }, 'Processing background AI job');
    const { ticketId, guildId, channelId, userId, messageContent, promptType } = job.data;

    // Critical PRD Requirement: Check ticket state before executing or sending
    if (ticketId) {
      const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
      if (
        !ticket ||
        ticket.status === TicketStatus.STAFF_CLAIMED ||
        ticket.status === TicketStatus.RESOLVED ||
        ticket.status === TicketStatus.CLOSED
      ) {
        logger.info(
          { ticketId, status: ticket?.status },
          'AI response suppressed - ticket state changed or staff claimed'
        );
        return { suppressed: true, reason: 'ticket_state_changed' };
      }
    }

    // Check guild AI kill switch
    if (guildId) {
      const guild = await prisma.guildConfig.findUnique({ where: { guildId } });
      if (guild?.aiKillSwitch) {
        logger.info({ guildId }, 'AI response suppressed by kill switch');
        return { suppressed: true, reason: 'kill_switch' };
      }
    }

    // Generate AI response
    const result = await aiAdapter.generate({
      guildId,
      channelId,
      userId,
      promptType: promptType || 'SUPPORT_ASSISTANT',
      userInput: messageContent,
    });

    return { success: true, result };
  },
  { connection, concurrency: env.WORKER_CONCURRENCY }
);

// 2. Ticket Maintenance Worker (Auto-close after inactivity)
const ticketWorker = new Worker(
  'ticket-jobs',
  async (job) => {
    logger.info({ jobId: job.id, type: job.name }, 'Processing ticket maintenance job');

    if (job.name === 'check-inactive-tickets') {
      const thresholdHours = 48;
      const cutoff = new Date(Date.now() - thresholdHours * 60 * 60 * 1000);

      const staleTickets = await prisma.ticket.findMany({
        where: {
          status: { in: [TicketStatus.WAITING_CUSTOMER, TicketStatus.RESOLVED] },
          lastActivityAt: { lte: cutoff },
        },
      });

      for (const t of staleTickets) {
        await prisma.ticket.update({
          where: { id: t.id },
          data: {
            status: TicketStatus.CLOSED,
            closedAt: new Date(),
          },
        });

        await prisma.ticketEvent.create({
          data: {
            ticketId: t.id,
            actorType: 'system',
            eventType: 'AUTO_CLOSED_INACTIVITY',
            fromStatus: t.status,
            toStatus: TicketStatus.CLOSED,
            metadata: { inactivityHours: thresholdHours },
          },
        });
      }

      return { closedCount: staleTickets.length };
    }
  },
  { connection, concurrency: 2 }
);

// 3. Ticket Summary Worker for Staff Copilot
const summaryWorker = new Worker(
  'summary-jobs',
  async (job) => {
    logger.info({ jobId: job.id }, 'Generating ticket summary for staff handover');
    const { ticketId, guildId } = job.data;

    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      include: { events: true },
    });

    if (!ticket) return { error: 'Ticket not found' };

    const eventHistory = ticket.events
      .map((e) => `[${e.createdAt.toISOString()}] ${e.eventType}`)
      .join('\n');
    const prompt = `Please summarize this ticket history:\nTicket #${ticket.ticketNumber} (${ticket.category})\nOwner: ${ticket.ownerUsername}\n\nHistory:\n${eventHistory}`;

    const summary = await aiAdapter.generate({
      guildId,
      promptType: 'STAFF_COPILOT',
      userInput: prompt,
    });

    // Save summary as internal note
    await prisma.ticketInternalNote.create({
      data: {
        ticketId,
        authorId: 'bot_ai_copilot',
        authorName: 'AI Copilot Summary',
        content: summary.text,
        isAiGenerated: true,
      },
    });

    return { success: true, summary: summary.text };
  },
  { connection, concurrency: 2 }
);

[aiWorker, ticketWorker, summaryWorker].forEach((worker) => {
  worker.on('completed', (job) => {
    logger.debug({ jobId: job.id }, 'Job completed successfully');
  });
  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Job failed');
  });
});

logger.info('Discord AI Bot BullMQ Worker process online and listening for jobs.');

process.on('SIGTERM', async () => {
  logger.info('Shutting down workers...');
  await Promise.all([aiWorker.close(), ticketWorker.close(), summaryWorker.close()]);
  process.exit(0);
});
