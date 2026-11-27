import fs from 'node:fs';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const tempStorePath = vi.hoisted(() => {
  const os = require('node:os');
  const path = require('node:path');
  const p = path.join(os.tmpdir(), `bot-guild-test-${process.pid}-${Date.now()}.json`);
  process.env['LOCAL_STORE_PATH'] = p;
  return p;
});

import { localStore } from '@discord-ai/db';
import { invalidateKnowledgeCache, invalidateMemoryCache } from '@discord-ai/ai';
import { buildApp } from '../apps/api/src/index.js';
import {
  normalizeChannelLabel,
  findBestGeneralChannel,
  findBestVoiceChannel,
  formatGuildChannelsAndRoles,
  bindActiveGuild,
} from '../apps/bot/src/services/guildService.js';
import { formatServerContextMarkdown } from '../apps/bot/src/services/serverKnowledgeService.js';

const ChannelType = {
  GuildText: 0,
  GuildVoice: 2,
  GuildCategory: 4,
  GuildAnnouncement: 5,
  GuildForum: 15,
};
const VIEW_CHANNEL_BIT = 1n << 10n;
const SEND_MESSAGES_BIT = 1n << 11n;

describe('Server Switching, Full Live Channel Discovery & Auto-Sync', () => {
  let storeBackupJson = '';

  beforeAll(() => {
    storeBackupJson = JSON.stringify(localStore.getData());
  });

  afterAll(() => {
    vi.restoreAllMocks();
    invalidateKnowledgeCache();
    invalidateMemoryCache();
    try {
      if (fs.existsSync(tempStorePath)) fs.unlinkSync(tempStorePath);
    } catch {
      // ignore temp cleanup error
    }
  });

  it('normalizes stylized Unicode Discord channel names and detects general chat + voice channels', () => {
    expect(normalizeChannelLabel('💬・𝖢𝗁𝖺𝗍')).toBe('💬・chat');
    expect(normalizeChannelLabel('📚・𝖱𝗎𝗅𝖾𝗌')).toBe('📚・rules');

    const channels = [
      {
        id: 'c_rules',
        name: '📚・𝖱𝗎𝗅𝖾𝗌',
        type: ChannelType.GuildText,
        botCanView: true,
        botCanSend: false,
      },
      {
        id: 'c_chat',
        name: '💬・𝖢𝗁𝖺𝗍',
        type: ChannelType.GuildText,
        botCanView: true,
        botCanSend: true,
      },
      { id: 'c_owner_vc', name: '🔒・𝖮𝗐𝗇𝖾𝗋𝗏𝖼', type: ChannelType.GuildVoice },
      { id: 'c_gen_vc', name: '🔊・General VC', type: ChannelType.GuildVoice },
    ];

    expect(findBestGeneralChannel(channels)?.id).toBe('c_chat');
    expect(findBestVoiceChannel(channels)?.id).toBe('c_gen_vc');
  });

  it('formats and sorts ALL 30+ server channels including text, announcement, forum, voice, stage & categories without truncation', () => {
    const rawChannels: any[] = [
      { id: 'cat1', name: 'public', type: ChannelType.GuildCategory, rawPosition: 0 },
      { id: 'cat2', name: 'Products', type: ChannelType.GuildCategory, rawPosition: 1 },
      {
        id: 'ch_vc',
        name: '🔊・General VC',
        type: ChannelType.GuildVoice,
        parentId: 'cat1',
        rawPosition: 2,
      },
      {
        id: 'ch_forum',
        name: 'configs-forum',
        type: ChannelType.GuildForum,
        parentId: 'cat2',
        rawPosition: 1,
      },
      {
        id: 'ch_ann',
        name: '📢・𝖠𝗇𝗇𝗈𝗎𝗇𝖼𝖾𝗆𝖾𝗇𝗍',
        type: ChannelType.GuildAnnouncement,
        parentId: 'cat1',
        rawPosition: 0,
      },
      {
        id: 'ch_private',
        name: 'moderator-only',
        type: ChannelType.GuildText,
        parentId: null,
        rawPosition: 0,
        permissionsFor: () => ({
          has: (flag: bigint) => flag !== VIEW_CHANNEL_BIT && flag !== SEND_MESSAGES_BIT,
        }),
      },
    ];

    for (let i = 0; i < 28; i++) {
      rawChannels.push({
        id: `ch_extra_${i}`,
        name: `channel-${i}`,
        type: ChannelType.GuildText,
        parentId: 'cat2',
        rawPosition: i + 5,
      });
    }

    const { channels } = formatGuildChannelsAndRoles({
      channels: rawChannels,
      roles: [
        {
          id: 'r1',
          name: 'Owner',
          hexColor: '#0080ff',
          position: 10,
          managed: false,
          members: { size: 1 },
        },
      ],
      botMember: { id: 'bot' },
    });

    // All 34 channels preserved (no slice(0, 15) / slice(0, 25))
    expect(channels.length).toBe(34);
    expect(channels.some((c) => c.id === 'ch_forum' && c.isForum)).toBe(true);
    expect(channels.some((c) => c.id === 'ch_ann' && c.isAnnouncement)).toBe(true);
    expect(channels.some((c) => c.id === 'cat1' && c.isCategory)).toBe(true);

    const priv = channels.find((c) => c.id === 'ch_private');
    expect(priv?.botCanView).toBe(false);
    expect(priv?.botCanSend).toBe(false);

    // Uncategorized channel first, then cat1 header followed by text before voice inside cat1
    const cat1Idx = channels.findIndex((c) => c.id === 'cat1');
    const annIdx = channels.findIndex((c) => c.id === 'ch_ann');
    const vcIdx = channels.findIndex((c) => c.id === 'ch_vc');
    expect(cat1Idx).toBeLessThan(annIdx);
    expect(annIdx).toBeLessThan(vcIdx);
  });

  it('indexes more than 25 channels in Server KB markdown without truncating server channels', () => {
    const chInputs = Array.from({ length: 35 }, (_, i) => ({
      name: `room-${i + 1}`,
      type: i % 5 === 0 ? 'voice' : 'text',
      topic: null,
    }));

    const md = formatServerContextMarkdown({
      guildName: 'Bot',
      guildId: '900000000000000012',
      memberCount: 65,
      channels: chInputs,
      roles: [{ name: 'Owner', count: 1 }],
      staffNames: ['staff-member'],
      rulesAndAnnouncements: [],
    });

    expect(md).toContain('#room-1 ');
    expect(md).toContain('#room-35 ');
  });

  it('prunes stale channel bindings from previous servers when bindActiveGuild switches servers', async () => {
    localStore.updateData((d) => {
      d.guildConfig.guildId = '900000000000000003';
      d.guildConfig.generalChannelId = 'old_general_999';
      d.guildConfig.voiceChannelId = 'old_voice_999';
      d.guildConfig.supportCategoryId = 'old_cat_999';
      d.guildConfig.channelConfigs = [
        {
          id: 'ch_old_general_999',
          channelId: 'old_general_999',
          channelName: '#general',
          mode: 'REPLY_ALL',
        },
      ];
    });

    const newChannelsMap = new Map<string, any>([
      [
        'cat_public',
        { id: 'cat_public', name: 'public', type: ChannelType.GuildCategory, rawPosition: 0 },
      ],
      [
        'new_chat_1',
        {
          id: 'new_chat_1',
          name: '💬・𝖢𝗁𝖺𝗍',
          type: ChannelType.GuildText,
          parentId: 'cat_public',
          rawPosition: 0,
        },
      ],
      [
        'new_rules_1',
        {
          id: 'new_rules_1',
          name: '📚・𝖱𝗎𝗅𝖾𝗌',
          type: ChannelType.GuildText,
          parentId: 'cat_public',
          rawPosition: 1,
        },
      ],
      [
        'new_vc_1',
        {
          id: 'new_vc_1',
          name: '🔊・General VC',
          type: ChannelType.GuildVoice,
          parentId: 'cat_public',
          rawPosition: 2,
        },
      ],
    ]);
    const newRolesMap = new Map<string, any>([
      [
        'role_owner',
        {
          id: 'role_owner',
          name: 'Owner',
          hexColor: '#0080ff',
          position: 5,
          managed: false,
          members: new Map(),
        },
      ],
    ]);

    const fakeGuild: any = {
      id: '900000000000000012',
      name: 'Bot',
      memberCount: 65,
      channels: { cache: newChannelsMap, fetch: vi.fn().mockResolvedValue(newChannelsMap) },
      roles: { cache: newRolesMap, fetch: vi.fn().mockResolvedValue(newRolesMap) },
      members: { me: { id: 'bot' }, fetchMe: vi.fn().mockResolvedValue({ id: 'bot' }) },
    };

    const fakeClient: any = {
      guilds: { cache: new Map([[fakeGuild.id, fakeGuild]]) },
      user: { id: '900000000000000017' },
    };

    const res = await bindActiveGuild(fakeClient, fakeGuild, { deployCommands: false });
    expect(res.ok).toBe(true);
    expect(res.switched).toBe(true);
    expect(res.channels.length).toBe(4);

    const updatedCfg = localStore.getData().guildConfig;
    expect(updatedCfg.guildId).toBe('900000000000000012');
    expect(updatedCfg.generalChannelId).toBe('new_chat_1');
    expect(updatedCfg.voiceChannelId).toBe('new_vc_1');
    expect(updatedCfg.supportCategoryId).toBeNull();
    // Stale old channel removed and new chat auto-added as SMART_CONVERSATION
    expect(updatedCfg.channelConfigs.some((c) => c.channelId === 'old_general_999')).toBe(false);
    expect(
      updatedCfg.channelConfigs.some(
        (c) => c.channelId === 'new_chat_1' && c.mode === 'SMART_CONVERSATION'
      )
    ).toBe(true);
  });

  it('auto-heals stale guildId on /guilds/active, exposes /available, /invite-url, /switch and DELETE channel override via API', async () => {
    localStore.updateData((d) => {
      d.guildConfig.guildId = '900000000000000003';
      d.guildConfig.guildName = 'Old Stale Server';
    });

    const newGuildChannels = [
      {
        id: 'c1',
        name: '💬・𝖢𝗁𝖺𝗍',
        type: 0,
        isText: true,
        isVoice: false,
        isCategory: false,
        parentName: 'public',
      },
      {
        id: 'c2',
        name: '🟢｜𝖠i-universal',
        type: 0,
        isText: true,
        isVoice: false,
        isCategory: false,
        parentName: 'Products',
      },
      {
        id: 'vc1',
        name: '🔊・General VC',
        type: 2,
        isText: false,
        isVoice: true,
        isCategory: false,
        parentName: 'public',
      },
    ];

    const origFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('127.0.0.1:39999/status')) {
        return new Response(
          JSON.stringify({
            online: true,
            tag: 'Discord AI Bot#6525',
            clientId: '900000000000000017',
            activeGuildId: '900000000000000012',
            activeGuildName: 'Bot',
            guilds: [{ id: '900000000000000012', name: 'Bot', memberCount: 65 }],
            channels: newGuildChannels,
            roles: [{ id: 'r1', name: 'Owner', color: '#0080ff', position: 10 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('127.0.0.1:39999/guilds/switch')) {
        localStore.updateData((d) => {
          d.guildConfig.guildId = '900000000000000012';
          d.guildConfig.guildName = 'Bot';
        });
        return new Response(
          JSON.stringify({
            ok: true,
            guildId: '900000000000000012',
            guildName: 'Bot',
            channels: newGuildChannels,
            roles: [],
            commandsDeployed: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('127.0.0.1:39999/guilds/900000000000000012/channels')) {
        return new Response(
          JSON.stringify({ guildId: '900000000000000012', channels: newGuildChannels, roles: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(input, init);
    });

    const app = await buildApp();
    await app.ready();

    const activeRes = await app.inject({ method: 'GET', url: '/api/v1/guilds/active' });
    expect(activeRes.statusCode).toBe(200);
    const activeBody = JSON.parse(activeRes.payload);
    expect(activeBody.guildId).toBe('900000000000000012');
    expect(activeBody.guildName).toBe('Bot');
    expect(activeBody.inviteUrl).toContain('900000000000000017');

    const availRes = await app.inject({ method: 'GET', url: '/api/v1/guilds/available' });
    expect(availRes.statusCode).toBe(200);
    const availBody = JSON.parse(availRes.payload);
    expect(availBody.guilds[0]?.id).toBe('900000000000000012');
    expect(availBody.guilds[0]?.isActive).toBe(true);

    const chanRes = await app.inject({
      method: 'GET',
      url: '/api/v1/guilds/900000000000000012/channels',
    });
    expect(chanRes.statusCode).toBe(200);
    const chanBody = JSON.parse(chanRes.payload);
    expect(chanBody.discordChannels).toHaveLength(3);

    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/guilds/900000000000000012/channels/c2',
      payload: { channelName: '#ai-universal', mode: 'SMART_CONVERSATION' },
    });
    expect(putRes.statusCode).toBe(200);

    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/guilds/900000000000000012/channels/c2',
    });
    expect(delRes.statusCode).toBe(200);
    expect(localStore.getData().guildConfig.channelConfigs.some((c) => c.channelId === 'c2')).toBe(
      false
    );

    await app.close();
  });
});
