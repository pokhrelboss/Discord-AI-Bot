import { SlashCommandBuilder, ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { WebsiteAdapter } from '@discord-ai/integrations';
import { createProductEmbed, COLORS, FOOTER_TEXT } from '@discord-ai/discord';

const adapter = new WebsiteAdapter();

export const data = new SlashCommandBuilder()
  .setName('products')
  .setDescription('View approved products in the official Discord AI Bot catalog');

export async function execute(interaction: ChatInputCommandInteraction) {
  const guildId = interaction.guildId;
  if (!guildId) {
    return interaction.reply({
      content: 'This command can only be used in a server.',
      ephemeral: true,
    });
  }

  await interaction.deferReply({ ephemeral: true });

  const catalog = await adapter.getCatalog(guildId);

  if (catalog.length === 0) {
    const emptyEmbed = new EmbedBuilder()
      .setColor(COLORS.INFO)
      .setTitle('Discord AI Bot Product Catalog')
      .setDescription(
        `There are currently no products approved for Discord display.\n\n` +
          `Ask server staff to add approved products and documentation.`
      )
      .setFooter({ text: FOOTER_TEXT });

    return interaction.editReply({ embeds: [emptyEmbed] });
  }

  const embeds = catalog.slice(0, 5).map((p: any) => createProductEmbed(p));
  return interaction.editReply({ embeds });
}
