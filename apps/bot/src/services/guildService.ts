import { Client, Guild, ChannelType, PermissionsBitField, REST, Routes } from 'discord.js';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import {
  invalidateKnowledgeCache,
  invalidateMemoryCache,
  resolveActiveProviderKeys,
} from '@discord-ai/ai';
import { getSlashCommandsPayload } from '../commands/commandRegistry.js';
import { serverKnowledgeService } from './serverKnowledgeService.js';
import { serverStatsService } from './serverStatsService.js';

export interface FormattedDiscordChannel {
  id: string;
  name: string;
  normalizedName: string;
  type: number;
  typeLabel: string;
  parentId: string | null;
  parentName: string | null;
  position: number;
  isText: boolean;
  isVoice: boolean;
  isCategory: boolean;
  isForum: boolean;
  isAnnouncement: boolean;
  topic: string | null;
  botCanView: boolean;
  botCanSend: boolean;
  botCanConnect: boolean;
}

export interface FormattedDiscordRole {
  id: string;
  name: string;
  color: string;
  position: number;
  managed: boolean;
  count: number;
}

const CONFIGURABLE_CHANNEL_TYPES = new Set<number>([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.GuildCategory,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
]);

export function isConfigurableChannelType(type: number): boolean {
  return CONFIGURABLE_CHANNEL_TYPES.has(type);
}

/**
 * Normalizes Discord channel names containing stylized Unicode math fonts or emoji prefixes
 * (e.g. "💬・𝖢𝗁𝖺𝗍" -> "💬・chat", "📚・𝖱𝗎𝗅𝖾𝗌" -> "📚・rules").
 */
export function normalizeChannelLabel(name: string): string {
  return String(name || '')
    .normalize('NFKC')
    .toLowerCase()
    .trim();
}

export function getChannelTypeLabel(type: number): string {
  switch (type) {
    case ChannelType.GuildText:
      return 'text';
    case ChannelType.GuildAnnouncement:
      return 'announcement';
    case ChannelType.GuildVoice:
      return 'voice';
    case ChannelType.GuildStageVoice:
      return 'stage';
    case ChannelType.GuildCategory:
      return 'category';
    case ChannelType.GuildForum:
      return 'forum';
    case ChannelType.GuildMedia:
      return 'media';
    default:
      return `type_${type}`;
  }
}

export function findBestGeneralChannel<
  T extends { id: string; name: string; type: number; botCanView?: boolean; botCanSend?: boolean },
>(channels: T[]): T | null {
  const candidates = channels.filter(
    (c) =>
      (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement) &&
      !normalizeChannelLabel(c.name).startsWith('ticket-') &&
      c.botCanView !== false &&
      c.botCanSend !== false
  );
  if (!candidates.length) return null;

  const exactMatch = candidates.find((c) => {
    const clean = normalizeChannelLabel(c.name).replace(/^[^\p{L}\p{N}]+/gu, '');
    return /^(general|general-chat|chat|lounge|lobby|main)$/i.test(clean);
  });
  if (exactMatch) return exactMatch;

  const partialMatch = candidates.find((c) =>
    /(general|chat|lounge)/i.test(normalizeChannelLabel(c.name))
  );
  return partialMatch || null;
}

export function findBestVoiceChannel<T extends { id: string; name: string; type: number }>(
  channels: T[]
): T | null {
  const vcs = channels.filter(
    (c) => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice
  );
  if (!vcs.length) return null;

  const generalVc = vcs.find((c) => /general/i.test(normalizeChannelLabel(c.name)));
  if (generalVc) return generalVc;

  const publicVc = vcs.find(
    (c) => !/(owner|private|staff|mod|lock)/i.test(normalizeChannelLabel(c.name))
  );
  return publicVc || vcs[0] || null;
}

export interface RawGuildChannelLike {
  id: string;
  name: string;
  type: number;
  parentId?: string | null | undefined;
  position?: number | undefined;
  rawPosition?: number | undefined;
  topic?: string | null | undefined;
  permissionsFor?: ((memberOrRole: any) => { has: (perm: bigint) => boolean } | null) | undefined;
}

