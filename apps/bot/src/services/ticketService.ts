import {
  AttachmentBuilder,
  ChannelType,
  Client,
  Guild,
  GuildMember,
  Message,
  TextChannel,
  ThreadChannel,
  User,
} from 'discord.js';
import {
  prisma,
  localStore,
  withDbFallback,
  createDefaultTicketConfig,
  TicketStatus,
  TicketCategory,
  TicketPriority,
  TicketSystemConfig,
  TicketPanelConfig,
  TicketCategoryConfig,
  TicketTranscriptMessage,
} from '@discord-ai/db';
import { isBotOwner } from '@discord-ai/shared';
import { aiOrchestrator, memoryService } from '@discord-ai/ai';
import {
  buildTicketChannelOverwrites,
  buildTicketTranscript,
  createCloseConfirmButtons,
  createCloseRequestButtons,
  createCloseRequestEmbed,
  createRatingButtons,
  createStaffHandoverEmbed,
  createSupportPanelComponents,
  createSupportPanelEmbed,
  createTicketClosedEmbed,
  createTicketControlRows,
  createTicketRatingPromptEmbed,
  createTicketTranscriptLogEmbed,
  createTicketWelcomeEmbed,
  formatTicketChannelName,
  isTicketStaffMember,
} from '@discord-ai/discord';

const ACTIVE_TICKET_STATUSES = [
  'NEW',
  'AI_ACTIVE',
  'WAITING_CUSTOMER',
  'ESCALATION_REQUESTED',
  'STAFF_CLAIMED',
  'REOPENED',
] as const;

type TicketChannelTarget = TextChannel | ThreadChannel;

function isThreadChannel(ch: any): ch is ThreadChannel {
  return Boolean(ch?.isThread?.());
}

let maintenanceTimer: NodeJS.Timeout | null = null;

export function getTicketSystemConfig(): TicketSystemConfig {
  const defaults = createDefaultTicketConfig();
  const raw = localStore.getData().guildConfig.ticketConfig;
  if (!raw) return defaults;
  return {
    ...defaults,
    ...raw,
    blacklistedUserIds: Array.isArray(raw.blacklistedUserIds) ? raw.blacklistedUserIds : [],
    blacklistedRoleIds: Array.isArray(raw.blacklistedRoleIds) ? raw.blacklistedRoleIds : [],
    categories:
      Array.isArray(raw.categories) && raw.categories.length > 0
        ? raw.categories
        : defaults.categories,
    panels:
      Array.isArray(raw.panels) && raw.panels.length > 0
        ? raw.panels
        : defaults.panels,
  };
}

export function getPanelConfig(panelId?: string | null): TicketPanelConfig {
  const cfg = getTicketSystemConfig();
  const panels = cfg.panels || [];
  if (panelId && panelId !== 'default') {
    const found = panels.find((p) => p.id === panelId);
    if (found) return found;
  }
  const primary = panels[0];
  if (primary) return primary;
  return {
    id: 'default',
    name: 'Main Support Panel',
    title: cfg.panelTitle,
    description: cfg.panelDescription,
    color: cfg.panelColor,
    buttonLabel: 'Open Support Ticket',
    buttonEmoji: '🎫',
    displayStyle: 'dropdown_and_button',
    websiteUrl: cfg.websiteUrl ?? null,
    websiteButtonLabel: cfg.websiteButtonLabel ?? 'Visit Website',
    supportCategoryId: localStore.getData().guildConfig.supportCategoryId ?? null,
    closedCategoryId: cfg.closedCategoryId ?? null,
    categoryIds: [],
    publishedLocations: [],
  };
}

export function getPanelCategories(panel?: TicketPanelConfig): TicketCategoryConfig[] {
  const cfg = getTicketSystemConfig();
  const enabled = cfg.categories.filter((c) => c.enabled !== false);
  if (!panel?.categoryIds || panel.categoryIds.length === 0) {
    return enabled;
  }
  const filtered = enabled.filter((c) => panel.categoryIds.includes(c.id));
  return filtered.length > 0 ? filtered : enabled;
}

export function isUserBlacklistedFromTickets(
  userId: string,
  member?: GuildMember | null
): { blacklisted: boolean; reason?: string } {
  if (isBotOwner(userId)) return { blacklisted: false };
  const cfg = getTicketSystemConfig();
  if ((cfg.blacklistedUserIds || []).includes(userId)) {
    return { blacklisted: true, reason: 'Your account is blacklisted from opening support tickets.' };
  }
  const blockedRoles = new Set(cfg.blacklistedRoleIds || []);
  const cache: any = member?.roles?.cache;
  if (blockedRoles.size > 0 && cache) {
    const hasBlockedRole =
      typeof cache.has === 'function'
        ? Array.from(blockedRoles).some((r) => cache.has(r))
        : typeof cache.some === 'function'
          ? cache.some((r: any) => blockedRoles.has(r.id))
          : false;
    if (hasBlockedRole) {
      return { blacklisted: true, reason: 'One of your roles is restricted from opening support tickets.' };
    }
  }
  return { blacklisted: false };
}

export function getClaimedStaffId(ticket: any): string | null {
  const active = (ticket?.assignments || []).find((a: any) => a.isActive !== false);
  return active?.staffId || null;
}

export function canStaffModifyClaimedTicket(
  ticket: any,
  actorId: string
): { allowed: boolean; claimedById?: string } {
  const cfg = getTicketSystemConfig();
  if (!cfg.claimRestrictsOtherStaff || ticket?.status !== 'STAFF_CLAIMED') {
    return { allowed: true };
  }
  const claimedById = getClaimedStaffId(ticket);
  if (!claimedById || claimedById === actorId || isBotOwner(actorId)) {
    return { allowed: true };
  }
  return { allowed: false, claimedById };
}

export async function findTicketByChannelId(channelId: string): Promise<any | null> {
  return withDbFallback<any>(
    () => prisma.ticket.findFirst({ where: { channelId } }),
    () => (localStore.getData().tickets || []).find((t: any) => t.channelId === channelId) || null
  );
}

export async function findTicketById(ticketId: string): Promise<any | null> {
  return withDbFallback<any>(
    () =>
      prisma.ticket.findUnique({
        where: { id: ticketId },
        include: {
          assignments: { where: { isActive: true } },
          notes: { orderBy: { createdAt: 'desc' } },
          events: { orderBy: { createdAt: 'asc' } },
        },
      }),
    () => (localStore.getData().tickets || []).find((t: any) => t.id === ticketId) || null
  );
}

export function getLocalTicketSnapshot(ticketIdOrChannelId: string): any | null {
  return (
    (localStore.getData().tickets || []).find(
      (t: any) => t.id === ticketIdOrChannelId || t.channelId === ticketIdOrChannelId
    ) || null
  );
}

function appendLocalTicketEvent(
  ticket: any,
  eventType: string,
  opts?: { actorId?: string; actorType?: string; fromStatus?: string; toStatus?: string; metadata?: any }
): void {
  if (!ticket.events) ticket.events = [];
  ticket.events.push({
    id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ticketId: ticket.id,
    actorId: opts?.actorId || null,
    actorType: opts?.actorType || 'system',
    eventType,
    fromStatus: opts?.fromStatus || null,
    toStatus: opts?.toStatus || null,
    metadata: opts?.metadata || null,
    createdAt: new Date().toISOString(),
  });
}

function appendLocalTicketMessage(ticket: any, msg: TicketTranscriptMessage): void {
  if (!ticket.messages) ticket.messages = [];
  if (ticket.messages.some((m: TicketTranscriptMessage) => m.id === msg.id)) return;
  ticket.messages.push(msg);
  if (ticket.messages.length > 500) {
    ticket.messages = ticket.messages.slice(-500);
  }
  ticket.messageCount = ticket.messages.length;
}

/**
 * Checks open tickets for a user and self-heals orphaned tickets whose Discord channel was manually deleted.
 */
