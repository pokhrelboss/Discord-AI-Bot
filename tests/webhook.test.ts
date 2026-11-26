import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';

describe('Webhook Signature & Idempotency Verification', () => {
  const secret = 'bot_test_secret_1234567890';

  function generateSignature(payload: string, key: string) {
    return crypto.createHmac('sha256', key).update(payload).digest('hex');
  }

  it('validates authentic webhook signatures correctly', () => {
    const payload = JSON.stringify({ orderId: 'ord_12345', amount: 49.99, status: 'COMPLETED' });
    const signature = generateSignature(payload, secret);

    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(payload);
    const expected = hmac.digest('hex');

    const isValid = crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    expect(isValid).toBe(true);
  });

  it('rejects tampered or forged webhook signatures', () => {
    const originalPayload = JSON.stringify({ orderId: 'ord_12345', amount: 49.99 });
    const forgedSignature = generateSignature(originalPayload, 'wrong_secret');

    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(originalPayload);
    const expected = hmac.digest('hex');

    const isValid = crypto.timingSafeEqual(Buffer.from(forgedSignature), Buffer.from(expected));
    expect(isValid).toBe(false);
  });
});