export interface RawGuildRoleLike {
  id: string;
  name: string;
  hexColor?: string | undefined;
  color?: number | undefined;
  position: number;
  managed?: boolean | undefined;
  members?: { size: number } | Map<string, any> | Array<any> | undefined;
}

/**
 * Pure helper converting Discord guild channels & roles into category-sorted API structures
 * without omitting text, announcement, forum, media, voice, stage, or category channels.
 */
export function formatGuildChannelsAndRoles(params: {
  channels: RawGuildChannelLike[];
  roles: RawGuildRoleLike[];
  botMember?: any;
}): {
  channels: FormattedDiscordChannel[];
  roles: FormattedDiscordRole[];
} {
  const categoryMap = new Map<string, { name: string; position: number }>();
  for (const ch of params.channels) {
    if (ch.type === ChannelType.GuildCategory) {
      categoryMap.set(ch.id, {
        name: ch.name,
        position: typeof ch.rawPosition === 'number' ? ch.rawPosition : (ch.position ?? 0),
      });
    }
  }

  const formattedChannels: FormattedDiscordChannel[] = [];
  for (const ch of params.channels) {
    if (!isConfigurableChannelType(ch.type)) continue;

    const isVoice = ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice;
    const isCategory = ch.type === ChannelType.GuildCategory;
    const isForum = ch.type === ChannelType.GuildForum || ch.type === ChannelType.GuildMedia;
    const isAnnouncement = ch.type === ChannelType.GuildAnnouncement;
    const isText =
      ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement || isForum;

    let botCanView = true;
    let botCanSend = true;
    let botCanConnect = true;
    if (params.botMember && typeof ch.permissionsFor === 'function') {
      try {
        const perms = ch.permissionsFor(params.botMember);
        if (perms) {
          botCanView = perms.has(PermissionsBitField.Flags.ViewChannel);
          botCanSend = isForum
            ? perms.has(PermissionsBitField.Flags.SendMessagesInThreads) ||
              perms.has(PermissionsBitField.Flags.SendMessages)
            : perms.has(PermissionsBitField.Flags.SendMessages);
          botCanConnect = perms.has(PermissionsBitField.Flags.Connect);
        }
      } catch {
        // leave default true if permissions evaluation unavailable
      }
    }

    const parent = ch.parentId ? categoryMap.get(ch.parentId) : undefined;
    const pos = typeof ch.rawPosition === 'number' ? ch.rawPosition : (ch.position ?? 0);

    formattedChannels.push({
      id: ch.id,
      name: ch.name,
      normalizedName: normalizeChannelLabel(ch.name),
      type: ch.type,
      typeLabel: getChannelTypeLabel(ch.type),
      parentId: ch.parentId ?? null,
      parentName: parent?.name ?? null,
      position: pos,
      isText,
      isVoice,
      isCategory,
      isForum,
      isAnnouncement,
      topic: ch.topic ?? null,
      botCanView,
      botCanSend,
      botCanConnect,
    });
  }

  // Sort identically to Discord channel tree: uncategorized top -> category order -> non-voice before voice -> position
  formattedChannels.sort((a, b) => {
    const aCatPos = a.isCategory
      ? a.position
      : a.parentId
        ? (categoryMap.get(a.parentId)?.position ?? 999)
        : -1;
    const bCatPos = b.isCategory
      ? b.position
      : b.parentId
        ? (categoryMap.get(b.parentId)?.position ?? 999)
        : -1;
    if (aCatPos !== bCatPos) return aCatPos - bCatPos;

    // Put category header immediately before children in the same category
    if (a.isCategory !== b.isCategory) return a.isCategory ? -1 : 1;

    // Text/forum before voice inside the same category (Discord sidebar order)
    if (a.isVoice !== b.isVoice) return a.isVoice ? 1 : -1;

    if (a.position !== b.position) return a.position - b.position;
    return a.name.localeCompare(b.name);
  });

  const formattedRoles: FormattedDiscordRole[] = params.roles
    .filter((r) => r.name !== '@everyone' && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => {
      const mSize =
        r.members && 'size' in r.members
          ? (r.members as { size: number }).size
          : Array.isArray(r.members)
            ? r.members.length
            : 0;
      return {
        id: r.id,
        name: r.name,
        color:
          r.hexColor ||
          (typeof r.color === 'number' ? `#${r.color.toString(16).padStart(6, '0')}` : '#6366f1'),
        position: r.position,
        managed: Boolean(r.managed),
        count: mSize,
      };
    });

  return { channels: formattedChannels, roles: formattedRoles };
}

