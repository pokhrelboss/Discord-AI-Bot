import dotenv from 'dotenv';
import path from 'node:path';

// Load .env from root and current working directory
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import { Client, GatewayIntentBits, Partials, Collection } from 'discord.js';
import { pino } from 'pino';
import { validateEnv } from './env.js';
import { loadCommands } from './handlers/commandHandler.js';
import { loadEvents } from './handlers/eventHandler.js';
import { startBotControlServer } from './controlServer.js';

export const logger = pino({
  level: process.env['LOG_LEVEL'] ?? 'info',
});

const env = validateEnv();

export const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildWebhooks,
    GatewayIntentBits.GuildExpressions,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.User, Partials.GuildMember],
});

(client as any).commands = new Collection();

async function bootstrap() {
  logger.info('Starting Discord AI Bot...');

  await loadCommands(client);
  await loadEvents(client);

  startBotControlServer(client, env.BOT_CONTROL_PORT);

  await client.login(env.DISCORD_TOKEN);
  logger.info('Bot logged in successfully');
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Fatal error during bootstrap');
  process.exit(1);
});

process.on('unhandledRejection', (err) => {
  logger.error({ err }, 'Unhandled rejection');
});

process.on('uncaughtException', (err: any) => {
  logger.error(
    { err, code: err?.code, name: err?.name },
    'Uncaught exception captured (keeping process alive)'
  );
  // Only terminate on critical non-recoverable system errors
  if (err?.code === 'EADDRINUSE') {
    process.exit(1);
  }
});
