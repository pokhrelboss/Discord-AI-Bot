import { Events, Guild } from 'discord.js';
import { localStore } from '@discord-ai/db';
import { logger } from '../index.js';
import {
  bindActiveGuild,
  deployCommandsToGuild,
  resolvePreferredGuild,
} from '../services/guildService.js';

export const name = Events.GuildCreate;

export async function execute(guild: Guild): Promise<void> {
  logger.info({ guildId: guild.id, guildName: guild.name }, 'Bot joined a Discord server');

  const store = localStore.getData();
  const prevId = store.guildConfig.guildId;
  const envGuildId = process.env['DISCORD_GUILD_ID'];
  const prevMissing = !prevId || prevId === '' || !guild.client.guilds.cache.has(prevId);

  if (prevMissing || envGuildId === guild.id) {
    await bindActiveGuild(guild.client, guild, {
      deployCommands: true,
      reason: 'guild_create_auto_switch',
    });
    logger.info(
      { guildId: guild.id, guildName: guild.name },
      'Auto-switched active guild to newly joined server'
    );
    return;
  }

  // Still deploy slash commands to secondary guild so /ask etc. work immediately there too
  await deployCommandsToGuild(guild.client, guild.id);
  const current = resolvePreferredGuild(guild.client);
  logger.info(
    { joinedGuildId: guild.id, activeGuildId: current?.id || prevId },
    'Deployed slash commands to joined server while keeping existing active server'
  );
}
