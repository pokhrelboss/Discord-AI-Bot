import {
  AuditLogEvent,
  ChannelType,
  Guild,
  GuildAuditLogsEntry,
  GuildChannel,
  GuildMember,
  Message,
  PermissionsBitField,
  Role,
  TextChannel,
} from 'discord.js';
import {
  createDefaultSecurityConfig,
  localStore,
  SecurityConfig,
  SecurityEventEntry,
  SecurityModuleKey,
  SecurityPunishment,
  SecurityQuarantineEntry,
  SecurityWhitelistScope,
} from '@discord-ai/db';
import { isBotOwner } from '@discord-ai/shared';
import { createSecurityAlertEmbed } from '@discord-ai/discord';

interface ChannelSnapshot {
  id: string;
  guildId: string;
  name: string;
  type: ChannelType;
  parentId: string | null;
  topic: string | null;
  nsfw: boolean;
  rateLimitPerUser: number;
  overwrites: Array<{ id: string; type: number; allow: string; deny: string }>;
}

interface RoleSnapshot {
  id: string;
  guildId: string;
  name: string;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  permissionsBitfield: string;
  position: number;
}

const channelSnapshots = new Map<string, ChannelSnapshot>();
const roleSnapshots = new Map<string, RoleSnapshot>();
const guildNameSnapshots = new Map<string, string>();
const actionWindows = new Map<string, number[]>();
const raidJoinWindows = new Map<string, Array<{ userId: string; joinedAt: number }>>();
const seenAuditIds = new Set<string>();

const DANGEROUS_PERMISSION_FLAGS = [
  PermissionsBitField.Flags.Administrator,
  PermissionsBitField.Flags.BanMembers,
  PermissionsBitField.Flags.KickMembers,
  PermissionsBitField.Flags.ManageGuild,
  PermissionsBitField.Flags.ManageRoles,
  PermissionsBitField.Flags.ManageChannels,
  PermissionsBitField.Flags.ManageWebhooks,
  PermissionsBitField.Flags.MentionEveryone,
];

