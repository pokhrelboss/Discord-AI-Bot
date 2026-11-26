import { Events, Guild } from 'discord.js';
import { localStore } from '@discord-ai/db';
import { logger } from '../index.js';
import { bindActiveGuild, resolvePreferredGuild } from '../services/guildService.js';
import { voiceSessionManager } from '../voice/voiceSessionManager.js';

export const name = Events.GuildDelete;

export async function execute(guild: Guild): Promise<void> {
  logger.info({ guildId: guild.id, guildName: guild.name }, 'Bot removed from a Discord server');

  const prevId = localStore.getData().guildConfig.guildId;
  if (prevId !== guild.id) return;

  const fallback = resolvePreferredGuild(guild.client);
  if (fallback && fallback.id !== guild.id) {
    await bindActiveGuild(guild.client, fallback, {
      deployCommands: true,
      reason: 'guild_delete_fallback',
    });
    logger.info(
      { previousGuildId: guild.id, nextGuildId: fallback.id, nextGuildName: fallback.name },
      'Switched active guild after removal from previous server'
    );
    return;
  }

  // No guilds left: reset runtime cleanly so dashboard offers server invite
  voiceSessionManager.leaveChannel('guild_removed');
  localStore.updateData((d) => {
    d.guildConfig.guildId = '';
    d.guildConfig.guildName = 'No Server Connected';
    d.guildConfig.generalChannelId = null;
    d.guildConfig.voiceGuildId = null;
    d.guildConfig.voiceChannelId = null;
    d.guildConfig.supportCategoryId = null;
    d.guildConfig.transcriptsChannelId = null;
    d.guildConfig.modLogsChannelId = null;
    d.guildConfig.channelConfigs = [];
    d.guildConfig.staffRoleIds = [];
    d.guildConfig.serverKbChannelIds = [];
  });
}
