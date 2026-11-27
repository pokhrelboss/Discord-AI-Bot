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

const RELEVANT_TOPIC_REGEX =
  /\b(price|prices|pricing|cost|costs|how\s*much|cheapest|budget|product|products|catalog|plans?|editions?|subscription|purchase|buy|checkout|trial|discount|xp\s*rewards?|knife\.?baby|knife\s*(?:zen|prime|fury|evo|web|universal|colorbot)|(?:^|\s)(?:zen|prime|fury|evo)(?:\s|$|[?!.,])|valorant\s*legit|aim\s*assist|magnet\s*aim|trigger\s*bot|humanization|recoil|passthrough|arduino|leonardo|rp2040|arduino\s*due|host\s*shield|firmware|1pc|2pc|hwid|anti.?cheat|what\s+do\s+(?:you|we)\s+do|what\s+(?:is|are)\s+(?:knife|we|this)|who\s+are\s+we|who\s+(?:made|created|built|owns|runs)\s+(?:you|this|the\s+bot)|supported\s+games?|refund|invoice|licen[cs]e|download|owner|bot|rules?|staff|channels?|roles?|announcements?)\b/i;

const GAME_SUPPORT_QUESTION_REGEX =
  /(?:\b(valorant|cs2|counter.?strike|warzone|black\s*ops\s*7|battlefield\s*2042|roblox|fortnite|rust)\b.*\b(work|support|compatible|include|exclude|run|ban|require|hardware|arduino|price|cost|edition|plan|evo|zen|fury|prime)\b|\b(work|support|compatible|include|exclude|require|hardware|edition|plan|evo|zen|fury|prime)\b.*\b(valorant|cs2|counter.?strike|warzone|black\s*ops\s*7|battlefield\s*2042|roblox|fortnite|rust)\b|\b(valorant|cs2|counter.?strike|warzone|roblox|fortnite|rust)\b.*\?)/i;

export function isRelevantBotOrPricingMessage(text: string): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  return RELEVANT_TOPIC_REGEX.test(clean) || GAME_SUPPORT_QUESTION_REGEX.test(clean);
}

export function resolveChannelMode(
  configuredMode: string | null | undefined,
  channelId: string,
  generalChannelId?: string | null,
  isTicketChannel = false
): NormalizedChannelMode {
  if (isTicketChannel) return 'TICKET';
  if (configuredMode) return normalizeChannelMode(configuredMode);
  if (generalChannelId && channelId === generalChannelId) return 'SMART_CONVERSATION';
  return 'SMART_CONVERSATION'; // Read every channel passively; reply only when relevant, tagged, or asked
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
    if (input.isMentioned || input.isReplyToBot || input.isDirectToBotName) {
      return { respond: true, reason: 'mention_or_reply' };
    }
    return { respond: false, reason: 'mention_only_not_addressed' };
  }

  if (input.mode === 'SMART_CONVERSATION') {
    if (
      input.isMentioned ||
      input.isReplyToBot ||
      input.isDirectToBotName ||
      input.isPricingOrBotQuestion ||
      input.isGeneralQuestion
    ) {
      return { respond: true, reason: 'smart_conversation_engaged' };
    }
    return { respond: false, reason: 'smart_conversation_quiet' };
  }

  return { respond: false, reason: 'default_off' };
}
