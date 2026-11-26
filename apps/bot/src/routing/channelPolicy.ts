export type NormalizedChannelMode =
  'DISABLED' | 'REPLY_ALL' | 'SMART_CONVERSATION' | 'MENTION_ONLY' | 'MODERATION_ONLY' | 'TICKET';

export function normalizeChannelMode(mode?: string | null): NormalizedChannelMode {
  const m = (mode || '').toUpperCase().trim();
  if (m === 'OFF' || m === 'DISABLED') return 'DISABLED';
  if (m === 'CONVERSATIONAL' || m === 'REPLY_ALL') return 'REPLY_ALL';
  if (m === 'SUPPORT_AUTO' || m === 'SMART_CONVERSATION') return 'SMART_CONVERSATION';
  if (m === 'MODERATION_ONLY') return 'MODERATION_ONLY';
  if (m === 'TICKET') return 'TICKET';
  if (m === 'MENTION_ONLY') return 'MENTION_ONLY';
  return 'MENTION_ONLY';
}

export interface ReplyDecisionInput {
  mode: NormalizedChannelMode;
  channelId: string;
  generalChannelId?: string | null | undefined;
  isTicketChannel: boolean;
  ticketStatus?: string | undefined;
  isMentioned: boolean;
  isReplyToBot: boolean;
  isDirectToBotName: boolean;
  hasActiveThreadWithUser: boolean;
  content: string;
  isPricingOrBotQuestion: boolean;
  isGeneralQuestion: boolean;
}

export function resolveChannelMode(
  configuredMode: string | null | undefined,
  channelId: string,
  generalChannelId?: string | null,
  isTicketChannel = false
): NormalizedChannelMode {
  if (isTicketChannel) return 'TICKET';
  if (configuredMode) return normalizeChannelMode(configuredMode);
  if (generalChannelId && channelId === generalChannelId) return 'REPLY_ALL';
  return 'MENTION_ONLY'; // Conservative default for unconfigured channels
}

export function shouldRespondToMessage(input: ReplyDecisionInput): {
  respond: boolean;
  reason: string;
} {
  if (input.isTicketChannel || input.mode === 'TICKET') {
    const activeStatuses = ['NEW', 'AI_ACTIVE', 'WAITING_CUSTOMER', 'REOPENED'];
    if (input.ticketStatus && !activeStatuses.includes(input.ticketStatus)) {
      return { respond: false, reason: `ticket_paused_${input.ticketStatus}` };
    }
    return { respond: true, reason: 'ticket_ai_active' };
  }

  if (input.mode === 'DISABLED' || input.mode === 'MODERATION_ONLY') {
    return { respond: false, reason: `mode_${input.mode.toLowerCase()}` };
  }

  if (input.mode === 'REPLY_ALL') {
    if (!input.content.trim()) {
      return { respond: false, reason: 'empty_content' };
    }
    return { respond: true, reason: 'reply_all' };
  }

  if (input.mode === 'MENTION_ONLY') {
    if (input.isMentioned || input.isReplyToBot) {
      return { respond: true, reason: 'mention_or_reply' };
    }
    return { respond: false, reason: 'mention_only_not_addressed' };
  }

  if (input.mode === 'SMART_CONVERSATION') {
    if (
      input.isMentioned ||
      input.isReplyToBot ||
      input.isDirectToBotName ||
      input.hasActiveThreadWithUser ||
      input.isPricingOrBotQuestion ||
      input.isGeneralQuestion
    ) {
      return { respond: true, reason: 'smart_conversation_engaged' };
    }
    return { respond: false, reason: 'smart_conversation_quiet' };
  }

  return { respond: false, reason: 'default_off' };
}