export async function getActiveUserTickets(
  guildId: string,
  userId: string,
  guild?: Guild | null
): Promise<any[]> {
  const candidates = await withDbFallback<any[]>(
    () =>
      prisma.ticket.findMany({
        where: {
          guildId,
          ownerId: userId,
          status: {
            in: [
              TicketStatus.NEW,
              TicketStatus.AI_ACTIVE,
              TicketStatus.WAITING_CUSTOMER,
              TicketStatus.ESCALATION_REQUESTED,
              TicketStatus.STAFF_CLAIMED,
              TicketStatus.REOPENED,
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    () =>
      (localStore.getData().tickets || []).filter(
        (t: any) =>
          t.guildId === guildId &&
          t.ownerId === userId &&
          (ACTIVE_TICKET_STATUSES as readonly string[]).includes(t.status)
      )
  );

  if (!guild) return candidates;

  const stillOpen: any[] = [];
  for (const t of candidates) {
    if (!t.channelId) {
      stillOpen.push(t);
      continue;
    }
    const existingChan =
      guild.channels.cache.get(t.channelId) ||
      (await guild.channels.fetch(t.channelId).catch(() => null));
    if (existingChan) {
      stillOpen.push(t);
    } else {
      const closedAt = new Date().toISOString();
      localStore.updateData((d) => {
        const target = (d.tickets || []).find((x: any) => x.id === t.id);
        if (target) {
          const prev = target.status;
          target.status = 'CLOSED';
          target.closedAt = closedAt;
          target.closeReason = 'Channel deleted in Discord';
          target.updatedAt = closedAt;
          appendLocalTicketEvent(target, 'ORPHAN_CHANNEL_CLOSED', {
            fromStatus: prev,
            toStatus: 'CLOSED',
          });
        }
      });
      void withDbFallback(
        () =>
          prisma.ticket.update({
            where: { id: t.id },
            data: { status: TicketStatus.CLOSED, closedAt: new Date(closedAt) },
          }),
        () => undefined
      );
    }
  }
  return stillOpen;
}

export async function getNextTicketNumber(guildId: string): Promise<number> {
  const localMax = (localStore.getData().tickets || [])
    .filter((t: any) => !t.guildId || t.guildId === guildId)
    .reduce((max: number, t: any) => Math.max(max, Number(t.ticketNumber) || 0), 0);

  const dbMax = await withDbFallback<number>(
    async () => {
      const agg = await prisma.ticket.aggregate({
        where: { guildId },
        _max: { ticketNumber: true },
      });
      return agg._max.ticketNumber || 0;
    },
    () => 0
  );

  return Math.max(localMax, dbMax) + 1;
}

function buildPanelPayloadForGuild(guildName: string, panel: TicketPanelConfig) {
  const cfg = getTicketSystemConfig();
  const integrationUrl = localStore.getData().integrationConfig?.websiteBaseUrl || null;
  const websiteUrl = panel.websiteUrl ?? cfg.websiteUrl ?? integrationUrl ?? null;
  const categories = getPanelCategories(panel);

  const embed = createSupportPanelEmbed(guildName, {
    title: panel.title || cfg.panelTitle,
    description: panel.description || cfg.panelDescription,
    color: panel.color || cfg.panelColor,
    websiteUrl,
    categories,
  });
  const components = createSupportPanelComponents({
    panelId: panel.id,
    buttonLabel: panel.buttonLabel,
    buttonEmoji: panel.buttonEmoji,
    displayStyle: panel.displayStyle || 'dropdown_and_button',
    websiteUrl,
    websiteButtonLabel: panel.websiteButtonLabel || cfg.websiteButtonLabel,
    categories,
  });

  return { embeds: [embed], components };
}

export async function publishSupportPanelToChannel(
  guild: Guild,
  channel: TextChannel,
  panelId?: string | null
): Promise<{ ok: boolean; messageId?: string; panelId?: string; error?: string }> {
  try {
    const panel = getPanelConfig(panelId);
    const payload = buildPanelPayloadForGuild(guild.name, panel);
    const sent = await channel.send(payload);

    localStore.updateData((d) => {
      const tCfg = d.guildConfig.ticketConfig;
      if (!tCfg) return;
      if (!Array.isArray(tCfg.panels) || tCfg.panels.length === 0) {
        tCfg.panels = [panel];
      }
      const targetPanel = tCfg.panels.find((p) => p.id === panel.id) || tCfg.panels[0];
      if (targetPanel) {
        const locs = Array.isArray(targetPanel.publishedLocations)
          ? targetPanel.publishedLocations.filter((l) => l.messageId !== sent.id)
          : [];
        locs.unshift({
          channelId: channel.id,
          messageId: sent.id,
          publishedAt: new Date().toISOString(),
        });
        targetPanel.publishedLocations = locs.slice(0, 10);
      }
    });

    return { ok: true, messageId: sent.id, panelId: panel.id };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to publish support panel.' };
  }
}

export async function syncPublishedPanels(client: Client, guildId?: string): Promise<number> {
  const cfg = getTicketSystemConfig();
  const targetGuildId = guildId || localStore.getData().guildConfig.guildId;
  const guild = targetGuildId ? client.guilds.cache.get(targetGuildId) : undefined;
  if (!guild) return 0;

  let updatedCount = 0;
  for (const panel of cfg.panels || []) {
    const locs = panel.publishedLocations || [];
    if (locs.length === 0) continue;
    const payload = buildPanelPayloadForGuild(guild.name, panel);
    for (const loc of locs) {
      try {
        const ch =
          guild.channels.cache.get(loc.channelId) ||
          (await guild.channels.fetch(loc.channelId).catch(() => null));
        if (!ch || !('messages' in ch)) continue;
        const msg = await (ch as TextChannel).messages.fetch(loc.messageId).catch(() => null);
        if (msg && msg.editable) {
          await msg.edit(payload);
          updatedCount++;
        }
      } catch {
        // Ignore deleted/inaccessible panel messages
      }
    }
  }
  return updatedCount;
}

async function resolveGuildChannel(
  guild: Guild,
  channelId?: string | null
): Promise<TicketChannelTarget | null> {
  if (!channelId) return null;
  const ch =
    guild.channels.cache.get(channelId) ||
    (await guild.channels.fetch(channelId).catch(() => null));
  if (!ch || !('send' in ch)) return null;
  return ch as TicketChannelTarget;
}

export async function refreshTicketWelcomeMessage(guild: Guild, ticket: any): Promise<void> {
  const ch = await resolveGuildChannel(guild, ticket?.channelId);
  if (!ch) return;

  const ticketCfg = getTicketSystemConfig();
  const catCfg = ticketCfg.categories.find((c) => c.id === ticket.category);
  const claimedById = getClaimedStaffId(ticket);

  const embed = createTicketWelcomeEmbed(ticket.ticketNumber, ticket.category, ticket.ownerId, {
    subject: ticket.subject,
    description: ticket.description,
    formAnswers: ticket.formAnswers,
    status: ticket.status,
    priority: ticket.priority || 'NORMAL',
    claimedById,
    addedUserIds: ticket.addedUserIds || [],
    customWelcome: catCfg?.welcomeMessage || null,
  });
  const components = createTicketControlRows(ticket.status, ticket.priority || 'NORMAL');

  if (!isThreadChannel(ch) && 'setTopic' in ch) {
    const topicParts = [
      `Ticket #${String(ticket.ticketNumber).padStart(4, '0')}`,
      `Category: ${ticket.category}`,
      `Status: ${ticket.status}`,
      `Priority: ${ticket.priority || 'NORMAL'}`,
      `Owner: ${ticket.ownerUsername || ticket.ownerId} (${ticket.ownerId})`,
    ];
    await ch.setTopic(topicParts.join(' | ').slice(0, 1024)).catch(() => {});
  }

  if (ticket.welcomeMessageId) {
    const msg = await ch.messages.fetch(ticket.welcomeMessageId).catch(() => null);
    if (msg && msg.editable) {
      await msg.edit({ embeds: [embed], components }).catch(() => {});
      return;
    }
  }
}

export async function createTicketForUser(params: {
  client: Client;
  guild: Guild;
  user: User;
  member?: GuildMember | null;
  category: TicketCategory | string;
  panelId?: string | undefined;
  sourceChannel?: TextChannel | null;
  subject?: string | undefined;
  description?: string | undefined;
  formAnswers?: Array<{ label: string; value: string }> | undefined;
}): Promise<{ ok: boolean; ticket?: any; channel?: TicketChannelTarget; error?: string }> {
  const {
    client,
    guild,
    user,
    member,
    category,
    panelId,
    sourceChannel,
    subject,
    description,
    formAnswers,
  } = params;
  const store = localStore.getData();
  const guildConfig = await withDbFallback<any>(
    () => prisma.guildConfig.findUnique({ where: { guildId: guild.id } }),
    () => store.guildConfig
  );

  if (guildConfig?.enableTickets === false) {
    return { ok: false, error: 'Support tickets are currently disabled in this server.' };
  }

  const bl = isUserBlacklistedFromTickets(user.id, member);
  if (bl.blacklisted) {
    return { ok: false, error: bl.reason || 'You are blacklisted from opening tickets.' };
  }

  const maxOpen = Math.max(1, Math.min(10, guildConfig?.maxOpenTicketsPerUser ?? 3));
  const openTickets = await getActiveUserTickets(guild.id, user.id, guild);
  if (openTickets.length >= maxOpen) {
    const links = openTickets
      .filter((t) => t.channelId)
      .map((t) => `<#${t.channelId}>`)
      .join(', ');
    return {
      ok: false,
      error: `You already have ${openTickets.length}/${maxOpen} open ticket(s) in this server${links ? `: ${links}` : '.'}`,
    };
  }

  const ticketCfg = getTicketSystemConfig();
  const panel = getPanelConfig(panelId);
  const catCfg = ticketCfg.categories.find((c) => c.id === category);
  const ticketNumber = await getNextTicketNumber(guild.id);
  const staffRoleIds: string[] = guildConfig?.staffRoleIds || [];
  const categoryPingRoles: string[] = catCfg?.pingRoleIds || [];
  const allStaffRoles = Array.from(new Set([...staffRoleIds, ...categoryPingRoles]));
  const parentCategory = panel?.supportCategoryId || guildConfig?.supportCategoryId || null;
  const botUser = client.user;
  if (!botUser) {
    return { ok: false, error: 'Bot user is not ready yet.' };
  }

  const channelName = formatTicketChannelName(
    ticketCfg.namingFormat,
    ticketNumber,
    String(category),
    user.username
  );
  const defaultPriority = (catCfg?.defaultPriority || 'NORMAL') as TicketPriority;
  const initialStatus =
    ticketCfg.aiEnabledInTickets && !guildConfig?.aiKillSwitch
      ? TicketStatus.AI_ACTIVE
      : TicketStatus.NEW;

  let ticketChannel: TicketChannelTarget;
  let isThread = false;

  if (ticketCfg.ticketMode === 'thread') {
    const parentId = ticketCfg.threadParentChannelId || sourceChannel?.id || guildConfig?.generalChannelId;
    const parentText = parentId
      ? ((guild.channels.cache.get(parentId) ||
          (await guild.channels.fetch(parentId).catch(() => null))) as TextChannel | null)
      : sourceChannel || null;

    if (!parentText || !('threads' in parentText)) {
      return {
        ok: false,
        error: 'Private Thread mode requires a valid text channel (configure Thread Parent Channel in Dashboard).',
      };
    }

    try {
      const thread = await parentText.threads.create({
        name: channelName,
        type: ChannelType.PrivateThread,
        invitable: false,
        reason: `Ticket #${ticketNumber} opened by ${user.tag}`,
      });
      await thread.members.add(user.id).catch(() => {});
      ticketChannel = thread;
      isThread = true;
    } catch (err: any) {
      return {
        ok: false,
        error: `Failed to create private ticket thread: ${err?.message || 'Missing permissions'}`,
      };
    }
  } else {
    const overwrites = buildTicketChannelOverwrites(guild.id, user.id, botUser.id, allStaffRoles);
    try {
      ticketChannel = await guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: parentCategory,
        permissionOverwrites: overwrites,
        topic: `Ticket #${String(ticketNumber).padStart(4, '0')} | Category: ${category} | Status: ${initialStatus} | Priority: ${defaultPriority} | Owner: ${user.tag} (${user.id})`,
      });
    } catch (err: any) {
      return {
        ok: false,
        error: `Failed to create ticket channel: ${err?.message || 'Missing permissions'}`,
      };
    }
  }

  const derivedSubject =
    subject?.trim() ||
    (formAnswers && formAnswers[0]?.value ? formAnswers[0].value.slice(0, 100) : null);
  const derivedDescription =
    description?.trim() ||
    (formAnswers && formAnswers.length > 0
      ? formAnswers.map((a) => `**${a.label}:** ${a.value}`).join('\n')
      : null);

  const nowIso = new Date().toISOString();
  const ticketRecord: any = {
    id: `ticket_${Date.now()}_${ticketNumber}`,
    guildId: guild.id,
    ticketNumber,
    ownerId: user.id,
    ownerUsername: user.tag || user.username,
    channelId: ticketChannel.id,
    isThread,
    panelId: panel.id,
    supportCategoryId: parentCategory,
    closedCategoryId: panel?.closedCategoryId || ticketCfg.closedCategoryId || null,
    category: String(category),
    status: initialStatus,
    priority: defaultPriority,
    subject: derivedSubject,
    description: derivedDescription,
    formAnswers: formAnswers || [],
    addedUserIds: [] as string[],
    notes: [] as any[],
    assignments: [] as any[],
    messages: [] as TicketTranscriptMessage[],
    messageCount: 0,
    events: [
      {
        id: `ev_${Date.now()}`,
        actorId: user.id,
        actorType: 'user',
        eventType: 'TICKET_CREATED',
        toStatus: initialStatus,
        metadata: { category, panelId: panel.id, isThread, subject: derivedSubject },
        createdAt: nowIso,
      },
    ],
    welcomeMessageId: null as string | null,
    lastActivityAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (derivedDescription) {
    appendLocalTicketMessage(ticketRecord, {
      id: `intake_${Date.now()}`,
      authorId: user.id,
      authorName: user.tag || user.username,
      isBot: false,
      isStaff: false,
      content: `${derivedSubject ? `**${derivedSubject}**\n` : ''}${derivedDescription}`,
      createdAt: nowIso,
    });
  }

  const welcomeEmbed = createTicketWelcomeEmbed(ticketNumber, String(category), user.id, {
    subject: ticketRecord.subject,
    description: ticketRecord.description,
    formAnswers: ticketRecord.formAnswers,
    status: initialStatus,
    priority: defaultPriority,
    customWelcome: catCfg?.welcomeMessage || null,
  });
  const controlRows = createTicketControlRows(initialStatus, defaultPriority);

  const pingRoles = ticketCfg.pingStaffOnCreate || isThread ? allStaffRoles : categoryPingRoles;
  const roleMentions = pingRoles.map((r) => `<@&${r}>`).join(' ');
  const contentLine = `<@${user.id}> Welcome to your private support ticket.${roleMentions ? ` ${roleMentions}` : ''}`;

  const welcomeMsg = await ticketChannel
    .send({
      content: contentLine,
      embeds: [welcomeEmbed],
      components: controlRows,
      allowedMentions: {
        users: [user.id],
        roles: pingRoles,
      },
    })
    .catch(() => null);

  if (welcomeMsg) {
    ticketRecord.welcomeMessageId = welcomeMsg.id;
  }

  localStore.updateData((data) => {
    if (!data.tickets) data.tickets = [];
    data.tickets.push(ticketRecord);
  });

  void withDbFallback(
    () =>
      prisma.ticket.create({
        data: {
          id: ticketRecord.id,
          guildId: guild.id,
          ticketNumber,
          ownerId: user.id,
          ownerUsername: user.tag || user.username,
          channelId: ticketChannel.id,
          threadId: isThread ? ticketChannel.id : null,
          category: category as TicketCategory,
          status: initialStatus,
          priority: defaultPriority,
          subject: ticketRecord.subject,
        },
      }),
    () => undefined
  );

  if (
    ticketCfg.aiAutoRespondOnOpen &&
    ticketCfg.aiEnabledInTickets &&
    !guildConfig?.aiKillSwitch &&
    initialStatus === TicketStatus.AI_ACTIVE &&
    (derivedSubject || derivedDescription)
  ) {
    const intakePrompt = [
      derivedSubject ? `Subject: ${derivedSubject}` : '',
      derivedDescription ? `Details: ${derivedDescription}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    void (async () => {
      try {
        await ticketChannel.sendTyping().catch(() => {});
        const res = await aiOrchestrator.generate({
          guildId: guild.id,
          channelId: ticketChannel.id,
          ticketId: ticketRecord.id,
          userId: user.id,
          authorName: user.username,
          promptType: 'SUPPORT_ASSISTANT',
          userInput: intakePrompt,
          customContext: `Ticket #${String(ticketNumber).padStart(4, '0')} (${category}). The member just opened this ticket with the details above. Give a concise, helpful first response or ask for any missing info needed to resolve it.`,
        });
        const latest = getLocalTicketSnapshot(ticketRecord.id);
        if (latest && !['AI_ACTIVE', 'NEW', 'REOPENED'].includes(latest.status)) {
          return;
        }
        if (res?.text && res.model !== 'disabled') {
          const replyMsg = await ticketChannel
            .send({
              content: res.text.slice(0, 1950),
              allowedMentions: { parse: [] },
            })
            .catch(() => null);
          if (replyMsg) {
            localStore.updateData((d) => {
              const t = (d.tickets || []).find((x: any) => x.id === ticketRecord.id);
              if (t) {
                appendLocalTicketMessage(t, {
                  id: replyMsg.id,
                  authorId: botUser.id,
                  authorName: botUser.username || 'Assistant',
                  isBot: true,
                  isStaff: false,
                  content: replyMsg.content,
                  createdAt: new Date().toISOString(),
                });
                t.lastActivityAt = new Date().toISOString();
              }
            });
          }
        }
      } catch {
        // Non-fatal
      }
    })();
  }

  return { ok: true, ticket: ticketRecord, channel: ticketChannel };
}

