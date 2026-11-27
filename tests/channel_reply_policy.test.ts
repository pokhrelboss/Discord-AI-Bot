import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { aiOrchestrator, buildScopeKey, conversationMemory } from '@discord-ai/ai';
import { localStore } from '@discord-ai/db';
import {
  isRelevantBotOrPricingMessage,
  resolveChannelMode,
  shouldRespondToMessage,
} from '../apps/bot/src/routing/channelPolicy.js';
import { execute as messageCreateExecute } from '../apps/bot/src/events/messageCreate.js';

describe('Passive Listening & Selective Reply Policy', () => {
  let storeBackupJson = '';

  beforeAll(() => {
    storeBackupJson = JSON.stringify(localStore.getData());
  });

  afterAll(() => {
    vi.restoreAllMocks();
    if (storeBackupJson) {
      const restored = JSON.parse(storeBackupJson);
      localStore.updateData((d) => {
        Object.assign(d, restored);
      });
    }
    conversationMemory.clearRamCacheOnly();
  });

  it('defaults channels to SMART_CONVERSATION and matches KNIFE.BABY / price / product keywords', () => {
    expect(resolveChannelMode(undefined, 'chan_general', 'chan_general')).toBe('SMART_CONVERSATION');
    expect(resolveChannelMode(undefined, 'chan_random', 'chan_general')).toBe('SMART_CONVERSATION');

    for (const relevant of [
      'price',
      'product',
      'how much is knife evo',
      'tell me about zenith or zen pricing',
      'does valorant work without arduino?',
      'what do we do?',
      'how does 1pc vs 2pc work?',
    ]) {
      expect(isRelevantBotOrPricingMessage(relevant)).toBe(true);
    }

    for (const chatter of [
      'lol good game bro',
      'brb grabbing food',
      'anyone queueing ranked tonight?',
      'nice clutch',
      'where are you landing?',
    ]) {
      expect(isRelevantBotOrPricingMessage(chatter)).toBe(false);
    }
  });

  it('ignores casual chatter (but reads it into memory) and replies on price, product, tag, or ask', async () => {
    const gid = 'guild_smart_listen';
    const chanId = 'chan_smart_1';
    const botId = '900000000000000999';
    const userId = '900000000000000888';

    localStore.updateData((d) => {
      d.guildConfig.guildId = gid;
      d.guildConfig.generalChannelId = chanId;
      d.guildConfig.aiKillSwitch = false;
      d.guildConfig.channelConfigs = [];
      d.userConsents = [];
    });
    conversationMemory.clearScope(buildScopeKey({ guildId: gid, channelId: chanId }));

    const genSpy = vi.spyOn(aiOrchestrator, 'generateStream').mockResolvedValue({
      text: 'KNIFE EVO starts at $35 for a 3-day trial.',
      model: 'mock-model',
      provider: 'local',
      intent: 'PRODUCT_CATALOG',
      modelTier: 'fast',
      path: 'kb_rag',
      sources: [],
      matchedDocIds: [],
      tokens: { prompt: 10, completion: 10, total: 20 },
      latencyMs: 5,
      ttftMs: 5,
      spans: {
        routeMs: 1,
        retrievalMs: 1,
        modelRequestStartMs: 2,
        ttftMs: 5,
        firstVisibleMs: 5,
        totalMs: 5,
      },
    } as any);

    const buildMsg = (id: string, content: string, opts?: { mentioned?: boolean; replyToBot?: boolean }) => ({
      id,
      guildId: gid,
      guild: { id: gid, ownerId: 'owner_1', client: { user: { id: botId, username: 'KnifeBot' } } },
      channelId: chanId,
      channel: {
        id: chanId,
        send: vi.fn().mockResolvedValue({ id: `sent_${id}` }),
        sendTyping: vi.fn().mockResolvedValue(undefined),
        messages: {
          cache: new Map(
            opts?.replyToBot ? [['parent_bot_msg', { author: { id: botId } }]] : []
          ),
        },
      },
      author: { id: userId, username: 'PlayerOne', tag: 'PlayerOne#0001', bot: false },
      member: { displayName: 'PlayerOne', roles: { cache: new Map() } },
      content,
      mentions: { has: () => Boolean(opts?.mentioned), users: new Map(), roles: new Map() },
      reference: opts?.replyToBot ? { messageId: 'parent_bot_msg' } : undefined,
      client: { user: { id: botId, username: 'KnifeBot' } },
      reply: vi.fn().mockResolvedValue({ id: `reply_${id}`, edit: vi.fn() }),
    });

    // 1. Casual chatter -> bot DOES NOT reply, but reads & remembers in conversationMemory
    await messageCreateExecute(buildMsg('m_casual_1', 'lol my duo missed every shot today') as any);
    await messageCreateExecute(buildMsg('m_casual_2', 'where are you dropping?') as any);
    expect(genSpy).not.toHaveBeenCalled();

    const passiveCtx = await conversationMemory.getPromptContextAsync(
      buildScopeKey({ guildId: gid, channelId: chanId }),
      10
    );
    expect(passiveCtx.messages.some((m) => m.content.includes('missed every shot'))).toBe(true);

    // 2. Typing "price" or "product" -> bot replies automatically!
    await messageCreateExecute(buildMsg('m_price_1', 'price') as any);
    await new Promise((r) => setTimeout(r, 30));
    expect(genSpy).toHaveBeenCalledTimes(1);

    await messageCreateExecute(buildMsg('m_prod_1', 'product') as any);
    await new Promise((r) => setTimeout(r, 30));
    expect(genSpy).toHaveBeenCalledTimes(2);

    // 3. Follow-up unrelated message seconds later is STILL ignored unless relevant/tagged/asked
    await messageCreateExecute(buildMsg('m_casual_3', 'ok cool good luck in your match') as any);
    expect(genSpy).toHaveBeenCalledTimes(2);

    // 4. Tagged @Bot -> bot replies even on short casual message
    await messageCreateExecute(
      buildMsg('m_tag_1', `<@${botId}> hey`, { mentioned: true }) as any
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(genSpy).toHaveBeenCalledTimes(3);

    // 5. Replying to a bot message -> bot replies
    await messageCreateExecute(
      buildMsg('m_reply_1', 'tell me more', { replyToBot: true }) as any
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(genSpy).toHaveBeenCalledTimes(4);

    // Verify shouldRespondToMessage directly
    expect(
      shouldRespondToMessage({
        mode: 'SMART_CONVERSATION',
        channelId: chanId,
        generalChannelId: chanId,
        isTicketChannel: false,
        isMentioned: false,
        isReplyToBot: false,
        isDirectToBotName: false,
        hasActiveThreadWithUser: true,
        content: 'just chilling',
        isPricingOrBotQuestion: false,
        isGeneralQuestion: false,
      }).respond
    ).toBe(false);
  });
});
