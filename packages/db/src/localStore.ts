import fs from 'node:fs';
import path from 'node:path';
import { KB_V2_DOCUMENTS, KB_V2_PRODUCTS, migrateKnowledgeToV2 } from './kbV2Seed.js';

export interface LocalKnowledgeDoc {
  id: string;
  guildId: string;
  topic?: string | null;
  title: string;
  content: string;
  aliases?: string[];
  sourceType?: string;
  sourceUrl?: string | null;
  product?: string | null;
  tags: string[];
  status: 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'ARCHIVED';
  approvalStatus?: string;
  visibility?: string;
  owner?: string | null;
  verifiedAt?: string | null;
  isStale: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LocalKnowledgeRevision {
  id: string;
  documentId: string;
  title: string;
  content: string;
  changedBy: string;
  changeNote?: string;
  version: number;
  createdAt: string;
}

export interface LocalProduct {
  id: string;
  guildId?: string | null;
  productId: string;
  name: string;
  category: string;
  description: string;
  priceUSD: number;
  trialPriceUSD?: number | null;
  supportedGames: string[];
  hardwareRequired: boolean;
  isApproved: boolean;
  isDiscordEligible: boolean;
  url: string;
}

export interface LocalChannelConfig {
  id: string;
  channelId: string;
  channelName?: string;
  mode: string;
  cooldownSeconds?: number;
  maxConcurrent?: number;
  personaOverride?: string | null;
  humorLevel?: 'neutral' | 'balanced' | 'playful';
  replyLength?: 'short' | 'balanced' | 'detailed';
  ignoreRoleIds?: string[];
  streamingEnabled?: boolean;
}

export interface LocalTelemetryTrace {
  id: string;
  timestamp: string;
  guildId: string;
  channelId: string;
  mode: string;
  intent: string;
  modelTier?: 'fast' | 'strong';
  path: 'fast_casual' | 'cached_owner' | 'kb_rag' | 'ticket_assist' | 'moderation' | 'ignored';
  provider: string;
  model: string;
  success: boolean;
  error?: string;
  spans: {
    routeMs: number;
    retrievalMs: number;
    modelRequestStartMs: number;
    ttftMs: number | null;
    firstVisibleMs: number | null;
    totalMs: number;
  };
  tokens: {
    prompt: number;
    completion: number;
    total: number;
  };
  matchedDocIds: string[];
}

export interface LocalUserConsent {
  guildId: string;
  userId: string;
  consentState: 'UNKNOWN' | 'OPTED_IN' | 'OPTED_OUT';
  dmOptIn: boolean;
  salesOptIn: boolean;
  voiceOptIn: boolean;
  memoryOptIn?: boolean;
  chatStoppedUntil?: string | null;
  deletionRequested?: boolean;
  updatedAt: string;
}

export interface LocalAiMemoryItem {
  id: string;
  guildId: string;
  userId?: string | null;
  scopeKey?: string | null;
  memoryType:
    'user_fact' | 'owner_knowledge' | 'server_knowledge' | 'ticket_summary' | 'voice_context';
  category: string;
  content: string;
  normalizedKey: string;
  confidence: number;
  source: string;
  isApproved: boolean;
  expiresAt?: string | null;
  lastAccessedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalConversationMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  authorId?: string | null;
  authorName?: string | null;
  messageId?: string | null;
  content: string;
  createdAt: string;
}

export interface LocalConversationSession {
  id: string;
  guildId: string;
  channelId: string;
  userId?: string | null;
  scopeKey: string;
  summary?: string | null;
  summaryUpdatedAt?: string | null;
  messageCount: number;
  lastActivityAt: string;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
  messages: LocalConversationMessage[];
}

export interface LocalMessagingMetrics {
  totalResponsesSent: number;
  duplicateEventsBlocked: number;
  streamEditsPerformed: number;
  failedMessageEdits: number;
  rateLimitRetries: number;
  apiErrors: number;
  splitMessagesSent: number;
  lastErrorAt?: string | null;
  lastErrorMessage?: string | null;
  updatedAt: string;
}

export interface LocalVoiceRuntimeStatus {
  status:
    'disconnected' | 'connecting' | 'connected_idle' | 'listening' | 'speaking' | 'muted' | 'error';
  guildId?: string | null;
  channelId?: string | null;
  channelName?: string | null;
  activeSpeakers: Array<{ userId: string; displayName: string; optedIn: boolean }>;
  muted: boolean;
  deafened?: boolean;
  wakeWordEnabled?: boolean;
  wakeWordPhrase?: string;
  wakeWordActive?: boolean;
  wakeExpiresAt?: string | null;
  lastWakeTriggerBy?: string | null;
  sessionStartedAt?: string | null;
  lastError?: string | null;
  lastLatencyMs?: number | null;
  turnsProcessed: number;
  recentTranscripts?: Array<{ speakerName: string; role: string; text: string; timestamp: number }>;
  updatedAt: string;
}

export interface AiCredentialEntry {
  id: string;
  label: string;
  provider: 'gemini' | 'openai' | 'openrouter' | 'custom';
  baseUrl?: string | null;
  apiKeyEncrypted: string;
  keyHint: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt: string;
  rotatedAt?: string | null;
  revokedAt?: string | null;
  lastTestedAt?: string | null;
  lastTestOk?: boolean | null;
}

export interface StatsCounterChannelConfig {
  id: string;
  channelId: string;
  channelName?: string | null;
  type: 'total_members' | 'humans' | 'bots' | 'online_members' | 'voice_members' | 'role_count';
  roleId?: string | null;
  template: string;
  enabled: boolean;
  lastUpdatedAt?: string | null;
  lastValue?: number | null;
}

export interface StatsConfig {
  enabled: boolean;
  updateIntervalMinutes: number;
  perChannelCooldownSeconds: number;
  trackedRoleIds: string[];
  counterChannels: StatsCounterChannelConfig[];
}

export interface ServerStatsSnapshot {
  guildId: string;
  guildName?: string;
  totalMembers: number;
  humans: number;
  bots: number;
  onlineMembers: number;
  voiceMembers: number;
  channelCount: number;
  textChannelCount: number;
  voiceChannelCount: number;
  categoryCount: number;
  roleCounts: Array<{
    roleId: string;
    name: string;
    color: string;
    count: number;
    position: number;
  }>;
  rateLimitEvents: number;
  nextAllowedChannelEditAt?: string | null;
  updatedAt: string;
}

export interface ErrorLogEntry {
  id: string;
  timestamp: string;
  source: 'api' | 'bot' | 'voice' | 'ai' | 'discord_rate_limit' | 'integration' | 'stats';
  level: 'warn' | 'error';
  code?: string;
  message: string;
  stackSummary?: string;
  context?: Record<string, unknown>;
}

export interface RbacUserEntry {
  id: string;
  username: string;
  role: 'OWNER' | 'ADMIN' | 'MANAGER' | 'MODERATOR' | 'SUPPORT_STAFF' | 'VIEWER';
  tokenHash?: string | null;
  tokenHint?: string | null;
  active: boolean;
  discordUserId?: string | null;
  createdAt: string;
  lastUsedAt?: string | null;
}

export interface IntegrationRuntimeConfig {
  websiteBaseUrl: string;
  catalogEndpoint: string;
  webhookSecretEncrypted?: string | null;
  isEnabled: boolean;
  syncIntervalMinutes: number;
  autoSync: boolean;
  lastSyncAt?: string | null;
  syncStatus?: string | null;
}

export interface LocalStoreData {
  kbVersion?: number;
  guildConfig: {
    guildId: string;
    guildName: string;
    ownerDiscordId?: string | null;
    generalChannelId?: string | null;
    botStatusText?: string | null;
    botActivityType?: 'Listening' | 'Watching' | 'Playing' | 'Competing';
    botPresenceStatus?: 'online' | 'idle' | 'dnd';
    commandPrefix?: string;
    respondToNameTriggers?: boolean;
    enableCommands?: Record<string, boolean>;
    maxOpenTicketsPerUser?: number;
    serverKbAutoSync?: boolean;
    serverKbAutoApprove?: boolean;
    serverKbChannelIds?: string[];
    lastServerKbSyncAt?: string | null;
    aiKillSwitch: boolean;
    salesKillSwitch: boolean;
    moderationKillSwitch: boolean;
    dmKillSwitch: boolean;
    supportCategoryId?: string | null;
    transcriptsChannelId?: string | null;
    modLogsChannelId?: string | null;
    staffRoleIds?: string[];
    voiceEnabled: boolean;
    voiceAutoJoin: boolean;
    voiceGuildId?: string | null;
    voiceChannelId?: string | null;
    voiceMode: 'listen_only' | 'social' | 'push_to_talk';
    voiceModel: string;
    voicePersona: string;
    voiceVolume: number;
    voiceSelfDeaf?: boolean;
    voiceConsentMode?: 'opt_in_required' | 'auto_with_opt_out';
    voiceResponseStyle?: 'natural' | 'concise' | 'playful' | 'staff_helper';
    voiceVadThreshold?: number;
    voiceBargeInHoldMs?: number;
    voiceSilenceEndMs?: number;
    voiceSendPrivacyNotice?: boolean;
    voiceWakeWordEnabled?: boolean;
    voiceWakeWord?: string;
    voiceWakeWindowSeconds?: number;
    voiceIdleBehavior: 'stay' | 'leave';
    voiceMaxSessionMinutes: number;
    voiceDailyBudgetUsd: number;
    aiProviderConfig: {
      providerName: string;
      baseUrl: string;
      modelId: string;
      fastModelId?: string | null;
      strongModelId?: string | null;
      geminiModelId?: string | null;
      fallbackModelId?: string | null;
      fallbackProviderName?: string | null;
      fallbackBaseUrl?: string | null;
      fallbackApiKeyEncrypted?: string | null;
      voiceModelId?: string | null;
      apiKeyEncrypted?: string | null;
      credentials?: AiCredentialEntry[];
      promptOverrides?: Record<string, string>;
      requestTimeout?: number;
      dailyCostCeiling: number;
      monthlyCostCeiling: number;
      currentDayCost: number;
      currentMonthCost: number;
      systemPrompt?: string | null;
      maxTokens?: number;
      temperature?: number;
      thinkingBudget?: number;
      streamingEnabled?: boolean;
      humorLevel?: 'neutral' | 'balanced' | 'playful';
      replyLength?: 'short' | 'balanced' | 'detailed';
      retrievalTopK?: number;
      retrievalMaxChars?: number;
    };
    channelConfigs: LocalChannelConfig[];
    statsConfig?: StatsConfig;
    rbacSettings?: {
      authMode: 'hybrid_local_or_token' | 'strict_token';
      users: RbacUserEntry[];
    };
    memoryEnabled?: boolean;
    memoryDefaultOptIn?: boolean;
    memoryRetentionDays?: number;
    memoryMaxItemsPerUser?: number;
    memorySemanticTopK?: number;
    shortTermContextTurns?: number;
    shortTermTtlMinutes?: number;
    voiceMemoryEnabled?: boolean;
    streamUpdateIntervalMs?: number;
    streamInitialDelayMs?: number;
    streamMinChunkChars?: number;
  };
  knowledgeDocuments: LocalKnowledgeDoc[];
  knowledgeRevisions: LocalKnowledgeRevision[];
  products: LocalProduct[];
  integrationConfig?: IntegrationRuntimeConfig;
  serverStatsSnapshot?: ServerStatsSnapshot;
  moderationRules: Array<{
    id: string;
    guildId: string;
    name: string;
    ruleType?: string;
    action: string;
    severity: string | number;
    pattern?: string | null;
    patternFlags?: string | null;
    keywords: string[];
    domains: string[];
    exemptRoles?: string[];
    exemptChannels?: string[];
    isDryRun?: boolean;
    isEnabled: boolean;
  }>;
  moderationEvents: Array<any>;
  moderationStrikes?: Array<{
    guildId: string;
    userId: string;
    count: number;
    lastMessageId: string;
    updatedAt: string;
  }>;
  tickets: Array<any>;
  auditLogs: Array<any>;
  errorLogs: ErrorLogEntry[];
  userConsents: LocalUserConsent[];
  aiUsageRecords: Array<any>;
  telemetryTraces: LocalTelemetryTrace[];
  voiceRuntime: LocalVoiceRuntimeStatus;
  aiMemories: LocalAiMemoryItem[];
  conversationSessions: LocalConversationSession[];
  processedMessageIds: Array<{ id: string; scopeKey: string; seenAt: number }>;
  messagingMetrics: LocalMessagingMetrics;
}

function getStoreFilePath(): string {
  if (process.env['LOCAL_STORE_PATH']) {
    return process.env['LOCAL_STORE_PATH'];
  }
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, 'pnpm-workspace.yaml'))) {
    return path.join(cwd, 'local_store.json');
  }
  const twoUp = path.resolve(cwd, '../../local_store.json');
  if (fs.existsSync(path.resolve(cwd, '../../pnpm-workspace.yaml'))) {
    return twoUp;
  }
  return path.join(cwd, 'local_store.json');
}

