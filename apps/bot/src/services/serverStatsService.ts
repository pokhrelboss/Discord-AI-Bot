import { Client, Guild, ChannelType, Events } from 'discord.js';
import { localStore, StatsCounterChannelConfig, ServerStatsSnapshot } from '@discord-ai/db';

/**
 * Pure renderer for counter channel names cleanly obeying Discord's 100-char channel name cap.
 */
export function renderCounterChannelName(
  template: string,
  value: number,
  roleName?: string | null
): string {
  return template
    .replace(/\{count\}/gi, value.toLocaleString())
    .replace(/\{role\}/gi, roleName || 'Role')
    .trim()
    .slice(0, 95);
}

/**
 * Computes member, presence, voice, and role counts cleanly from a cached member list.
 * Testable purely without a live Discord socket.
 */
export function computeGuildMetrics(params: {
  guildId: string;
  guildName: string;
  reportedMemberCount: number;
  members: Array<{
    isBot: boolean;
    presenceStatus?: string | null;
    inVoice: boolean;
    roleIds: string[];
  }>;
  roles: Array<{ id: string; name: string; hexColor: string; position: number; managed: boolean }>;
  channels: Array<{ type: number }>;
}): Omit<ServerStatsSnapshot, 'rateLimitEvents' | 'nextAllowedChannelEditAt' | 'updatedAt'> {
  let humans = 0;
  let bots = 0;
  let onlineMembers = 0;
  let voiceMembers = 0;
  const roleCountMap = new Map<string, number>();

  for (const m of params.members) {
    if (m.isBot) bots += 1;
    else humans += 1;

    if (m.presenceStatus && m.presenceStatus !== 'offline' && m.presenceStatus !== 'invisible') {
      onlineMembers += 1;
    }
    if (m.inVoice && !m.isBot) {
      voiceMembers += 1;
    }
    for (const rId of m.roleIds) {
      roleCountMap.set(rId, (roleCountMap.get(rId) || 0) + 1);
    }
  }

  const totalMembers = Math.max(params.reportedMemberCount || 0, params.members.length);
  // If Gateway members cache wasn't full, estimate humans gracefully while keeping exact counts if full
  if (params.members.length < totalMembers && totalMembers > humans + bots) {
    humans = Math.max(0, totalMembers - bots);
  }

  const roleCounts = params.roles
    .filter((r) => r.name !== '@everyone' && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({
      roleId: r.id,
      name: r.name,
      color: r.hexColor || '#6366f1',
      count: roleCountMap.get(r.id) || 0,
      position: r.position,
    }));

  const textChannelCount = params.channels.filter(
    (c) => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement
  ).length;
  const voiceChannelCount = params.channels.filter(
    (c) => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice
  ).length;
  const categoryCount = params.channels.filter((c) => c.type === ChannelType.GuildCategory).length;

  return {
    guildId: params.guildId,
    guildName: params.guildName,
    totalMembers,
    humans,
    bots,
    onlineMembers,
    voiceMembers,
    channelCount: params.channels.length,
    textChannelCount,
    voiceChannelCount,
    categoryCount,
    roleCounts,
  };
}

export class ServerStatsService {
  private static instance: ServerStatsService;
  private client: Client | null = null;
  private lastMemberFetchAt = new Map<string, number>();
  private lastChannelEditAt = new Map<string, number>();
  private rateLimitUntil = 0;
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private periodicTimer: NodeJS.Timeout | null = null;
  private initialized = false;

  private constructor() {}

  public static getInstance(): ServerStatsService {
    if (!ServerStatsService.instance) {
      ServerStatsService.instance = new ServerStatsService();
    }
    return ServerStatsService.instance;
  }

  public init(client: Client): void {
    this.client = client;
    if (this.initialized) return;
    this.initialized = true;

    const scheduleSnapshot = (guildId?: string | null) => {
      if (!guildId) return;
      const existing = this.debounceTimers.get(guildId);
      if (existing) clearTimeout(existing);
      const t = setTimeout(() => {
        this.debounceTimers.delete(guildId);
        void this.refreshSnapshot(guildId, false);
      }, 2500);
      t.unref();
    };

    client.on(Events.GuildMemberAdd, (m) => scheduleSnapshot(m.guild.id));
    client.on(Events.GuildMemberRemove, (m) => scheduleSnapshot(m.guild.id));
    client.on(Events.GuildMemberUpdate, (_o, m) => scheduleSnapshot(m.guild.id));
    client.on(Events.PresenceUpdate, (_o, n) => scheduleSnapshot(n.guild?.id));
    client.on(Events.VoiceStateUpdate, (_o, n) => scheduleSnapshot(n.guild.id));

    this.armPeriodicTimer();
  }