export function recordTicketAssistantOrStaffMessage(params: {
  ticketId: string;
  authorId: string;
  authorName: string;
  isBot: boolean;
  isStaff: boolean;
  content: string;
  messageId?: string;
}): void {
  const nowIso = new Date().toISOString();
  localStore.updateDataDeferred((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === params.ticketId);
    if (!t) return;
    appendLocalTicketMessage(t, {
      id: params.messageId || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      authorId: params.authorId,
      authorName: params.authorName,
      isBot: params.isBot,
      isStaff: params.isStaff,
      content: params.content,
      createdAt: nowIso,
    });
    t.lastActivityAt = nowIso;
    t.updatedAt = nowIso;
  });
}

export function recordIncomingTicketMessage(message: Message, isStaff: boolean): void {
  const ticket = getLocalTicketSnapshot(message.channelId);
  if (!ticket) return;

  const nowIso = new Date().toISOString();
  const attachments = Array.from(message.attachments?.values?.() || []).map((a) => a.url);

  localStore.updateDataDeferred((d) => {
    const t = (d.tickets || []).find(
      (x: any) => x.id === ticket.id || x.channelId === message.channelId
    );
    if (!t) return;
    appendLocalTicketMessage(t, {
      id: message.id,
      authorId: message.author.id,
      authorName: message.member?.displayName || message.author.tag || message.author.username,
      isBot: Boolean(message.author.bot),
      isStaff,
      content: message.content || '',
      attachments,
      createdAt: message.createdAt?.toISOString?.() || nowIso,
    });
    t.lastActivityAt = nowIso;
    t.updatedAt = nowIso;
    t.inactivityWarnedAt = null;
    if (t.status === 'WAITING_CUSTOMER' && message.author.id === t.ownerId) {
      t.status = getClaimedStaffId(t) ? 'STAFF_CLAIMED' : 'AI_ACTIVE';
    }
  });

  void withDbFallback(
    () =>
      prisma.ticket.updateMany({
        where: { id: ticket.id },
        data: { lastActivityAt: new Date(nowIso) },
      }),
    () => undefined
  );
}

