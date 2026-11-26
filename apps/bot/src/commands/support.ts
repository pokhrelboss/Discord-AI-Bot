import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { createSupportPanelEmbed, createSupportPanelButtons } from '@discord-ai/discord';

export const data = new SlashCommandBuilder()
  .setName('support')
  .setDescription('Display the Discord AI Bot Support panel with interactive buttons');

export async function execute(interaction: ChatInputCommandInteraction) {
  const embed = createSupportPanelEmbed(interaction.guild?.name);
  const buttons = createSupportPanelButtons();

  return interaction
    .reply({
      embeds: [embed],
      components: [buttons],
      ephemeral: true,
    })
    .catch(() => {});
}
