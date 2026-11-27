import { Events, Client, ActivityType, GatewayIntentBits, PresenceStatusData } from 'discord.js';
import { localStore, probeDbConnection } from '@discord-ai/db';
import { resolveActiveProviderKeys } from '@discord-ai/ai';
import { logger } from '../index.js';
import { voiceSessionManager } from '../voice/voiceSessionManager.js';
import { serverKnowledgeService } from '../services/serverKnowledgeService.js';
import { serverStatsService } from '../services/serverStatsService.js';
import { snapshotGuildStructure } from '../services/securityService.js';
import { startTicketMaintenanceTimer } from '../services/ticketService.js';
import { bindActiveGuild, resolvePreferredGuild } from '../services/guildService.js';

export const name = Events.ClientReady;
export const once = true;

function resolveActivityType(typeStr?: string): ActivityType {
  switch ((typeStr || '').toLowerCase()) {
    case 'watching':
      return ActivityType.Watching;
    case 'playing':
      return ActivityType.Playing;
    case 'competing':
      return ActivityType.Competing;
    default:
      return ActivityType.Listening;
  }
}

export function applyBotPresence(client: Client): void {
  const cfg = localStore.getData().guildConfig;
  const text = cfg.botStatusText || 'Ready to help';
  const status = (cfg.botPresenceStatus || 'online') as PresenceStatusData;
  const actType = resolveActivityType(cfg.botActivityType);

  client.user?.setPresence({
    activities: [{ name: text, type: actType }],
    status,
  });
}

export async function execute(client: Client): Promise<void> {
  logger.info({ tag: client.user?.tag }, 'Discord AI Bot is online and ready.');

  applyBotPresence(client);

  // Safe startup diagnostics
  const dbOk = await probeDbConnection(250);
  const hasMessageContent = client.options.intents.has(GatewayIntentBits.MessageContent);
  const hasVoiceStates = client.options.intents.has(GatewayIntentBits.GuildVoiceStates);
  const store = localStore.getData();
  const keys = resolveActiveProviderKeys(store.guildConfig.aiProviderConfig);
  const hasGeminiKey = Boolean(keys.geminiKey);
  const activeKbCount = store.knowledgeDocuments.filter(
    (d) => d.status === 'PUBLISHED' && !d.isStale
  ).length;

  logger.info(
    {
      dbOk,
      hasMessageContentIntent: hasMessageContent,
      hasVoiceStatesIntent: hasVoiceStates,
      hasGeminiKey,
      activeProvider: store.guildConfig.aiProviderConfig.providerName,
      activeModel:
        store.guildConfig.aiProviderConfig.fastModelId ||
        store.guildConfig.aiProviderConfig.modelId,
      activeKbDocs: activeKbCount,
      voiceEnabled: store.guildConfig.voiceEnabled,
      voiceChannelId: store.guildConfig.voiceChannelId || null,
      connectedGuildCount: client.guilds.cache.size,
    },
    'Startup diagnostics verified'
  );

  // Initialize services before binding guild so live KB & stats sync have active client
  serverKnowledgeService.init(client);
  serverStatsService.init(client);
  voiceSessionManager.init(client);
  startTicketMaintenanceTimer(client);

  // Resolve and bind active guild deterministically (cleans stale channels on server change)
  const preferredGuild = resolvePreferredGuild(client);
  if (preferredGuild) {
    snapshotGuildStructure(preferredGuild);
    await bindActiveGuild(client, preferredGuild, {
      deployCommands: false,
      reason: 'client_ready',
    });
  }

  void voiceSessionManager.autoJoinOnReady();
}