export async function escalateTicketAction(params: {
  guild: Guild;
  ticket: any;
  actorId: string;
  reason?: string;
}): Promise<{ ticket: any; handoverSummary: string }> {
  const { guild, ticket, actorId, reason } = params;
  const nowIso = new Date().toISOString();
  let updatedTicket: any = ticket;

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id || x.channelId === ticket.channelId);
    if (t) {
      const prev = t.status;
      t.status = 'ESCALATION_REQUESTED';
      t.lastActivityAt = nowIso;
      t.updatedAt = nowIso;
      appendLocalTicketEvent(t, 'ESCALATION_REQUESTED', {
        actorId,
        actorType: 'user',
        fromStatus: prev,
        toStatus: 'ESCALATION_REQUESTED',
        metadata: { reason: reason || 'Customer requested human staff' },
      });
      updatedTicket = t;
    }
  });

  void withDbFallback(
    () =>
      prisma.ticket.update({
        where: { id: ticket.id },
        data: { status: TicketStatus.ESCALATION_REQUESTED, lastActivityAt: new Date(nowIso) },
      }),
    () => undefined
  );

  const recentMsgs: TicketTranscriptMessage[] = (updatedTicket.messages || []).slice(-10);
  let handoverSummary = reason || 'Customer explicitly requested human staff takeover.';
  if (recentMsgs.length > 0 && !localStore.getData().guildConfig.aiKillSwitch) {
    try {
      const snippet = recentMsgs
        .map((m) => `${m.authorName}: ${m.content}`)
        .join('\n')
        .slice(0, 2000);
      const res = await aiOrchestrator.generate({
        guildId: guild.id,
        channelId: ticket.channelId,
        promptType: 'STAFF_COPILOT',
        userInput: `Summarize this support ticket in 2-3 bullet points for the human staff member taking over:\n\n${snippet}`,
      });
      if (res?.text && res.model !== 'disabled' && res.model !== 'unavailable') {
        handoverSummary = res.text.slice(0, 1200);
      }
    } catch {
      // keep default handover summary
    }
  }

  await refreshTicketWelcomeMessage(guild, updatedTicket);
  const ch = await resolveGuildChannel(guild, updatedTicket.channelId);
  if (ch) {
    const ticketCfg = getTicketSystemConfig();
    const staffRoleIds: string[] = localStore.getData().guildConfig.staffRoleIds || [];
    const catPingRoles =
      ticketCfg.categories.find((c) => c.id === updatedTicket.category)?.pingRoleIds || [];
    const pingRoles =
      ticketCfg.pingStaffOnEscalate !== false
        ? Array.from(new Set([...staffRoleIds, ...catPingRoles]))
        : [];
    const roleMentionText = pingRoles.map((r) => `<@&${r}>`).join(' ');

    const handoverEmbed = createStaffHandoverEmbed(
      updatedTicket.ticketNumber,
      updatedTicket.ownerUsername || updatedTicket.ownerId,
      handoverSummary,
      {
        Category: updatedTicket.category,
        Priority: updatedTicket.priority || 'NORMAL',
        ...(updatedTicket.subject ? { Subject: updatedTicket.subject } : {}),
      }
    );
    await ch
      .send({
        ...(roleMentionText ? { content: roleMentionText } : {}),
        embeds: [handoverEmbed],
        allowedMentions: { roles: pingRoles },
      })
      .catch(() => {});
  }

  return { ticket: updatedTicket, handoverSummary };
}

async function applyChannelOverwritesForState(guild: Guild, ticket: any): Promise<void> {
  const ch = await resolveGuildChannel(guild, ticket?.channelId);
  const botId = guild.client.user?.id;
  if (!ch || !botId || isThreadChannel(ch)) return;

  const ticketCfg = getTicketSystemConfig();
  const staffRoleIds: string[] = localStore.getData().guildConfig.staffRoleIds || [];
  const overwrites = buildTicketChannelOverwrites(
    guild.id,
    ticket.ownerId,
    botId,
    staffRoleIds,
    {
      locked: ticket.status === 'CLOSED',
      addedUserIds: ticket.addedUserIds || [],
      claimedById: getClaimedStaffId(ticket),
      restrictOtherStaff: ticketCfg.claimRestrictsOtherStaff,
    }
  );
  await (ch as TextChannel).permissionOverwrites.set(overwrites).catch(() => {});
}

