import { SlashCommandBuilder, ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { COLORS, FOOTER_TEXT } from '@discord-ai/discord';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('View Discord AI Bot capabilities and available commands');

export async function execute(interaction: ChatInputCommandInteraction) {
  const embed = new EmbedBuilder()
    .setColor(COLORS.PRIMARY)
    .setTitle('KNIFE.BABY — Command & Assistant Guide')
    .setDescription(
      `Welcome to the **KNIFE.BABY** server! Here is what members can use:\n\n` +
        `**Essential Slash Commands:**\n` +
        `• \`/products\` — Browse KNIFE.BABY plans, prices & editions (ZEN, PRIME, FURY, EVO)\n` +
        `• \`/ask <question>\` — Ask anything about KNIFE.BABY, features, 1PC/2PC hardware, or HWID\n` +
        `• \`/privacy\` — Manage your privacy, memory & data controls\n` +
        `• \`/voice privacy | opt-in | opt-out\` — Manage voice assistant consent\n\n` +
        `**Chatting in Channels:**\n` +
        `• Mention me (\`@Bot\`), reply to me, use \`!ask <question>\`, or simply ask about **price**, **products**, **plans**, **hardware**, or **support** and I will respond.\n\n` +
        `**Need Account, HWID, or Billing Help?**\n` +
        `• Use the **Support Panel** button in the support channel to open a private ticket (or visit \`https://knife.baby/support\`).`
    )
    .setFooter({ text: FOOTER_TEXT })
    .setTimestamp();

  return interaction.reply({ embeds: [embed], ephemeral: true }).catch(() => {});
}