const INVITE_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord\.com\/invite|discordapp\.com\/invite)\/([a-zA-Z0-9-]+)/gi;
const URL_REGEX = /https?:\/\/([^\s/$.?#].[^\s]*)/gi;
const VALID_WHITELIST_SCOPES: SecurityWhitelistScope[] = [
  'all',
  'ban',
  'kick',
  'channel',
  'role',
  'bot',
  'webhook',
  'guild',
  'emoji',
  'prune',
  'mention',
  'raid',
];

function extractDiscordId(raw?: string | null): string | null {
  if (!raw) return null;
  const match = raw.match(/\d{15,22}/);
  return match ? match[0] : null;
}

function memberHasRole(member: GuildMember | any, roleId: string): boolean {
  const cache = member?.roles?.cache;
  if (!cache) return false;
  if (typeof cache.has === 'function') return Boolean(cache.has(roleId));
  if (Array.isArray(cache)) return cache.includes(roleId);
  return false;
}

function markAuditProcessed(auditId?: string | null): boolean {
  if (!auditId) return true;
  if (seenAuditIds.has(auditId)) return false;
  seenAuditIds.add(auditId);
  if (seenAuditIds.size > 500) {
    const oldest = seenAuditIds.values().next().value;
    if (oldest) seenAuditIds.delete(oldest);
  }
  return true;
}

export function getSecurityConfig(): SecurityConfig {
  const defaults = createDefaultSecurityConfig();
  const raw = localStore.getData()?.guildConfig?.securityConfig;
  if (!raw) return defaults;
  return {
    ...defaults,
    ...raw,
    extraOwnerIds: Array.isArray(raw.extraOwnerIds) ? raw.extraOwnerIds : [],
    whitelistEntries: Array.isArray(raw.whitelistEntries) ? raw.whitelistEntries : [],
    allowedInviteCodes: Array.isArray(raw.allowedInviteCodes) ? raw.allowedInviteCodes : [],
    allowedLinkDomains: Array.isArray(raw.allowedLinkDomains) ? raw.allowedLinkDomains : [],
    modules: {
      ...defaults.modules,
      ...(raw.modules || {}),
    },
  };
}

export function canConfigureSecurity(guild: Guild | null | undefined, userId: string): boolean {
  if (!userId) return false;
  if (isBotOwner(userId)) return true;
  if (guild && guild.ownerId === userId) return true;
  const cfg = getSecurityConfig();
  return cfg.extraOwnerIds.includes(userId);
}

export function isSecurityImmune(
  guild: Guild | null | undefined,
  userId: string,
  member?: GuildMember | null,
  scope?: SecurityWhitelistScope
): boolean {
  if (!userId) return false;
  if (guild?.client?.user?.id === userId) return true;
  if (guild && guild.ownerId === userId) return true;
  if (isBotOwner(userId)) return true;

  const cfg = getSecurityConfig();
  if (cfg.extraOwnerIds.includes(userId)) return true;

  for (const entry of cfg.whitelistEntries) {
    const matchesTarget =
      (entry.targetType === 'user' && entry.targetId === userId) ||
      (entry.targetType === 'role' && member && memberHasRole(member, entry.targetId));
    if (!matchesTarget) continue;

    if (entry.permissions.includes('all') || !scope || entry.permissions.includes(scope)) {
      return true;
    }
  }

  return false;
}

export async function recordSecurityEvent(
  guild: Guild | null | undefined,
  params: {
    eventType: string;
    module: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    executorId?: string | null;
    executorTag?: string | null;
    targetId?: string | null;
    targetName?: string | null;
    actionTaken: string;
    restored?: boolean;
    details: string;
  }
): Promise<SecurityEventEntry> {
  const guildId = guild?.id || localStore.getData().guildConfig.guildId || '';
  const entry: SecurityEventEntry = {
    id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    guildId,
    eventType: params.eventType,
    module: params.module,
    severity: params.severity,
    executorId: params.executorId ?? null,
    executorTag: params.executorTag ?? null,
    targetId: params.targetId ?? null,
    targetName: params.targetName ?? null,
    actionTaken: params.actionTaken,
    ...(typeof params.restored === 'boolean' ? { restored: params.restored } : {}),
    details: params.details,
    createdAt: new Date().toISOString(),
  };

  localStore.updateData((d) => {
    const list = (d.securityEvents ||= []);
    list.unshift(entry);
    if (list.length > 250) {
      d.securityEvents = list.slice(0, 250);
    }
  });

  if (guild) {
    const storeCfg = localStore.getData().guildConfig;
    const cfg = getSecurityConfig();
    const logChannelId = cfg.logsChannelId || storeCfg.modLogsChannelId;
    if (logChannelId) {
      const logCh =
        guild.channels.cache.get(logChannelId) ||
        (await guild.channels.fetch(logChannelId).catch(() => null));
      if (logCh && 'send' in logCh) {
        const embed = createSecurityAlertEmbed({
          title: `Security Shield: ${params.eventType.replace(/_/g, ' ')}`,
          severity: params.severity,
          module: params.module,
          actionTaken: params.actionTaken,
          details: params.details,
          ...(params.executorId ? { executorId: params.executorId } : {}),
          ...(params.executorTag ? { executorTag: params.executorTag } : {}),
          ...(params.targetId ? { targetId: params.targetId } : {}),
          ...(params.targetName ? { targetName: params.targetName } : {}),
          ...(typeof params.restored === 'boolean' ? { restored: params.restored } : {}),
        });
        await (logCh as TextChannel).send({ embeds: [embed] }).catch(() => {});
      }
    }
  }

  return entry;
}

export function snapshotChannel(channel: GuildChannel): void {
  if (!channel?.guild) return;
  const chAny = channel as any;
  const overwrites: Array<{ id: string; type: number; allow: string; deny: string }> = [];
  if (chAny.permissionOverwrites?.cache) {
    for (const ow of chAny.permissionOverwrites.cache.values()) {
      overwrites.push({
        id: ow.id,
        type: ow.type,
        allow: String(ow.allow?.bitfield ?? 0n),
        deny: String(ow.deny?.bitfield ?? 0n),
      });
    }
  }
  channelSnapshots.set(channel.id, {
    id: channel.id,
    guildId: channel.guild.id,
    name: channel.name,
    type: channel.type,
    parentId: chAny.parentId ?? null,
    topic: typeof chAny.topic === 'string' ? chAny.topic : null,
    nsfw: Boolean(chAny.nsfw),
    rateLimitPerUser: Number(chAny.rateLimitPerUser || 0),
    overwrites,
  });
}

export function snapshotRole(role: Role): void {
  if (!role?.guild) return;
  roleSnapshots.set(role.id, {
    id: role.id,
    guildId: role.guild.id,
    name: role.name,
    color: role.color,
    hoist: role.hoist,
    mentionable: role.mentionable,
    permissionsBitfield: String(role.permissions?.bitfield ?? 0n),
    position: role.position,
  });
}

export function snapshotGuildStructure(guild: Guild): void {
  if (!guild) return;
  guildNameSnapshots.set(guild.id, guild.name);
  for (const ch of guild.channels.cache.values()) {
    snapshotChannel(ch as GuildChannel);
  }
  for (const role of guild.roles.cache.values()) {
    snapshotRole(role);
  }
}

export async function ensureQuarantineRole(guild: Guild): Promise<Role | null> {
  const cfg = getSecurityConfig();
  if (cfg.quarantineRoleId) {
    const existing =
      guild.roles.cache.get(cfg.quarantineRoleId) ||
      (await guild.roles.fetch(cfg.quarantineRoleId).catch(() => null));
    if (existing) return existing;
  }

  const byName = guild.roles.cache.find((r) => r.name.toLowerCase() === 'quarantined');
  if (byName) {
    localStore.updateData((d) => {
      if (d.guildConfig.securityConfig) {
        d.guildConfig.securityConfig.quarantineRoleId = byName.id;
      }
    });
    return byName;
  }

  try {
    const created = await guild.roles.create({
      name: 'Quarantined',
      color: 0xf43f5e,
      permissions: [],
      reason: 'Auto-created Flantic Security Quarantine role',
    });

    for (const ch of guild.channels.cache.values()) {
      const chAny = ch as any;
      if (chAny?.isThread?.() || !chAny?.permissionOverwrites?.edit) continue;
      await chAny.permissionOverwrites
        .edit(created.id, {
          SendMessages: false,
          AddReactions: false,
          CreatePublicThreads: false,
          CreatePrivateThreads: false,
          Connect: false,
          Speak: false,
        })
        .catch(() => {});
    }

    localStore.updateData((d) => {
      if (d.guildConfig.securityConfig) {
        d.guildConfig.securityConfig.quarantineRoleId = created.id;
      }
    });
    return created;
  } catch {
    return null;
  }
}

export async function quarantineUser(params: {
  guild: Guild;
  targetId: string;
  actorId: string;
  reason?: string;
}): Promise<{ ok: boolean; error?: string; entry?: SecurityQuarantineEntry }> {
  const { guild, targetId, actorId } = params;
  const reason = (params.reason || 'Security quarantine').slice(0, 400);

  if (
    targetId === guild.ownerId ||
    isBotOwner(targetId) ||
    targetId === guild.client.user?.id ||
    getSecurityConfig().extraOwnerIds.includes(targetId)
  ) {
    return { ok: false, error: 'Cannot quarantine server owner, extraowners, or bot owner.' };
  }

  const member =
    guild.members.cache.get(targetId) || (await guild.members.fetch(targetId).catch(() => null));
  if (!member) {
    return { ok: false, error: 'Target member not found in server.' };
  }

  const role = await ensureQuarantineRole(guild);
  if (!role) {
    return { ok: false, error: 'Could not find or create the Quarantined role.' };
  }

  const cfg = getSecurityConfig();
  const removableRoles = member.roles.cache
    .filter((r) => r.id !== guild.id && !r.managed && r.id !== role.id)
    .map((r) => r.id);
  const keepRoleIds = member.roles.cache
    .filter((r) => r.managed && r.id !== guild.id)
    .map((r) => r.id);

  if (cfg.quarantineRestoreRoles) {
    await member.roles.set([...keepRoleIds, role.id], reason).catch(async () => {
      await member.roles.add(role.id, reason).catch(() => {});
    });
  } else {
    await member.roles.add(role.id, reason).catch(() => {});
  }

  const entry: SecurityQuarantineEntry = {
    id: `quar_${Date.now()}_${targetId}`,
    guildId: guild.id,
    userId: targetId,
    username: member.user?.tag || member.displayName || targetId,
    reason,
    actorId,
    savedRoleIds: removableRoles,
    createdAt: new Date().toISOString(),
  };

  localStore.updateData((d) => {
    const list = (d.quarantinedUsers ||= []).filter(
      (q) => !(q.guildId === guild.id && q.userId === targetId)
    );
    list.unshift(entry);
    d.quarantinedUsers = list.slice(0, 200);
  });

  await recordSecurityEvent(guild, {
    eventType: 'USER_QUARANTINED',
    module: 'quarantine',
    severity: 'high',
    executorId: actorId,
    targetId,
    targetName: entry.username || targetId,
    actionTaken: `Quarantined (${removableRoles.length} role(s) isolated)`,
    details: reason,
  });

  return { ok: true, entry };
}

export async function unquarantineUser(params: {
  guild: Guild;
  targetId: string;
  actorId: string;
  reason?: string;
}): Promise<{ ok: boolean; error?: string; restoredRoles: number }> {
  const { guild, targetId, actorId } = params;
  const reason = (params.reason || 'Released from security quarantine').slice(0, 400);
  const cfg = getSecurityConfig();

  const existingEntry = (localStore.getData().quarantinedUsers || []).find(
    (q) => q.guildId === guild.id && q.userId === targetId
  );

  const member =
    guild.members.cache.get(targetId) || (await guild.members.fetch(targetId).catch(() => null));
  if (!member) {
    localStore.updateData((d) => {
      d.quarantinedUsers = (d.quarantinedUsers || []).filter(
        (q) => !(q.guildId === guild.id && q.userId === targetId)
      );
    });
    return { ok: false, error: 'Member is no longer in the server; quarantine record cleared.', restoredRoles: 0 };
  }

  const quarantineRoleId =
    cfg.quarantineRoleId ||
    guild.roles.cache.find((r) => r.name.toLowerCase() === 'quarantined')?.id ||
    null;

  if (quarantineRoleId && member.roles.cache.has(quarantineRoleId)) {
    await member.roles.remove(quarantineRoleId, reason).catch(() => {});
  }

  const rolesToRestore = (existingEntry?.savedRoleIds || []).filter((rid) =>
    guild.roles.cache.has(rid)
  );
  if (rolesToRestore.length > 0) {
    await member.roles.add(rolesToRestore, reason).catch(() => {});
  }

  localStore.updateData((d) => {
    d.quarantinedUsers = (d.quarantinedUsers || []).filter(
      (q) => !(q.guildId === guild.id && q.userId === targetId)
    );
  });

  await recordSecurityEvent(guild, {
    eventType: 'USER_UNQUARANTINED',
    module: 'quarantine',
    severity: 'low',
    executorId: actorId,
    targetId,
    targetName: member.user?.tag || targetId,
    actionTaken: `Restored ${rolesToRestore.length} role(s)`,
    details: reason,
  });

  return { ok: true, restoredRoles: rolesToRestore.length };
}

export async function punishSecurityExecutor(params: {
  guild: Guild;
  executorId: string;
  punishment?: SecurityPunishment;
  reason: string;
}): Promise<string> {
  const { guild, executorId, reason } = params;
  const cfg = getSecurityConfig();
  const mode = params.punishment || cfg.punishment;

  if (
    executorId === guild.ownerId ||
    isBotOwner(executorId) ||
    executorId === guild.client.user?.id ||
    cfg.extraOwnerIds.includes(executorId)
  ) {
    return 'Skipped (Protected Owner / Extraowner)';
  }

  const member =
    guild.members.cache.get(executorId) || (await guild.members.fetch(executorId).catch(() => null));

  if (mode === 'ban') {
    await guild.members.ban(executorId, { reason: `[Flantic Shield] ${reason}`.slice(0, 400) }).catch(() => {});
    return 'Banned';
  }

  if (mode === 'kick') {
    if (member) {
      await member.kick(`[Flantic Shield] ${reason}`.slice(0, 400)).catch(() => {});
    }
    return 'Kicked';
  }

  if (mode === 'timeout') {
    if (member) {
      await member.timeout(60 * 60_000, `[Flantic Shield] ${reason}`.slice(0, 400)).catch(() => {});
    }
    return 'Timed out (1h)';
  }

  if (mode === 'strip_roles') {
    if (member) {
      const keepManaged = member.roles.cache
        .filter((r) => r.managed && r.id !== guild.id)
        .map((r) => r.id);
      await member.roles.set(keepManaged, `[Flantic Shield] ${reason}`.slice(0, 400)).catch(() => {});
    }
    return 'Stripped Roles';
  }

  const qRes = await quarantineUser({
    guild,
    targetId: executorId,
    actorId: guild.client.user?.id || 'security_shield',
    reason: `[Flantic Shield] ${reason}`,
  });
  return qRes.ok ? 'Quarantined' : `Quarantine failed (${qRes.error})`;
}

async function processTriggeredAction(params: {
  guild: Guild;
  executorId: string;
  executorTag?: string | null;
  moduleKey: SecurityModuleKey;
  scope: SecurityWhitelistScope;
  eventType: string;
  targetId?: string | null;
  targetName?: string | null;
  details: string;
  instant?: boolean;
  restoreFn?: () => Promise<boolean>;
}): Promise<{ triggered: boolean; actionTaken: string; restored: boolean }> {
  const cfg = getSecurityConfig();
  if (!cfg.enabled || !cfg.modules[params.moduleKey]) {
    return { triggered: false, actionTaken: 'Ignored (Module disabled)', restored: false };
  }

  const member =
    params.guild.members.cache.get(params.executorId) ||
    (await params.guild.members.fetch(params.executorId).catch(() => null));

  if (isSecurityImmune(params.guild, params.executorId, member, params.scope)) {
    return { triggered: false, actionTaken: 'Bypassed (Whitelisted / Owner)', restored: false };
  }

  const now = Date.now();
  const windowMs = Math.max(5, cfg.windowSeconds) * 1000;
  const bucketKey = `${params.guild.id}:${params.executorId}:${params.scope}`;
  const recent = (actionWindows.get(bucketKey) || []).filter((ts) => now - ts <= windowMs);
  recent.push(now);
  actionWindows.set(bucketKey, recent);

  const threshold = params.instant ? 1 : Math.max(1, cfg.actionThreshold);
  let restored = false;
  if (cfg.autoRestore && params.restoreFn) {
    restored = await params.restoreFn().catch(() => false);
  }

  if (recent.length < threshold) {
    await recordSecurityEvent(params.guild, {
      eventType: `${params.eventType}_WARNING`,
      module: params.scope,
      severity: 'medium',
      executorId: params.executorId,
      executorTag: params.executorTag ?? member?.user?.tag ?? null,
      targetId: params.targetId ?? null,
      targetName: params.targetName ?? null,
      actionTaken: `Tracked (${recent.length}/${threshold} in ${cfg.windowSeconds}s)`,
      restored,
      details: params.details,
    });
    return { triggered: false, actionTaken: 'Tracked', restored };
  }

  actionWindows.delete(bucketKey);
  const actionTaken = await punishSecurityExecutor({
    guild: params.guild,
    executorId: params.executorId,
    reason: `${params.eventType}: ${params.details}`,
  });

  await recordSecurityEvent(params.guild, {
    eventType: params.eventType,
    module: params.scope,
    severity: 'critical',
    executorId: params.executorId,
    executorTag: params.executorTag ?? member?.user?.tag ?? null,
    targetId: params.targetId ?? null,
    targetName: params.targetName ?? null,
    actionTaken,
    restored,
    details: params.details,
  });

  return { triggered: true, actionTaken, restored };
}

export async function handleAuditLogSecurityEvent(
  entry: GuildAuditLogsEntry,
  guild: Guild
): Promise<{ triggered: boolean; actionTaken: string } | null> {
  if (!entry || !guild || !markAuditProcessed(entry.id)) return null;
  const executorId = entry.executorId || entry.executor?.id;
  if (!executorId) return null;
  const executorTag = entry.executor?.tag || executorId;
  const target: any = entry.target;
  const targetId = entry.targetId || target?.id || null;
  const targetName = target?.name || target?.tag || target?.username || targetId;

  switch (entry.action) {
    case AuditLogEvent.MemberBanAdd:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiBan',
        scope: 'ban',
        eventType: 'ANTI_BAN',
        targetId,
        targetName,
        details: `Member ${targetName || targetId} banned by non-whitelisted staff.`,
        restoreFn: async () => {
          if (!targetId) return false;
          await guild.bans.remove(targetId, 'Flantic Auto-Restore: Unauthorized ban').catch(() => {});
          return true;
        },
      });

    case AuditLogEvent.MemberKick:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiKick',
        scope: 'kick',
        eventType: 'ANTI_KICK',
        targetId,
        targetName,
        details: `Member ${targetName || targetId} kicked by non-whitelisted staff.`,
      });

    case AuditLogEvent.MemberPrune:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiPrune',
        scope: 'prune',
        eventType: 'ANTI_PRUNE',
        instant: true,
        details: 'Unauthorized member prune executed.',
      });

    case AuditLogEvent.ChannelCreate:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiChannelCreate',
        scope: 'channel',
        eventType: 'ANTI_CHANNEL_CREATE',
        targetId,
        targetName,
        details: `Channel #${targetName || targetId} created without whitelist.`,
        restoreFn: async () => {
          const ch = targetId ? guild.channels.cache.get(targetId) : null;
          if (ch && 'delete' in ch) {
            await (ch as any).delete('Flantic Auto-Restore: Unauthorized channel creation').catch(() => {});
            return true;
          }
          return false;
        },
      });

    case AuditLogEvent.ChannelDelete: {
      const snap = targetId ? channelSnapshots.get(targetId) : undefined;
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiChannelDelete',
        scope: 'channel',
        eventType: 'ANTI_CHANNEL_DELETE',
        targetId,
        targetName: snap?.name || targetName,
        details: `Channel #${snap?.name || targetName || targetId} deleted without whitelist.`,
        restoreFn: async () => {
          if (!snap) return false;
          await guild.channels
            .create({
              name: snap.name,
              type: snap.type as any,
              ...(snap.parentId ? { parent: snap.parentId } : {}),
              ...(snap.topic ? { topic: snap.topic } : {}),
              nsfw: snap.nsfw,
              rateLimitPerUser: snap.rateLimitPerUser,
              permissionOverwrites: snap.overwrites.map((o) => ({
                id: o.id,
                type: o.type,
                allow: BigInt(o.allow),
                deny: BigInt(o.deny),
              })),
              reason: 'Flantic Auto-Restore deleted channel',
            })
            .catch(() => {});
          return true;
        },
      });
    }

    case AuditLogEvent.ChannelUpdate: {
      const snap = targetId ? channelSnapshots.get(targetId) : undefined;
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiChannelUpdate',
        scope: 'channel',
        eventType: 'ANTI_CHANNEL_UPDATE',
        targetId,
        targetName,
        details: `Channel #${targetName || targetId} modified without whitelist.`,
        restoreFn: async () => {
          const ch = targetId ? (guild.channels.cache.get(targetId) as any) : null;
          if (!ch || !snap) return false;
          if (snap.name && ch.name !== snap.name && 'setName' in ch) {
            await ch.setName(snap.name, 'Flantic Auto-Restore').catch(() => {});
            return true;
          }
          return false;
        },
      });
    }

    case AuditLogEvent.RoleCreate:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiRoleCreate',
        scope: 'role',
        eventType: 'ANTI_ROLE_CREATE',
        targetId,
        targetName,
        details: `Role @${targetName || targetId} created without whitelist.`,
        restoreFn: async () => {
          const r = targetId ? guild.roles.cache.get(targetId) : null;
          if (r) {
            await r.delete('Flantic Auto-Restore: Unauthorized role creation').catch(() => {});
            return true;
          }
          return false;
        },
      });

    case AuditLogEvent.RoleDelete: {
      const snap = targetId ? roleSnapshots.get(targetId) : undefined;
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiRoleDelete',
        scope: 'role',
        eventType: 'ANTI_ROLE_DELETE',
        targetId,
        targetName: snap?.name || targetName,
        details: `Role @${snap?.name || targetName || targetId} deleted without whitelist.`,
        restoreFn: async () => {
          if (!snap) return false;
          await guild.roles
            .create({
              name: snap.name,
              color: snap.color,
              hoist: snap.hoist,
              mentionable: snap.mentionable,
              permissions: BigInt(snap.permissionsBitfield),
              reason: 'Flantic Auto-Restore deleted role',
            })
            .catch(() => {});
          return true;
        },
      });
    }

    case AuditLogEvent.RoleUpdate: {
      const snap = targetId ? roleSnapshots.get(targetId) : undefined;
      const roleObj = targetId ? guild.roles.cache.get(targetId) : null;
      const escalatedDanger =
        roleObj &&
        DANGEROUS_PERMISSION_FLAGS.some((flag) => roleObj.permissions.has(flag)) &&
        (!snap || !new PermissionsBitField(BigInt(snap.permissionsBitfield)).has(PermissionsBitField.Flags.Administrator));

      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiRoleUpdate',
        scope: 'role',
        eventType: 'ANTI_ROLE_UPDATE',
        targetId,
        targetName,
        instant: Boolean(escalatedDanger),
        details: escalatedDanger
          ? `Dangerous permission escalation on role @${targetName || targetId}!`
          : `Role @${targetName || targetId} updated without whitelist.`,
        restoreFn: async () => {
          if (!roleObj || !snap) return false;
          await roleObj
            .edit({
              name: snap.name,
              permissions: BigInt(snap.permissionsBitfield),
              reason: 'Flantic Auto-Restore role permissions',
            })
            .catch(() => {});
          return true;
        },
      });
    }

    case AuditLogEvent.BotAdd:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiBotAdd',
        scope: 'bot',
        eventType: 'ANTI_BOT_ADD',
        targetId,
        targetName,
        instant: true,
        details: `Unwhitelisted bot ${targetName || targetId} added to server.`,
        restoreFn: async () => {
          if (!targetId) return false;
          const botMember =
            guild.members.cache.get(targetId) ||
            (await guild.members.fetch(targetId).catch(() => null));
          if (botMember) {
            await botMember.kick('Flantic Anti-Bot: Unwhitelisted bot addition').catch(async () => {
              await guild.members.ban(targetId, { reason: 'Flantic Anti-Bot fallback ban' }).catch(() => {});
            });
            return true;
          }
          return false;
        },
      });

    case AuditLogEvent.WebhookCreate:
    case AuditLogEvent.WebhookUpdate:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiWebhook',
        scope: 'webhook',
        eventType: 'ANTI_WEBHOOK',
        targetId,
        targetName,
        instant: true,
        details: `Unauthorized webhook modification (${targetName || targetId}).`,
      });

    case AuditLogEvent.GuildUpdate: {
      const prevName = guildNameSnapshots.get(guild.id);
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiGuildUpdate',
        scope: 'guild',
        eventType: 'ANTI_GUILD_UPDATE',
        targetId: guild.id,
        targetName: guild.name,
        instant: true,
        details: 'Unauthorized server settings / vanity update detected.',
        restoreFn: async () => {
          if (prevName && guild.name !== prevName) {
            await guild.setName(prevName, 'Flantic Auto-Restore server name').catch(() => {});
            return true;
          }
          return false;
        },
      });
    }

    case AuditLogEvent.EmojiDelete:
    case AuditLogEvent.StickerDelete:
      return processTriggeredAction({
        guild,
        executorId,
        executorTag,
        moduleKey: 'antiEmojiSticker',
        scope: 'emoji',
        eventType: 'ANTI_EMOJI_STICKER',
        targetId,
        targetName,
        details: `Emoji/Sticker ${targetName || targetId} deleted without whitelist.`,
      });

    default:
      return null;
  }
}