export async function claimTicketAction(params: {
  guild: Guild;
  ticket: any;
  staffId: string;
  staffUsername: string;
}): Promise<any> {
  const { guild, ticket, staffId, staffUsername } = params;
  const nowIso = new Date().toISOString();
  let updated: any = ticket;

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      const prev = t.status;
      t.status = 'STAFF_CLAIMED';
      t.lastActivityAt = nowIso;
      t.updatedAt = nowIso;
      t.assignments = [{ staffId, staffUsername, isActive: true, claimedAt: nowIso }];
      appendLocalTicketEvent(t, 'STAFF_CLAIMED', {
        actorId: staffId,
        actorType: 'staff',
        fromStatus: prev,
        toStatus: 'STAFF_CLAIMED',
        metadata: { staffUsername },
      });
      updated = t;
    }
  });

  void withDbFallback(
    async () => {
      await prisma.ticketAssignment.updateMany({
        where: { ticketId: ticket.id, isActive: true },
        data: { isActive: false, releasedAt: new Date() },
      });
      await prisma.ticket.update({
        where: { id: ticket.id },
        data: { status: TicketStatus.STAFF_CLAIMED, lastActivityAt: new Date(nowIso) },
      });
      await prisma.ticketAssignment.create({
        data: { ticketId: ticket.id, staffId, staffUsername, isActive: true },
      });
    },
    () => undefined
  );

  await applyChannelOverwritesForState(guild, updated);
  await refreshTicketWelcomeMessage(guild, updated);
  return updated;
}

export async function unclaimTicketAction(params: {
  guild: Guild;
  ticket: any;
  actorId: string;
  actorUsername: string;
}): Promise<any> {
  const { guild, ticket, actorId, actorUsername } = params;
  const nowIso = new Date().toISOString();
  const nextStatus =
    getTicketSystemConfig().aiEnabledInTickets && !localStore.getData().guildConfig.aiKillSwitch
      ? 'AI_ACTIVE'
      : 'NEW';
  let updated: any = ticket;

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      const prev = t.status;
      t.status = nextStatus;
      t.lastActivityAt = nowIso;
      t.updatedAt = nowIso;
      t.assignments = (t.assignments || []).map((a: any) => ({
        ...a,
        isActive: false,
        releasedAt: nowIso,
      }));
      appendLocalTicketEvent(t, 'STAFF_UNCLAIMED', {
        actorId,
        actorType: 'staff',
        fromStatus: prev,
        toStatus: nextStatus,
        metadata: { actorUsername },
      });
      updated = t;
    }
  });

  void withDbFallback(
    async () => {
      await prisma.ticketAssignment.updateMany({
        where: { ticketId: ticket.id, isActive: true },
        data: { isActive: false, releasedAt: new Date() },
      });
      await prisma.ticket.update({
        where: { id: ticket.id },
        data: { status: nextStatus as TicketStatus, lastActivityAt: new Date(nowIso) },
      });
    },
    () => undefined
  );

  await applyChannelOverwritesForState(guild, updated);
  await refreshTicketWelcomeMessage(guild, updated);
  return updated;
}

export async function sendCloseRequestAction(params: {
  guild: Guild;
  ticket: any;
  actorId: string;
  reason?: string;
}): Promise<boolean> {
  const { guild, ticket, actorId, reason } = params;
  const ch = await resolveGuildChannel(guild, ticket.channelId);
  if (!ch) return false;

  const nowIso = new Date().toISOString();
  let updated: any = ticket;
  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t && t.status !== 'CLOSED') {
      const prev = t.status;
      t.status = 'WAITING_CUSTOMER';
      t.lastActivityAt = nowIso;
      t.updatedAt = nowIso;
      appendLocalTicketEvent(t, 'CLOSE_REQUESTED', {
        actorId,
        actorType: 'staff',
        fromStatus: prev,
        toStatus: 'WAITING_CUSTOMER',
        metadata: { reason: reason || null },
      });
      updated = t;
    }
  });

  await refreshTicketWelcomeMessage(guild, updated);
  const embed = createCloseRequestEmbed(ticket.ticketNumber, actorId, ticket.ownerId, reason);
  const row = createCloseRequestButtons();
  await ch
    .send({
      content: `<@${ticket.ownerId}>`,
      embeds: [embed],
      components: [row],
      allowedMentions: { users: [ticket.ownerId] },
    })
    .catch(() => {});
  return true;
}

export async function resolveTicketAction(params: {
  guild: Guild;
  ticket: any;
  actorId: string;
}): Promise<any> {
  const { guild, ticket, actorId } = params;
  const nowIso = new Date().toISOString();
  let updated: any = ticket;

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      const prev = t.status;
      t.status = 'RESOLVED';
      t.resolvedAt = nowIso;
      t.lastActivityAt = nowIso;
      t.updatedAt = nowIso;
      appendLocalTicketEvent(t, 'TICKET_RESOLVED', {
        actorId,
        actorType: 'staff',
        fromStatus: prev,
        toStatus: 'RESOLVED',
      });
      updated = t;
    }
  });

  void withDbFallback(
    () =>
      prisma.ticket.update({
        where: { id: ticket.id },
        data: { status: TicketStatus.RESOLVED, resolvedAt: new Date(nowIso), lastActivityAt: new Date(nowIso) },
      }),
    () => undefined
  );

  void memoryService.saveTicketResolutionFromRecord(updated, 'RESOLVED');
  await refreshTicketWelcomeMessage(guild, updated);
  return updated;
}

export async function updateTicketPriorityAction(params: {
  guild: Guild;
  ticket: any;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  actorId: string;
}): Promise<any> {
  const { guild, ticket, priority, actorId } = params;
  const nowIso = new Date().toISOString();
  let updated: any = ticket;

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      const prev = t.priority || 'NORMAL';
      t.priority = priority;
      t.updatedAt = nowIso;
      appendLocalTicketEvent(t, 'PRIORITY_CHANGED', {
        actorId,
        actorType: 'staff',
        metadata: { from: prev, to: priority },
      });
      updated = t;
    }
  });

  void withDbFallback(
    () =>
      prisma.ticket.update({
        where: { id: ticket.id },
        data: { priority: priority as TicketPriority },
      }),
    () => undefined
  );

  await refreshTicketWelcomeMessage(guild, updated);
  return updated;
}

export async function updateTicketMemberAccessAction(params: {
  guild: Guild;
  ticket: any;
  rawUserInput: string;
  mode: 'add' | 'remove';
  actorId: string;
}): Promise<{ ok: boolean; targetUserId?: string; ticket?: any; error?: string }> {
  const { guild, ticket, rawUserInput, mode, actorId } = params;
  const match = rawUserInput.trim().match(/^<@!?(\d{17,20})>$|^(\d{17,20})$/);
  const targetUserId = match?.[1] || match?.[2];
  if (!targetUserId) {
    return { ok: false, error: 'Provide a valid Discord User ID or @mention.' };
  }
  if (targetUserId === ticket.ownerId) {
    return { ok: false, error: 'The ticket owner already has access and cannot be removed.' };
  }

  if (mode === 'add') {
    const targetMember = await guild.members.fetch(targetUserId).catch(() => null);
    if (!targetMember) {
      return { ok: false, error: 'That user is not a member of this Discord server.' };
    }
  }

  const ch = await resolveGuildChannel(guild, ticket.channelId);
  if (!ch) {
    return { ok: false, error: 'Ticket Discord channel is no longer available.' };
  }

  let updated: any = ticket;
  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      const current = new Set<string>(Array.isArray(t.addedUserIds) ? t.addedUserIds : []);
      if (mode === 'add') current.add(targetUserId);
      else current.delete(targetUserId);
      t.addedUserIds = Array.from(current);
      t.updatedAt = new Date().toISOString();
      appendLocalTicketEvent(t, mode === 'add' ? 'MEMBER_ADDED' : 'MEMBER_REMOVED', {
        actorId,
        actorType: 'staff',
        metadata: { targetUserId },
      });
      updated = t;
    }
  });

  if (isThreadChannel(ch)) {
    if (mode === 'add') await ch.members.add(targetUserId).catch(() => {});
    else await ch.members.remove(targetUserId).catch(() => {});
  } else {
    await applyChannelOverwritesForState(guild, updated);
  }
  await refreshTicketWelcomeMessage(guild, updated);

  return { ok: true, targetUserId, ticket: updated };
}

