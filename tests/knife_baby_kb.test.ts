import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyKnifeBabyPresetToStore,
  KNIFE_BABY_SYSTEM_PROMPT,
  localStore,
} from '@discord-ai/db';
import {
  classifyMessageIntent,
  formatKnowledgeContext,
  invalidateKnowledgeCache,
  retrieveRelevantKnowledge,
} from '@discord-ai/ai';
import { WebsiteAdapter } from '@discord-ai/integrations';
import { buildApp } from '../apps/api/src/index.js';

describe('KNIFE.BABY Knowledge Base, Catalog, Prompts & Intent Routing', () => {
  let storeBackupJson = '';

  beforeAll(() => {
    storeBackupJson = JSON.stringify(localStore.getData());
  });

  afterAll(() => {
    if (storeBackupJson) {
      const restored = JSON.parse(storeBackupJson);
      localStore.updateData((d) => {
        Object.assign(d, restored);
      });
      invalidateKnowledgeCache();
    }
  });

  it('routes identity, brand, edition, game, hardware & HWID questions to KB retrieval', () => {
    for (const q of [
      'what do we do?',
      'what are we?',
      'who are we and what is knife.baby?',
      'which plan is the cheapest?',
      'which plan works for Valorant without hardware?',
      'does KNIFE PRIME include Arduino hardware?',
      'how does 1PC vs 2PC setup work with USB Host Shield?',
      'can I use my key on two PCs or reset HWID?',
      'what aim assist and magnet aim settings does the app have?',
    ]) {
      const decision = classifyMessageIntent(q, false);
      expect(decision.needsRetrieval).toBe(true);
    }
  });

  it('seeds complete KNIFE.BABY KB, catalog products, and prompts and answers Q&A queries via RAG', async () => {
    const gid = 'guild_knife_baby_test';
    localStore.updateData((s) => {
      s.guildConfig.guildId = gid;
      s.knowledgeDocuments = [];
      s.products = [];
      applyKnifeBabyPresetToStore(s, gid);
    });
    invalidateKnowledgeCache(gid);

    const store = localStore.getData();
    expect(store.knowledgeDocuments.length).toBe(12);
    expect(store.products.length).toBe(4);
    expect(store.guildConfig.aiProviderConfig.systemPrompt).toContain('KNIFE.BABY');
    expect(store.guildConfig.aiProviderConfig.systemPrompt).toBe(KNIFE_BABY_SYSTEM_PROMPT);
    expect(store.guildConfig.aiProviderConfig.promptOverrides?.CATALOG_ASSISTANT).toContain(
      'KNIFE EVO'
    );

    // 1. "What do we do / what are we"
    const overviewDocs = await retrieveRelevantKnowledge(gid, 'what do we do what is knife.baby');
    expect(formatKnowledgeContext(overviewDocs)).toContain('mouse-passthrough hardware ecosystem');
    expect(formatKnowledgeContext(overviewDocs)).toContain('https://knife.baby/');

    // 2. "Cheapest plan" -> FURY $10/week
    const cheapDocs = await retrieveRelevantKnowledge(gid, 'which plan is the cheapest');
    const cheapCtx = formatKnowledgeContext(cheapDocs);
    expect(cheapCtx).toContain('KNIFE FURY');
    expect(cheapCtx).toContain('$10');

    // 3. "Valorant without hardware" -> EVO ($35 trial) & ZEN ($20/$50/$200)
    const valDocs = await retrieveRelevantKnowledge(gid, 'which plan works for Valorant without hardware');
    const valCtx = formatKnowledgeContext(valDocs);
    expect(valCtx).toContain('KNIFE EVO');
    expect(valCtx).toContain('KNIFE ZEN');

    // 4. "Hardware included in KNIFE PRIME"
    const primeDocs = await retrieveRelevantKnowledge(gid, 'do I get arduino when I buy KNIFE PRIME hardware');
    expect(formatKnowledgeContext(primeDocs)).toContain('NEVER included');

    // 5. "1PC vs 2PC Arduino RP2040 setup"
    const hwDocs = await retrieveRelevantKnowledge(gid, '1pc 2pc setup arduino leonardo rp2040 usb cable');
    const hwCtx = formatKnowledgeContext(hwDocs);
    expect(hwCtx).toContain('Arduino Leonardo');
    expect(hwCtx).toContain('RP2040');
    expect(hwCtx).toContain('Arduino Due');

    // 6. "HWID two PCs & XP rewards"
    const hwidDocs = await retrieveRelevantKnowledge(gid, 'use key on two pcs reset hwid xp rewards');
    const hwidCtx = formatKnowledgeContext(hwidDocs);
    expect(hwidCtx).toContain('ONE PC (one active HWID)');
    expect(hwidCtx).toContain('XP Rewards');

    // 7. Catalog integration check (/products)
    const adapter = new WebsiteAdapter();
    adapter.invalidateCache(gid);
    const catalog = await adapter.getCatalog(gid, true);
    expect(catalog.map((p) => p.name)).toEqual([
      'KNIFE ZEN',
      'KNIFE PRIME',
      'KNIFE FURY',
      'KNIFE EVO',
    ]);
  });

  it('seeds KNIFE.BABY knowledge base, catalog & prompts via Fastify API', async () => {
    const app = await buildApp();
    await app.ready();
    const gid = 'guild_knife_api';

    const seedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/knowledge/seed-knife-baby',
      payload: { guildId: gid },
    });
    expect(seedRes.statusCode).toBe(200);
    expect(seedRes.json().success).toBe(true);
    expect(seedRes.json().docsCount).toBe(12);
    expect(seedRes.json().productsCount).toBe(4);

    const kbRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge?guildId=${gid}`,
    });
    expect(kbRes.statusCode).toBe(200);
    expect(kbRes.json().total).toBe(12);

    const catRes = await app.inject({
      method: 'GET',
      url: `/api/v1/catalog?guildId=${gid}&discordEligibleOnly=true`,
    });
    expect(catRes.statusCode).toBe(200);
    expect(catRes.json().total).toBe(4);

    const promptsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/ai/prompts/${gid}`,
    });
    expect(promptsRes.statusCode).toBe(200);
    expect(promptsRes.json().systemPrompt).toContain('KNIFE.BABY');
    expect(promptsRes.json().overrides.SUPPORT_ASSISTANT).toContain('KNIFE.BABY');

    await app.close();
  });
});