export async function handleMemberJoinSecurity(member: GuildMember): Promise<{
  blocked: boolean;
  reason?: string;
}> {
  const guild = member.guild;
  const cfg = getSecurityConfig();
  if (!cfg.enabled) return { blocked: false };

  // Never block extraowners/bot owner
  if (isSecurityImmune(guild, member.id, member)) {
    return { blocked: false };
  }

  // 1. Re-apply active quarantine on rejoin (Anti-Quarantine-Evade!)
  const wasQuarantined = (localStore.getData().quarantinedUsers || []).some(
    (q) => q.guildId === guild.id && q.userId === member.id
  );
  if (wasQuarantined) {
    const qRole = await ensureQuarantineRole(guild);
    if (qRole) {
      await member.roles.add(qRole.id, 'Flantic Shield: Re-applying active quarantine on rejoin').catch(() => {});
    }
    return { blocked: true, reason: 'Active quarantine re-applied on rejoin' };
  }

  // 2. Active Panic Mode lockdown gate
  if (cfg.panicMode) {
    if (cfg.raidAction === 'ban') {
      await guild.members.ban(member.id, { reason: 'Flantic Panic Mode Lockdown' }).catch(() => {});
    } else if (cfg.raidAction === 'kick' || cfg.raidAction === 'lockdown') {
      await member.kick('Flantic Panic Mode Lockdown').catch(() => {});
    } else {
      await quarantineUser({ guild, targetId: member.id, actorId: guild.client.user?.id || 'panic', reason: 'Joined during Panic Lockdown' });
    }
    await recordSecurityEvent(guild, {
      eventType: 'PANIC_JOIN_BLOCKED',
      module: 'raid',
      severity: 'high',
      targetId: member.id,
      targetName: member.user?.tag || member.id,
      actionTaken: `Panic Gate (${cfg.raidAction})`,
      details: 'Member joined while Emergency Panic Mode was active.',
    });
    return { blocked: true, reason: 'Server is in Emergency Panic Mode.' };
  }

  // 3. Anti-Bot addition fallback (in case audit log arrives slightly later)
  if (member.user?.bot && cfg.modules.antiBotAdd) {
    const auditLogs = await guild.fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 3 }).catch(() => null);
    const matchingEntry = auditLogs?.entries.find(
      (e) => e.targetId === member.id && Date.now() - e.createdTimestamp < 15_000
    );
    if (matchingEntry && matchingEntry.executorId) {
      const inviterMember = await guild.members.fetch(matchingEntry.executorId).catch(() => null);
      if (!isSecurityImmune(guild, matchingEntry.executorId, inviterMember, 'bot')) {
        markAuditProcessed(matchingEntry.id);
        await member.kick('Flantic Anti-Bot: Unwhitelisted bot').catch(() => {});
        const actionTaken = await punishSecurityExecutor({
          guild,
          executorId: matchingEntry.executorId,
          reason: `Invited unwhitelisted bot ${member.user.tag}`,
        });
        await recordSecurityEvent(guild, {
          eventType: 'ANTI_BOT_ADD',
          module: 'bot',
          severity: 'critical',
          executorId: matchingEntry.executorId,
          targetId: member.id,
          targetName: member.user.tag,
          actionTaken,
          restored: true,
          details: `Kicked unwhitelisted bot ${member.user.tag} and punished inviter.`,
        });
        return { blocked: true, reason: 'Unwhitelisted bot addition blocked.' };
      }
    }
  }

  // 4. Anti-Alt Minimum Account Age Gate
  if (cfg.modules.antiAltAccount && cfg.minAccountAgeDays > 0 && !member.user?.bot) {
    const ageDays = (Date.now() - member.user.createdTimestamp) / 86_400_000;
    if (ageDays < cfg.minAccountAgeDays) {
      if (cfg.antiAltAction === 'ban') {
        await guild.members.ban(member.id, { reason: `Anti-Alt Gate (< ${cfg.minAccountAgeDays}d)` }).catch(() => {});
      } else if (cfg.antiAltAction === 'kick') {
        await member.kick(`Anti-Alt Gate (< ${cfg.minAccountAgeDays}d)`).catch(() => {});
      } else {
        await quarantineUser({
          guild,
          targetId: member.id,
          actorId: guild.client.user?.id || 'antialt',
          reason: `Account age ${ageDays.toFixed(1)}d < minimum ${cfg.minAccountAgeDays}d`,
        });
      }
      await recordSecurityEvent(guild, {
        eventType: 'ANTI_ALT_ACCOUNT',
        module: 'raid',
        severity: 'high',
        targetId: member.id,
        targetName: member.user.tag,
        actionTaken: cfg.antiAltAction.toUpperCase(),
        details: `Account created ${ageDays.toFixed(1)} days ago (minimum: ${cfg.minAccountAgeDays} days).`,
      });
      return { blocked: true, reason: 'Account does not meet minimum age requirement.' };
    }
  }

  // 5. Anti-Raid Join Burst Detection
  if (cfg.modules.antiRaidJoinGate) {
    const now = Date.now();
    const windowMs = Math.max(5, cfg.raidWindowSeconds) * 1000;
    const list = (raidJoinWindows.get(guild.id) || []).filter((j) => now - j.joinedAt <= windowMs);
    list.push({ userId: member.id, joinedAt: now });
    raidJoinWindows.set(guild.id, list);

    if (list.length >= Math.max(3, cfg.raidThresholdCount)) {
      if (cfg.raidAction === 'lockdown') {
        await setPanicModeAction(guild, true, guild.client.user?.id || 'antiraid', 'Join raid burst detected');
      } else if (cfg.raidAction === 'ban') {
        await guild.members.ban(member.id, { reason: 'Flantic Anti-Raid Join Gate' }).catch(() => {});
      } else if (cfg.raidAction === 'kick') {
        await member.kick('Flantic Anti-Raid Join Gate').catch(() => {});
      } else {
        await quarantineUser({
          guild,
          targetId: member.id,
          actorId: guild.client.user?.id || 'antiraid',
          reason: 'Anti-Raid burst quarantine',
        });
      }
      await recordSecurityEvent(guild, {
        eventType: 'ANTI_RAID_TRIGGERED',
        module: 'raid',
        severity: 'critical',
        targetId: member.id,
        targetName: member.user?.tag || member.id,
        actionTaken: cfg.raidAction.toUpperCase(),
        details: `${list.length} joins within ${cfg.raidWindowSeconds}s exceeded limit (${cfg.raidThresholdCount}).`,
      });
      return { blocked: true, reason: 'Anti-Raid Join Gate triggered.' };
    }
  }

  return { blocked: false };
}

