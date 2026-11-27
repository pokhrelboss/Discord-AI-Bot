export type IntentCategory =
  | 'DISENGAGE'
  | 'IDENTITY_CHECK'
  | 'OWNER_IDENTITY'
  | 'SERVER_INFO'
  | 'FIRMWARE_HARDWARE'
  | 'PRODUCT_CATALOG'
  | 'SUPPORT_ACCOUNT'
  | 'CASUAL';

export type FastPathType = 'fast_casual' | 'cached_owner' | 'kb_rag' | 'ticket_assist' | 'ignored';

export type ModelTier = 'fast' | 'strong';

export interface RouteDecision {
  intent: IntentCategory;
  path: FastPathType;
  modelTier: ModelTier;
  promptKey: 'CASUAL_COMPANION' | 'COMMUNITY_RESPONDER' | 'CATALOG_ASSISTANT' | 'SUPPORT_ASSISTANT';
  needsRetrieval: boolean;
  checksLiveCatalog: boolean;
  preferredTopics?: string[];
  cachedSnippet?: string;
}

const DISENGAGE_REGEX =
  /^\s*(stop|stop replying|stop talking|shut up|be quiet|quiet|leave me alone|mute yourself|dont reply|don't reply)(\s+please)?[\s!.]*$/i;
export const OWNER_REGEX = /\bwho\s+(made|created|built|owns|runs)\s+(you|this|the bot)\b/i;
export const BOT_IDENTITY_REGEX =
  /\b(who are you|what are you|what is your name|what\s+do\s+(?:you|we)\s+do|what\s+are\s+we|who\s+are\s+we|about\s+(?:this|your)\s+(?:company|brand|service|platform|ecosystem)|tell me about\s+(?:you|yourself|us|this server))\b/i;
const IDENTITY_CHECK_REGEX = /\b(do you (know|remember) me|who am i|what is my name)\b/i;
const PRODUCT_REGEX =
  /\b(products?|prices?|pricing|catalog|plans?|editions?|subscription|purchase|checkout|cheapest|trial|cost|knife\.?baby|knife\s*web|universal|colorbot|zen|prime|fury|evo|aim\s*assist|magnet\s*aim|trigger\s*bot|humanization|recoil|valorant|cs2|counter.?strike|warzone|black\s*ops|battlefield|roblox|fortnite|rust|games?|features?|xp\s*rewards?|referrals?)\b/i;
const HARDWARE_SUPPORT_REGEX =
  /\b(support|help|troubleshoot|refund|billing|ticket|order|invoice|licen[cs]e|activation|hwid|reset|1pc|2pc|passthrough|arduino|leonardo|rp2040|host\s*shield|firmware|usb|download|setup|install|anti.?cheat|ban(?:ned|nable)?|undetect(?:ed)?|dashboard)\b/i;
const SERVER_INFO_REGEX =
  /\b(server|rules?|channels?|roles?|staff|moderators?|announcements?|member count)\b/i;
// No creator, relationship, brand, or provider identity is imposed on generated replies.
export function guardBotIdentityText(
  text: string,
  _opts?: { userInput?: string; isVerifiedOwner?: boolean }
): string {
  return text.trim();
}
export function classifyMessageIntent(input: string, isTicketChannel = false): RouteDecision {
  const text = (input || '').trim();
  const modelTier: ModelTier =
    isTicketChannel ||
    text.length > 190 ||
    /troubleshoot|diagnose|architecture|step.by.step/i.test(text)
      ? 'strong'
      : 'fast';
  if (isTicketChannel)
    return {
      intent: 'SUPPORT_ACCOUNT',
      path: 'ticket_assist',
      modelTier,
      promptKey: 'SUPPORT_ASSISTANT',
      needsRetrieval: true,
      checksLiveCatalog: PRODUCT_REGEX.test(text),
    };
  if (DISENGAGE_REGEX.test(text))
    return {
      intent: 'DISENGAGE',
      path: 'fast_casual',
      modelTier: 'fast',
      promptKey: 'CASUAL_COMPANION',
      needsRetrieval: false,
      checksLiveCatalog: false,
    };
  if (OWNER_REGEX.test(text) || BOT_IDENTITY_REGEX.test(text))
    return {
      intent: 'OWNER_IDENTITY',
      path: 'kb_rag',
      modelTier: 'fast',
      promptKey: 'COMMUNITY_RESPONDER',
      needsRetrieval: true,
      checksLiveCatalog: false,
    };
  if (IDENTITY_CHECK_REGEX.test(text))
    return {
      intent: 'IDENTITY_CHECK',
      path: 'fast_casual',
      modelTier: 'fast',
      promptKey: 'CASUAL_COMPANION',
      needsRetrieval: false,
      checksLiveCatalog: false,
    };
  if (PRODUCT_REGEX.test(text))
    return {
      intent: 'PRODUCT_CATALOG',
      path: 'kb_rag',
      modelTier,
      promptKey: 'CATALOG_ASSISTANT',
      needsRetrieval: true,
      checksLiveCatalog: true,
    };
  if (SERVER_INFO_REGEX.test(text))
    return {
      intent: 'SERVER_INFO',
      path: 'kb_rag',
      modelTier,
      promptKey: 'COMMUNITY_RESPONDER',
      needsRetrieval: true,
      checksLiveCatalog: false,
    };
  if (HARDWARE_SUPPORT_REGEX.test(text))
    return {
      intent: 'SUPPORT_ACCOUNT',
      path: 'kb_rag',
      modelTier,
      promptKey: 'SUPPORT_ASSISTANT',
      needsRetrieval: true,
      checksLiveCatalog: false,
    };
  return {
    intent: 'CASUAL',
    path: 'fast_casual',
    modelTier,
    promptKey: 'CASUAL_COMPANION',
    needsRetrieval: false,
    checksLiveCatalog: false,
  };
}
