import { AuditAction } from '@discord-ai/db';

export interface AuditLogEntry {
  guildId?: string;
  actorId?: string;
  actorType?: 'user' | 'bot' | 'system' | 'api';
  actorRole?: string;
  action: AuditAction | string;
  resourceId?: string;
  resourceType?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}

const REDACTED_KEYS = [
  'token',
  'secret',
  'apikey',
  'api_key',
  'password',
  'passcode',
  'authorization',
  'apikeyencrypted',
  'fallbackapikeyencrypted',
  'webhooksecretencrypted',
  'accesstoken',
  'refreshtoken',
  'hash',
];

const SECRET_STRING_PATTERNS = [
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bsk-(?:or-|proj-|live-|test-)?[0-9A-Za-z_-]{12,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
];

export function scrubSecretsFromText(text: string): string {
  let out = text;
  for (const pat of SECRET_STRING_PATTERNS) {
    out = out.replace(pat, '[REDACTED]');
  }
  return out;
}

/**
 * Strips sensitive keys and secret patterns (API keys, bearer tokens, webhooks) before logging
 */
export function redactSensitiveData<T>(obj: T): T {
  if (typeof obj === 'string') {
    return scrubSecretsFromText(obj) as unknown as T;
  }
  if (!obj || typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => redactSensitiveData(item)) as unknown as T;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    const keyLower = key.toLowerCase();
    const isSensitive =
      REDACTED_KEYS.some((k) => keyLower.includes(k)) && !keyLower.includes('hint');
    if (isSensitive) {
      sanitized[key] = val ? '[REDACTED]' : null;
    } else if (typeof val === 'string') {
      sanitized[key] = scrubSecretsFromText(val);
    } else if (typeof val === 'object' && val !== null) {
      sanitized[key] = redactSensitiveData(val);
    } else {
      sanitized[key] = val;
    }
  }

  return sanitized as T;
}

/**
 * Computes field-level safe diffs between before/after objects without logging secret values
 */
export function computeSafeDiff(
  before: Record<string, any> | null | undefined,
  after: Record<string, any> | null | undefined
): Record<string, { before: unknown; after: unknown }> {
  const safeBefore = redactSensitiveData(before || {});
  const safeAfter = redactSensitiveData(after || {});
  const changes: Record<string, { before: unknown; after: unknown }> = {};

  const keys = new Set([...Object.keys(safeBefore), ...Object.keys(safeAfter)]);
  for (const k of keys) {
    if (['updatedAt', 'createdAt'].includes(k)) continue;
    const bVal = safeBefore[k];
    const aVal = safeAfter[k];
    if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
      changes[k] = { before: bVal ?? null, after: aVal ?? null };
    }
  }
  return changes;
}

/**
 * Format audit log event for structured output
 */
export function formatAuditLog(entry: AuditLogEntry): string {
  const safeDetails = entry.details ? redactSensitiveData(entry.details) : undefined;
  return JSON.stringify({
    timestamp: new Date().toISOString(),
    ...entry,
    details: safeDetails,
  });
}
