import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import { REST, Routes } from 'discord.js';
import { localStore } from '@discord-ai/db';
import { getSlashCommandsPayload } from './commands/commandRegistry.js';

const commands = getSlashCommandsPayload();
const token = process.env['DISCORD_TOKEN'];
const clientId = process.env['DISCORD_CLIENT_ID'];
const cliGuildId = process.argv[2];
const storeGuildId = localStore.getData().guildConfig.guildId;
const guildId =
  cliGuildId ||
  process.env['DISCORD_GUILD_ID'] ||
  (storeGuildId && storeGuildId !== '' ? storeGuildId : undefined);

if (!token || !clientId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environment.');
  process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

async function deploy() {
  try {
    console.log(`Started refreshing ${commands.length} application (/) commands.`);

    if (guildId) {
      await rest.put(Routes.applicationGuildCommands(clientId!, guildId), { body: commands });
      console.log(`Successfully registered ${commands.length} commands for guild ${guildId}.`);
    } else {
      await rest.put(Routes.applicationCommands(clientId!), { body: commands });
      console.log(`Successfully registered ${commands.length} global commands.`);
    }
  } catch (error) {
    console.error('Error deploying commands:', error);
    process.exitCode = 1;
  }
}

deploy();