  public armPeriodicTimer(): void {
    if (this.periodicTimer) clearInterval(this.periodicTimer);
    const intervalMin = Math.max(
      5,
      localStore.getData().guildConfig.statsConfig?.updateIntervalMinutes || 10
    );
    this.periodicTimer = setInterval(
      () => {
        const cfg = localStore.getData().guildConfig;
        if (cfg.guildId && cfg.statsConfig?.enabled !== false) {
          void this.refreshSnapshot(cfg.guildId, true);
        }
      },
      intervalMin * 60 * 1000
    );
    this.periodicTimer.unref();
  }

  public async refreshSnapshot(
    guildId: string,
    syncChannels = false
  ): Promise<{
    snapshot: ServerStatsSnapshot | null;
    channelSyncReport: Array<{ channelId: string; status: string; newName?: string }>;
  }> {
    if (!this.client) {
      return { snapshot: localStore.getData().serverStatsSnapshot || null, channelSyncReport: [] };
    }

    const guild = await this.client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
      return { snapshot: localStore.getData().serverStatsSnapshot || null, channelSyncReport: [] };
    }

    // Fetch guild members cleanly at most once per 10 minutes to respect Gateway opcode limits
    const lastFetch = this.lastMemberFetchAt.get(guildId) || 0;
    if (guild.members.cache.size < guild.memberCount && Date.now() - lastFetch > 10 * 60 * 1000) {
      this.lastMemberFetchAt.set(guildId, Date.now());
      await guild.members.fetch({ withPresences: true }).catch(() => {
        // Fallback smoothly if GuildMembers / GuildPresences privileged intent isn't granted
        return guild.members.fetch().catch(() => null);
      });
    }

    const membersArr = Array.from(guild.members.cache.values()).map((m) => ({
      isBot: Boolean(m.user?.bot),
      presenceStatus: m.presence?.status || 'offline',
      inVoice: Boolean(m.voice?.channelId),
      roleIds: Array.from(m.roles.cache.keys()),
    }));

    const rolesArr = Array.from(guild.roles.cache.values()).map((r) => ({
      id: r.id,
      name: r.name,
      hexColor: r.hexColor,
      position: r.position,
      managed: r.managed,
    }));

    const channelsArr = Array.from(guild.channels.cache.values()).map((c) => ({
      type: c.type,
    }));

    const metrics = computeGuildMetrics({
      guildId: guild.id,
      guildName: guild.name,
      reportedMemberCount: guild.memberCount,
      members: membersArr,
      roles: rolesArr,
      channels: channelsArr,
    });

    const prevSnap = localStore.getData().serverStatsSnapshot;
    const snapshot: ServerStatsSnapshot = {
      ...metrics,
      rateLimitEvents: prevSnap?.rateLimitEvents || 0,
      nextAllowedChannelEditAt:
        this.rateLimitUntil > Date.now() ? new Date(this.rateLimitUntil).toISOString() : null,
      updatedAt: new Date().toISOString(),
    };

    localStore.updateDataDeferred((d) => {
      d.serverStatsSnapshot = snapshot;
    });

    const channelSyncReport: Array<{ channelId: string; status: string; newName?: string }> = [];
    if (syncChannels) {
      const report = await this.syncConfiguredChannels(guild, snapshot);
      channelSyncReport.push(...report);
    }