const lastGuildRestFetchAt = new Map<string, number>();
const inFlightGuildRestFetch = new Map<string, Promise<void>>();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => {
      const t = setTimeout(() => resolve(null), ms);
      t.unref?.();
    }),
  ]);
}

/**
 * Reads guild channels & roles instantaneously from Gateway cache (<1ms) with optional
 * rate-limited, timeout-guarded REST refresh on server switch / manual refresh.
 */
export async function fetchLiveGuildChannelsAndRoles(
  guild: Guild,
  options?: { refreshRest?: boolean; force?: boolean }
): Promise<{
  channels: FormattedDiscordChannel[];
  roles: FormattedDiscordRole[];
}> {
  const needsRest =
    options?.refreshRest &&
    (options?.force ||
      guild.channels.cache.size === 0 ||
      Date.now() - (lastGuildRestFetchAt.get(guild.id) || 0) > 30_000);

  if (needsRest) {
    let job = inFlightGuildRestFetch.get(guild.id);
    if (!job) {
      lastGuildRestFetchAt.set(guild.id, Date.now());
      job = withTimeout(
        Promise.all([
          guild.channels.fetch().catch(() => null),
          guild.roles.fetch().catch(() => null),
          guild.members.me
            ? Promise.resolve(guild.members.me)
            : guild.members.fetchMe().catch(() => null),
        ]).then(() => undefined),
        1800
      )
        .then(() => undefined)
        .finally(() => {
          inFlightGuildRestFetch.delete(guild.id);
        });
      inFlightGuildRestFetch.set(guild.id, job);
    }
    await job;
  }

  const rawChannels: RawGuildChannelLike[] = Array.from(guild.channels.cache.values()).map(
    (c: any) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      parentId: 'parentId' in c ? c.parentId : null,
      position: 'position' in c ? c.position : 0,
      rawPosition: 'rawPosition' in c ? c.rawPosition : 'position' in c ? c.position : 0,
      topic: 'topic' in c ? c.topic : null,
      permissionsFor:
        typeof c.permissionsFor === 'function' ? (m: any) => c.permissionsFor(m) : undefined,
    })
  );

  const rawRoles: RawGuildRoleLike[] = Array.from(guild.roles.cache.values()).map((r) => ({
    id: r.id,
    name: r.name,
    hexColor: r.hexColor,
    position: r.position,
    managed: r.managed,
    members: r.members,
  }));

  return formatGuildChannelsAndRoles({
    channels: rawChannels,
    roles: rawRoles,
    botMember: guild.members.me || undefined,
  });
}

/**
 * Resolves the preferred active Discord guild from localStore -> DISCORD_GUILD_ID env -> first cached guild.
 */
export function resolvePreferredGuild(client: Client): Guild | null {
  const configuredGuildId = localStore.getData().guildConfig.guildId;
  if (configuredGuildId && client.guilds.cache.has(configuredGuildId)) {
    return client.guilds.cache.get(configuredGuildId) || null;
  }

  const envGuildId = process.env['DISCORD_GUILD_ID'];
  if (envGuildId && client.guilds.cache.has(envGuildId)) {
    return client.guilds.cache.get(envGuildId) || null;
  }

  return client.guilds.cache.first() || null;
}

