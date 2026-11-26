import { EmbedBuilder } from 'discord.js';

export const COLORS = {
  PRIMARY: 0x6366f1, // Indigo accent
  SUCCESS: 0x10b981, // Emerald
  WARNING: 0xf59e0b, // Amber
  DANGER: 0xf43f5e, // Rose
  INFO: 0x3b82f6, // Blue
  DARK: 0x18181b, // Zinc 900
};

export const FOOTER_TEXT = 'Discord AI Bot • Operations Platform';

/**
 * Standard AI response embed
 */
export function createAiResponseEmbed(
  question: string,
  answer: string,
  sources?: string[],
  modelUsed?: string
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLORS.PRIMARY)
    .setTitle('Discord AI Bot Assistant')
    .setDescription(answer)
    .setFooter({
      text: [FOOTER_TEXT, modelUsed, 'AI-generated assistance'].filter(Boolean).join(' • '),
    })
    .setTimestamp();

  if (sources && sources.length > 0) {
    embed.addFields({
      name: 'Sources & Approved Documentation',
      value: sources
        .slice(0, 3)
        .map((s) => `• ${s}`)
        .join('\n'),
    });
  }

  return embed;
}

/**
 * Support Welcome / Ticket Panel Embed
 */
export function createSupportPanelEmbed(guildName?: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.PRIMARY)
    .setTitle(`Welcome to ${guildName || 'Discord AI Bot'} Support`)
    .setDescription(
      `Welcome! Our AI support assistant and staff are available to help.\n\n` +
        `**How to get help:**\n` +
        `• **Open Ticket** — Create a private ticket for technical or account support.\n` +
        `• **Ask AI** — Get instant answers to frequent questions.\n` +
        `• **Visit Website** — Access the official Discord AI Bot portal at \`example.com\`.\n\n` +
        `*Notice: Initial ticket responses are provided by our automated AI assistant. You can request a human staff member at any time.*`
    )
    .setFooter({ text: FOOTER_TEXT })
    .setTimestamp();
}

/**
 * Ticket Created Embed
 */
export function createTicketWelcomeEmbed(
  ticketNumber: number,
  category: string,
  ownerId: string
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.INFO)
    .setTitle(`Ticket #${ticketNumber} — ${category}`)
    .setDescription(
      `Hello <@${ownerId}>! Thank you for contacting Discord AI Bot Support.\n\n` +
        `Please describe your issue or inquiry in detail:\n` +
        `• What product or service are you inquiring about?\n` +
        `• What error message or behavior are you experiencing?\n\n` +
        `*Our AI assistant is reviewing your ticket and will assist you shortly. Use the buttons below if you need a human team member or want to close this ticket.*`
    )
    .addFields(
      { name: 'Category', value: category, inline: true },
      { name: 'Status', value: '🟢 AI Active', inline: true },
      { name: 'Ticket ID', value: `#${ticketNumber}`, inline: true }
    )
    .setFooter({ text: `${FOOTER_TEXT} • Private Ticket` })
    .setTimestamp();
}

/**
 * Staff Handover / Escalation Summary Embed
 */
export function createStaffHandoverEmbed(
  ticketNumber: number,
  ownerUsername: string,
  summary: string,
  verifiedInfo?: Record<string, string>
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLORS.WARNING)
    .setTitle(`Human Escalation — Ticket #${ticketNumber}`)
    .setDescription(`**Customer:** ${ownerUsername}\n\n**Issue Summary:**\n${summary}`)
    .setFooter({ text: `${FOOTER_TEXT} • Staff Eyes Only` })
    .setTimestamp();

  if (verifiedInfo && Object.keys(verifiedInfo).length > 0) {
    const fields = Object.entries(verifiedInfo)
      .map(([k, v]) => `**${k}:** ${v}`)
      .join('\n');
    embed.addFields({ name: 'Verified Data', value: fields });
  }

  return embed;
}

/**
 * Moderation Action Log Embed
 */
export function createModActionEmbed(
  action: string,
  targetUsername: string,
  targetId: string,
  moderatorUsername: string,
  reason: string,
  duration?: string,
  ruleName?: string
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(action === 'BAN' || action === 'KICK' ? COLORS.DANGER : COLORS.WARNING)
    .setTitle(`Moderation Action: ${action}`)
    .addFields(
      { name: 'Target', value: `${targetUsername} (\`${targetId}\`)`, inline: true },
      { name: 'Actor', value: moderatorUsername, inline: true },
      { name: 'Action', value: action, inline: true },
      { name: 'Reason', value: reason || 'No reason provided' }
    )
    .setFooter({ text: FOOTER_TEXT })
    .setTimestamp();

  if (ruleName) {
    embed.addFields({ name: 'Matched Rule', value: ruleName, inline: true });
  }
  if (duration) {
    embed.addFields({ name: 'Duration', value: duration, inline: true });
  }

  return embed;
}

/**
 * Product Showcase Embed (example.com)
 */
export function createProductEmbed(product: {
  name: string;
  description: string;
  price?: number | string | null;
  currency?: string;
  features?: string[];
  supportedPlatforms?: string[];
  purchaseUrl?: string | null;
  stockStatus?: string;
}): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLORS.PRIMARY)
    .setTitle(product.name)
    .setDescription(product.description)
    .setFooter({ text: `${FOOTER_TEXT} • Verified Catalog Item` })
    .setTimestamp();

  if (product.price) {
    embed.addFields({
      name: 'Price',
      value: `${product.currency || 'USD'} $${product.price}`,
      inline: true,
    });
  }

  if (product.stockStatus) {
    embed.addFields({
      name: 'Availability',
      value: product.stockStatus.toUpperCase(),
      inline: true,
    });
  }

  if (product.supportedPlatforms && product.supportedPlatforms.length > 0) {
    embed.addFields({
      name: 'Supported Platforms',
      value: product.supportedPlatforms.join(', '),
      inline: true,
    });
  }

  if (product.features && product.features.length > 0) {
    embed.addFields({
      name: 'Features',
      value: product.features
        .slice(0, 5)
        .map((f) => `• ${f}`)
        .join('\n'),
    });
  }

  if (product.purchaseUrl) {
    embed.addFields({
      name: 'Official Checkout',
      value: `[Purchase on example.com](${product.purchaseUrl})`,
    });
  }

  return embed;
}