    return { snapshot, channelSyncReport };
  }

  private resolveMetricValue(
    counter: StatsCounterChannelConfig,
    snapshot: ServerStatsSnapshot
  ): { value: number; roleName?: string | null } {
    switch (counter.type) {
      case 'total_members':
        return { value: snapshot.totalMembers };
      case 'humans':
        return { value: snapshot.humans };
      case 'bots':
        return { value: snapshot.bots };
      case 'online_members':
        return { value: snapshot.onlineMembers };
      case 'voice_members':
        return { value: snapshot.voiceMembers };
      case 'role_count': {
        const r = snapshot.roleCounts.find((x) => x.roleId === counter.roleId);
        return { value: r?.count ?? 0, roleName: r?.name || 'Role' };
      }
      default:
        return { value: snapshot.totalMembers };
    }
  }

  /**
   * Respects Discord's strict 2-channel-edits-per-10-minutes limit with per-channel cooldown >= 330s,
   * strict change-only diffs, sequential stagger, and 429 Retry-After handling.
   */
  private async syncConfiguredChannels(
    guild: Guild,
    snapshot: ServerStatsSnapshot
  ): Promise<Array<{ channelId: string; status: string; newName?: string }>> {
    const store = localStore.getData();
    const cfg = store.guildConfig.statsConfig;
    if (!cfg?.enabled || !Array.isArray(cfg.counterChannels) || cfg.counterChannels.length === 0) {
      return [];
    }

    const now = Date.now();
    if (now < this.rateLimitUntil) {
      return cfg.counterChannels.map((c) => ({
        channelId: c.channelId,
        status: 'rate_limit_backoff',
      }));
    }

    // Never allow faster than 330s (5.5 min) per channel to guarantee zero Discord 2-per-10m bans
    const cooldownMs = Math.max(330_000, (cfg.perChannelCooldownSeconds || 330) * 1000);
    const report: Array<{ channelId: string; status: string; newName?: string }> = [];

    for (const counter of cfg.counterChannels) {
      if (!counter.enabled || !counter.channelId) {
        report.push({ channelId: counter.channelId, status: 'disabled' });
        continue;
      }

      const channel = guild.channels.cache.get(counter.channelId);
      if (!channel || !('setName' in channel)) {
        report.push({ channelId: counter.channelId, status: 'channel_missing' });
        continue;
      }

      const { value, roleName } = this.resolveMetricValue(counter, snapshot);
      const renderedName = renderCounterChannelName(
        counter.template || 'Members: {count}',
        value,
        roleName
      );

      // Zero REST request if name didn't change
      if (channel.name === renderedName) {
        localStore.updateDataDeferred((d) => {
          const item = d.guildConfig.statsConfig?.counterChannels.find((x) => x.id === counter.id);
          if (item) {
            item.lastValue = value;
            item.channelName = channel.name;
          }
        });
        report.push({ channelId: counter.channelId, status: 'unchanged', newName: renderedName });
        continue;
      }

      const lastEdit = this.lastChannelEditAt.get(counter.channelId) || 0;
      if (Date.now() - lastEdit < cooldownMs) {
        report.push({
          channelId: counter.channelId,
          status: 'cooldown_skipped',
          newName: renderedName,
        });
        continue;
      }

      try {
        await (channel as any).setName(renderedName, 'Discord AI Bot Server Stats Counter');
        const ts = new Date().toISOString();
        this.lastChannelEditAt.set(counter.channelId, Date.now());
        localStore.updateDataDeferred((d) => {
          const item = d.guildConfig.statsConfig?.counterChannels.find((x) => x.id === counter.id);
          if (item) {
            item.lastUpdatedAt = ts;
            item.lastValue = value;
            item.channelName = renderedName;
          }
        });
        report.push({ channelId: counter.channelId, status: 'updated', newName: renderedName });
        // Stagger edits cleanly to avoid bucket bursts
        await new Promise((r) => setTimeout(r, 1500));
      } catch (err: any) {
        const isRateLimit = err?.status === 429 || /rate\s*limit/i.test(err?.message || '');
        if (isRateLimit) {
          const retryMs = err?.retryAfter ? err.retryAfter * 1000 : 330_000;
          this.rateLimitUntil = Date.now() + retryMs;
          localStore.updateDataDeferred((d) => {
            if (d.serverStatsSnapshot) {
              d.serverStatsSnapshot.rateLimitEvents += 1;
              d.serverStatsSnapshot.nextAllowedChannelEditAt = new Date(
                this.rateLimitUntil
              ).toISOString();
            }
          });
          localStore.appendErrorLog({
            source: 'discord_rate_limit',
            level: 'warn',
            code: 'STATS_CHANNEL_429',
            message: `Discord channel rename rate limit hit on #${channel.name}; backing off ${Math.round(retryMs / 1000)}s`,
            context: { channelId: counter.channelId },
          });
          report.push({ channelId: counter.channelId, status: 'rate_limited' });
          break;
        }
        localStore.appendErrorLog({
          source: 'stats',
          level: 'error',
          code: 'STATS_CHANNEL_EDIT_ERROR',
          message: err?.message || 'Failed updating stats channel',
          context: { channelId: counter.channelId },
        });
        report.push({ channelId: counter.channelId, status: 'error' });
      }
    }

    return report;
  }
}

export const serverStatsService = ServerStatsService.getInstance();