export async function renameTicketChannelAction(params: {
  guild: Guild;
  ticket: any;
  newName: string;
  actorId: string;
}): Promise<{ ok: boolean; channelName?: string; error?: string }> {
  const { guild, ticket, newName, actorId } = params;
  const clean = newName
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
  if (!clean) {
    return { ok: false, error: 'Channel name must include letters or numbers.' };
  }

  const ch = await resolveGuildChannel(guild, ticket.channelId);
  if (!ch) {
    return { ok: false, error: 'Ticket Discord channel not found.' };
  }

  try {
    await ch.setName(clean, `Renamed by staff (${actorId})`);
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Could not rename Discord channel.' };
  }

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      t.updatedAt = new Date().toISOString();
      appendLocalTicketEvent(t, 'CHANNEL_RENAMED', {
        actorId,
        actorType: 'staff',
        metadata: { channelName: clean },
      });
    }
  });

  return { ok: true, channelName: clean };
}

export function addStaffNoteAction(params: {
  ticket: any;
  authorId: string;
  authorName: string;
  content: string;
}): any {
  const { ticket, authorId, authorName, content } = params;
  const noteRecord = {
    id: `note_${Date.now()}`,
    ticketId: ticket.id,
    authorId,
    authorName,
    content: content.trim(),
    isAiGenerated: false,
    createdAt: new Date().toISOString(),
  };

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      if (!t.notes) t.notes = [];
      t.notes.unshift(noteRecord);
      t.updatedAt = noteRecord.createdAt;
      appendLocalTicketEvent(t, 'STAFF_NOTE_ADDED', {
        actorId: authorId,
        actorType: 'staff',
      });
    }
  });

  void withDbFallback(
    () =>
      prisma.ticketInternalNote.create({
        data: {
          ticketId: ticket.id,
          authorId,
          authorName,
          content: content.trim(),
        },
      }),
    () => undefined
  );

  return noteRecord;
}

async function fetchChannelMessagesForTranscript(
  guild: Guild,
  ticket: any
): Promise<TicketTranscriptMessage[]> {
  const ch = await resolveGuildChannel(guild, ticket?.channelId);
  if (!ch) {
    return Array.isArray(ticket?.messages) ? ticket.messages : [];
  }

  const staffRoleIds = new Set<string>(localStore.getData().guildConfig.staffRoleIds || []);
  const collected: TicketTranscriptMessage[] = [];
  let beforeId: string | undefined;

  try {
    for (let page = 0; page < 4; page++) {
      const batch = await ch.messages.fetch({
        limit: 100,
        ...(beforeId ? { before: beforeId } : {}),
      });
      if (!batch.size) break;
      for (const msg of batch.values()) {
        if (
          msg.id === ticket.welcomeMessageId ||
          msg.id === ticket.closedControlMessageId
        ) {
          continue;
        }
        collected.push({
          id: msg.id,
          authorId: msg.author.id,
          authorName: msg.member?.displayName || msg.author.tag || msg.author.username,
          isBot: msg.author.bot,
          isStaff: isTicketStaffMember(msg.member, msg.author.id, Array.from(staffRoleIds)),
          content: msg.content || '',
          attachments: Array.from(msg.attachments.values()).map((a) => a.url),
          createdAt: msg.createdAt.toISOString(),
          ...(msg.embeds.length > 0 && !msg.content
            ? {
                content: msg.embeds
                  .map((e) => [e.title, e.description].filter(Boolean).join(': '))
                  .filter(Boolean)
                  .join('\n'),
              }
            : {}),
        });
      }
      beforeId = batch.last()?.id;
      if (batch.size < 100) break;
    }
  } catch {
    return Array.isArray(ticket?.messages) ? ticket.messages : [];
  }

  return collected.sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

export async function generateAndSaveTranscript(
  guild: Guild,
  ticket: any,
  includeInternalNotes = false
): Promise<{
  html: string;
  text: string;
  messageCount: number;
  fileName: string;
  messages: TicketTranscriptMessage[];
}> {
  const messages = await fetchChannelMessagesForTranscript(guild, ticket);
  const built = buildTicketTranscript({
    guildName: guild.name,
    ticket,
    messages,
    includeInternalNotes,
  });

  const numStr = String(ticket.ticketNumber || 0).padStart(4, '0');
  const fileName = `ticket-${numStr}-transcript.html`;
  const nowIso = new Date().toISOString();

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      t.messages = messages;
      t.messageCount = messages.length;
      t.transcriptHtml = built.html;
      t.transcriptText = built.text;
      t.transcriptMessageCount = built.messageCount;
      t.transcriptGeneratedAt = nowIso;
    }
  });

  return {
    ...built,
    fileName,
    messages,
  };
}

export async function closeTicketAction(params: {
  client: Client;
  guild: Guild;
  ticket: any;
  actorId: string;
  actorUsername: string;
  reason?: string | undefined;
  deleteImmediately?: boolean;
}): Promise<{ ticket: any; transcriptFileName: string; messageCount: number }> {
  const { client, guild, ticket, actorId, actorUsername, reason, deleteImmediately } = params;
  const ticketCfg = getTicketSystemConfig();
  const nowIso = new Date().toISOString();
  const cleanReason = reason?.trim() || null;

  const transcript = await generateAndSaveTranscript(guild, {
    ...ticket,
    status: 'CLOSED',
    closedAt: nowIso,
    closedByUsername: actorUsername,
    closeReason: cleanReason,
  });

  let updatedTicket: any = ticket;
  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      const prev = t.status;
      t.status = 'CLOSED';
      t.closedAt = nowIso;
      t.closedBy = actorId;
      t.closedByUsername = actorUsername;
      t.closeReason = cleanReason;
      t.lastActivityAt = nowIso;
      t.updatedAt = nowIso;
      appendLocalTicketEvent(t, 'TICKET_CLOSED', {
        actorId,
        actorType: actorId === ticket.ownerId ? 'user' : 'staff',
        fromStatus: prev,
        toStatus: 'CLOSED',
        metadata: { reason: cleanReason, messageCount: transcript.messageCount },
      });
      updatedTicket = t;
    }
  });

  void withDbFallback(
    async () => {
      await prisma.ticket.update({
        where: { id: ticket.id },
        data: {
          status: TicketStatus.CLOSED,
          closedAt: new Date(nowIso),
          lastActivityAt: new Date(nowIso),
        },
      });
      await prisma.ticketEvent.create({
        data: {
          ticketId: ticket.id,
          actorId,
          actorType: actorId === ticket.ownerId ? 'user' : 'staff',
          eventType: 'TICKET_CLOSED',
          fromStatus: ticket.status,
          toStatus: TicketStatus.CLOSED,
          metadata: { reason: cleanReason, messageCount: transcript.messageCount },
        },
      });
    },
    () => undefined
  );

  void memoryService.saveTicketResolutionFromRecord(updatedTicket, 'CLOSED');

  const ch = await resolveGuildChannel(guild, updatedTicket.channelId);
  if (ch) {
    if (isThreadChannel(ch)) {
      await refreshTicketWelcomeMessage(guild, updatedTicket);
      const closedEmbed = createTicketClosedEmbed({
        ticketNumber: updatedTicket.ticketNumber,
        closedById: actorId,
        reason: cleanReason,
        transcriptMessageCount: transcript.messageCount,
      });
      const closedRow = createTicketControlRows('CLOSED');
      const closedMsg = await ch
        .send({ embeds: [closedEmbed], components: closedRow })
        .catch(() => null);
      if (closedMsg) {
        localStore.updateData((d) => {
          const t = (d.tickets || []).find((x: any) => x.id === updatedTicket.id);
          if (t) t.closedControlMessageId = closedMsg.id;
        });
      }
      await ch.setLocked(true, 'Ticket closed').catch(() => {});
      await ch.setArchived(true, 'Ticket closed').catch(() => {});
    } else {
      await applyChannelOverwritesForState(guild, updatedTicket);

      const closedCategoryId =
        updatedTicket.closedCategoryId ||
        getPanelConfig(updatedTicket.panelId)?.closedCategoryId ||
        ticketCfg.closedCategoryId;
      if (closedCategoryId && 'setParent' in ch) {
        await (ch as TextChannel)
          .setParent(closedCategoryId, { lockPermissions: false })
          .catch(() => {});
      }

      const closedPrefix = ticketCfg.closedPrefix || 'closed-';
      if (!ch.name.startsWith(closedPrefix)) {
        const nextName = `${closedPrefix}${ch.name}`.slice(0, 90);
        await ch.setName(nextName, 'Ticket closed').catch(() => {});
      }

      await refreshTicketWelcomeMessage(guild, updatedTicket);

      const closedEmbed = createTicketClosedEmbed({
        ticketNumber: updatedTicket.ticketNumber,
        closedById: actorId,
        reason: cleanReason,
        transcriptMessageCount: transcript.messageCount,
      });
      const closedRow = createTicketControlRows('CLOSED');
      const closedMsg = await ch
        .send({ embeds: [closedEmbed], components: closedRow })
        .catch(() => null);
      if (closedMsg) {
        localStore.updateData((d) => {
          const t = (d.tickets || []).find((x: any) => x.id === updatedTicket.id);
          if (t) t.closedControlMessageId = closedMsg.id;
        });
      }
    }
  }

  const transcriptsChannelId = localStore.getData().guildConfig.transcriptsChannelId;
  if (transcriptsChannelId) {
    const logCh = await resolveGuildChannel(guild, transcriptsChannelId);
    if (logCh) {
      const logEmbed = createTicketTranscriptLogEmbed({
        ticketNumber: updatedTicket.ticketNumber,
        ticketId: updatedTicket.id,
        ownerId: updatedTicket.ownerId,
        ownerUsername: updatedTicket.ownerUsername,
        category: updatedTicket.category,
        priority: updatedTicket.priority,
        subject: updatedTicket.subject,
        claimedById: getClaimedStaffId(updatedTicket),
        closedById: actorId,
        closeReason: cleanReason,
        messageCount: transcript.messageCount,
        createdAt: updatedTicket.createdAt,
        closedAt: nowIso,
      });
      const attachment = new AttachmentBuilder(Buffer.from(transcript.html, 'utf8'), {
        name: transcript.fileName,
      });
      await logCh.send({ embeds: [logEmbed], files: [attachment] }).catch(() => {});
    }
  }

  if (ticketCfg.dmTranscriptOnClose) {
    try {
      const ownerUser = await client.users.fetch(updatedTicket.ownerId).catch(() => null);
      if (ownerUser) {
        const dmEmbed = createTicketRatingPromptEmbed({
          guildName: guild.name,
          ticketNumber: updatedTicket.ticketNumber,
          subject: updatedTicket.subject,
          closeReason: cleanReason,
        });
        const dmAttachment = new AttachmentBuilder(Buffer.from(transcript.html, 'utf8'), {
          name: transcript.fileName,
        });
        const dmComponents = ticketCfg.requestFeedbackOnClose
          ? [createRatingButtons(updatedTicket.id)]
          : [];
        await ownerUser
          .send({
            embeds: [dmEmbed],
            files: [dmAttachment],
            components: dmComponents,
          })
          .catch(() => {});
      }
    } catch {
      // DMs disabled
    }
  }

  const deleteDelaySec = deleteImmediately ? 5 : ticketCfg.deleteOnCloseSeconds;
  if (ch && deleteDelaySec && deleteDelaySec > 0) {
    const timer = setTimeout(() => {
      void ch.delete('Ticket closed auto-delete').catch(() => {});
    }, deleteDelaySec * 1000);
    timer.unref?.();
  }

  return {
    ticket: updatedTicket,
    transcriptFileName: transcript.fileName,
    messageCount: transcript.messageCount,
  };
}

