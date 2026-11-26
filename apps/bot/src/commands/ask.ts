import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { aiOrchestrator } from '@discord-ai/ai';
import { createAiResponseEmbed } from '@discord-ai/discord';
import { askCommandLimiter } from '@discord-ai/security';
import { isBotOwner } from '@discord-ai/shared';
import { isPrivateBotInformationRequest, PRIVATE_BOT_INFORMATION_REPLY } from './commandAccess.js';

export const data = new SlashCommandBuilder()
  .setName('ask')
  .setDescription(
    'Ask Discord AI Bot a question (you can also just chat naturally in enabled channels)'
  )
  .addStringOption((opt) =>
    opt
      .setName('question')
      .setDescription('Your question about Discord AI Bot or anything else')
      .setRequired(true)
      .setMaxLength(1000)
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  const guildId = interaction.guildId;
  if (!guildId) {
    return interaction
      .reply({ content: 'This command can only be used in a server.', ephemeral: true })
      .catch(() => {});
  }

  const rateLimitKey = `${guildId}:${interaction.user.id}:ask`;
  const limit = askCommandLimiter.check(rateLimitKey);
  if (!limit.allowed) {
    return interaction
      .reply({
        content: '⏳ Slow down for a sec — try again in a moment.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  const question = interaction.options.getString('question', true);
  if (!isBotOwner(interaction.user.id) && isPrivateBotInformationRequest(question)) {
    return interaction
      .reply({ content: PRIVATE_BOT_INFORMATION_REPLY, ephemeral: true })
      .catch(() => {});
  }

  await interaction.deferReply().catch(() => {});

  try {
    const result = await aiOrchestrator.generate({
      guildId,
      channelId: interaction.channelId,
      userId: interaction.user.id,
      authorName: interaction.user.username,
      promptType: 'COMMUNITY_RESPONDER',
      userInput: question,
    });

    if (result.sources && result.sources.length > 0) {
      const embed = createAiResponseEmbed(question, result.text, result.sources);
      return interaction.editReply({ embeds: [embed] }).catch(() => {});
    }

    return interaction.editReply({ content: result.text.slice(0, 1950) }).catch(() => {});
  } catch {
    return interaction
      .editReply({
        content: '⚠️ AI hit a snag right now — try again or open a ticket if you need support.',
      })
      .catch(() => {});
  }
}
