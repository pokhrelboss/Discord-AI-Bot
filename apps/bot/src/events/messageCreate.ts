import { Message, Events, MessageType } from 'discord.js';
import { prisma, localStore, withDbFallback, TicketStatus, ModerationAction } from '@discord-ai/db';
import {
  aiOrchestrator,
  classifyMessageIntent,
  conversationMemory,
  buildScopeKey,
  recordTraceTelemetry,
} from '@discord-ai/ai';
import { publicChatLimiter } from '@discord-ai/security';
import { createModActionEmbed, isTicketStaffMember } from '@discord-ai/discord';
import {
  isRelevantBotOrPricingMessage,
  resolveChannelMode,
  shouldRespondToMessage,
} from '../routing/channelPolicy.js';
import { DiscordMessageStreamer } from '../routing/discordMessageStreamer.js';
import { isBotOwner } from '@discord-ai/shared';
import { handleOwnerCommand } from '../services/ownerActions.js';
import {
  isPrivateBotInformationRequest,
  PRIVATE_BOT_INFORMATION_REPLY,
} from '../commands/commandAccess.js';
import { applyViolationPolicy, DIRECT_ABUSE_PATTERN } from '../services/moderationPolicy.js';
import {
  evaluateMessageSecurity,
  evaluateWebhookMessageSecurity,
  handleSecurityPrefixCommand,
} from '../services/securityService.js';
import {
  handleTicketPrefixCommand,
  recordIncomingTicketMessage,
  recordTicketAssistantOrStaffMessage,
} from '../services/ticketService.js';

export const name = Events.MessageCreate;

// Message ID deduplication lock (in-flight RAM guard + cross-restart persisted ID cache)
const activeInFlightMessageIds = new Set<string>();

function acquireMessageLock(id?: string, scopeKey = 'global'): boolean {
  if (!id) return true;
  if (activeInFlightMessageIds.has(id)) {
    localStore.recordMessagingMetric({ duplicateEventsBlocked: 1 });
    return false;
  }
  if (!localStore.tryAcquireMessageId(id, scopeKey)) {
    return false;
  }
  activeInFlightMessageIds.add(id);
  return true;
}

function releaseMessageLock(id?: string): void {
  if (id) activeInFlightMessageIds.delete(id);
}

// Per-channel coordination: in-flight AbortControllers and ordered channel queues
const channelQueues = new Map<string, Promise<void>>();
const channelPendingCount = new Map<string, number>();
const inFlightControllers = new Map<string, AbortController>();
// Track recent bot engagement per channel/user for SMART_CONVERSATION continuity
const recentEngagements = new Map<string, number>();

export async function execute(message: Message) {
  const eventReceivedMs = performance.now();

  // 0. Fast hygiene gates (ignore own/bot/webhook/system/duplicate messages)
  if (message.webhookId) {
    await evaluateWebhookMessageSecurity(message).catch(() => {});
    return;
  }
  if (message.author.bot || message.system) return;
  if (message.client?.user && message.author.id === message.client.user.id) return;
  if (
    message.type !== undefined &&
    message.type !== MessageType.Default &&
    message.type !== MessageType.Reply
  ) {
    return;
  }
  const guildId = message.guildId;
  if (!guildId) return;

  const dedupScope = `${guildId}:${message.channelId}`;
  if (!acquireMessageLock(message.id, dedupScope)) return;

  try {
    await executeInternal(message, guildId, eventReceivedMs);
  } finally {
    releaseMessageLock(message.id);
  }
}