export async function reopenTicketAction(params: {
  client: Client;
  guild: Guild;
  ticket: any;
  actorId: string;
  actorUsername: string;
}): Promise<any> {
  const { guild, ticket, actorId, actorUsername } = params;
  const ticketCfg = getTicketSystemConfig();
  const nowIso = new Date().toISOString();
  const nextStatus = getClaimedStaffId(ticket)
    ? 'STAFF_CLAIMED'
    : ticketCfg.aiEnabledInTickets && !localStore.getData().guildConfig.aiKillSwitch
      ? 'AI_ACTIVE'
      : 'REOPENED';

  let updated: any = ticket;
  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      const prev = t.status;
      t.status = nextStatus;
      t.closedAt = null;
      t.lastActivityAt = nowIso;
      t.updatedAt = nowIso;
      appendLocalTicketEvent(t, 'TICKET_REOPENED', {
        actorId,
        actorType: actorId === ticket.ownerId ? 'user' : 'staff',
        fromStatus: prev,
        toStatus: nextStatus,
        metadata: { actorUsername },
      });
      updated = t;
    }
  });

  void withDbFallback(
    () =>
      prisma.ticket.update({
        where: { id: ticket.id },
        data: { status: nextStatus as TicketStatus, closedAt: null, lastActivityAt: new Date(nowIso) },
      }),
    () => undefined
  );

  const ch = await resolveGuildChannel(guild, updated.channelId);
  if (ch) {
    if (isThreadChannel(ch)) {
      await ch.setArchived(false, 'Ticket reopened').catch(() => {});
      await ch.setLocked(false, 'Ticket reopened').catch(() => {});
    } else {
      await applyChannelOverwritesForState(guild, updated);

      const supportCategoryId =
        updated.supportCategoryId ||
        getPanelConfig(updated.panelId)?.supportCategoryId ||
        localStore.getData().guildConfig.supportCategoryId;
      if (supportCategoryId && 'setParent' in ch) {
        await (ch as TextChannel)
          .setParent(supportCategoryId, { lockPermissions: false })
          .catch(() => {});
      }

      const closedPrefix = ticketCfg.closedPrefix || 'closed-';
      if (ch.name.startsWith(closedPrefix)) {
        const restored =
          ch.name.slice(closedPrefix.length) ||
          formatTicketChannelName(
            ticketCfg.namingFormat,
            updated.ticketNumber,
            updated.category,
            updated.ownerUsername || 'user'
          );
        await ch.setName(restored.slice(0, 90), 'Ticket reopened').catch(() => {});
      }
    }
  }

  await refreshTicketWelcomeMessage(guild, updated);
  return updated;
}

export async function deleteTicketChannelAction(params: {
  guild: Guild;
  ticket: any;
  actorId: string;
  actorUsername: string;
}): Promise<{ ok: boolean }> {
  const { guild, ticket, actorId, actorUsername } = params;
  if (!ticket.transcriptGeneratedAt) {
    await generateAndSaveTranscript(guild, ticket).catch(() => {});
  }

  const nowIso = new Date().toISOString();
  const ch = await resolveGuildChannel(guild, ticket.channelId);

  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
    if (t) {
      if (t.status !== 'CLOSED') {
        t.status = 'CLOSED';
        t.closedAt = nowIso;
        t.closedBy = actorId;
        t.closedByUsername = actorUsername;
      }
      t.channelDeletedAt = nowIso;
      t.updatedAt = nowIso;
      appendLocalTicketEvent(t, 'TICKET_CHANNEL_DELETED', {
        actorId,
        actorType: 'staff',
      });
    }
  });

  if (ch) {
    const timer = setTimeout(() => {
      void ch.delete(`Deleted by ${actorUsername}`).catch(() => {});
    }, 3000);
    timer.unref?.();
  }

  return { ok: true };
}

export function recordTicketRatingAction(params: {
  ticketId: string;
  userId: string;
  rating: number;
  feedback?: string;
}): { ok: boolean; error?: string; ticket?: any } {
  const { ticketId, userId, rating, feedback } = params;
  if (rating < 1 || rating > 5) {
    return { ok: false, error: 'Rating must be between 1 and 5.' };
  }

  let updated: any = null;
  let denied = false;
  localStore.updateData((d) => {
    const t = (d.tickets || []).find((x: any) => x.id === ticketId);
    if (!t) return;
    if (t.ownerId !== userId) {
      denied = true;
      return;
    }
    const nowIso = new Date().toISOString();
    t.rating = rating;
    if (feedback?.trim()) t.ratingFeedback = feedback.trim();
    t.ratedAt = nowIso;
    appendLocalTicketEvent(t, 'TICKET_RATED', {
      actorId: userId,
      actorType: 'user',
      metadata: { rating, feedback: feedback || null },
    });
    updated = t;
  });

  if (denied) return { ok: false, error: 'Only the ticket owner can submit feedback.' };
  if (!updated) return { ok: false, error: 'Ticket not found.' };
  return { ok: true, ticket: updated };
}

