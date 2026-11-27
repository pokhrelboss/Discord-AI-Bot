import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
  PermissionsBitField,
  ChannelType,
} from 'discord.js';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import { isBotOwner } from '@discord-ai/shared';
import {
  COLORS,
  FOOTER_TEXT,
} from '@discord-ai/discord';
import { getTicketSystemConfig, publishSupportPanelToChannel } from '../services/ticketService.js';

export const data = new SlashCommandBuilder()
  .setName('config')
  .setDescription('Manage Discord AI Bot server configuration')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
  .addSubcommand((sub) =>
    sub.setName('status').setDescription('View current bot status and active kill switches')
  )
  .addSubcommand((sub) =>
    sub
      .setName('publish-panel')
      .setDescription('Publish the persistent support panel into a channel')
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Target channel for support panel')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true)
      )
      .addStringOption((opt) =>
        opt.setName('panel_id').setDescription('Optional panel ID from Dashboard')
      )
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  if (!isBotOwner(interaction.user.id))
    return interaction.reply({
      content: 'Only Owner can change server configuration.',
      ephemeral: true,
    });
  const guildId = interaction.guildId;
  if (!guildId) {
    return interaction.reply({ content: 'Server only command.', ephemeral: true }).catch(() => {});
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'status') {
    const guild: any = await withDbFallback<any>(
      () =>
        prisma.guildConfig.findUnique({
          where: { guildId },
          include: { aiProviderConfig: true, channelConfigs: true },
        }),
      () => localStore.getData().guildConfig
    );

    const embed = new EmbedBuilder()
      .setColor(COLORS.PRIMARY)
      .setTitle('Discord AI Bot Operations Platform — Status')
      .setDescription(`Current configuration for **${interaction.guild?.name || 'Server'}**:\n`)
      .addFields(
        {
          name: 'AI Model',
          value: guild?.aiProviderConfig?.modelId || 'gpt-4o-mini',
          inline: true,
        },
        {
          name: 'AI Kill Switch',
          value: guild?.aiKillSwitch ? '🔴 ACTIVATED (AI replies paused)' : '🟢 Normal (Active)',
          inline: true,
        },
        {
          name: 'Sales Kill Switch',
          value: guild?.salesKillSwitch ? '🔴 Paused' : '🟢 Active',
          inline: true,
        },
        {
          name: 'Moderation Kill Switch',
          value: guild?.moderationKillSwitch ? '🔴 Paused' : '🟢 Active',
          inline: true,
        },
        {
          name: 'Configured Channels',
          value: `${guild?.channelConfigs?.length || 0} channels configured`,
          inline: true,
        },
        {
          name: 'Staff Roles',
          value: guild?.staffRoleIds?.length
            ? guild.staffRoleIds.map((r: string) => `<@&${r}>`).join(', ')
            : 'None mapped',
        },
        {
          name: 'Flantic Security Shield',
          value: guild?.securityConfig?.enabled
            ? `${guild.securityConfig.panicMode ? '🚨 PANIC LOCKDOWN' : '🛡️ Active'} (${guild.securityConfig.punishment}, threshold ${guild.securityConfig.actionThreshold})`
            : '⚪ Paused',
        }
      )
      .setFooter({ text: FOOTER_TEXT })
      .setTimestamp();

    return interaction.reply({ embeds: [embed], ephemeral: true }).catch(() => {});
  }

  if (subcommand === 'publish-panel') {
    const channel = interaction.options.getChannel('channel', true);
    const panelId = interaction.options.getString('panel_id')?.trim() || undefined;
    if (!('send' in channel) || !interaction.guild) {
      return interaction.reply({ content: 'Cannot post in this channel type.', ephemeral: true });
    }

    const res = await publishSupportPanelToChannel(
      interaction.guild,
      channel as any,
      panelId || getTicketSystemConfig().panels?.[0]?.id
    );
    if (!res.ok) {
      return interaction.reply({
        content: `❌ ${res.error || 'Failed to publish support panel.'}`,
        ephemeral: true,
      });
    }

    return interaction.reply({
      content: `✅ Support panel successfully published to <#${channel.id}>!`,
      ephemeral: true,
    });
  }
}
