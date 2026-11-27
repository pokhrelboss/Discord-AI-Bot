import { PermissionsBitField } from 'discord.js';

export function isPublicKnowledgeChannel(channel: any): boolean {
  if (!channel?.guild?.roles?.everyone || /^(?:ticket|closed)[-_]/i.test(channel.name || '')) {
    return false;
  }
  try {
    return (
      channel
        .permissionsFor(channel.guild.roles.everyone)
        ?.has(PermissionsBitField.Flags.ViewChannel) === true
    );
  } catch {
    return false;
  }
}
