import type { FastifyPluginAsync } from 'fastify';
import { validateAndRecordWebhook } from '@discord-ai/integrations';
import { prisma } from '@discord-ai/db';

const webhooksRoute: FastifyPluginAsync = async (fastify) => {
  // POST /api/v1/webhooks/bot/orders - Inbound order webhooks from example.com
  fastify.post('/bot/orders', async (request, reply) => {
    const rawBody = JSON.stringify(request.body);
    const signature = request.headers['x-bot-signature'] as string | undefined;
    const idempotencyKey = request.headers['x-idempotency-key'] as string | undefined;
    const secret = process.env.BOT_WEBSITE_SECRET || 'bot_webhook_secret_default';

    const result = await validateAndRecordWebhook(rawBody, signature, idempotencyKey, secret);

    if (result.duplicate) {
      return reply.status(200).send({
        status: 'duplicate',
        message: 'Webhook with this idempotency key was already received and processed.',
      });
    }

    if (!result.valid) {
      return reply.status(401).send({
        status: 'unauthorized',
        error: result.error || 'Invalid webhook signature',
      });
    }

    const payload = request.body as any;
    request.log.info({ payload }, 'Received and verified order webhook from example.com');

    return reply.status(200).send({
      status: 'success',
      processed: true,
      receivedAt: new Date().toISOString(),
    });
  });
};

export default webhooksRoute;
