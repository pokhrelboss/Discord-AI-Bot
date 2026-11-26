import crypto from 'node:crypto';
import { prisma } from '@discord-ai/db';

export interface WebhookValidationResult {
  valid: boolean;
  duplicate: boolean;
  error?: string | undefined;
}

/**
 * Validates incoming webhook signature and checks idempotency key
 */
export async function validateAndRecordWebhook(
  rawBody: string,
  signatureHeader: string | undefined,
  idempotencyKey: string | undefined,
  secret: string
): Promise<WebhookValidationResult> {
  if (!idempotencyKey) {
    return { valid: false, duplicate: false, error: 'Missing idempotency key' };
  }

  // Check if idempotency key was already processed
  try {
    const existing = await prisma.webhookReceipt.findUnique({
      where: { idempotencyKey },
    });

    if (existing) {
      return { valid: existing.signatureValid, duplicate: true };
    }
  } catch (dbErr) {
    console.warn('[Webhook] Database unreachable for idempotency check:', dbErr);
  }

  // Validate HMAC signature
  if (!signatureHeader || !secret) {
    try {
      await prisma.webhookReceipt.create({
        data: {
          idempotencyKey,
          source: 'example.com',
          eventType: 'order',
          signatureValid: false,
          processed: false,
          error: 'Missing signature or secret',
        },
      });
    } catch {
      // Ignored if DB unreachable
    }
    return { valid: false, duplicate: false, error: 'Missing signature or secret' };
  }

  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(rawBody);
  const expectedSig = hmac.digest('hex');

  // Constant-time comparison to prevent timing attacks, verifying buffer length equality first
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expectedSig);
  const signatureValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

  try {
    await prisma.webhookReceipt.create({
      data: {
        idempotencyKey,
        source: 'example.com',
        eventType: 'order',
        signatureValid,
        processed: signatureValid,
        processedAt: signatureValid ? new Date() : null,
        error: signatureValid ? null : 'Invalid signature',
      },
    });
  } catch {
    // Ignored if DB unreachable
  }

  return {
    valid: signatureValid,
    duplicate: false,
    error: signatureValid ? undefined : 'Invalid signature',
  };
}