export const INITIAL_KNOWLEDGE_DOCUMENTS: LocalKnowledgeDoc[] = KB_V2_DOCUMENTS;
export const INITIAL_PRODUCTS: LocalProduct[] = KB_V2_PRODUCTS;

function createDefaultStore(): LocalStoreData {
  const defaultGuildId = process.env['DISCORD_GUILD_ID'] || '';
  const defaultGeneralId = process.env['DISCORD_GENERAL_CHANNEL_ID'] || '';

  return {
    kbVersion: 2,
    guildConfig: {
      guildId: defaultGuildId,
      guildName: 'Discord Community',
      ownerDiscordId: process.env['DISCORD_OWNER_ID'] || null,
      generalChannelId: defaultGeneralId,
      botStatusText: 'Ready to help',
      botActivityType: 'Listening',
      botPresenceStatus: 'online',
      commandPrefix: '!',
      respondToNameTriggers: true,
      enableCommands: {
        ask: true,
        help: true,
        support: true,
        products: true,
        privacy: true,
        ticket: true,
        config: true,
        mod: true,
        voice: true,
      },
      maxOpenTicketsPerUser: 3,
      serverKbAutoSync: false,
      serverKbAutoApprove: false,
      serverKbChannelIds: [],
      lastServerKbSyncAt: null,
      aiKillSwitch: false,
      salesKillSwitch: false,
      moderationKillSwitch: false,
      dmKillSwitch: false,
      supportCategoryId: null,
      transcriptsChannelId: null,
      modLogsChannelId: null,
      staffRoleIds: [],
      voiceEnabled: process.env['DISCORD_VOICE_ENABLED'] === 'true',
      voiceAutoJoin: false,
      voiceGuildId: defaultGuildId,
      voiceChannelId: process.env['DISCORD_VOICE_CHANNEL_ID'] || null,
      voiceMode: 'social',
      voiceModel: process.env['GEMINI_VOICE_LIVE_MODEL'] || 'gemini-3.1-flash-live-preview',
      voicePersona: 'Puck',
      voiceVolume: 100,
      voiceSelfDeaf: false,
      voiceConsentMode: 'opt_in_required',
      voiceResponseStyle: 'natural',
      voiceVadThreshold: 0.008,
      voiceBargeInHoldMs: 240,
      voiceSilenceEndMs: 420,
      voiceSendPrivacyNotice: true,
      voiceWakeWordEnabled: true,
      voiceWakeWord: 'Hey Bot',
      voiceWakeWindowSeconds: 35,
      voiceIdleBehavior: 'stay',
      voiceMaxSessionMinutes: 30,
      voiceDailyBudgetUsd: 5.0,
      aiProviderConfig: {
        providerName:
          process.env['DEFAULT_AI_PROVIDER'] ||
          (process.env['GEMINI_API_KEY'] || process.env['GOOGLE_AI_API_KEY'] ? 'gemini' : 'openai'),
        baseUrl: process.env['DEFAULT_AI_BASE_URL'] || 'https://openrouter.ai/api/v1',
        modelId:
          process.env['GEMINI_TEXT_MODEL'] ||
          process.env['DEFAULT_AI_MODEL'] ||
          'gemini-3.5-flash-lite',
        fastModelId:
          process.env['GEMINI_TEXT_MODEL'] ||
          process.env['DEFAULT_AI_MODEL'] ||
          'gemini-3.5-flash-lite',
        strongModelId: 'gemini-3.8-flash',
        geminiModelId: process.env['GEMINI_TEXT_MODEL'] || 'gemini-3.5-flash-lite',
        fallbackModelId: 'nvidia/nemotron-3.5-lightning:free',
        fallbackProviderName: 'openai',
        fallbackBaseUrl: process.env['DEFAULT_AI_BASE_URL'] || 'https://openrouter.ai/api/v1',
        fallbackApiKeyEncrypted: null,
        voiceModelId: process.env['GEMINI_VOICE_LIVE_MODEL'] || 'gemini-3.1-flash-live-preview',
        apiKeyEncrypted: null,
        credentials: [],
        promptOverrides: {},
        requestTimeout: 15000,
        dailyCostCeiling: 10,
        monthlyCostCeiling: 100,
        currentDayCost: 0,
        currentMonthCost: 0,
        systemPrompt: '',
        maxTokens: 400,
        temperature: 0.7,
        thinkingBudget: 0,
        streamingEnabled: true,
        humorLevel: 'balanced',
        replyLength: 'short',
        retrievalTopK: 3,
        retrievalMaxChars: 1800,
      },
      channelConfigs: defaultGeneralId
        ? [
            {
              id: `ch_${defaultGeneralId}`,
              channelId: defaultGeneralId,
              channelName: '#general',
              mode: 'REPLY_ALL',
              cooldownSeconds: 2,
              maxConcurrent: 3,
              humorLevel: 'balanced',
              replyLength: 'short',
              ignoreRoleIds: [],
              streamingEnabled: true,
            },
          ]
        : [],
      statsConfig: {
        enabled: true,
        updateIntervalMinutes: 10,
        perChannelCooldownSeconds: 330,
        trackedRoleIds: [],
        counterChannels: [],
      },
      rbacSettings: {
        authMode: 'hybrid_local_or_token',
        users: [],
      },
      memoryEnabled: true,
      memoryDefaultOptIn: false,
      memoryRetentionDays: 30,
      memoryMaxItemsPerUser: 25,
      memorySemanticTopK: 4,
      shortTermContextTurns: 10,
      shortTermTtlMinutes: 120,
      voiceMemoryEnabled: false,
      streamUpdateIntervalMs: 850,
      streamInitialDelayMs: 500,
      streamMinChunkChars: 48,
    },
    knowledgeDocuments: INITIAL_KNOWLEDGE_DOCUMENTS.map((doc) => ({
      ...doc,
      guildId: defaultGuildId,
    })),
    knowledgeRevisions: [],
    products: INITIAL_PRODUCTS,
    integrationConfig: {
      websiteBaseUrl: process.env['WEBSITE_BASE_URL'] || '',
      catalogEndpoint: '/internal/ai/catalog',
      webhookSecretEncrypted: null,
      isEnabled: false,
      syncIntervalMinutes: 60,
      autoSync: false,
      lastSyncAt: null,
      syncStatus: 'not_configured',
    },
    serverStatsSnapshot: {
      guildId: defaultGuildId,
      totalMembers: 0,
      humans: 0,
      bots: 0,
      onlineMembers: 0,
      voiceMembers: 0,
      channelCount: 0,
      textChannelCount: 0,
      voiceChannelCount: 0,
      categoryCount: 0,
      roleCounts: [],
      rateLimitEvents: 0,
      updatedAt: new Date().toISOString(),
    },
    moderationRules: [],
    moderationEvents: [],
    tickets: [],
    auditLogs: [],
    errorLogs: [],
    userConsents: [],
    aiUsageRecords: [],
    telemetryTraces: [],
    voiceRuntime: {
      status: 'disconnected',
      activeSpeakers: [],
      muted: false,
      deafened: false,
      turnsProcessed: 0,
      recentTranscripts: [],
      updatedAt: new Date().toISOString(),
    },
    aiMemories: [],
    conversationSessions: [],
    processedMessageIds: [],
    messagingMetrics: {
      totalResponsesSent: 0,
      duplicateEventsBlocked: 0,
      streamEditsPerformed: 0,
      failedMessageEdits: 0,
      rateLimitRetries: 0,
      apiErrors: 0,
      splitMessagesSent: 0,
      lastErrorAt: null,
      lastErrorMessage: null,
      updatedAt: new Date().toISOString(),
    },
  };
}

