import { Client, Guild, ChannelType, PermissionsBitField, Events } from 'discord.js';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import { invalidateKnowledgeCache } from '@discord-ai/ai';
import { voiceSessionManager } from '../voice/voiceSessionManager.js';
import { isPublicKnowledgeChannel } from './knowledgePrivacy.js';
import { scrubSecretsFromText } from '@discord-ai/security';

const SERVER_KB_DOC_ID = 'kb2_server_live_context';

/**
 * Pure helper to build a deterministic, compact approved Discord Server snapshot document.
 * Safe for unit testing without live Discord REST calls.
 */
export function formatServerContextMarkdown(input: {
  guildName: string;
  guildId: string;
  memberCount: number;
  channels: Array<{ name: string; type: string; topic?: string | null }>;
  roles: Array<{ name: string; count?: number }>;
  staffNames: string[];
  rulesAndAnnouncements: Array<{ channelName: string; snippets: string[] }>;
}): string {
  const lines: string[] = [];
  lines.push(`Server Name: ${input.guildName} (ID: ${input.guildId})`);
  lines.push(`Total Members: ~${input.memberCount}`);

  if (input.staffNames.length > 0) {
    lines.push(`Identified Server Staff / Moderators: ${input.staffNames.slice(0, 15).join(', ')}`);
  }

  if (input.roles.length > 0) {
    const roleText = input.roles
      .slice(0, 40)
      .map((r) => (typeof r.count === 'number' ? `${r.name} (${r.count})` : r.name))
      .join(', ');
    lines.push(`Server Roles: ${roleText}`);
  }

  if (input.channels.length > 0) {
    lines.push(
      `Public Channels:\n${input.channels
        .slice(0, 100)
        .map((c) => `- #${c.name} [${c.type}]${c.topic ? `: ${c.topic.slice(0, 100)}` : ''}`)
        .join('\n')}`
    );
  }

  for (const section of input.rulesAndAnnouncements) {
    if (section.snippets.length > 0) {
      lines.push(
        `Latest from #${section.channelName}:\n${section.snippets
          .slice(0, 5)
          .map((s) => `• ${s}`)
          .join('\n')}`
      );
    }
  }

  return lines.join('\n\n');
}

export class ServerKnowledgeService {
  private static instance: ServerKnowledgeService;
  private client: Client | null = null;
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private initialized = false;

  private constructor() {}

  public static getInstance(): ServerKnowledgeService {
    if (!ServerKnowledgeService.instance) {
      ServerKnowledgeService.instance = new ServerKnowledgeService();
    }
    return ServerKnowledgeService.instance;
  }

  public init(client: Client): void {
    this.client = client;
    if (this.initialized) return;
    this.initialized = true;

    const triggerDebounced = (guild: Guild | null | undefined) => {
      if (!guild) return;
      const cfg = localStore.getData().guildConfig;
      if (cfg.serverKbAutoSync === false) return;
      this.scheduleSync(guild.id);
    };

    client.on(Events.ChannelCreate, (ch: any) => triggerDebounced(ch.guild));
    client.on(Events.ChannelUpdate, (_o: any, ch: any) => triggerDebounced(ch.guild));
    client.on(Events.ChannelDelete, (ch: any) => triggerDebounced(ch.guild));
    client.on(Events.GuildRoleCreate, (r) => triggerDebounced(r.guild));
    client.on(Events.GuildRoleUpdate, (_o, r) => triggerDebounced(r.guild));
    client.on(Events.GuildRoleDelete, (r) => triggerDebounced(r.guild));
    client.on(Events.GuildUpdate, (_o, g) => triggerDebounced(g));

    // Watch configured rules/announcements/FAQ channels for automatic KB updates
    client.on(Events.MessageCreate, (msg) => {
      if (!msg.guildId || !msg.guild) return;
      if (msg.content.startsWith('/')) return;
      const cfg = localStore.getData().guildConfig;
      if (cfg.serverKbAutoSync === false) return;

      const watchedIds = cfg.serverKbChannelIds || [];
      const chName = String((msg.channel as any)?.name || '').normalize('NFKC');
      const isWatchedChannel =
        watchedIds.includes(msg.channelId) ||
        /\b(rules|announcements?|faq|updates?|news|changelog|status)\b/i.test(chName);

      if (isWatchedChannel) {
        this.scheduleSync(msg.guildId);
      }
    });
  }

  public scheduleSync(guildId: string, delayMs = 4000): void {
    const existing = this.debounceTimers.get(guildId);
    if (existing) clearTimeout(existing);
    const t = setTimeout(() => {
      this.debounceTimers.delete(guildId);
      void this.syncGuildNow(guildId).catch((err) => {
        localStore.appendErrorLog({
          source: 'bot',
          level: 'warn',
          code: 'SERVER_KB_SYNC_WARN',
          message: err?.message || 'Background server KB sync warning',
          context: { guildId },
        });
      });
    }, delayMs);
    t.unref();
  }

  public getCompactVoiceContext(guildId: string): string {
    const store = localStore.getData();
    const doc = store.knowledgeDocuments.find(
      (d) =>
        d.id === SERVER_KB_DOC_ID &&
        d.guildId === guildId &&
        d.status === 'PUBLISHED' &&
        d.visibility === 'public' &&
        !d.isStale &&
        d.approvalStatus !== 'ARCHIVED'
    );
    if (doc?.content) {
      return doc.content.slice(0, 1800);
    }
    const guild = this.client?.guilds.cache.get(guildId);
    if (!guild) return '';
    return `Server Name: ${guild.name} (~${guild.memberCount} members). Public channels: ${guild.channels.cache
      .filter(
        (c) =>
          isPublicKnowledgeChannel(c) &&
          (c.type === ChannelType.GuildText ||
            c.type === ChannelType.GuildAnnouncement ||
            c.type === ChannelType.GuildForum ||
            c.type === ChannelType.GuildVoice)
      )
      .map((c) => `#${c.name}`)
      .slice(0, 40)
      .join(', ')}`;
  }

  public async syncGuildNow(guildId: string): Promise<{
    ok: boolean;
    documentId: string;
    status: string;
    channelsIndexed: number;
    rolesIndexed: number;
    error?: string;
  }> {
    if (!this.client) {
      return {
        ok: false,
        documentId: SERVER_KB_DOC_ID,
        status: 'offline',
        channelsIndexed: 0,
        rolesIndexed: 0,
        error: 'Bot client offline',
      };
    }

    const guild = await this.client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
      return {
        ok: false,
        documentId: SERVER_KB_DOC_ID,
        status: 'not_found',
        channelsIndexed: 0,
        rolesIndexed: 0,
        error: 'Guild not found',
      };
    }

    await guild.channels.fetch().catch(() => null);
    await guild.roles.fetch().catch(() => null);

    const store = localStore.getData();
    const cfg = store.guildConfig;
    const supportCatId = cfg.supportCategoryId;
    const staffRoleIds = cfg.staffRoleIds || [];
    const watchedIds = new Set(cfg.serverKbChannelIds || []);

    const publicChannels: Array<{
      id: string;
      name: string;
      type: string;
      topic?: string | null;
      raw: any;
    }> = [];
    for (const [, ch] of guild.channels.cache) {
      if (!isPublicKnowledgeChannel(ch)) continue;
      if (ch.name.startsWith('ticket-')) continue;
      if (supportCatId && 'parentId' in ch && ch.parentId === supportCatId) continue;

      if (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement) {
        publicChannels.push({
          id: ch.id,
          name: ch.name,
          type: ch.type === ChannelType.GuildAnnouncement ? 'announcement' : 'text',
          topic: 'topic' in ch ? ch.topic : null,
          raw: ch,
        });
      } else if (ch.type === ChannelType.GuildForum || ch.type === ChannelType.GuildMedia) {
        publicChannels.push({
          id: ch.id,
          name: ch.name,
          type: 'forum',
          topic: 'topic' in ch ? ch.topic : null,
          raw: ch,
        });
      } else if (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice) {
        publicChannels.push({
          id: ch.id,
          name: ch.name,
          type: 'voice',
          topic: null,
          raw: ch,
        });
      }
    }

    const roles = Array.from(guild.roles.cache.values())
      .filter((r) => r.name !== '@everyone' && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({
        name: r.name,
        count: r.members.size,
      }));

    // Collect staff usernames safely from cache
    const staffSet = new Set<string>();
    for (const [, m] of guild.members.cache) {
      if (m.user.bot) continue;
      const hasStaffRole = staffRoleIds.some((rid) => m.roles.cache.has(rid));
      const isMod =
        m.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
        m.permissions.has(PermissionsBitField.Flags.ModerateMembers);
      if (hasStaffRole || isMod) {
        staffSet.add(m.displayName || m.user.username);
      }
    }

    // Collect snippets from watched or rules/announcements/faq text channels (with Unicode normalization)
    const rulesAndAnnouncements: Array<{ channelName: string; snippets: string[] }> = [];
    for (const c of publicChannels) {
      const normalizedName = c.name.normalize('NFKC');
      const isTarget =
        watchedIds.has(c.id) ||
        /\b(rules|announcements?|faq|info|about|changelog|status)\b/i.test(normalizedName);
      if (!isTarget || !('messages' in c.raw)) continue;
      try {
        const msgs = await c.raw.messages.fetch({ limit: 5 });
        const snippets = Array.from(msgs.values() as Iterable<any>)
          .reverse()
          .map((m) => (m.content || '').replace(/\s+/g, ' ').trim())
          .filter((txt) => txt.length > 0 && !txt.startsWith('/'))
          .map((txt) => scrubSecretsFromText(txt).slice(0, 260));
        if (snippets.length > 0) {
          rulesAndAnnouncements.push({ channelName: c.name, snippets });
        }
      } catch {
        // Channel may deny history view; skip safely
      }
    }

    const markdown = scrubSecretsFromText(
      formatServerContextMarkdown({
        guildName: guild.name,
        guildId: guild.id,
        memberCount: guild.memberCount,
        channels: publicChannels.map((c) => ({
          name: c.name,
          type: c.type,
          topic: c.topic ?? null,
        })),
        roles,
        staffNames: Array.from(staffSet),
        rulesAndAnnouncements,
      })
    );

    const autoApprove = cfg.serverKbAutoApprove !== false;
    const nowIso = new Date().toISOString();
    const targetStatus = autoApprove ? 'PUBLISHED' : 'PENDING_REVIEW';
    const targetApproval = autoApprove ? 'APPROVED' : 'PENDING';

    localStore.updateData((d) => {
      d.guildConfig.lastServerKbSyncAt = nowIso;
      const idx = d.knowledgeDocuments.findIndex((x) => x.id === SERVER_KB_DOC_ID);
      if (idx >= 0) {
        const prev = d.knowledgeDocuments[idx]!;
        prev.guildId = guild.id;
        prev.title = `Server Info, Channels, Roles, Rules & Staff (${guild.name})`;
        prev.topic = 'server_context';
        prev.content = markdown;
        prev.status = targetStatus as any;
        prev.approvalStatus = targetApproval;
        prev.visibility = 'public';
        prev.sourceType = 'discord_server_sync';
        prev.verifiedAt = nowIso;
        prev.isStale = false;
        prev.version = (prev.version || 1) + 1;
        prev.updatedAt = nowIso;
      } else {
        d.knowledgeDocuments.unshift({
          id: SERVER_KB_DOC_ID,
          guildId: guild.id,
          topic: 'server_context',
          title: `Server Info, Channels, Roles, Rules & Staff (${guild.name})`,
          content: markdown,
          aliases: ['server rules', 'channels', 'roles', 'staff', 'announcements', 'server info'],
          sourceType: 'discord_server_sync',
          sourceUrl: null,
          product: null,
          tags: ['server', 'rules', 'channels', 'roles', 'staff', 'announcements', 'faq'],
          status: targetStatus as any,
          approvalStatus: targetApproval,
          visibility: 'public',
          owner: 'discord_auto_sync',
          verifiedAt: nowIso,
          isStale: false,
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    });

    invalidateKnowledgeCache();
    if (autoApprove) {
      voiceSessionManager.pushServerContextUpdate(markdown);
    }

    void withDbFallback(
      () =>
        prisma.knowledgeDocument.upsert({
          where: { id: SERVER_KB_DOC_ID },
          update: {
            guildId: guild.id,
            title: `Server Info, Channels, Roles, Rules & Staff (${guild.name})`,
            topic: 'server_context',
            content: markdown,
            status: targetStatus as any,
            approvalStatus: targetApproval,
            verifiedAt: new Date(nowIso),
            isStale: false,
            version: { increment: 1 },
          },
          create: {
            id: SERVER_KB_DOC_ID,
            guildId: guild.id,
            topic: 'server_context',
            title: `Server Info, Channels, Roles, Rules & Staff (${guild.name})`,
            content: markdown,
            aliases: ['server rules', 'channels', 'roles', 'staff', 'announcements', 'server info'],
            sourceType: 'discord_server_sync',
            visibility: 'public',
            status: targetStatus as any,
            approvalStatus: targetApproval,
            tags: ['server', 'rules', 'channels', 'roles', 'staff', 'announcements', 'faq'],
            verifiedAt: new Date(nowIso),
            isStale: false,
          },
        }),
      () => undefined
    );

    return {
      ok: true,
      documentId: SERVER_KB_DOC_ID,
      status: targetStatus,
      channelsIndexed: publicChannels.length,
      rolesIndexed: roles.length,
    };
  }
}

export const serverKnowledgeService = ServerKnowledgeService.getInstance();