/**
 * Handles Ticket Tool style quick prefix commands inside an active ticket channel:
 * !add, !remove, !rename, !claim, !unclaim, !closerequest, !close, !reopen, !resolve, !priority, !transcript, !note
 */
export async function handleTicketPrefixCommand(
  message: Message,
  ticket: any,
  isStaff: boolean
): Promise<boolean> {
  const prefix = localStore.getData().guildConfig.commandPrefix?.trim() || '!';
  const raw = message.content.trim();
  if (!prefix || !raw.startsWith(prefix)) return false;

  const withoutPrefix = raw.slice(prefix.length).trim();
  if (!withoutPrefix) return false;

  const spaceIdx = withoutPrefix.indexOf(' ');
  const cmd = (spaceIdx >= 0 ? withoutPrefix.slice(0, spaceIdx) : withoutPrefix).toLowerCase();
  const arg = spaceIdx >= 0 ? withoutPrefix.slice(spaceIdx + 1).trim() : '';

  const supported = new Set([
    'add',
    'remove',
    'rename',
    'claim',
    'unclaim',
    'closerequest',
    'close-request',
    'close',
    'reopen',
    'resolve',
    'priority',
    'transcript',
    'note',
  ]);
  if (!supported.has(cmd)) return false;
  if (!message.guild) return true;

  const actorId = message.author.id;
  const actorName = message.author.tag || message.author.username;
  const ch = message.channel as TextChannel | ThreadChannel;

  if (!isStaff && !['close', 'transcript'].includes(cmd)) {
    await message
      .reply({ content: '⛔ Only authorized staff members can use that ticket command.', allowedMentions: { parse: [] } })
      .catch(() => {});
    return true;
  }
  if (!isStaff && ticket.ownerId !== actorId) {
    return true;
  }

  if (isStaff && ['claim', 'unclaim', 'resolve', 'add', 'remove', 'rename', 'priority', 'closerequest', 'close-request', 'close'].includes(cmd)) {
    const claimCheck = canStaffModifyClaimedTicket(ticket, actorId);
    if (!claimCheck.allowed) {
      await message
        .reply({
          content: `⛔ This ticket is claimed by <@${claimCheck.claimedById}>. Only they or the bot owner can modify it.`,
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
      return true;
    }
  }

  if (cmd === 'add' || cmd === 'remove') {
    const res = await updateTicketMemberAccessAction({
      guild: message.guild,
      ticket,
      rawUserInput: arg,
      mode: cmd === 'add' ? 'add' : 'remove',
      actorId,
    });
    await ch
      .send({
        content: res.ok
          ? `${cmd === 'add' ? '➕ Added' : '➖ Removed'} <@${res.targetUserId}>.`
          : `❌ ${res.error}`,
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
    return true;
  }

  if (cmd === 'rename') {
    const res = await renameTicketChannelAction({
      guild: message.guild,
      ticket,
      newName: arg,
      actorId,
    });
    await ch
      .send({
        content: res.ok ? `✏️ Ticket renamed to **#${res.channelName}**.` : `❌ ${res.error}`,
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
    return true;
  }

  if (cmd === 'claim') {
    await claimTicketAction({ guild: message.guild, ticket, staffId: actorId, staffUsername: actorName });
    await ch.send({ content: `📌 <@${actorId}> claimed this ticket.`, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }

  if (cmd === 'unclaim') {
    await unclaimTicketAction({ guild: message.guild, ticket, actorId, actorUsername: actorName });
    await ch.send({ content: `↩️ <@${actorId}> unclaimed this ticket.`, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }

  if (cmd === 'closerequest' || cmd === 'close-request') {
    await sendCloseRequestAction({
      guild: message.guild,
      ticket,
      actorId,
      ...(arg ? { reason: arg } : {}),
    });
    return true;
  }

  if (cmd === 'resolve') {
    await resolveTicketAction({ guild: message.guild, ticket, actorId });
    await ch.send({ content: '✅ Ticket marked as resolved.', allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }

  if (cmd === 'reopen') {
    await reopenTicketAction({
      client: message.client,
      guild: message.guild,
      ticket,
      actorId,
      actorUsername: actorName,
    });
    await ch.send({ content: `🔓 <@${actorId}> reopened this ticket.`, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }

  if (cmd === 'close') {
    const closed = await closeTicketAction({
      client: message.client,
      guild: message.guild,
      ticket,
      actorId,
      actorUsername: actorName,
      reason: arg || undefined,
    });
    await ch
      .send({
        content: `🔒 Ticket closed (${closed.messageCount} messages archived).`,
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
    return true;
  }

  if (cmd === 'priority') {
    const p = arg.toUpperCase();
    if (!['LOW', 'NORMAL', 'HIGH', 'URGENT'].includes(p)) {
      await ch.send({ content: 'Use `low`, `normal`, `high`, or `urgent`.', allowedMentions: { parse: [] } }).catch(() => {});
      return true;
    }
    await updateTicketPriorityAction({
      guild: message.guild,
      ticket,
      priority: p as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT',
      actorId,
    });
    await ch.send({ content: `✅ Priority updated to **${p}**.`, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }

  if (cmd === 'transcript') {
    const transcript = await generateAndSaveTranscript(message.guild, ticket, isStaff);
    const att = new AttachmentBuilder(Buffer.from(transcript.html, 'utf8'), {
      name: transcript.fileName,
    });
    await ch
      .send({
        content: `📄 Transcript generated (**${transcript.messageCount}** messages).`,
        files: [att],
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
    return true;
  }

  if (cmd === 'note' && arg) {
    addStaffNoteAction({ ticket, authorId: actorId, authorName: actorName, content: arg });
    await message.delete().catch(() => {});
    await ch
      .send({ content: '📝 Internal staff note saved to Dashboard.', allowedMentions: { parse: [] } })
      .catch(() => {});
    return true;
  }

  return false;
}

export async function runTicketInactivitySweep(client: Client): Promise<number> {
  const ticketCfg = getTicketSystemConfig();
  const hours = Number(ticketCfg.autoCloseInactiveHours || 0);
  if (hours <= 0) return 0;

  const now = Date.now();
  const closeThresholdMs = hours * 60 * 60 * 1000;
  const warnThresholdMs = closeThresholdMs * 0.75;
  const tickets = (localStore.getData().tickets || []).filter((t: any) =>
    ['AI_ACTIVE', 'WAITING_CUSTOMER', 'RESOLVED', 'NEW'].includes(t.status)
  );

  let closedCount = 0;
  for (const t of tickets) {
    const lastMs = new Date(t.lastActivityAt || t.createdAt).getTime();
    if (!Number.isFinite(lastMs)) continue;
    const idleMs = now - lastMs;
    const guild = client.guilds.cache.get(t.guildId);
    if (!guild) continue;

    if (idleMs >= closeThresholdMs) {
      await closeTicketAction({
        client,
        guild,
        ticket: t,
        actorId: client.user?.id || 'system',
        actorUsername: 'Auto-Close Policy',
        reason: `Automatically closed after ${hours}h of inactivity.`,
      }).catch(() => {});
      closedCount++;
    } else if (idleMs >= warnThresholdMs && !t.inactivityWarnedAt) {
      const ch = await resolveGuildChannel(guild, t.channelId);
      if (ch) {
        await ch
          .send({
            content: `<@${t.ownerId}> This ticket has been inactive for a while and will automatically close soon if there is no reply.`,
            allowedMentions: { users: [t.ownerId] },
          })
          .catch(() => {});
      }
      localStore.updateData((d) => {
        const target = (d.tickets || []).find((x: any) => x.id === t.id);
        if (target) target.inactivityWarnedAt = new Date().toISOString();
      });
    }
  }

  return closedCount;
}

export function startTicketMaintenanceTimer(client: Client): void {
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }
  maintenanceTimer = setInterval(() => {
    void runTicketInactivitySweep(client).catch(() => {});
  }, 5 * 60_000);
  maintenanceTimer.unref?.();
}
