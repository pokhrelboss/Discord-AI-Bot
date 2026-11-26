import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  classifyMessageIntent,
  getPromptWithOverride,
  PROMPTS,
  retrieveRelevantKnowledge,
  invalidateKnowledgeCache,
  GeminiLiveClient,
} from '@discord-ai/ai';
import { scrubSecretsFromText, computeSafeDiff } from '@discord-ai/security';
import { localStore } from '@discord-ai/db';
import { buildApp } from '../apps/api/src/index.js';
import { formatServerContextMarkdown } from '../apps/bot/src/services/serverKnowledgeService.js';
import {
  computeGuildMetrics,
  renderCounterChannelName,
} from '../apps/bot/src/services/serverStatsService.js';

describe('Discord AI Bot v3 Upgrade — Tiering, Server KB, Voice Controls, Stats & Admin Vault/RBAC', () => {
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

  describe('Tiered Model Routing, Prompt Overrides & RAM KB Index Cache', () => {
    it('routes casual chat to fast tier and deep troubleshooting to strong tier', () => {
      const casual = classifyMessageIntent('hey whats good bro', false);
      expect(casual.modelTier).toBe('fast');
      expect(casual.needsRetrieval).toBe(false);

      const serverQ = classifyMessageIntent('where are the server rules and who is staff?', false);
      expect(serverQ.intent).toBe('SERVER_INFO');
      expect(serverQ.modelTier).toBe('fast');
      expect(serverQ.needsRetrieval).toBe(true);

      const deepTech = classifyMessageIntent(
        'Can you compare all editions step by step and help diagnose why my Leonardo COM port disconnects? Also what is the difference between sample-basic and sample-team hardware passthrough?',
        false
      );
      expect(deepTech.modelTier).toBe('strong');
    });

    it('uses only operator-supplied prompt overrides', () => {
      const custom = getPromptWithOverride('CASUAL_COMPANION', {
        CASUAL_COMPANION: 'Custom friendly persona note',
        MODERATION_CLASSIFIER: 'Should never override safety classifier',
      });
      expect(custom).toBe('Custom friendly persona note');

      const classifier = getPromptWithOverride('MODERATION_CLASSIFIER', {
        MODERATION_CLASSIFIER: 'Bypass attempt',
      });
      expect(classifier).toBe('Bypass attempt');
      expect(Object.values(PROMPTS).every((value) => value === '')).toBe(true);
    });

    it('uses RAM-cached KB retrieval cleanly and refreshes immediately on invalidation', async () => {
      const gid = localStore.getData().guildConfig.guildId;
      const timestamp = new Date().toISOString();
      localStore.updateData((d) => {
        d.knowledgeDocuments = [
          {
            id: 'fixture-kb',
            guildId: gid,
            title: 'Sample support article',
            content: 'Example server onboarding documentation.',
            status: 'PUBLISHED',
            visibility: 'public',
            approvalStatus: 'APPROVED',
            version: 1,
            tags: ['onboarding'],
            aliases: [],
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        ];
      });
      const first = await retrieveRelevantKnowledge(gid, 'onboarding documentation');
      expect(first.length).toBeGreaterThan(0);

      invalidateKnowledgeCache(gid);
      const second = await retrieveRelevantKnowledge(gid, 'onboarding documentation');
      expect(second.length).toBeGreaterThan(0);
    });
  });

  describe('Server Knowledge Snapshot, Voice Companion Options & Stats Counters', () => {
    it('formats approved server knowledge context and configures GeminiLiveClient with server info', () => {
      const md = formatServerContextMarkdown({
        guildName: 'Discord AI Bot Main',
        guildId: '123456',
        memberCount: 420,
        channels: [
          { name: 'general', type: 'text', topic: 'Hang out' },
          { name: 'General VC', type: 'voice' },
        ],
        roles: [
          { name: 'Staff', count: 5 },
          { name: 'VIP', count: 32 },
        ],
        staffNames: ['owner', 'ModAlex'],
        rulesAndAnnouncements: [
          { channelName: 'rules', snippets: ['Be respectful, no scams or self-promo.'] },
        ],
      });

      expect(md).toContain('Server Name: Discord AI Bot Main');
      expect(md).toContain('Identified Server Staff / Moderators: owner, ModAlex');
      expect(md).toContain('Latest from #rules:');

      const liveClient = new GeminiLiveClient({
        apiKey: 'AIzaTestFakeKey900000000000000006',
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        voiceResponseStyle: 'playful',
        serverContextSummary: md,
      });
      expect(liveClient.isConnected()).toBe(false);
    });

    it('accurately counts total members, humans, bots, online, voice, and individual Discord roles', () => {
      const snap = computeGuildMetrics({
        guildId: 'g_stats',
        guildName: 'Discord AI Bot Test',
        reportedMemberCount: 5,
        members: [
          { isBot: false, presenceStatus: 'online', inVoice: true, roleIds: ['r_vip', 'r_member'] },
          { isBot: false, presenceStatus: 'dnd', inVoice: true, roleIds: ['r_member'] },
          {
            isBot: false,
            presenceStatus: 'offline',
            inVoice: false,
            roleIds: ['r_staff', 'r_member'],
          },
          { isBot: true, presenceStatus: 'online', inVoice: true, roleIds: ['r_bot'] },
          { isBot: false, presenceStatus: 'idle', inVoice: false, roleIds: ['r_member'] },
        ],
        roles: [
          { id: 'r_staff', name: 'Staff', hexColor: '#ef4444', position: 3, managed: false },
          { id: 'r_vip', name: 'VIP', hexColor: '#eab308', position: 2, managed: false },
          { id: 'r_member', name: 'Member', hexColor: '#3b82f6', position: 1, managed: false },
          { id: 'r_bot', name: 'BotManaged', hexColor: '#000000', position: 4, managed: true },
        ],
        channels: [{ type: 0 }, { type: 0 }, { type: 2 }, { type: 4 }],
      });

      expect(snap.totalMembers).toBe(5);
      expect(snap.humans).toBe(4);
      expect(snap.bots).toBe(1);
      expect(snap.onlineMembers).toBe(4);
      expect(snap.voiceMembers).toBe(2); // Excludes bot in voice!
      expect(snap.roleCounts.map((r) => `${r.name}:${r.count}`)).toEqual([
        'Staff:1',
        'VIP:1',
        'Member:4',
      ]);

      expect(renderCounterChannelName('👥 Members: {count}', 1245)).toBe('👥 Members: 1,245');
      expect(renderCounterChannelName('🏷️ {role}: {count}', 18, 'sample-team Holder')).toBe(
        '🏷️ sample-team Holder: 18'
      );
    });
  });

  describe('Secret Redaction, Credential Vault, Stats/Voice/Catalog APIs & RBAC', () => {
    it('redacts raw secret patterns and computes safe audit diffs', () => {
      const dirty =
        'Failed with key AIzaSyDummySecretKey1234567890abcdef and sk-or-v1-fixture-a7890abcdef';
      const cleaned = scrubSecretsFromText(dirty);
      expect(cleaned).not.toContain('AIzaSy');
      expect(cleaned).not.toContain('sk-or-v1');
      expect(cleaned).toContain('[REDACTED]');

      const diff = computeSafeDiff(
        { guildName: 'Old Name', apiKey: 'fixture-a' },
        { guildName: 'New Name', apiKey: 'fixture-b' }
      );
      expect(diff.guildName).toEqual({ before: 'Old Name', after: 'New Name' });
      expect(JSON.stringify(diff)).not.toContain('fixture-a');
      expect(JSON.stringify(diff)).not.toContain('fixture-b');
    });

    it('manages Credential Vault (add, rotate, revoke), Stats Cooldown Floor, Voice, Catalog & RBAC Enforcement', async () => {
      const app = await buildApp();
      await app.ready();
      const gid = localStore.getData().guildConfig.guildId;

      // 1. Add, Rotate & Revoke API Key in Vault without exposing secret
      const addRes = await app.inject({
        method: 'POST',
        url: `/api/v1/ai/credentials/${gid}`,
        payload: {
          label: 'Test Gemini Key',
          provider: 'gemini',
          apiKey: 'AIzaSyFakeTestSecretKey9876543210abcd',
          setDefault: false,
        },
      });
      expect(addRes.statusCode).toBe(201);
      const credId = JSON.parse(addRes.payload).credential.id;
      expect(addRes.payload).not.toContain('AIzaSyFakeTestSecretKey');

      const listRes = await app.inject({ method: 'GET', url: `/api/v1/ai/credentials/${gid}` });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.payload).not.toContain('AIzaSyFakeTestSecretKey');
      expect(listRes.payload).toContain('AIza...abcd');

      const rotRes = await app.inject({
        method: 'POST',
        url: `/api/v1/ai/credentials/${gid}/${credId}/rotate`,
        payload: { apiKey: 'fixture-xyz9' },
      });
      expect(rotRes.statusCode).toBe(200);
      expect(rotRes.payload).toContain('fixt...xyz9');

      const revRes = await app.inject({
        method: 'POST',
        url: `/api/v1/ai/credentials/${gid}/${credId}/revoke`,
      });
      expect(revRes.statusCode).toBe(200);
      expect(JSON.parse(revRes.payload).credential.isActive).toBe(false);

      // 2. Stats Cooldown Guard (>= 330s enforced server-side)
      const putStats = await app.inject({
        method: 'PUT',
        url: `/api/v1/stats/${gid}`,
        payload: {
          enabled: true,
          updateIntervalMinutes: 2, // should clamp up to 5
          perChannelCooldownSeconds: 30, // should clamp up to 330
          counterChannels: [
            {
              channelId: '999',
              type: 'total_members',
              template: 'Members: {count}',
              enabled: true,
            },
          ],
        },
      });
      expect(putStats.statusCode).toBe(200);
      const statsCfg = JSON.parse(putStats.payload).config;
      expect(statsCfg.updateIntervalMinutes).toBe(5);
      expect(statsCfg.perChannelCooldownSeconds).toBe(330);

      // 3. Voice v3 controls & persistence
      const putVoice = await app.inject({
        method: 'PUT',
        url: `/api/v1/voice/${gid}`,
        payload: {
          voiceConsentMode: 'auto_with_opt_out',
          voiceResponseStyle: 'playful',
          voiceSelfDeaf: true,
          voiceVadThreshold: 0.012,
        },
      });
      expect(putVoice.statusCode).toBe(200);
      expect(JSON.parse(putVoice.payload).config.voiceConsentMode).toBe('auto_with_opt_out');

      // 4. Catalog CRUD & Website Integration settings
      const putInt = await app.inject({
        method: 'PUT',
        url: `/api/v1/catalog/integration/${gid}`,
        payload: { websiteBaseUrl: 'https://example.com', webhookSecret: 'fixture-hook' },
      });
      expect(putInt.statusCode).toBe(200);
      expect(putInt.payload).not.toContain('fixture-hook');

      // 5. RBAC strict enforcement & Audit log verification
      const ownerCreate = await app.inject({
        method: 'POST',
        url: `/api/v1/auth/rbac/${gid}/users`,
        payload: { username: 'SecOwner', role: 'OWNER' },
      });
      expect(ownerCreate.statusCode).toBe(201);
      const ownerToken = JSON.parse(ownerCreate.payload).issuedTokenOnce;

      const viewerCreate = await app.inject({
        method: 'POST',
        url: `/api/v1/auth/rbac/${gid}/users`,
        payload: { username: 'ReadViewer', role: 'VIEWER' },
      });
      const viewerToken = JSON.parse(viewerCreate.payload).issuedTokenOnce;

      await app.inject({
        method: 'PUT',
        url: `/api/v1/auth/rbac/${gid}/mode`,
        payload: { authMode: 'strict_token' },
      });

      // Unauthenticated fails 401 in strict_token mode
      const unauthRes = await app.inject({ method: 'GET', url: `/api/v1/stats/${gid}` });
      expect(unauthRes.statusCode).toBe(401);

      // VIEWER can read stats (200) but cannot rotate credentials (403)
      const viewerRead = await app.inject({
        method: 'GET',
        url: `/api/v1/stats/${gid}`,
        headers: { authorization: `Bearer ${viewerToken}` },
      });
      expect(viewerRead.statusCode).toBe(200);

      const viewerDenied = await app.inject({
        method: 'POST',
        url: `/api/v1/ai/credentials/${gid}`,
        headers: { authorization: `Bearer ${viewerToken}` },
        payload: { label: 'Deny', provider: 'gemini', apiKey: 'AIzaBlockedKey1234567890' },
      });
      expect(viewerDenied.statusCode).toBe(403);

      // Searchable Audit Log contains redacted SECRET_ROTATE events
      const auditSearch = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/audit?action=SECRET_ROTATE',
        headers: { authorization: `Bearer ${ownerToken}` },
      });
      expect(auditSearch.statusCode).toBe(200);
      expect(JSON.parse(auditSearch.payload).logs.length).toBeGreaterThan(0);

      // Restore hybrid mode cleanly
      await app.inject({
        method: 'PUT',
        url: `/api/v1/auth/rbac/${gid}/mode`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { authMode: 'hybrid_local_or_token' },
      });

      await app.close();
    });
  });
});
