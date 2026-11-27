import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BOT_OWNER_ID } from '@discord-ai/shared';
import { createDefaultSecurityConfig, localStore } from '@discord-ai/db';
import { createSecurityAlertEmbed } from '@discord-ai/discord';
import {
  addWhitelistEntry,
  canConfigureSecurity,
  evaluateMessageSecurity,
  evaluateWebhookMessageSecurity,
  handleAuditLogSecurityEvent,
  handleMemberJoinSecurity,
  handleSecurityPrefixCommand,
  isSecurityImmune,
  quarantineUser,
  removeWhitelistEntry,
  setPanicModeAction,
  snapshotChannel,
  unquarantineUser,
  updateExtraOwner,
} from '../apps/bot/src/services/securityService.js';
import { buildApp } from '../apps/api/src/index.js';

describe('Flantic Security Suite — Anti-Nuke, Whitelist, Extraowners, Quarantine, Raid & Panic', () => {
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
    }
  });

  function buildMockGuild(guildId: string) {
    const sentLogs: any[] = [];
    const createdChannels: any[] = [];
    const unbannedIds: string[] = [];
    const kickedIds: string[] = [];
    let rogueMember: any;
    const setRolesMock = vi.fn(async (roleIds: string[]) => {
      if (rogueMember) {
        rogueMember.roles.cache = makeRoleCache(roleIds);
      }
    });
    const addRoleMock = vi.fn(async () => {});
    const removeRoleMock = vi.fn(async () => {});
    const overwriteEditMock = vi.fn(async () => {});

    const guildOwnerId = '900000000000000100';
    const extraOwnerId = '900000000000000101';
    const whitelistedId = '900000000000000102';
    const rogueStaffId = '900000000000000103';
    const victimId = '900000000000000104';
    const rogueBotId = '900000000000000105';
    const quarantineRoleId = 'role_quarantine_1';
    const memberRoleId = 'role_mod_1';

    const makeRoleCache = (roleIds: string[]) => {
      const entries = roleIds.map(
        (id) =>
          [
            id,
            {
              id,
              name: id === quarantineRoleId ? 'Quarantined' : 'Moderator',
              managed: false,
            },
          ] as const
      );
      const map: any = new Map(entries);
      map.filter = (fn: (r: any) => boolean) => {
        const res: any[] = [];
        for (const v of map.values()) {
          if (fn(v)) res.push(v);
        }
        return { map: (mFn: (r: any) => any) => res.map(mFn) };
      };
      return map;
    };

    rogueMember = {
      id: rogueStaffId,
      user: { id: rogueStaffId, tag: 'RogueStaff#0001' },
      roles: {
        cache: makeRoleCache([memberRoleId]),
        set: setRolesMock,
        add: addRoleMock,
        remove: removeRoleMock,
      },
      kick: vi.fn(async () => {
        kickedIds.push(rogueStaffId);
      }),
      timeout: vi.fn(async () => {}),
    };

    const rogueBotMember: any = {
      id: rogueBotId,
      user: { id: rogueBotId, tag: 'NukeBot#0000', bot: true },
      roles: { cache: makeRoleCache([]) },
      kick: vi.fn(async () => {
        kickedIds.push(rogueBotId);
      }),
    };

    const logChannel: any = {
      id: 'chan_sec_logs',
      name: 'security-logs',
      type: 0,
      permissionOverwrites: { edit: overwriteEditMock, cache: new Map() },
      send: vi.fn(async (p: any) => {
        sentLogs.push(p);
        return { id: `log_${sentLogs.length}` };
      }),
    };

    const generalChannel: any = {
      id: 'chan_gen_sec',
      name: 'general',
      type: 0,
      parentId: null,
      topic: 'Main chat',
      nsfw: false,
      rateLimitPerUser: 0,
      permissionOverwrites: { edit: overwriteEditMock, cache: new Map() },
      send: vi.fn(async () => ({ id: 'gmsg_1' })),
    };

    const deletedTargetCh: any = {
      id: 'chan_deleted_1',
      name: 'announcements',
      type: 0,
      parentId: null,
      topic: 'Updates',
      nsfw: false,
      rateLimitPerUser: 5,
      permissionOverwrites: { cache: new Map() },
    };

    const rolesMap: any = new Map([
      [quarantineRoleId, { id: quarantineRoleId, name: 'Quarantined' }],
      [memberRoleId, { id: memberRoleId, name: 'Moderator' }],
    ]);
    rolesMap.find = (fn: (r: any) => boolean) => {
      for (const v of rolesMap.values()) if (fn(v)) return v;
      return undefined;
    };

    const membersMap: any = new Map([
      [rogueStaffId, rogueMember],
      [rogueBotId, rogueBotMember],
    ]);

    const guild: any = {
      id: guildId,
      name: 'Fortress Server',
      ownerId: guildOwnerId,
      client: { user: { id: 'bot_shield_1', username: 'ShieldBot' } },
      channels: {
        cache: new Map<string, any>([
          ['chan_sec_logs', logChannel],
          ['chan_gen_sec', generalChannel],
          ['chan_deleted_1', deletedTargetCh],
        ]),
        fetch: vi.fn(async (id: string) =>
          id === 'chan_sec_logs'
            ? logChannel
            : id === 'chan_gen_sec'
              ? generalChannel
              : id === 'chan_deleted_1'
                ? deletedTargetCh
                : null
        ),
        create: vi.fn(async (opts: any) => {
          createdChannels.push(opts);
          return { id: `chan_recreated_${createdChannels.length}`, ...opts };
        }),
      },
      roles: {
        cache: rolesMap,
        fetch: vi.fn(async (id: string) => rolesMap.get(id) || null),
        create: vi.fn(async (opts: any) => ({ id: quarantineRoleId, ...opts })),
      },
      members: {
        cache: membersMap,
        fetch: vi.fn(async (id: string) => membersMap.get(id) || null),
        ban: vi.fn(async () => {}),
      },
      bans: {
        remove: vi.fn(async (id: string) => {
          unbannedIds.push(id);
        }),
      },
      setName: vi.fn(async () => {}),
    };

    deletedTargetCh.guild = guild;
    logChannel.guild = guild;
    generalChannel.guild = guild;

    return {
      guild,
      ids: {
        guildOwnerId,
        extraOwnerId,
        whitelistedId,
        rogueStaffId,
        victimId,
        rogueBotId,
        quarantineRoleId,
        memberRoleId,
      },
      spies: {
        sentLogs,
        createdChannels,
        unbannedIds,
        kickedIds,
        setRolesMock,
        addRoleMock,
        removeRoleMock,
        overwriteEditMock,
      },
      channels: { logChannel, generalChannel, deletedTargetCh },
      rogueMember,
      rogueBotMember,
    };
  }

  it('builds Flantic security alert embeds and evaluates Extraowners & granular Whitelist immunity', () => {
    const gid = 'guild_sec_trust';
    localStore.updateData((d) => {
      d.guildConfig.guildId = gid;
      d.guildConfig.securityConfig = createDefaultSecurityConfig();
      d.securityEvents = [];
      d.quarantinedUsers = [];
    });

    const { guild, ids } = buildMockGuild(gid);
    updateExtraOwner(ids.extraOwnerId, 'add');
    addWhitelistEntry({
      targetId: ids.whitelistedId,
      targetType: 'user',
      permissions: ['ban', 'channel'],
      addedBy: ids.guildOwnerId,
    });

    expect(canConfigureSecurity(guild, ids.guildOwnerId)).toBe(true);
    expect(canConfigureSecurity(guild, ids.extraOwnerId)).toBe(true);
    expect(canConfigureSecurity(guild, BOT_OWNER_ID)).toBe(true);
    expect(canConfigureSecurity(guild, ids.rogueStaffId)).toBe(false);

    expect(isSecurityImmune(guild, ids.extraOwnerId, null, 'role')).toBe(true);
    expect(isSecurityImmune(guild, ids.whitelistedId, null, 'ban')).toBe(true);
    expect(isSecurityImmune(guild, ids.whitelistedId, null, 'channel')).toBe(true);
    expect(isSecurityImmune(guild, ids.whitelistedId, null, 'role')).toBe(false);
    expect(isSecurityImmune(guild, ids.rogueStaffId, null, 'ban')).toBe(false);

    removeWhitelistEntry(ids.whitelistedId);
    expect(isSecurityImmune(guild, ids.whitelistedId, null, 'ban')).toBe(false);

    const embed = createSecurityAlertEmbed({
      title: 'Anti-Nuke Triggered',
      severity: 'critical',
      module: 'channel',
      actionTaken: 'Quarantined',
      details: 'Mass channel delete detected.',
      executorId: ids.rogueStaffId,
      executorTag: 'RogueStaff#0001',
      restored: true,
    }).toJSON();
    expect(embed.title).toContain('Anti-Nuke Triggered');
    expect(embed.footer?.text).toContain('Flantic Security Shield');
  });

  it('handles Quarantine isolation & role restoration, Anti-Nuke threshold + Auto-Restore, and BotAdd kick', async () => {
    const gid = 'guild_sec_antinuke';
    const { guild, ids, spies, channels } = buildMockGuild(gid);

    localStore.updateData((d) => {
      d.guildConfig.guildId = gid;
      const cfg = createDefaultSecurityConfig();
      cfg.logsChannelId = 'chan_sec_logs';
      cfg.quarantineRoleId = ids.quarantineRoleId;
      cfg.actionThreshold = 2;
      cfg.windowSeconds = 15;
      cfg.autoRestore = true;
      cfg.extraOwnerIds = [ids.extraOwnerId];
      cfg.whitelistEntries = [
        {
          targetId: ids.whitelistedId,
          targetType: 'user',
          permissions: ['all'],
          addedAt: new Date().toISOString(),
        },
      ];
      d.guildConfig.securityConfig = cfg;
      d.securityEvents = [];
      d.quarantinedUsers = [];
    });

    // 1. Refuse quarantining Extraowner
    const blockedQ = await quarantineUser({
      guild,
      targetId: ids.extraOwnerId,
      actorId: ids.guildOwnerId,
    });
    expect(blockedQ.ok).toBe(false);

    // 2. Manual Quarantine & Unquarantine restores saved roles
    const manualQ = await quarantineUser({
      guild,
      targetId: ids.rogueStaffId,
      actorId: ids.guildOwnerId,
      reason: 'Suspicious activity',
    });
    expect(manualQ.ok).toBe(true);
    expect(manualQ.entry?.savedRoleIds).toContain(ids.memberRoleId);
    expect(spies.setRolesMock).toHaveBeenCalledWith([ids.quarantineRoleId], 'Suspicious activity');

    const released = await unquarantineUser({
      guild,
      targetId: ids.rogueStaffId,
      actorId: ids.guildOwnerId,
    });
    expect(released.ok).toBe(true);
    expect(released.restoredRoles).toBe(1);
    expect(spies.removeRoleMock).toHaveBeenCalledWith(
      ids.quarantineRoleId,
      'Released from security quarantine'
    );
    expect(spies.addRoleMock).toHaveBeenCalledWith(
      [ids.memberRoleId],
      'Released from security quarantine'
    );

    // 3. Snapshot channel -> Whitelisted user delete is bypassed
    snapshotChannel(channels.deletedTargetCh);
    const wlRes = await handleAuditLogSecurityEvent(
      {
        id: 'audit_wl_1',
        action: 12, // ChannelDelete
        executorId: ids.whitelistedId,
        targetId: 'chan_deleted_1',
        executor: { id: ids.whitelistedId, tag: 'Trusted#1' },
      } as any,
      guild
    );
    expect(wlRes?.triggered).toBe(false);
    expect(spies.createdChannels).toHaveLength(0);

    // 4. Rogue staff deletes 2 channels -> 1st auto-restores & warns; 2nd triggers Quarantine + CRITICAL log
    const strike1 = await handleAuditLogSecurityEvent(
      {
        id: 'audit_ch_del_1',
        action: 12,
        executorId: ids.rogueStaffId,
        targetId: 'chan_deleted_1',
        executor: { id: ids.rogueStaffId, tag: 'RogueStaff#0001' },
      } as any,
      guild
    );
    expect(strike1?.triggered).toBe(false);
    expect(spies.createdChannels).toHaveLength(1);
    expect(spies.createdChannels[0].name).toBe('announcements');

    const strike2 = await handleAuditLogSecurityEvent(
      {
        id: 'audit_ch_del_2',
        action: 12,
        executorId: ids.rogueStaffId,
        targetId: 'chan_deleted_1',
        executor: { id: ids.rogueStaffId, tag: 'RogueStaff#0001' },
      } as any,
      guild
    );
    expect(strike2?.triggered).toBe(true);
    expect(strike2?.actionTaken).toBe('Quarantined');
    expect(spies.sentLogs.length).toBeGreaterThanOrEqual(2);

    // 5. Instant Anti-Bot Addition kicks added bot and punishes inviter
    const botAddRes = await handleAuditLogSecurityEvent(
      {
        id: 'audit_bot_add_1',
        action: 28, // BotAdd
        executorId: ids.rogueStaffId,
        targetId: ids.rogueBotId,
        target: { id: ids.rogueBotId, tag: 'NukeBot#0000' },
        executor: { id: ids.rogueStaffId, tag: 'RogueStaff#0001' },
      } as any,
      guild
    );
    expect(botAddRes?.triggered).toBe(true);
    expect(spies.kickedIds).toContain(ids.rogueBotId);

    // 6. Unauthorized Ban auto-unbans target when threshold hit (threshold = 2, set to 1 for ban test)
    localStore.updateData((d) => {
      d.guildConfig.securityConfig!.actionThreshold = 1;
    });
    await handleAuditLogSecurityEvent(
      {
        id: 'audit_ban_1',
        action: 22, // MemberBanAdd
        executorId: ids.rogueStaffId,
        targetId: ids.victimId,
        executor: { id: ids.rogueStaffId, tag: 'RogueStaff#0001' },
      } as any,
      guild
    );
    expect(spies.unbannedIds).toContain(ids.victimId);
  });

  it('enforces Anti-Alt, Anti-Raid Join Gate, Message Mention/Invite Shield, Panic Lockdown & prefix commands', async () => {
    const gid = 'guild_sec_raid';
    const { guild, ids, spies, channels } = buildMockGuild(gid);

    localStore.updateData((d) => {
      d.guildConfig.guildId = gid;
      d.guildConfig.commandPrefix = '!';
      const cfg = createDefaultSecurityConfig();
      cfg.logsChannelId = 'chan_sec_logs';
      cfg.quarantineRoleId = ids.quarantineRoleId;
      cfg.extraOwnerIds = [ids.extraOwnerId];
      cfg.modules.antiAltAccount = true;
      cfg.minAccountAgeDays = 7;
      cfg.antiAltAction = 'kick';
      cfg.modules.antiRaidJoinGate = true;
      cfg.raidThresholdCount = 3;
      cfg.raidWindowSeconds = 15;
      cfg.raidAction = 'kick';
      cfg.modules.antiMentionEveryone = true;
      cfg.modules.antiLinkInvite = true;
      cfg.allowedInviteCodes = ['official'];
      d.guildConfig.securityConfig = cfg;
      d.securityEvents = [];
      d.quarantinedUsers = [];
    });

    // 1. Anti-Alt blocks 1-day-old account
    const youngKick = vi.fn(async () => {});
    const altRes = await handleMemberJoinSecurity({
      id: '900000000000000801',
      guild,
      user: {
        id: '900000000000000801',
        tag: 'Alt#0001',
        bot: false,
        createdTimestamp: Date.now() - 86_400_000, // 1 day old
      },
      roles: { cache: new Map() },
      kick: youngKick,
    } as any);
    expect(altRes.blocked).toBe(true);
    expect(youngKick).toHaveBeenCalled();

    // 2. Anti-Raid Join Gate triggers on 3rd rapid aged join
    const oldJoin = (uid: string, kickSpy = vi.fn(async () => {})) =>
      handleMemberJoinSecurity({
        id: uid,
        guild,
        user: {
          id: uid,
          tag: `Raider_${uid.slice(-2)}`,
          bot: false,
          createdTimestamp: Date.now() - 60 * 86_400_000,
        },
        roles: { cache: new Map() },
        kick: kickSpy,
      } as any);

    await oldJoin('900000000000000811');
    await oldJoin('900000000000000812');
    const raidKick = vi.fn(async () => {});
    const raidRes = await oldJoin('900000000000000813', raidKick);
    expect(raidRes.blocked).toBe(true);
    expect(raidKick).toHaveBeenCalled();

    // 3. Message Mention & Unauthorized Invite + Webhook Spam Shield
    const delEveryone = vi.fn(async () => {});
    const caughtEveryone = await evaluateMessageSecurity({
      guild,
      channelId: 'chan_gen_sec',
      content: 'Free nitro @everyone',
      author: { id: ids.rogueStaffId, tag: 'Rogue#1', bot: false },
      member: null,
      mentions: { everyone: true, users: new Map(), roles: new Map() },
      delete: delEveryone,
    } as any);
    expect(caughtEveryone).toBe(true);
    expect(delEveryone).toHaveBeenCalled();

    const delInvite = vi.fn(async () => {});
    const caughtInvite = await evaluateMessageSecurity({
      guild,
      channelId: 'chan_gen_sec',
      content: 'Join discord.gg/badraiders now',
      author: { id: ids.rogueStaffId, tag: 'Rogue#1', bot: false },
      member: null,
      mentions: { everyone: false, users: new Map(), roles: new Map() },
      delete: delInvite,
    } as any);
    expect(caughtInvite).toBe(true);
    expect(delInvite).toHaveBeenCalled();

    const delWebhook = vi.fn(async () => {});
    const caughtWebhook = await evaluateWebhookMessageSecurity({
      guild,
      webhookId: 'wh_999',
      channelId: 'chan_gen_sec',
      content: '@everyone hack link discord.gg/scam',
      author: { username: 'Capt Hook' },
      mentions: { everyone: true },
      delete: delWebhook,
    } as any);
    expect(caughtWebhook).toBe(true);
    expect(delWebhook).toHaveBeenCalled();

    // 4. Emergency Panic Lockdown locks channels & blocks subsequent joins
    const panicRes = await setPanicModeAction(guild, true, ids.extraOwnerId, 'Test panic');
    expect(panicRes.panicMode).toBe(true);
    expect(panicRes.lockedChannels).toBeGreaterThanOrEqual(2);
    expect(spies.overwriteEditMock).toHaveBeenCalledWith(
      guild.id,
      { SendMessages: false, AddReactions: false },
      { reason: 'Test panic' }
    );
    await setPanicModeAction(guild, false, ids.extraOwnerId, 'Lift panic');

    // 5. Flantic Prefix Command (!antinuke status, !wl add, !extraowner add)
    const replies: string[] = [];
    channels.generalChannel.send = vi.fn(async (p: any) => {
      replies.push(p.content);
      return { id: 'p_reply' };
    });

    const deniedCmd = await handleSecurityPrefixCommand({
      guild,
      guildId: gid,
      channelId: 'chan_gen_sec',
      content: '!antinuke disable',
      author: { id: ids.rogueStaffId, tag: 'Rogue#1', bot: false },
      channel: channels.generalChannel,
    } as any);
    expect(deniedCmd).toBe(true);
    expect(replies[0]).toContain('Access Denied');

    const wlCmd = await handleSecurityPrefixCommand({
      guild,
      guildId: gid,
      channelId: 'chan_gen_sec',
      content: `!wl add <@${ids.victimId}> ban,kick`,
      author: { id: ids.extraOwnerId, tag: 'Extra#1', bot: false },
      channel: channels.generalChannel,
    } as any);
    expect(wlCmd).toBe(true);
    expect(isSecurityImmune(guild, ids.victimId, null, 'ban')).toBe(true);
    expect(isSecurityImmune(guild, ids.victimId, null, 'role')).toBe(false);
  });

  it('exposes Flantic Security settings, whitelist, extraowners, panic & event feed via REST API', async () => {
    const app = await buildApp();
    await app.ready();
    const gid = localStore.getData().guildConfig.guildId || 'guild_api_sec';

    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/security/settings/${gid}`,
      payload: {
        enabled: true,
        punishment: 'ban',
        actionThreshold: 1,
        windowSeconds: 15,
        modules: { antiBotAdd: true, antiAltAccount: true },
        minAccountAgeDays: 14,
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().securityConfig.punishment).toBe('ban');
    expect(putRes.json().securityConfig.actionThreshold).toBe(1);
    expect(putRes.json().securityConfig.minAccountAgeDays).toBe(14);

    const eoRes = await app.inject({
      method: 'POST',
      url: `/api/v1/security/extraowner/${gid}`,
      payload: { action: 'add', userId: '900000000000000901' },
    });
    expect(eoRes.statusCode).toBe(200);
    expect(eoRes.json().extraOwnerIds).toContain('900000000000000901');

    const wlRes = await app.inject({
      method: 'POST',
      url: `/api/v1/security/whitelist/${gid}`,
      payload: {
        action: 'add',
        targetId: '900000000000000902',
        targetType: 'user',
        permissions: ['ban', 'role'],
      },
    });
    expect(wlRes.statusCode).toBe(200);
    expect(wlRes.json().whitelistEntries[0].permissions).toEqual(['ban', 'role']);

    const panicApi = await app.inject({
      method: 'POST',
      url: `/api/v1/security/panic/${gid}`,
      payload: { enabled: true, reason: 'API Raid Drill' },
    });
    expect(panicApi.statusCode).toBe(200);
    expect(panicApi.json().panicMode).toBe(true);

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/security/settings/${gid}`,
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().summary.extraOwnerCount).toBeGreaterThanOrEqual(1);
    expect(getRes.json().summary.whitelistedCount).toBeGreaterThanOrEqual(1);

    const evRes = await app.inject({
      method: 'GET',
      url: `/api/v1/security/events?guildId=${gid}`,
    });
    expect(evRes.statusCode).toBe(200);
    expect(Array.isArray(evRes.json().events)).toBe(true);

    await app.close();
  });
});