export class LocalStoreManager {
  private static instance: LocalStoreManager;
  private filePath: string;
  private data: LocalStoreData;
  private lastMtime: number = 0;
  private lastStatCheck: number = 0;
  private flushTimer: NodeJS.Timeout | null = null;

  private constructor() {
    this.filePath = getStoreFilePath();
    this.data = this.load();
    try {
      if (fs.existsSync(this.filePath)) {
        this.lastMtime = fs.statSync(this.filePath).mtimeMs;
      }
    } catch {
      // ignored
    }
  }

  public static getInstance(): LocalStoreManager {
    if (!LocalStoreManager.instance) {
      LocalStoreManager.instance = new LocalStoreManager();
    }
    return LocalStoreManager.instance;
  }

  private normalizeAndMigrate(rawParsed: any): { data: LocalStoreData; changed: boolean } {
    const defaults = createDefaultStore();
    let changed = false;

    const parsed: LocalStoreData = {
      ...defaults,
      ...rawParsed,
      guildConfig: {
        ...defaults.guildConfig,
        ...(rawParsed.guildConfig || {}),
        enableCommands: {
          ...defaults.guildConfig.enableCommands,
          ...(rawParsed.guildConfig?.enableCommands || {}),
        },
        aiProviderConfig: {
          ...defaults.guildConfig.aiProviderConfig,
          ...(rawParsed.guildConfig?.aiProviderConfig || {}),
        },
        statsConfig: {
          ...defaults.guildConfig.statsConfig!,
          ...(rawParsed.guildConfig?.statsConfig || {}),
          trackedRoleIds: rawParsed.guildConfig?.statsConfig?.trackedRoleIds || [],
          counterChannels: rawParsed.guildConfig?.statsConfig?.counterChannels || [],
        },
        rbacSettings: {
          ...defaults.guildConfig.rbacSettings!,
          ...(rawParsed.guildConfig?.rbacSettings || {}),
          users:
            rawParsed.guildConfig?.rbacSettings?.users &&
            rawParsed.guildConfig.rbacSettings.users.length > 0
              ? rawParsed.guildConfig.rbacSettings.users
              : defaults.guildConfig.rbacSettings!.users,
        },
      },
      integrationConfig: {
        ...defaults.integrationConfig!,
        ...(rawParsed.integrationConfig || {}),
      },
      serverStatsSnapshot: {
        ...defaults.serverStatsSnapshot!,
        ...(rawParsed.serverStatsSnapshot || {}),
      },
    };

    if (
      !parsed.guildConfig.aiProviderConfig.fastModelId &&
      parsed.guildConfig.aiProviderConfig.modelId
    ) {
      parsed.guildConfig.aiProviderConfig.fastModelId = parsed.guildConfig.aiProviderConfig.modelId;
      changed = true;
    }

    if (
      parsed.guildConfig.aiProviderConfig.apiKeyEncrypted &&
      (!Array.isArray(parsed.guildConfig.aiProviderConfig.credentials) ||
        parsed.guildConfig.aiProviderConfig.credentials.length === 0)
    ) {
      parsed.guildConfig.aiProviderConfig.credentials = [
        {
          id: 'cred_primary_migrated',
          label: `Primary (${parsed.guildConfig.aiProviderConfig.providerName})`,
          provider: (parsed.guildConfig.aiProviderConfig.providerName as any) || 'openai',
          baseUrl: parsed.guildConfig.aiProviderConfig.baseUrl || null,
          apiKeyEncrypted: parsed.guildConfig.aiProviderConfig.apiKeyEncrypted,
          keyHint: 'Encrypted Vault Key',
          isActive: true,
          isDefault: true,
          createdAt: new Date().toISOString(),
        },
      ];
      changed = true;
    }

    parsed.knowledgeDocuments = Array.isArray(rawParsed.knowledgeDocuments)
      ? rawParsed.knowledgeDocuments
      : [];
    parsed.products = Array.isArray(rawParsed.products) ? rawParsed.products : [];
    parsed.kbVersion = 2;

    if (
      !Array.isArray(parsed.guildConfig.channelConfigs) ||
      parsed.guildConfig.channelConfigs.length === 0
    ) {
      const genId = parsed.guildConfig.generalChannelId || defaults.guildConfig.generalChannelId;
      if (genId) {
        parsed.guildConfig.generalChannelId = genId;
        parsed.guildConfig.channelConfigs = [
          {
            id: `ch_${genId}`,
            channelId: genId,
            channelName: '#general',
            mode: 'REPLY_ALL',
            cooldownSeconds: 2,
            maxConcurrent: 3,
            humorLevel: 'balanced',
            replyLength: 'short',
            ignoreRoleIds: [],
            streamingEnabled: true,
          },
        ];
        changed = true;
      }
    }

    parsed.knowledgeRevisions = parsed.knowledgeRevisions || [];
    parsed.moderationEvents = parsed.moderationEvents || [];
    parsed.tickets = parsed.tickets || [];
    parsed.auditLogs = parsed.auditLogs || [];
    parsed.errorLogs = parsed.errorLogs || [];
    parsed.userConsents = parsed.userConsents || [];
    parsed.aiUsageRecords = parsed.aiUsageRecords || [];
    parsed.telemetryTraces = parsed.telemetryTraces || [];
    parsed.voiceRuntime = parsed.voiceRuntime || defaults.voiceRuntime;
    parsed.aiMemories = parsed.aiMemories || [];
    parsed.conversationSessions = parsed.conversationSessions || [];
    parsed.processedMessageIds = parsed.processedMessageIds || [];
    parsed.messagingMetrics = {
      ...defaults.messagingMetrics,
      ...(parsed.messagingMetrics || {}),
    };

    const gc = parsed.guildConfig;
    if (gc.memoryEnabled === undefined) {
      gc.memoryEnabled = true;
      changed = true;
    }
    if (gc.memoryDefaultOptIn === undefined) {
      gc.memoryDefaultOptIn = true;
      changed = true;
    }
    if (gc.memoryRetentionDays === undefined) {
      gc.memoryRetentionDays = 30;
      changed = true;
    }
    if (gc.memoryMaxItemsPerUser === undefined) {
      gc.memoryMaxItemsPerUser = 25;
      changed = true;
    }
    if (gc.memorySemanticTopK === undefined) {
      gc.memorySemanticTopK = 4;
      changed = true;
    }
    if (gc.shortTermContextTurns === undefined) {
      gc.shortTermContextTurns = 10;
      changed = true;
    }
    if (gc.shortTermTtlMinutes === undefined) {
      gc.shortTermTtlMinutes = 120;
      changed = true;
    }
    if (gc.voiceMemoryEnabled === undefined) {
      gc.voiceMemoryEnabled = true;
      changed = true;
    }
    if (gc.streamUpdateIntervalMs === undefined) {
      gc.streamUpdateIntervalMs = 850;
      changed = true;
    }
    if (gc.streamInitialDelayMs === undefined) {
      gc.streamInitialDelayMs = 500;
      changed = true;
    }
    if (gc.streamMinChunkChars === undefined) {
      gc.streamMinChunkChars = 48;
      changed = true;
    }
    if (gc.voiceWakeWordEnabled === undefined) {
      gc.voiceWakeWordEnabled = true;
      changed = true;
    }
    if (!gc.voiceWakeWord) {
      gc.voiceWakeWord = 'Hey Bot';
      changed = true;
    }
    if (gc.voiceWakeWindowSeconds === undefined) {
      gc.voiceWakeWindowSeconds = 35;
      changed = true;
    }

    return { data: parsed, changed };
  }

