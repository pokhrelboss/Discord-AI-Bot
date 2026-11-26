import { SlashCommandBuilder, ChatInputCommandInteraction, PermissionsBitField } from 'discord.js';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import { isBotOwner } from '@discord-ai/shared';
import {
  executeOwnerAction,
  MODERATION_DENIAL,
  type OwnerAction,
} from '../services/ownerActions.js';

export const data = new SlashCommandBuilder()
  .setName('mod')
  .setDescription('Owner-only server moderation')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ModerateMembers);
for (const action of ['warn', 'ban', 'unban', 'kick', 'timeout', 'untimeout', 'history'] as const) {
  data.addSubcommand((sub) => {
    sub
      .setName(action)
      .setDescription(`[Owner only] ${action} a member`)
      .addUserOption((option) =>
        option.setName('user').setDescription('Target member').setRequired(true)
      );
    if (action === 'timeout')
      sub.addIntegerOption((option) =>
        option
          .setName('minutes')
          .setDescription('Duration in minutes')
          .setMinValue(1)
          .setMaxValue(40320)
          .setRequired(true)
      );
    if (action !== 'history')
      sub.addStringOption((option) =>
        option.setName('reason').setDescription('Reason for this action').setMaxLength(400)
      );
    return sub;
  });
}

export async function execute(interaction: ChatInputCommandInteraction) {
  if (!isBotOwner(interaction.user.id))
    return interaction.reply({
      content: MODERATION_DENIAL,
      ephemeral: true,
    });
  const guildId = interaction.guildId;
  const guild = interaction.guild;
  if (!guildId || !guild)
    return interaction.reply({
      content: 'Use this command inside a server, friend.',
      ephemeral: true,
    });
  const subcommand = interaction.options.getSubcommand();
  const targetUser = interaction.options.getUser('user', true);
  if (subcommand !== 'history') {
    await interaction.deferReply();
    const result = await executeOwnerAction({
      actorId: interaction.user.id,
      guild,
      targetId: targetUser.id,
      action: subcommand as OwnerAction,
      reason: interaction.options.getString('reason') || 'Requested by Owner',
      channelId: interaction.channelId,
      ...(subcommand === 'timeout'
        ? { durationMs: interaction.options.getInteger('minutes', true) * 60000 }
        : {}),
    });
    return interaction.editReply({ content: result.message, allowedMentions: { parse: [] } });
  }
  if (subcommand === 'history') {
    const events = await withDbFallback<any[]>(
      () =>
        prisma.moderationEvent.findMany({
          where: { guildId, targetUserId: targetUser.id },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      () =>
        (localStore.getData().moderationEvents || [])
          .filter((e: any) => e.guildId === guildId && e.targetUserId === targetUser.id)
          .slice(0, 10)
    );

    if (events.length === 0) {
      return interaction
        .reply({
          content: `ℹ️ No moderation cases found for ${targetUser.tag}.`,
          ephemeral: true,
        })
        .catch(() => {});
    }

    const list = events
      .map(
        (e, i) =>
          `${i + 1}. **${e.action}** — ${e.actionResult || 'No note'} (<t:${Math.floor(new Date(e.createdAt).getTime() / 1000)}:R>)`
      )
      .join('\n');
    return interaction
      .reply({
        content: `📋 **Moderation History for ${targetUser.tag}:**\n${list}`,
        ephemeral: true,
      })
      .catch(() => {});
  }
}