export async function evaluateWebhookMessageSecurity(message: Message): Promise<boolean> {
  if (!message.guild || !message.webhookId) return false;
  const cfg = getSecurityConfig();
  if (!cfg.enabled || !cfg.modules.antiWebhook) return false;

  const hasMassMention =
    message.mentions?.everyone ||
    /@(?:everyone|here)\b/i.test(message.content) ||
    INVITE_REGEX.test(message.content);
  INVITE_REGEX.lastIndex = 0;

  if (!hasMassMention) return false;

  await message.delete().catch(() => {});
  await recordSecurityEvent(message.guild, {
    eventType: 'ANTI_WEBHOOK_SPAM',
    module: 'webhook',
    severity: 'high',
    targetId: message.webhookId,
    targetName: message.author?.username || message.webhookId,
    actionTaken: 'Deleted webhook message',
    details: `Blocked webhook @everyone/invite spam in <#${message.channelId}>.`,
  });
  return true;
}

export async function evaluateMessageSecurity(message: Message): Promise<boolean> {
  if (!message.guild || message.author.bot || message.webhookId) return false;
  const cfg = getSecurityConfig();
  if (!cfg.enabled) return false;

  if (isSecurityImmune(message.guild, message.author.id, message.member, 'mention')) {
    return false;
  }

  // 1. Anti-Mention Everyone / Here & Mass-Mention
  if (cfg.modules.antiMentionEveryone) {
    const mentionCount =
      (message.mentions?.users?.size || 0) + (message.mentions?.roles?.size || 0);
    const hasEveryone =
      Boolean(message.mentions?.everyone) || /@(?:everyone|here)\b/i.test(message.content);

    if (hasEveryone || mentionCount >= Math.max(3, cfg.maxMentionsPerMessage)) {
      await message.delete().catch(() => {});
      const actionTaken = await punishSecurityExecutor({
        guild: message.guild,
        executorId: message.author.id,
        reason: hasEveryone
          ? 'Unauthorized @everyone/@here mention'
          : `Mass mention spam (${mentionCount} mentions)`,
      });
      await recordSecurityEvent(message.guild, {
        eventType: 'ANTI_MASS_MENTION',
        module: 'mention',
        severity: 'high',
        executorId: message.author.id,
        executorTag: message.author.tag,
        actionTaken,
        details: `Deleted message in <#${message.channelId}> (${hasEveryone ? '@everyone/@here' : `${mentionCount} mentions`}).`,
      });
      return true;
    }
  }

  // 2. Anti-Invite & Unauthorized External Link Filter
  if (cfg.modules.antiLinkInvite) {
    INVITE_REGEX.lastIndex = 0;
    const invites = Array.from(message.content.matchAll(INVITE_REGEX)).map((m) =>
      (m[1] || '').toLowerCase()
    );
    const blockedInvite = invites.find(
      (code) => !cfg.allowedInviteCodes.map((c) => c.toLowerCase()).includes(code)
    );
    if (blockedInvite) {
      await message.delete().catch(() => {});
      await recordSecurityEvent(message.guild, {
        eventType: 'ANTI_INVITE_LINK',
        module: 'mention',
        severity: 'medium',
        executorId: message.author.id,
        executorTag: message.author.tag,
        actionTaken: 'Deleted Invite Message',
        details: `Blocked unauthorized Discord invite (${blockedInvite}) in <#${message.channelId}>.`,
      });
      return true;
    }

    if (cfg.allowedLinkDomains.length > 0) {
      URL_REGEX.lastIndex = 0;
      const urls = Array.from(message.content.matchAll(URL_REGEX)).map((m) => m[1] || '');
      const hasDisallowedDomain = urls.some((rawHost) => {
        const host = rawHost.split('/')[0]?.toLowerCase() || '';
        return !cfg.allowedLinkDomains.some(
          (allowed) => host === allowed.toLowerCase() || host.endsWith(`.${allowed.toLowerCase()}`)
        );
      });
      if (hasDisallowedDomain) {
        await message.delete().catch(() => {});
        await recordSecurityEvent(message.guild, {
          eventType: 'ANTI_LINK_FILTER',
          module: 'mention',
          severity: 'medium',
          executorId: message.author.id,
          executorTag: message.author.tag,
          actionTaken: 'Deleted Link Message',
          details: `Blocked unapproved URL in <#${message.channelId}>.`,
        });
        return true;
      }
    }
  }

  return false;
}

