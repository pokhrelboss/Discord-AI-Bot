import { Client } from 'discord.js';
import { BOT_COMMAND_MODULES } from '../commands/commandRegistry.js';
import { logger } from '../index.js';

export async function loadCommands(client: Client): Promise<void> {
  for (const cmd of BOT_COMMAND_MODULES) {
    if ('data' in cmd && 'execute' in cmd) {
      (client as any).commands.set(cmd.data.name, cmd);
    }
  }

  logger.info({ count: BOT_COMMAND_MODULES.length }, 'Commands loaded successfully');
}