  private scrubSecretStrings(val: unknown): unknown {
    if (typeof val === 'string') {
      return val
        .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
        .replace(/\bsk-(?:or-|proj-|live-|test-)?[0-9A-Za-z_-]{12,}\b/g, '[REDACTED]')
        .replace(/\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi, '[REDACTED]');
    }
    if (Array.isArray(val)) return val.map((x) => this.scrubSecretStrings(x));
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val)) {
        const lk = k.toLowerCase();
        if (
          (lk.includes('secret') ||
            lk.includes('apikey') ||
            lk.includes('api_key') ||
            lk.includes('password') ||
            lk.includes('passcode') ||
            lk.includes('token')) &&
          !lk.includes('hint') &&
          !lk.includes('tokens')
        ) {
          out[k] = v ? '[REDACTED]' : null;
        } else {
          out[k] = this.scrubSecretStrings(v);
        }
      }
      return out;
    }
    return val;
  }

  public appendAuditLog(entry: {
    guildId?: string;
    actorId?: string;
    actorName?: string;
    actorRole?: string;
    actorType?: string;
    action: string;
    resourceType?: string;
    resourceId?: string;
    details?: Record<string, unknown>;
    ipAddress?: string;
  }): void {
    const record = {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      guildId: entry.guildId || this.data.guildConfig.guildId,
      actorId: entry.actorId || 'console_admin',
      actorName: entry.actorName || 'Admin',
      actorRole: entry.actorRole || 'ADMIN',
      actorType: entry.actorType || 'user',
      action: entry.action,
      resourceType: entry.resourceType || null,
      resourceId: entry.resourceId || null,
      details: entry.details
        ? (this.scrubSecretStrings(entry.details) as Record<string, unknown>)
        : {},
      ipAddress: entry.ipAddress || null,
      createdAt: new Date().toISOString(),
    };
    this.updateData((d) => {
      if (!d.auditLogs) d.auditLogs = [];
      d.auditLogs.unshift(record);
      if (d.auditLogs.length > 300) {
        d.auditLogs = d.auditLogs.slice(0, 300);
      }
    });
  }

  public appendErrorLog(entry: Omit<ErrorLogEntry, 'id' | 'timestamp'>): void {
    const record: ErrorLogEntry = {
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      source: entry.source,
      level: entry.level,
      ...(entry.code !== undefined ? { code: entry.code } : {}),
      message: String(this.scrubSecretStrings(entry.message)),
      ...(entry.stackSummary !== undefined
        ? { stackSummary: String(this.scrubSecretStrings(entry.stackSummary)) }
        : {}),
      ...(entry.context !== undefined
        ? { context: this.scrubSecretStrings(entry.context) as Record<string, unknown> }
        : {}),
    };
    this.updateData((d) => {
      if (!d.errorLogs) d.errorLogs = [];
      d.errorLogs.unshift(record);
      if (d.errorLogs.length > 200) {
        d.errorLogs = d.errorLogs.slice(0, 200);
      }
    });
  }

  public recordMessagingMetric(
    delta: Partial<Omit<LocalMessagingMetrics, 'updatedAt' | 'lastErrorAt' | 'lastErrorMessage'>>,
    errorMessage?: string
  ): void {
    this.updateDataDeferred((d) => {
      if (!d.messagingMetrics) {
        d.messagingMetrics = {
          totalResponsesSent: 0,
          duplicateEventsBlocked: 0,
          streamEditsPerformed: 0,
          failedMessageEdits: 0,
          rateLimitRetries: 0,
          apiErrors: 0,
          splitMessagesSent: 0,
          lastErrorAt: null,
          lastErrorMessage: null,
          updatedAt: new Date().toISOString(),
        };
      }
      const m = d.messagingMetrics;
      if (delta.totalResponsesSent) m.totalResponsesSent += delta.totalResponsesSent;
      if (delta.duplicateEventsBlocked) m.duplicateEventsBlocked += delta.duplicateEventsBlocked;
      if (delta.streamEditsPerformed) m.streamEditsPerformed += delta.streamEditsPerformed;
      if (delta.failedMessageEdits) m.failedMessageEdits += delta.failedMessageEdits;
      if (delta.rateLimitRetries) m.rateLimitRetries += delta.rateLimitRetries;
      if (delta.apiErrors) m.apiErrors += delta.apiErrors;
      if (delta.splitMessagesSent) m.splitMessagesSent += delta.splitMessagesSent;
      if (errorMessage) {
        m.lastErrorAt = new Date().toISOString();
        m.lastErrorMessage = String(this.scrubSecretStrings(errorMessage)).slice(0, 240);
      }
      m.updatedAt = new Date().toISOString();
    });
  }

  /**
   * Atomically checks & records a Discord message ID across restarts (capped at 600 recent IDs).
   * Returns true if newly acquired, false if already seen (duplicate event).
   */
  public tryAcquireMessageId(messageId: string, scopeKey: string, ttlMs = 15 * 60_000): boolean {
    const now = Date.now();
    this.syncFromDiskIfNewer(false);
    const list = this.data.processedMessageIds || [];
    const existing = list.find((entry) => entry.id === messageId && now - entry.seenAt < ttlMs);
    if (existing) {
      this.recordMessagingMetric({ duplicateEventsBlocked: 1 });
      return false;
    }
    this.updateDataDeferred((d) => {
      const prev = (d.processedMessageIds || []).filter(
        (entry) => now - entry.seenAt < ttlMs && entry.id !== messageId
      );
      prev.unshift({ id: messageId, scopeKey, seenAt: now });
      d.processedMessageIds = prev.slice(0, 600);
    });
    return true;
  }

  private load(): LocalStoreData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const rawParsed = JSON.parse(raw);
        const { data, changed } = this.normalizeAndMigrate(rawParsed);
        if (changed) {
          this.persist(data);
        }
        return data;
      }
    } catch (e) {
      console.warn('[LocalStore] Could not read existing store file, initializing defaults:', e);
    }

    const initial = createDefaultStore();
    this.persist(initial);
    return initial;
  }

  private persist(data: LocalStoreData) {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this.filePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
      try {
        this.lastMtime = fs.statSync(this.filePath).mtimeMs;
      } catch {
        // ignored
      }
    } catch (e) {
      console.error('[LocalStore] Failed to write store file:', e);
    }
  }

  private pendingDeferredUpdaters: Array<(data: LocalStoreData) => void> = [];

  private syncFromDiskIfNewer(forceStat = false): void {
    const now = Date.now();
    if (!forceStat && now - this.lastStatCheck <= 500) return;
    this.lastStatCheck = now;
    try {
      if (fs.existsSync(this.filePath)) {
        const stats = fs.statSync(this.filePath);
        if (stats.mtimeMs > this.lastMtime) {
          const fresh = this.load();
          for (const fn of this.pendingDeferredUpdaters) {
            fn(fresh);
          }
          this.data = fresh;
          this.lastMtime = stats.mtimeMs;
        }
      }
    } catch {
      // fallback to memory
    }
  }

  /**
   * Returns store snapshot cleanly. Checks file mtime at most every 500ms so hot-path callers stay < 0.05ms.
   */
  public getData(): LocalStoreData {
    this.syncFromDiskIfNewer(false);
    return this.data;
  }

  public updateData(updater: (data: LocalStoreData) => void): LocalStoreData {
    this.syncFromDiskIfNewer(true);
    updater(this.data);
    this.pendingDeferredUpdaters = [];
    this.persist(this.data);
    return this.data;
  }

  /**
   * Mutates memory immediately and debounces disk flush (1000ms), replaying onto newer disk writes cleanly.
   */
  public updateDataDeferred(updater: (data: LocalStoreData) => void): void {
    updater(this.data);
    this.pendingDeferredUpdaters.push(updater);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.syncFromDiskIfNewer(true);
        this.pendingDeferredUpdaters = [];
        this.persist(this.data);
      }, 1000);
      this.flushTimer.unref();
    }
  }
}

export const localStore = LocalStoreManager.getInstance();