export async function setChannelLockState(
  channel: any,
  locked: boolean,
  actorId: string,
  reason = 'Security lock toggle'
): Promise<boolean> {
  if (!channel?.guild || !channel?.permissionOverwrites?.edit) return false;
  await channel.permissionOverwrites
    .edit(channel.guild.id, {
      SendMessages: locked ? false : null,
      AddReactions: locked ? false : null,
    }, { reason })
    .catch(() => {});

  await recordSecurityEvent(channel.guild, {
    eventType: locked ? 'CHANNEL_LOCKED' : 'CHANNEL_UNLOCKED',
    module: 'lockdown',
    severity: locked ? 'medium' : 'low',
    executorId: actorId,
    targetId: channel.id,
    targetName: `#${channel.name || channel.id}`,
    actionTaken: locked ? 'Locked @everyone SendMessages' : 'Unlocked @everyone SendMessages',
    details: reason,
  });
  return true;
}

export async function setPanicModeAction(
  guild: Guild,
  enabled: boolean,
  actorId: string,
  reason = 'Emergency Panic Lockdown'
): Promise<{ lockedChannels: number; panicMode: boolean }> {
  localStore.updateData((d) => {
    const cfg = d.guildConfig.securityConfig || createDefaultSecurityConfig();
    cfg.panicMode = enabled;
    d.guildConfig.securityConfig = cfg;
  });

  let updatedCount = 0;
  for (const ch of guild.channels.cache.values()) {
    const chAny = ch as any;
    if (
      chAny?.isThread?.() ||
      ch.type === ChannelType.GuildCategory ||
      ch.type === ChannelType.GuildVoice ||
      !chAny?.permissionOverwrites?.edit
    ) {
      continue;
    }
    await chAny.permissionOverwrites
      .edit(
        guild.id,
        {
          SendMessages: enabled ? false : null,
          AddReactions: enabled ? false : null,
        },
        { reason }
      )
      .then(() => {
        updatedCount++;
      })
      .catch(() => {});
  }

  await recordSecurityEvent(guild, {
    eventType: enabled ? 'PANIC_MODE_ENABLED' : 'PANIC_MODE_DISABLED',
    module: 'lockdown',
    severity: enabled ? 'critical' : 'low',
    executorId: actorId,
    targetId: guild.id,
    targetName: guild.name,
    actionTaken: enabled
      ? `Locked ${updatedCount} channel(s)`
      : `Unlocked ${updatedCount} channel(s)`,
    details: reason,
  });

  return { lockedChannels: updatedCount, panicMode: enabled };
}

