import {
  ChatInputCommandInteraction,
  ChannelType,
  PermissionsBitField,
  SlashCommandBuilder,
} from 'discord.js';
import { createDefaultSecurityConfig, localStore, SecurityWhitelistScope } from '@discord-ai/db';
import {
  addWhitelistEntry,
  canConfigureSecurity,
  getSecurityConfig,
  quarantineUser,
  removeWhitelistEntry,
  setChannelLockState,
  setPanicModeAction,
  unquarantineUser,
  updateExtraOwner,
} from '../services/securityService.js';

export const data = new SlashCommandBuilder()
  .setName('security')
  .setDescription('[Owner / Extraowner] Flantic Security & Anti-Nuke Shield')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
  .addSubcommand((s) => s.setName('status').setDescription('Show current Flantic security shield status'))
  .addSubcommand((s) => s.setName('enable').setDescription('Enable Anti-Nuke & Raid Shield'))
  .addSubcommand((s) => s.setName('disable').setDescription('Disable Anti-Nuke & Raid Shield'))
  .addSubcommand((s) =>
    s
      .setName('panic')
      .setDescription('Toggle Emergency Server Panic Lockdown')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Enable panic lockdown').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('quarantine')
      .setDescription('Isolate a member with the Quarantined role')
      .addUserOption((o) => o.setName('user').setDescription('Member to quarantine').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Reason'))
  )
  .addSubcommand((s) =>
    s
      .setName('unquarantine')
      .setDescription('Release a member from quarantine and restore roles')
      .addUserOption((o) => o.setName('user').setDescription('Member to release').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('whitelist-add')
      .setDescription('Whitelist a user for security bypass')
      .addUserOption((o) => o.setName('user').setDescription('User to whitelist').setRequired(true))
      .addStringOption((o) =>
        o
          .setName('scope')
          .setDescription('Scope: all, ban, kick, channel, role, bot, webhook, guild, mention')
      )
  )
  .addSubcommand((s) =>
    s
      .setName('whitelist-remove')
      .setDescription('Remove a user from security whitelist')
      .addUserOption((o) => o.setName('user').setDescription('User to unwhitelist').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('extraowner-add')
      .setDescription('Grant Extraowner security access to a user')
      .addUserOption((o) => o.setName('user').setDescription('User ID').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('extraowner-remove')
      .setDescription('Revoke Extraowner access from a user')
      .addUserOption((o) => o.setName('user').setDescription('User ID').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('lock')
      .setDescription('Lock a channel so @everyone cannot send messages')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Channel to lock').addChannelTypes(ChannelType.GuildText)
      )
  )
  .addSubcommand((s) =>
    s
      .setName('unlock')
      .setDescription('Unlock a channel for @everyone')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Channel to unlock').addChannelTypes(ChannelType.GuildText)
      )
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  if (!interaction.guild || !canConfigureSecurity(interaction.guild, interaction.user.id)) {
    return interaction.reply({
      content: '🛡️ Only the Server Owner, Bot Owner, or configured Extraowners can manage Security.',
      ephemeral: true,
    });
  }

  const sub = interaction.options.getSubcommand();
  const cfg = getSecurityConfig();

  if (sub === 'status') {
    const enabledCount = Object.values(cfg.modules).filter(Boolean).length;
    return interaction.reply({
      content: `🛡️ **Flantic Security Status**\n• Shield: ${cfg.enabled ? '🟢 **Enabled**' : '🔴 **Disabled**'}\n• Panic Mode: ${cfg.panicMode ? '🚨 **ACTIVE**' : '🟢 Off'}\n• Punishment: \`${cfg.punishment}\` (threshold \`${cfg.actionThreshold}\` in \`${cfg.windowSeconds}s\`)\n• Auto-Restore: ${cfg.autoRestore ? '✅ On' : '❌ Off'}\n• Active Modules: **${enabledCount}/17**\n• Extraowners: **${cfg.extraOwnerIds.length}** | Whitelisted: **${cfg.whitelistEntries.length}**`,
      ephemeral: true,
    });
  }

  if (sub === 'enable' || sub === 'disable') {
    const enable = sub === 'enable';
    localStore.updateData((d) => {
      const s = d.guildConfig.securityConfig || createDefaultSecurityConfig();
      s.enabled = enable;
      d.guildConfig.securityConfig = s;
    });
    return interaction.reply({
      content: enable
        ? '🛡️ **Anti-Nuke Security Shield ENABLED.**'
        : '⚠️ **Anti-Nuke Security Shield DISABLED.**',
      ephemeral: true,
    });
  }

  if (sub === 'panic') {
    await interaction.deferReply({ ephemeral: true });
    const enabled = interaction.options.getBoolean('enabled', true);
    const res = await setPanicModeAction(
      interaction.guild,
      enabled,
      interaction.user.id,
      `Triggered via /security panic by ${interaction.user.tag}`
    );
    return interaction.editReply(
      enabled
        ? `🚨 **PANIC MODE ENABLED** — Locked ${res.lockedChannels} text channel(s).`
        : `🟢 **Panic Mode Lifted** — Restored ${res.lockedChannels} text channel(s).`
    );
  }

  if (sub === 'quarantine') {
    await interaction.deferReply({ ephemeral: true });
    const target = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason') || `Quarantined by ${interaction.user.tag}`;
    const res = await quarantineUser({
      guild: interaction.guild,
      targetId: target.id,
      actorId: interaction.user.id,
      reason,
    });
    return interaction.editReply(
      res.ok ? `🔒 Quarantined <@${target.id}> cleanly.` : `❌ ${res.error}`
    );
  }

  if (sub === 'unquarantine') {
    await interaction.deferReply({ ephemeral: true });
    const target = interaction.options.getUser('user', true);
    const res = await unquarantineUser({
      guild: interaction.guild,
      targetId: target.id,
      actorId: interaction.user.id,
      reason: `Unquarantined by ${interaction.user.tag}`,
    });
    return interaction.editReply(
      res.ok
        ? `🔓 Released <@${target.id}> and restored ${res.restoredRoles} role(s).`
        : `⚠️ ${res.error}`
    );
  }

  if (sub === 'whitelist-add') {
    const target = interaction.options.getUser('user', true);
    const scopes = (interaction.options.getString('scope') || 'all')
      .toLowerCase()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean) as SecurityWhitelistScope[];
    addWhitelistEntry({
      targetId: target.id,
      targetType: 'user',
      permissions: scopes,
      label: target.tag,
      addedBy: interaction.user.id,
    });
    return interaction.reply({
      content: `✅ Whitelisted <@${target.id}> for \`${scopes.join(', ')}\`.`,
      ephemeral: true,
    });
  }

  if (sub === 'whitelist-remove') {
    const target = interaction.options.getUser('user', true);
    removeWhitelistEntry(target.id);
    return interaction.reply({
      content: `✅ Removed <@${target.id}> from whitelist.`,
      ephemeral: true,
    });
  }

  if (sub === 'extraowner-add' || sub === 'extraowner-remove') {
    const target = interaction.options.getUser('user', true);
    const mode = sub === 'extraowner-add' ? 'add' : 'remove';
    updateExtraOwner(target.id, mode);
    return interaction.reply({
      content:
        mode === 'add'
          ? `👑 Added <@${target.id}> as **Extraowner**.`
          : `✅ Removed <@${target.id}> from Extraowners.`,
      ephemeral: true,
    });
  }

  if (sub === 'lock' || sub === 'unlock') {
    const targetCh = interaction.options.getChannel('channel') || interaction.channel;
    const locked = sub === 'lock';
    await setChannelLockState(
      targetCh,
      locked,
      interaction.user.id,
      `${locked ? 'Locked' : 'Unlocked'} by ${interaction.user.tag}`
    );
    return interaction.reply({
      content: locked ? `🔒 Locked <#${targetCh?.id}>.` : `🔓 Unlocked <#${targetCh?.id}>.`,
      ephemeral: true,
    });
  }
}
