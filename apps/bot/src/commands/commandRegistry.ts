import * as askCmd from './ask.js';
import * as helpCmd from './help.js';
import * as supportCmd from './support.js';
import * as productsCmd from './products.js';
import * as privacyCmd from './privacy.js';
import * as ticketCmd from './ticket.js';
import * as configCmd from './config.js';
import * as modCmd from './mod.js';
import * as voiceCmd from './voice.js';
import * as securityCmd from './security.js';
import { PUBLIC_SLASH_COMMANDS, isPublicSlashCommand } from './commandAccess.js';

export const BOT_COMMAND_MODULES = [
  askCmd,
  helpCmd,
  supportCmd,
  productsCmd,
  privacyCmd,
  ticketCmd,
  configCmd,
  modCmd,
  voiceCmd,
  securityCmd,
];

/**
 * Shared slash command JSON payload used by CLI deploy and runtime guild switcher.
 */
export function getSlashCommandsPayload() {
  return BOT_COMMAND_MODULES.filter((cmd) =>
    (PUBLIC_SLASH_COMMANDS as readonly string[]).includes(cmd.data.name)
  ).map((cmd) => {
    const payload = cmd.data.toJSON();
    if (payload.options?.some((option) => option.type === 1 || option.type === 2)) {
      payload.options = payload.options.filter((option) =>
        isPublicSlashCommand(payload.name, option.name)
      );
    }
    return payload;
  });
}