/**
 * Deploys the bot's slash commands to a specific Discord guild cleanly using shared registry.
 */
export async function deployCommandsToGuild(
  client: Client | null,
  guildId: string
): Promise<{ ok: boolean; count: number; guildId: string; error?: string }> {
  const token = client?.token || process.env['DISCORD_TOKEN'];
  const clientId = client?.user?.id || process.env['DISCORD_CLIENT_ID'];

  if (!token || !clientId) {
    return {
      ok: false,
      count: 0,
      guildId,
      error: 'Missing DISCORD_TOKEN or DISCORD_CLIENT_ID for slash command deployment.',
    };
  }

  try {
    const payload = getSlashCommandsPayload();
    const rest = new REST({ version: '10' }).setToken(token);
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: payload });
    return { ok: true, count: payload.length, guildId };
  } catch (err: any) {
    const msg = err?.message || 'Failed to register guild slash commands';
    localStore.appendErrorLog({
      source: 'bot',
      level: 'warn',
      code: 'DEPLOY_COMMANDS_WARN',
      message: msg,
      context: { guildId },
    });
    return { ok: false, count: 0, guildId, error: msg };
  }
}

/**
 * Binds or switches the bot's active guild in localStore & Prisma, prunes stale channel/role IDs
 * from previous servers, auto-detects chat/voice channels, syncs KB/stats, and optionally deploys slash commands.
 */
