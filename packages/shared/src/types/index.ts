// Shared TypeScript utility types

export type Nullable<T> = T | null;
export type Optional<T> = T | undefined;
export type Maybe<T> = T | null | undefined;

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export type DeepReadonly<T> = {
  readonly [P in keyof T]: T[P] extends object ? DeepReadonly<T[P]> : T[P];
};

export type Awaited<T> = T extends PromiseLike<infer U> ? U : T;

export type PaginatedResponse<T> = {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
};

export type Result<T, E = Error> = { success: true; data: T } | { success: false; error: E };

export type AsyncResult<T, E = Error> = Promise<Result<T, E>>;

// Discord-specific types
export type Snowflake = string;

export type PermissionLevel = 'owner' | 'admin' | 'moderator' | 'helper' | 'member';

export interface CommandContext {
  guildId: Snowflake;
  userId: Snowflake;
  channelId: Snowflake;
  permissionLevel: PermissionLevel;
}

export interface BotEvent<T = unknown> {
  guildId?: Snowflake;
  userId?: Snowflake;
  type: string;
  data: T;
  timestamp: Date;
}

// Queue job types
export interface JobData {
  jobId: string;
  guildId?: Snowflake;
  userId?: Snowflake;
  priority?: number;
  retryCount?: number;
}

export interface AiJobData extends JobData {
  feature: 'ticket_summary' | 'autoresponse' | 'moderation' | 'conversation';
  conversationId?: string;
  input: string;
  config: {
    provider: string;
    model: string;
    maxTokens: number;
    temperature: number;
    systemPrompt?: string;
  };
}

export interface ModerationJobData extends JobData {
  action: string;
  targetId: Snowflake;
  moderatorId: Snowflake;
  caseId: string;
  reason?: string;
  duration?: number;
}

export interface NotificationJobData extends JobData {
  channelId: Snowflake;
  content?: string;
  embed?: Record<string, unknown>;
  roleIds?: Snowflake[];
}

export interface IntegrationJobData extends JobData {
  integrationId: string;
  provider: string;
  event: string;
  payload: Record<string, unknown>;
}
