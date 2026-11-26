// Application-wide constants

export const BOT_VERSION = '1.0.0';
export const API_VERSION = 'v1';

// Owner authorization is supplied at startup and fails closed when unset.
const configuredOwnerId = process.env['DISCORD_OWNER_ID']?.trim() || '';
export const BOT_OWNER_ID = /^\d{15,22}$/.test(configuredOwnerId) ? configuredOwnerId : '';
export function isBotOwner(userId?: string | null): boolean {
  return Boolean(BOT_OWNER_ID && userId && userId === BOT_OWNER_ID);
}

// Discord limits
export const DISCORD = {
  MAX_MESSAGE_LENGTH: 2000,
  MAX_EMBED_DESCRIPTION: 4096,
  MAX_EMBED_FIELD_VALUE: 1024,
  MAX_EMBED_FIELDS: 25,
  MAX_EMBED_AUTHOR_NAME: 256,
  MAX_EMBED_TITLE: 256,
  MAX_EMBED_FOOTER: 2048,
  MAX_EMBED_TOTAL: 6000,
  MAX_COMPONENTS_PER_ROW: 5,
  MAX_ACTION_ROWS: 5,
  MAX_SELECT_OPTIONS: 25,
  MAX_BUTTONS: 25,
  MAX_MODAL_COMPONENTS: 5,
  MAX_SLASH_OPTIONS: 25,
  MAX_CHOICE_VALUE_LENGTH: 100,
  MAX_AUTOCOMPLETE_CHOICES: 25,
  EMBED_COLORS: {
    DEFAULT: 0x5865f2, // Discord blurple
    SUCCESS: 0x57f287,
    WARNING: 0xfee75c,
    ERROR: 0xed4245,
    INFO: 0x5865f2,
    MODERATION: 0xeb459e,
    AI: 0x00b0f4,
  },
} as const;

// Ticket constants
export const TICKET = {
  MAX_OPEN_DEFAULT: 1,
  MAX_SUBJECT_LENGTH: 200,
  MAX_DESCRIPTION_LENGTH: 4000,
  INACTIVE_CLOSE_HOURS_DEFAULT: 48,
} as const;

// Moderation constants
export const MODERATION = {
  MAX_REASON_LENGTH: 1000,
  WARN_DECAY_DAYS_DEFAULT: 30,
  DEFAULT_MUTE_DURATION: 3600, // 1 hour in seconds
  DEFAULT_TIMEOUT_DURATION: 600, // 10 minutes in seconds
  MAX_BAN_DELETE_DAYS: 7,
} as const;

// AI constants
export const AI = {
  MAX_SYSTEM_PROMPT: 8000,
  MAX_USER_MESSAGE: 8000,
  DEFAULT_TEMPERATURE: 0.7,
  DEFAULT_MAX_TOKENS: 1024,
  DEFAULT_CONTEXT_WINDOW: 10,
  SUPPORTED_MODELS: {
    OPENAI: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'],
    ANTHROPIC: ['claude-3-5-sonnet-20241022', 'claude-3-haiku-20240307', 'claude-3-opus-20240229'],
    GOOGLE: ['gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-1.0-pro'],
  },
} as const;

// API rate limits
export const RATE_LIMITS = {
  GLOBAL_PER_MINUTE: 100,
  AUTH_PER_MINUTE: 10,
  AI_PER_MINUTE: 20,
  WEBHOOK_PER_MINUTE: 60,
} as const;

// Cache TTLs (seconds)
export const CACHE_TTL = {
  GUILD: 300, // 5 minutes
  GUILD_CONFIG: 300,
  USER: 600, // 10 minutes
  MEMBER: 300,
  TICKET: 60, // 1 minute
  AI_CONVERSATION: 1800, // 30 minutes
  INTEGRATION: 60,
} as const;

// Queue names
export const QUEUES = {
  AI_PROCESSING: 'ai-processing',
  MODERATION: 'moderation',
  NOTIFICATIONS: 'notifications',
  INTEGRATIONS: 'integrations',
  REPORTS: 'reports',
} as const;

// Error codes
export const ERROR_CODES = {
  // Auth
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',

  // Resources
  NOT_FOUND: 'NOT_FOUND',
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  CONFLICT: 'CONFLICT',

  // Validation
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INVALID_INPUT: 'INVALID_INPUT',

  // Rate limiting
  RATE_LIMITED: 'RATE_LIMITED',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',

  // External
  DISCORD_API_ERROR: 'DISCORD_API_ERROR',
  AI_PROVIDER_ERROR: 'AI_PROVIDER_ERROR',
  INTEGRATION_ERROR: 'INTEGRATION_ERROR',

  // Server
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