export function addWhitelistEntry(params: {
  targetId: string;
  targetType: 'user' | 'role';
  permissions: SecurityWhitelistScope[];
  label?: string | null;
  addedBy: string;
}): SecurityConfig {
  const scopes: SecurityWhitelistScope[] = params.permissions.filter((p) =>
    VALID_WHITELIST_SCOPES.includes(p)
  );
  const effectiveScopes: SecurityWhitelistScope[] = scopes.length > 0 ? scopes : ['all'];

  let nextCfg: SecurityConfig = getSecurityConfig();
  localStore.updateData((d) => {
    const cfg = d.guildConfig.securityConfig || createDefaultSecurityConfig();
    const filtered = (cfg.whitelistEntries || []).filter(
      (e) => !(e.targetId === params.targetId && e.targetType === params.targetType)
    );
    filtered.unshift({
      targetId: params.targetId,
      targetType: params.targetType,
      permissions: effectiveScopes,
      label: params.label ?? null,
      addedBy: params.addedBy,
      addedAt: new Date().toISOString(),
    });
    cfg.whitelistEntries = filtered;
    d.guildConfig.securityConfig = cfg;
    nextCfg = cfg;
  });

  return nextCfg;
}

export function removeWhitelistEntry(targetId: string): SecurityConfig {
  let nextCfg: SecurityConfig = getSecurityConfig();
  localStore.updateData((d) => {
    const cfg = d.guildConfig.securityConfig || createDefaultSecurityConfig();
    cfg.whitelistEntries = (cfg.whitelistEntries || []).filter((e) => e.targetId !== targetId);
    d.guildConfig.securityConfig = cfg;
    nextCfg = cfg;
  });
  return nextCfg;
}

