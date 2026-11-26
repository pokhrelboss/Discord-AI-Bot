import { describe, expect, it, vi } from 'vitest';
import { localStore } from '@discord-ai/db';
import { PROMPTS, buildPersonaInstruction } from '../packages/ai/src/prompts/systemPrompts.js';

describe('Clean source distribution', () => {
  it('starts without product, knowledge, account, conversation or credential data', () => {
    const data = localStore.getData();
    expect(data.products).toEqual([]);
    expect(data.knowledgeDocuments).toEqual([]);
    expect(data.guildConfig.rbacSettings?.users).toEqual([]);
    expect(data.conversationSessions).toEqual([]);
    expect(data.aiMemories).toEqual([]);
    expect(data.guildConfig.aiProviderConfig.credentials).toEqual([]);
    expect(data.guildConfig.aiProviderConfig.apiKeyEncrypted).toBeNull();
  });
  it('ships no system prompt or persona content', () => {
    expect(Object.values(PROMPTS).every((value) => value === '')).toBe(true);
    expect(buildPersonaInstruction()).toBe('');
    expect(localStore.getData().guildConfig.aiProviderConfig.promptOverrides).toEqual({});
  });
  it('denies all owner authorization when no owner is configured', async () => {
    const ownerId = process.env.DISCORD_OWNER_ID;
    try {
      delete process.env.DISCORD_OWNER_ID;
      vi.resetModules();
      const shared = await import('../packages/shared/src/constants/index.js');
      expect(shared.BOT_OWNER_ID).toBe('');
      for (const id of ['', null, undefined, 'owner', '9'.repeat(18)]) {
        expect(shared.isBotOwner(id)).toBe(false);
      }
    } finally {
      process.env.DISCORD_OWNER_ID = ownerId;
      vi.resetModules();
    }
  });
});
