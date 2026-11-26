import { SlashCommandBuilder, ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { COLORS, FOOTER_TEXT } from '@discord-ai/discord';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('View Discord AI Bot capabilities and available commands');

export async function execute(interaction: ChatInputCommandInteraction) {
  const embed = new EmbedBuilder()
    .setColor(COLORS.PRIMARY)
    .setTitle('Discord AI Bot Operations Platform — Command Guide')
    .setDescription(
      `Welcome to Discord AI Bot. Below are the primary commands and assistance features available in this server:\n\n` +
        `**Community & AI Commands:**\n` +
        `• \`/ask <question>\` — Ask questions answered from our verified knowledge base\n` +
        `• \`/products\` — Explore products approved by this server\n` +
        `• \`/support\` — Access the support panel and ticket creation options\n` +
        `• \`/privacy\` — Review data retention policies and request data deletion\n\n` +
        `• \`/voice privacy\` — View voice privacy details\n` +
        `• \`/voice opt-in\` or \`/voice opt-out\` — Choose whether to join voice conversations\n\n` +
        `**Ticket Helpdesk:**\n` +
        `• \`/ticket open [category]\` — Open a private customer support ticket\n` +
        `• \`/ticket human\` — Escalate your active ticket to human staff\n` +
        `• \`/ticket close\` — Close your active ticket\n\n` +
        `Ask server staff for any official website or documentation links.`
    )
    .setFooter({ text: FOOTER_TEXT })
    .setTimestamp();

  return interaction.reply({ embeds: [embed], ephemeral: true }).catch(() => {});
}
