import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

function getEncryptionKey(): Buffer {
  const hexKey = process.env.ENCRYPTION_KEY;
  if (!hexKey) {
    throw new Error('ENCRYPTION_KEY must be configured before storing credentials.');
  }
  if (hexKey.length === 64) {
    return Buffer.from(hexKey, 'hex');
  }
  // If not 64 hex chars, hash it to 32 bytes
  return crypto.createHash('sha256').update(hexKey).digest();
}

/**
 * Encrypts a string using AES-256-GCM
 */
export function encrypt(text: string): string {
  if (!text) return '';
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag();

  // Format: iv:authTag:encrypted
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
}

/**
 * Decrypts an AES-256-GCM encrypted string
 */
export function decrypt(encryptedText: string): string {
  if (!encryptedText) return '';
  const parts = encryptedText.split(':');
  if (parts.length !== 3) {
    // If not encrypted format, might be unencrypted legacy or plaintext
    return encryptedText;
  }

  const [ivHex, authTagHex, encrypted] = parts;
  if (!ivHex || !authTagHex || !encrypted) {
    return encryptedText;
  }

  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    console.error('[Security] Failed to decrypt stored secret with configured ENCRYPTION_KEY');
    return '';
  }
}

/**
 * Hashes an API/session token irreversibly with SHA-256
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Masks a secret string (e.g. AIza... -> AIza...xyz9)
 */
export function maskSecret(secret?: string | null): string {
  if (!secret) return 'Not configured';
  if (secret.includes(':')) {
    const dec = decrypt(secret);
    if (!dec) return 'Configured (Encrypted)';
    if (dec.length <= 8) return '••••••••';
    return `${dec.slice(0, 4)}...${dec.slice(-4)}`;
  }
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}