async function executeInternal(message: Message, guildId: string, eventReceivedMs: number) {
  const store = localStore.getData();
  const guildConfig = store.guildConfig;

  // Administrative requests are parsed deterministically; model output never executes actions.
  if (await handleOwnerCommand(message)) return;
  if (await handleSecurityPrefixCommand(message)) return;
  if (await evaluateMessageSecurity(message)) return;

  // 1. Deterministic Hard Moderation Rules FIRST (< 1ms, completely independent of AI latency!)
  if (!guildConfig?.moderationKillSwitch && !isBotOwner(message.author.id)) {
    const rules = await withDbFallback<any[]>(
      () =>
        prisma.moderationRule.findMany({
          where: { guildId, isEnabled: true },
        }),
      () =>
        (store.moderationRules || []).filter(
          (r: any) => r.isEnabled && (!r.guildId || r.guildId === guildId)
        )
    );

    const contentLower = message.content.toLowerCase();
    let hasDryRunMatch = false;
    for (const rule of rules) {
      if (rule.exemptChannels?.includes(message.channelId)) continue;
      if (
        message.member &&
        rule.exemptRoles?.some((r: string) => message.member?.roles.cache.has(r))
      ) {
        continue;
      }

      let matched = false;
      let matchPattern = '';

      for (const kw of rule.keywords || []) {
        if (contentLower.includes(kw.toLowerCase())) {
          matched = true;
          matchPattern = kw;
          break;
        }
      }

      if (!matched) {
        for (const dom of rule.domains || []) {
          if (contentLower.includes(dom.toLowerCase())) {
            matched = true;
            matchPattern = dom;
            break;
          }
        }
      }

      if (!matched && rule.pattern) {
        try {
          const regex = new RegExp(rule.pattern, rule.patternFlags || 'i');
          if (regex.test(message.content)) {
            matched = true;
            matchPattern = rule.pattern;
          }
        } catch {
          // ignore malformed regex
        }
      }

      if (matched) {
        if (rule.isDryRun) hasDryRunMatch = true;
        const modEventRecord = {
          id: `mod_${Date.now()}`,
          guildId,
          ruleId: rule.id,
          targetUserId: message.author.id,
          targetUsername: message.author.tag,
          channelId: message.channelId,
          messageId: message.id,
          contentSnippet: message.content.slice(0, 200),
          matchedPattern: matchPattern,
          action: rule.action,
          isDryRun: Boolean(rule.isDryRun),
          actionResult: rule.isDryRun
            ? 'DRY_RUN (Logged only)'
            : `Matched rule; owner escalation policy evaluated: ${rule.action}`,
          createdAt: new Date().toISOString(),
        };

        localStore.updateDataDeferred((d) => {
          if (!d.moderationEvents) d.moderationEvents = [];
          d.moderationEvents.unshift(modEventRecord);
          if (d.moderationEvents.length > 200) {
            d.moderationEvents = d.moderationEvents.slice(0, 200);
          }
        });

        void withDbFallback(
          () =>
            prisma.moderationEvent.create({
              data: {
                guildId,
                ruleId: rule.id,
                targetUserId: message.author.id,
                targetUsername: message.author.tag,
                channelId: message.channelId,
                messageId: message.id,
                contentSnippet: message.content.slice(0, 200),
                matchedPattern: matchPattern,
                action: rule.action,
                isDryRun: Boolean(rule.isDryRun),
                actionResult: modEventRecord.actionResult,
              },
            }),
          () => undefined
        );

        if (!rule.isDryRun) {
          if (rule.action !== 'LOG_ONLY') await applyViolationPolicy(message, rule.name);
          return;
        }
      }
    }
    if (!hasDryRunMatch && DIRECT_ABUSE_PATTERN.test(message.content)) {
      await applyViolationPolicy(message, 'Direct abusive message');
      return;
    }
  }

  // 2. Ticket Lookup & Transcript Recording (before AI kill switch so activity/history still tracks)
  const ticket = await withDbFallback<any>(
    () => prisma.ticket.findFirst({ where: { channelId: message.channelId } }),
    () => (store.tickets || []).find((t: any) => t.channelId === message.channelId) || null
  );

  const isStaffInTicket = Boolean(
    ticket &&
      isTicketStaffMember(message.member, message.author.id, guildConfig?.staffRoleIds || [])
  );
  if (ticket) {
    if (await handleTicketPrefixCommand(message, ticket, isStaffInTicket)) {
      return;
    }
    recordIncomingTicketMessage(message, isStaffInTicket);
    if (guildConfig?.ticketConfig?.aiEnabledInTickets === false) return;
  }

  // Respect global AI kill switch
  if (guildConfig?.aiKillSwitch) return;

  // 3. Load Channel Configuration (< 0.1ms)
  const channelConfig = await withDbFallback<any>(
    () =>
      prisma.channelConfig.findUnique({
        where: { guildId_channelId: { guildId, channelId: message.channelId } },
      }),
    () =>
      (guildConfig?.channelConfigs || []).find((c: any) => c.channelId === message.channelId) ||
      null
  );

  // Check ignored roles
  if (
    channelConfig?.ignoreRoleIds?.length &&
    message.member &&
    channelConfig.ignoreRoleIds.some((r: string) => message.member?.roles.cache.has(r))
  ) {
    return;
  }

  // Check user opt-out and temporary "stop replying" disengage
  const botUser = message.client?.user;
  const isMentioned = Boolean(botUser && message.mentions?.has?.(botUser));
  const isReplyToBot = Boolean(
    message.reference?.messageId &&
    message.channel?.messages?.cache?.get(message.reference.messageId)?.author?.id === botUser?.id
  );

  // In tickets, don't interrupt staff talking to members unless staff explicitly mentions/replies to the bot
  if (ticket && isStaffInTicket && message.author.id !== ticket.ownerId && !isMentioned && !isReplyToBot) {
    return;
  }

  const userConsent = (store.userConsents || []).find(
    (u) => u.guildId === guildId && u.userId === message.author.id
  );
  if (userConsent?.consentState === 'OPTED_OUT') {
    return;
  }
  if (userConsent?.chatStoppedUntil) {
    const untilMs = new Date(userConsent.chatStoppedUntil).getTime();
    if (Date.now() < untilMs && !isMentioned && !isReplyToBot) {
      return;
    }
    if (isMentioned || isReplyToBot) {
      // Explicit ping re-engages
      localStore.updateDataDeferred((d) => {
        const u = d.userConsents?.find(
          (x) => x.guildId === guildId && x.userId === message.author.id
        );
        if (u) u.chatStoppedUntil = null;
      });
    }
  }

  const cleanedTextRaw = botUser
    ? message.content.replace(new RegExp(`<@!?${botUser.id}>`, 'g'), '').trim()
    : message.content.trim();

  const prefix = guildConfig?.commandPrefix?.trim() || '!';
  const startsWithAskPrefix =
    prefix &&
    (cleanedTextRaw.toLowerCase().startsWith(`${prefix.toLowerCase()}ask `) ||
      cleanedTextRaw.toLowerCase().startsWith(`${prefix.toLowerCase()}bot `));

  const cleanedText = startsWithAskPrefix
    ? cleanedTextRaw.slice(cleanedTextRaw.indexOf(' ') + 1).trim()
    : cleanedTextRaw;

  const allowNameTriggers = guildConfig?.respondToNameTriggers !== false;
  const isDirectToBotName =
    startsWithAskPrefix ||
    (allowNameTriggers && /\b(bot\s*ai|hey\s+bot|yo\s+bot|knife\s*bot)\b/i.test(cleanedText));
  const engagementKey = `${message.channelId}:${message.author.id}`;
  const lastEngaged = recentEngagements.get(engagementKey) || 0;
  const hasActiveThreadWithUser = Date.now() - lastEngaged < 90_000;

  const isPricingOrBotQuestion = isRelevantBotOrPricingMessage(cleanedText);
  const isGeneralQuestion =
    /\?/.test(cleanedText) &&
    /^(?:what\s+(?:are|is|do)\s+(?:you|we)|who\s+(?:are|is)\s+(?:you|we)|how\s+(?:do|can)\s+i\s+(?:buy|pay|setup|install|use|download|open|reset|get)|where\s+(?:do|can)\s+i\s+(?:buy|download|get\s+help))\b/i.test(
      cleanedText
    );

  const effectiveMode = resolveChannelMode(
    channelConfig?.mode,
    message.channelId,
    guildConfig?.generalChannelId || process.env['DISCORD_GENERAL_CHANNEL_ID'],
    Boolean(ticket)
  );

  const policyDecision = shouldRespondToMessage({
    mode: effectiveMode,
    channelId: message.channelId,
    generalChannelId: guildConfig?.generalChannelId || process.env['DISCORD_GENERAL_CHANNEL_ID'],
    isTicketChannel: Boolean(ticket),
    ticketStatus: ticket?.status,
    isMentioned,
    isReplyToBot,
    isDirectToBotName,
    hasActiveThreadWithUser,
    content: cleanedText,
    isPricingOrBotQuestion,
    isGeneralQuestion,
  });

  if (!policyDecision.respond) {
    // Still passively track user utterance in rolling channel memory (capped cleanly, no AI call!)
    if (
      !ticket &&
      effectiveMode !== 'DISABLED' &&
      effectiveMode !== 'MODERATION_ONLY' &&
      cleanedText.length > 0 &&
      cleanedText.length < 400
    ) {
      const passiveScope = buildScopeKey({
        guildId,
        channelId: message.channelId,
        threadId: message.channel?.isThread?.() ? message.channelId : undefined,
      });
      conversationMemory.append(
        passiveScope,
        {
          role: 'user',
          authorId: message.author.id,
          authorName: message.member?.displayName || message.author.username || message.author.tag,
          messageId: message.id,
          content: cleanedText,
          timestamp: Date.now(),
        },
        {
          guildId,
          channelId: message.channelId,
          userId: message.author.id,
          ttlMinutes: guildConfig?.shortTermTtlMinutes ?? 120,
          persistNow: false,
        }
      );
    }
    return;
  }

  if (!isBotOwner(message.author.id) && isPrivateBotInformationRequest(cleanedText)) {
    await message
      .reply({ content: PRIVATE_BOT_INFORMATION_REPLY, allowedMentions: { repliedUser: false } })
      .catch(() => {});
    return;
  }

  // Handle "stop replying" quickly without hitting LLM or blocking queues
  const fastRoute = classifyMessageIntent(cleanedText, Boolean(ticket));
  if (fastRoute.intent === 'DISENGAGE' && !ticket) {
    localStore.updateDataDeferred((d) => {
      if (!d.userConsents) d.userConsents = [];
      const existing = d.userConsents.find(
        (u) => u.guildId === guildId && u.userId === message.author.id
      );
      const stopUntil = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      if (existing) {
        existing.chatStoppedUntil = stopUntil;
        existing.updatedAt = new Date().toISOString();
      } else {
        d.userConsents.push({
          guildId,
          userId: message.author.id,
          consentState: 'UNKNOWN',
          dmOptIn: false,
          salesOptIn: false,
          voiceOptIn: false,
          chatStoppedUntil: stopUntil,
          updatedAt: new Date().toISOString(),
        });
      }
    });
    recentEngagements.delete(engagementKey);
    const ack = "got it — I'll stay quiet here unless you ping me.";
    await message.reply({ content: ack, allowedMentions: { repliedUser: false } }).catch(() => {});
    const totalMs = Math.max(1, Math.round(performance.now() - eventReceivedMs));
    recordTraceTelemetry({
      id: `tr_${Date.now()}`,
      timestamp: new Date().toISOString(),
      guildId,
      channelId: message.channelId,
      mode: effectiveMode,
      intent: 'DISENGAGE',
      path: 'fast_casual',
      provider: 'local',
      model: 'router-fast-disengage',
      success: true,
      spans: {
        routeMs: totalMs,
        retrievalMs: 0,
        modelRequestStartMs: 0,
        ttftMs: totalMs,
        firstVisibleMs: totalMs,
        totalMs,
      },
      tokens: { prompt: 0, completion: 0, total: 0 },
      matchedDocIds: [],
    });
    return;
  }

  // Per-channel rate limiting & burst load-shedding
  if (!ticket) {
    const cooldownSec = channelConfig?.cooldownSeconds ?? 2;
    const limitKey = `${guildId}:${message.channelId}:chat`;
    const limit = publicChatLimiter.check(limitKey, {
      windowMs: Math.max(2000, cooldownSec * 1000),
      maxRequests: 4,
    });
    if (!limit.allowed) {
      return;
    }
  }

  // Supersede active in-flight stream from SAME author in SAME channel before visible text sent
  const flightKey = `${message.channelId}:${message.author.id}`;
  const prevController = inFlightControllers.get(flightKey);
  if (prevController) {
    prevController.abort();
    inFlightControllers.delete(flightKey);
  }

  // Load-shedding: never build an unbounded channel queue
  const pending = channelPendingCount.get(message.channelId) || 0;
  if (pending >= (channelConfig?.maxConcurrent ?? 3)) {
    return;
  }
  channelPendingCount.set(message.channelId, pending + 1);

  const currentTask = (channelQueues.get(message.channelId) || Promise.resolve()).then(async () => {
    const controller = new AbortController();
    inFlightControllers.set(flightKey, controller);

    try {
      // Check ticket state again inside queue (staff might have claimed while queued!)
      if (ticket) {
        const latestTicket = await withDbFallback<any>(
          () => prisma.ticket.findFirst({ where: { channelId: message.channelId } }),
          () =>
            (localStore.getData().tickets || []).find(
              (t: any) => t.channelId === message.channelId
            ) || null
        );
        if (
          latestTicket &&
          latestTicket.status !== TicketStatus.AI_ACTIVE &&
          latestTicket.status !== TicketStatus.NEW &&
          latestTicket.status !== TicketStatus.REOPENED
        ) {
          return;
        }
      }

      if ('sendTyping' in message.channel) {
        void (message.channel as any).sendTyping().catch(() => {});
      }

      const streamingEnabled =
        channelConfig?.streamingEnabled ?? guildConfig?.aiProviderConfig?.streamingEnabled ?? true;
      const streamer = new DiscordMessageStreamer(message, {
        streamingEnabled,
        initialDelayMs: guildConfig?.streamInitialDelayMs ?? 500,
        updateIntervalMs: guildConfig?.streamUpdateIntervalMs ?? 850,
        minChunkChars: guildConfig?.streamMinChunkChars ?? 48,
        maxMessageLength: 1950,
        allowedMentions: { repliedUser: false },
      });
      controller.signal.addEventListener('abort', () => streamer.abort(), { once: true });

      const memberRoleIds = message.member ? Array.from(message.member.roles.cache.keys()) : [];

      const streamResult = await aiOrchestrator.generateStream(
        {
          guildId,
          channelId: message.channelId,
          threadId: message.channel?.isThread?.() ? message.channelId : undefined,
          ticketId: ticket?.id,
          messageId: message.id,
          userId: message.author.id,
          authorName: message.member?.displayName || message.author.username || message.author.tag,
          memberRoleIds,
          channelMode: effectiveMode,
          promptType: ticket ? 'SUPPORT_ASSISTANT' : 'COMMUNITY_RESPONDER',
          userInput: cleanedText || 'hey',
          abortSignal: controller.signal,
          humorLevel: channelConfig?.humorLevel || guildConfig?.aiProviderConfig?.humorLevel,
          replyLength: channelConfig?.replyLength || guildConfig?.aiProviderConfig?.replyLength,
        },
        (_delta, fullText) => {
          if (controller.signal.aborted) return;
          streamer.onDelta(fullText);
        }
      );

      if (controller.signal.aborted) {
        streamer.abort();
        return;
      }

      recentEngagements.set(engagementKey, Date.now());
      const finalReplyText =
        streamResult.text || 'I hit a snag generating that response — please try again.';
      await streamer.finalize(
        finalReplyText,
        'send' in message.channel ? (message.channel as any) : undefined
      );
      if (ticket) {
        recordTicketAssistantOrStaffMessage({
          ticketId: ticket.id,
          authorId: message.client?.user?.id || 'bot_ai',
          authorName: message.client?.user?.username || 'Assistant',
          isBot: true,
          isStaff: false,
          content: finalReplyText,
        });
      }
    } catch (err: any) {
      if (!controller.signal.aborted && err?.name !== 'AbortError') {
        console.error('[messageCreate] Pipeline error:', err?.message || err);
        localStore.recordMessagingMetric(
          { apiErrors: 1 },
          err?.message || 'Message pipeline failure'
        );
        localStore.appendErrorLog({
          source: 'bot',
          level: 'error',
          code: 'MESSAGE_PIPELINE_ERROR',
          message: err?.message || 'Message pipeline failure',
          context: { guildId, channelId: message.channelId },
        });
      }
    } finally {
      if (inFlightControllers.get(flightKey) === controller) {
        inFlightControllers.delete(flightKey);
      }
      const cur = channelPendingCount.get(message.channelId) || 1;
      channelPendingCount.set(message.channelId, Math.max(0, cur - 1));
    }
  });

  channelQueues.set(
    message.channelId,
    currentTask.catch(() => {})
  );
  await currentTask;
}
