import { randomUUID, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { afterAll } from 'vitest';

// Every test file gets a separate store and cannot reload the running Discord bot.
const testStore = path.join(tmpdir(), `bot-isolated-${process.pid}-${randomUUID()}.json`);
process.env.LOCAL_STORE_PATH = testStore;
process.env.NODE_ENV = 'test';
process.env.BOT_CONTROL_PORT = '39999';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/bot_test';
process.env.OPENAI_API_KEY = 'sk-test-offline-placeholder';
process.env.GEMINI_API_KEY = '';
afterAll(() => {
  try {
    fs.unlinkSync(testStore);
  } catch {
    /* Temporary store may never have been created. */
  }
});

// Synthetic runtime-only authorization and encryption settings for offline tests.
process.env.DISCORD_OWNER_ID = '9'.repeat(17) + '1';
process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.GOOGLE_AI_API_KEY = '';

process.env.DISCORD_GUILD_ID = 'fixture-guild';