export function updateExtraOwner(userId: string, mode: 'add' | 'remove'): SecurityConfig {
  let nextCfg: SecurityConfig = getSecurityConfig();
  localStore.updateData((d) => {
    const cfg = d.guildConfig.securityConfig || createDefaultSecurityConfig();
    const list = new Set(cfg.extraOwnerIds || []);
    if (mode === 'add') list.add(userId);
    else list.delete(userId);
    cfg.extraOwnerIds = Array.from(list);
    d.guildConfig.securityConfig = cfg;
    nextCfg = cfg;
  });
  return nextCfg;
}

/**
 * Flantic-style Security & Anti-Nuke prefix commands inside Discord channels:
 * !antinuke, !whitelist / !wl, !extraowner / !eo, !quarantine, !unquarantine, !panic / !lockdown, !lock, !unlock, !antiraid
 */
export async function handleSecurityPrefixCommand(message: Message): Promise<boolean> {
  if (!message.guild || message.author.bot || message.webhookId) return false;
  const prefix = localStore.getData().guildConfig.commandPrefix?.trim() || '!';
  const raw = message.content.trim();
  if (!prefix || !raw.startsWith(prefix)) return false;

  const withoutPrefix = raw.slice(prefix.length).trim();
  if (!withoutPrefix) return false;

  const parts = withoutPrefix.split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  const sub = (parts[1] || '').toLowerCase();
  const args = parts.slice(1);

  const securityCmds = new Set([
    'antinuke',
    'security',
    'whitelist',
    'wl',
    'extraowner',
    'eo',
    'quarantine',
    'unquarantine',
    'panic',
    'lockdown',
    'lock',
    'unlock',
    'antiraid',
  ]);
  if (!securityCmds.has(cmd)) return false;

  const ch = message.channel as any;
  const sendReply = async (content: string) => {
    if (ch && 'send' in ch) {
      await ch.send({ content, allowedMentions: { parse: [] } }).catch(() => {});
    }
  };

  if (!canConfigureSecurity(message.guild, message.author.id)) {
    await sendReply(
      '🛡️ **Access Denied:** Only the Server Owner, Bot Owner, or configured **Extraowners** can run security commands.'
    );
    return true;
  }

  if (cmd === 'antinuke' || cmd === 'security') {
    const cfg = getSecurityConfig();
    if (!sub || sub === 'status') {
      const enabledModules = Object.values(cfg.modules).filter(Boolean).length;
      await sendReply(
        `🛡️ **Flantic Security Status**\n• Anti-Nuke: ${cfg.enabled ? '🟢 **Enabled**' : '🔴 **Disabled**'}\n• Panic Mode: ${cfg.panicMode ? '🚨 **ACTIVE**' : '🟢 Off'}\n• Punishment: \`${cfg.punishment}\` | Threshold: \`${cfg.actionThreshold}\` in \`${cfg.windowSeconds}s\`\n• Auto-Restore: ${cfg.autoRestore ? '✅ On' : '❌ Off'}\n• Active Modules: **${enabledModules}/17**\n• Extraowners: **${cfg.extraOwnerIds.length}** | Whitelisted: **${cfg.whitelistEntries.length}**`
      );
      return true;
    }
    if (sub === 'enable' || sub === 'on') {
      localStore.updateData((d) => {
        const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
        s.enabled = true;
        d.guildConfig.securityConfig = s;
      });
      await sendReply('🛡️ **Anti-Nuke Security Shield is now ENABLED.**');
      return true;
    }
    if (sub === 'disable' || sub === 'off') {
      localStore.updateData((d) => {
        const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
        s.enabled = false;
        d.guildConfig.securityConfig = s;
      });
      await sendReply('⚠️ **Anti-Nuke Security Shield is now DISABLED.**');
      return true;
    }
    if (sub === 'punishment' && args[1]) {
      const mode = args[1].toLowerCase() as SecurityPunishment;
      if (!['quarantine', 'ban', 'kick', 'strip_roles', 'timeout'].includes(mode)) {
        await sendReply('❌ Valid punishments: `quarantine`, `ban`, `kick`, `strip_roles`, `timeout`.');
        return true;
      }
      localStore.updateData((d) => {
        const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
        s.punishment = mode;
        d.guildConfig.securityConfig = s;
      });
      await sendReply(`✅ Default security punishment set to \`${mode}\`.`);
      return true;
    }
    if (sub === 'threshold' && args[1]) {
      const val = Math.max(1, Math.min(10, Number(args[1]) || 2));
      localStore.updateData((d) => {
        const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
        s.actionThreshold = val;
        d.guildConfig.securityConfig = s;
      });
      await sendReply(`✅ Anti-Nuke trigger threshold set to \`${val}\` action(s).`);
      return true;
    }
    if (sub === 'autorestore' && args[1]) {
      const on = ['on', 'true', 'enable'].includes(args[1].toLowerCase());
      localStore.updateData((d) => {
        const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
        s.autoRestore = on;
        d.guildConfig.securityConfig = s;
      });
      await sendReply(`✅ Security Auto-Restore set to **${on ? 'ON' : 'OFF'}**.`);
      return true;
    }
    if (sub === 'logs' && args[1]) {
      const chId = extractDiscordId(args[1]);
      if (!chId) {
        await sendReply('❌ Mention a valid channel like `!antinuke logs #security-logs`.');
        return true;
      }
      localStore.updateData((d) => {
        const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
        s.logsChannelId = chId;
        d.guildConfig.securityConfig = s;
      });
      await sendReply(`✅ Security logs channel set to <#${chId}>.`);
      return true;
    }
  }

  if (cmd === 'whitelist' || cmd === 'wl') {
    const cfg = getSecurityConfig();
    if (!sub || sub === 'list') {
      const lines = cfg.whitelistEntries.map(
        (e) =>
          `• ${e.targetType === 'role' ? `<@&${e.targetId}>` : `<@${e.targetId}>`} — \`${e.permissions.join(', ')}\``
      );
      await sendReply(
        lines.length > 0
          ? `🛡️ **Whitelisted Identities (${lines.length}):**\n${lines.join('\n')}`
          : 'ℹ️ No users or roles are whitelisted yet.'
      );
      return true;
    }
    const targetRaw = args[1] || '';
    const targetId = extractDiscordId(targetRaw);
    if (sub === 'add' && targetId) {
      const isRole = targetRaw.includes('<@&') || Boolean(message.guild.roles.cache.has(targetId));
      const scopesRaw = (args[2] || 'all').toLowerCase().split(',').filter(Boolean) as SecurityWhitelistScope[];
      addWhitelistEntry({
        targetId,
        targetType: isRole ? 'role' : 'user',
        permissions: scopesRaw,
        addedBy: message.author.id,
      });
      await sendReply(
        `✅ Whitelisted ${isRole ? `<@&${targetId}>` : `<@${targetId}>`} for \`${scopesRaw.join(', ')}\`.`
      );
      return true;
    }
    if ((sub === 'remove' || sub === 'del') && targetId) {
      removeWhitelistEntry(targetId);
      await sendReply(`✅ Removed \`${targetId}\` from the security whitelist.`);
      return true;
    }
    await sendReply('ℹ️ Usage: `!wl add <@user|@role|id> [all|ban,kick,channel,role,bot,webhook]` | `!wl remove <@user|id>` | `!wl list`');
    return true;
  }

  if (cmd === 'extraowner' || cmd === 'eo') {
    const cfg = getSecurityConfig();
    if (!sub || sub === 'list') {
      await sendReply(
        cfg.extraOwnerIds.length > 0
          ? `👑 **Extraowners (${cfg.extraOwnerIds.length}):** ${cfg.extraOwnerIds.map((id) => `<@${id}>`).join(', ')}`
          : 'ℹ️ No Extraowners configured.'
      );
      return true;
    }
    const targetId = extractDiscordId(args[1]);
    if (sub === 'add' && targetId) {
      updateExtraOwner(targetId, 'add');
      await sendReply(`👑 Added <@${targetId}> as a **Security Extraowner**.`);
      return true;
    }
    if ((sub === 'remove' || sub === 'del') && targetId) {
      updateExtraOwner(targetId, 'remove');
      await sendReply(`✅ Removed <@${targetId}> from Security Extraowners.`);
      return true;
    }
    await sendReply('ℹ️ Usage: `!extraowner add <@user|id>` | `!extraowner remove <@user|id>` | `!extraowner list`');
    return true;
  }

  if (cmd === 'quarantine') {
    const targetId = extractDiscordId(args[0]);
    if (!targetId) {
      await sendReply('❌ Usage: `!quarantine <@user|userId> [reason]`');
      return true;
    }
    const reason = args.slice(1).join(' ') || `Quarantined by ${message.author.tag}`;
    const res = await quarantineUser({
      guild: message.guild,
      targetId,
      actorId: message.author.id,
      reason,
    });
    await sendReply(
      res.ok
        ? `🔒 **Quarantined** <@${targetId}> (${res.entry?.savedRoleIds.length || 0} roles isolated).`
        : `❌ ${res.error}`
    );
    return true;
  }

  if (cmd === 'unquarantine') {
    const targetId = extractDiscordId(args[0]);
    if (!targetId) {
      await sendReply('❌ Usage: `!unquarantine <@user|userId>`');
      return true;
    }
    const res = await unquarantineUser({
      guild: message.guild,
      targetId,
      actorId: message.author.id,
      reason: `Unquarantined by ${message.author.tag}`,
    });
    await sendReply(
      res.ok
        ? `🔓 **Released** <@${targetId}> from quarantine and restored **${res.restoredRoles}** role(s).`
        : `⚠️ ${res.error}`
    );
    return true;
  }

  if (cmd === 'panic' || cmd === 'lockdown') {
    const turnOn = !sub || ['on', 'enable', 'true'].includes(sub);
    const turnOff = ['off', 'disable', 'false'].includes(sub);
    const enabled = turnOff ? false : turnOn;
    const res = await setPanicModeAction(
      message.guild,
      enabled,
      message.author.id,
      `Triggered by ${message.author.tag}`
    );
    await sendReply(
      enabled
        ? `🚨 **PANIC LOCKDOWN ENABLED** — Locked **${res.lockedChannels}** text channel(s). New joins blocked.`
        : `🟢 **Panic Lockdown Lifted** — Restored **${res.lockedChannels}** channel(s).`
    );
    return true;
  }

  if (cmd === 'lock' || cmd === 'unlock') {
    const targetChannelId = extractDiscordId(args[0]) || message.channelId;
    const targetChannel =
      message.guild.channels.cache.get(targetChannelId) ||
      (await message.guild.channels.fetch(targetChannelId).catch(() => null)) ||
      message.channel;
    const locked = cmd === 'lock';
    const ok = await setChannelLockState(
      targetChannel,
      locked,
      message.author.id,
      `${locked ? 'Locked' : 'Unlocked'} by ${message.author.tag}`
    );
    await sendReply(
      ok
        ? `${locked ? '🔒 Channel locked' : '🔓 Channel unlocked'} (<#${targetChannelId}>).`
        : '❌ Could not update channel lock state.'
    );
    return true;
  }

  if (cmd === 'antiraid') {
    const on = !sub || ['on', 'enable', 'true'].includes(sub);
    const off = ['off', 'disable', 'false'].includes(sub);
    const enabled = off ? false : on;
    localStore.updateData((d) => {
      const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
      s.modules.antiRaidJoinGate = enabled;
      d.guildConfig.securityConfig = s;
    });
    await sendReply(`🛡️ Anti-Raid Join Gate is now **${enabled ? 'ON' : 'OFF'}**.`);
    return true;
  }

  return false;
}