export async function bindActiveGuild(
  client: Client,
  targetGuild: Guild,
  options?: { deployCommands?: boolean; reason?: string }
): Promise<{
  ok: boolean;
  guildId: string;
  guildName: string;
  switched: boolean;
  channels: FormattedDiscordChannel[];
  roles: FormattedDiscordRole[];
  commandsDeployed: boolean;
}> {
  const prevGuildId = localStore.getData().guildConfig.guildId;
  const switched = prevGuildId !== targetGuild.id;

  const { channels, roles } = await fetchLiveGuildChannelsAndRoles(targetGuild, {
    refreshRest: switched || targetGuild.channels.cache.size === 0,
  });
  const validChannelIds = new Set(channels.map((c) => c.id));
  const validRoleIds = new Set(roles.map((r) => r.id));

  const bestGeneral = findBestGeneralChannel(channels);
  const bestVoice = findBestVoiceChannel(channels);

  localStore.updateData((data) => {
    const cfg = data.guildConfig;
    cfg.guildId = targetGuild.id;
    cfg.guildName = targetGuild.name;
    cfg.voiceGuildId = targetGuild.id;

    // Validate existing channel bindings against target guild; clear stale IDs from removed servers
    if (!cfg.generalChannelId || !validChannelIds.has(cfg.generalChannelId)) {
      cfg.generalChannelId = bestGeneral?.id || null;
    }
    if (cfg.supportCategoryId && !validChannelIds.has(cfg.supportCategoryId)) {
      cfg.supportCategoryId = null;
    }
    if (cfg.transcriptsChannelId && !validChannelIds.has(cfg.transcriptsChannelId)) {
      cfg.transcriptsChannelId = null;
    }
    if (cfg.modLogsChannelId && !validChannelIds.has(cfg.modLogsChannelId)) {
      cfg.modLogsChannelId = null;
    }
    if (!cfg.voiceChannelId || !validChannelIds.has(cfg.voiceChannelId)) {
      cfg.voiceChannelId = bestVoice?.id || null;
    }

    cfg.serverKbChannelIds = (cfg.serverKbChannelIds || []).filter((id) => validChannelIds.has(id));
    cfg.staffRoleIds = (cfg.staffRoleIds || []).filter((id) => validRoleIds.has(id));

    // Prune channel policies from old guilds that don't exist in this guild
    cfg.channelConfigs = (cfg.channelConfigs || []).filter((cc) =>
      validChannelIds.has(cc.channelId)
    );

    if (cfg.generalChannelId) {
      const genCh = channels.find((c) => c.id === cfg.generalChannelId);
      const existingGen = cfg.channelConfigs.find((c) => c.channelId === cfg.generalChannelId);
      if (!existingGen && genCh) {
        cfg.channelConfigs.push({
          id: `ch_${genCh.id}`,
          channelId: genCh.id,
          channelName: `#${genCh.name}`,
          mode: 'SMART_CONVERSATION',
          cooldownSeconds: 2,
          maxConcurrent: 3,
          humorLevel: 'balanced',
          replyLength: 'short',
          ignoreRoleIds: [],
          streamingEnabled: true,
        });
      }
    }

    if (cfg.statsConfig) {
      cfg.statsConfig.trackedRoleIds = (cfg.statsConfig.trackedRoleIds || []).filter((id) =>
        validRoleIds.has(id)
      );
      cfg.statsConfig.counterChannels = (cfg.statsConfig.counterChannels || []).filter((c) =>
        validChannelIds.has(c.channelId)
      );
    }

    if (cfg.securityConfig) {
      if (
        cfg.securityConfig.logsChannelId &&
        !validChannelIds.has(cfg.securityConfig.logsChannelId)
      ) {
        cfg.securityConfig.logsChannelId = null;
      }
      if (
        cfg.securityConfig.quarantineRoleId &&
        !validRoleIds.has(cfg.securityConfig.quarantineRoleId)
      ) {
        cfg.securityConfig.quarantineRoleId = null;
      }
    }

    for (const doc of data.knowledgeDocuments || []) {
      if (!doc.guildId || doc.guildId === 'default-guild') {
        doc.guildId = targetGuild.id;
      }
    }
    for (const prod of data.products || []) {
      if (!prod.guildId || prod.guildId === 'default-guild') {
        prod.guildId = targetGuild.id;
      }
    }

    if (switched || (data.voiceRuntime.guildId && data.voiceRuntime.guildId !== targetGuild.id)) {
      const targetVc = cfg.voiceChannelId
        ? channels.find((c) => c.id === cfg.voiceChannelId)
        : null;
      data.voiceRuntime = {
        ...data.voiceRuntime,
        status: 'disconnected',
        guildId: targetGuild.id,
        channelId: cfg.voiceChannelId || null,
        channelName: targetVc?.name || null,
        activeSpeakers: [],
        lastError: null,
        updatedAt: new Date().toISOString(),
      };
    }
  });

  const store = localStore.getData();
  const keys = resolveActiveProviderKeys(store.guildConfig.aiProviderConfig);

  void withDbFallback(
    () =>
      prisma.guildConfig.upsert({
        where: { guildId: targetGuild.id },
        update: {
          guildName: targetGuild.name,
          generalChannelId: store.guildConfig.generalChannelId || null,
        },
        create: {
          guildId: targetGuild.id,
          guildName: targetGuild.name,
          generalChannelId: store.guildConfig.generalChannelId || null,
          aiProviderConfig: {
            create: {
              providerName: keys.geminiKey ? 'gemini' : 'openai',
              baseUrl: process.env['DEFAULT_AI_BASE_URL'] || 'https://openrouter.ai/api/v1',
              modelId: store.guildConfig.aiProviderConfig.modelId,
            },
          },
        },
      }),
    () => undefined
  );

  invalidateKnowledgeCache();
  invalidateMemoryCache();

  if (store.guildConfig.serverKbAutoSync !== false) {
    void serverKnowledgeService.syncGuildNow(targetGuild.id).catch(() => {});
  }
  void serverStatsService.refreshSnapshot(targetGuild.id, false).catch(() => {});

  let commandsDeployed = false;
  const shouldDeploy =
    options?.deployCommands === true || (options?.deployCommands !== false && switched);
  if (shouldDeploy) {
    const dep = await deployCommandsToGuild(client, targetGuild.id);
    commandsDeployed = dep.ok;
  }

  return {
    ok: true,
    guildId: targetGuild.id,
    guildName: targetGuild.name,
    switched,
    channels,
    roles,
    commandsDeployed,
  };
}
