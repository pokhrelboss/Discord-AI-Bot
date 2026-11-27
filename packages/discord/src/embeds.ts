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

export interface SupportPanelEmbedOptions {
  title?: string | undefined;
  description?: string | undefined;
  color?: number | undefined;
  websiteUrl?: string | null | undefined;
  categories?: Array<{
    id?: string;
    label: string;
    description: string;
    emoji?: string;
    enabled?: boolean;
  }>;
}

export function formatTicketStatusBadge(status?: string): string {
  switch (status) {
    case 'NEW':
      return '🆕 New';
    case 'AI_ACTIVE':
      return '🟢 AI Active';
    case 'WAITING_CUSTOMER':
      return '🟠 Waiting for Member';
    case 'ESCALATION_REQUESTED':
      return '🟡 Human Staff Requested';
    case 'STAFF_CLAIMED':
      return '🔵 Claimed by Staff';
    case 'RESOLVED':
      return '✅ Resolved';
    case 'CLOSED':
      return '🔒 Closed';
    case 'REOPENED':
      return '🔓 Reopened';
    default:
      return status || '🟢 AI Active';
  }
}

export function formatTicketPriorityBadge(priority?: string): string {
  switch (priority) {
    case 'LOW':
      return '🟢 Low';
    case 'HIGH':
      return '🟠 High';
    case 'URGENT':
      return '🔴 Urgent';
    default:
      return '🟡 Normal';
  }
}

/**
 * Support Welcome / Ticket Panel Embed
 */
export function createSupportPanelEmbed(
  guildName?: string,
  options?: SupportPanelEmbedOptions
): EmbedBuilder {
  if (!options) {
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

  const enabledCategories = (options.categories || []).filter((c) => c.enabled !== false);
  const embed = new EmbedBuilder()
    .setColor(options.color || COLORS.PRIMARY)
    .setTitle(options.title || `${guildName || 'Server'} Support Center`)
    .setDescription(
      options.description ||
        `Select a category from the dropdown below or click **Open Support Ticket** to start a private support thread with our team and AI assistant.`
    )
    .setFooter({ text: `${guildName ? `${guildName} • ` : ''}${FOOTER_TEXT}` })
    .setTimestamp();

  if (enabledCategories.length > 0) {
    embed.addFields({
      name: 'Support Categories',
      value: enabledCategories
        .slice(0, 8)
        .map((c) => `${c.emoji || '🎫'} **${c.label}** — ${c.description}`)
        .join('\n'),
    });
  }

  if (options.websiteUrl) {
    embed.addFields({
      name: 'Official Portal',
      value: options.websiteUrl,
    });
  }

  return embed;
}

export interface TicketWelcomeDetails {
  subject?: string | null | undefined;
  description?: string | null | undefined;
  formAnswers?: Array<{ label: string; value: string }> | undefined;
  status?: string | undefined;
  priority?: string | undefined;
  claimedById?: string | null | undefined;
  addedUserIds?: string[] | undefined;
  customWelcome?: string | null | undefined;
}

/**
 * Ticket Created Embed
 */
export function createTicketWelcomeEmbed(
  ticketNumber: number,
  category: string,
  ownerId: string,
  details?: TicketWelcomeDetails
): EmbedBuilder {
  const statusText = formatTicketStatusBadge(details?.status || 'AI_ACTIVE');
  const priorityText = formatTicketPriorityBadge(details?.priority || 'NORMAL');
  const color =
    details?.status === 'CLOSED'
      ? COLORS.DARK
      : details?.status === 'RESOLVED'
        ? COLORS.SUCCESS
        : details?.status === 'ESCALATION_REQUESTED'
          ? COLORS.WARNING
          : details?.status === 'STAFF_CLAIMED'
            ? COLORS.PRIMARY
            : COLORS.INFO;

  const introLines: string[] = [
    details?.customWelcome?.trim() ||
      `Hello <@${ownerId}>! Welcome to your private support ticket.`,
  ];

  if (details?.subject) {
    introLines.push(`\n**Subject:** ${details.subject}`);
  }
  if (details?.description && (!details?.formAnswers || details.formAnswers.length === 0)) {
    introLines.push(`**Details:**\n${details.description.slice(0, 1200)}`);
  } else if (!details?.formAnswers || details.formAnswers.length === 0) {
    introLines.push(
      `\nPlease describe your issue or inquiry in detail:\n` +
        `• What do you need help with?\n` +
        `• Any error messages, screenshots, or order/account details?\n\n` +
        `*Use the buttons below to request human staff, manage members, change priority, or close this ticket.*`
    );
  }

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`Ticket #${ticketNumber} — ${category}`)
    .setDescription(introLines.join('\n'))
    .addFields(
      { name: 'Category', value: category, inline: true },
      { name: 'Status', value: statusText, inline: true },
      { name: 'Ticket ID', value: `#${String(ticketNumber).padStart(4, '0')}`, inline: true },
      { name: 'Priority', value: priorityText, inline: true },
      {
        name: 'Claimed By',
        value: details?.claimedById ? `<@${details.claimedById}>` : 'Unclaimed',
        inline: true,
      },
      { name: 'Owner', value: `<@${ownerId}>`, inline: true }
    )
    .setFooter({ text: `${FOOTER_TEXT} • Private Ticket` })
    .setTimestamp();

  if (details?.formAnswers && details.formAnswers.length > 0) {
    for (const ans of details.formAnswers.slice(0, 5)) {
      if (ans.label && ans.value) {
        embed.addFields({
          name: ans.label.slice(0, 256),
          value: ans.value.slice(0, 1024),
        });
      }
    }
  }

  if (details?.addedUserIds && details.addedUserIds.length > 0) {
    embed.addFields({
      name: 'Added Participants',
      value: details.addedUserIds.map((id) => `<@${id}>`).join(', '),
    });
  }

  return embed;
}

export function createCloseRequestEmbed(
  ticketNumber: number,
  actorId: string,
  ownerId: string,
  reason?: string | null
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.WARNING)
    .setTitle(`📩 Close Request — Ticket #${String(ticketNumber).padStart(4, '0')}`)
    .setDescription(
      `<@${actorId}> has marked this ticket as ready to close.\n\n` +
        (reason ? `**Note:** ${reason}\n\n` : '') +
        `<@${ownerId}>, please click **Confirm & Close** if your issue is resolved, or **Keep Ticket Open** if you still need help.`
    )
    .setFooter({ text: FOOTER_TEXT })
    .setTimestamp();
}

export function createTicketCloseConfirmEmbed(ticketNumber: number, actorId: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.WARNING)
    .setTitle(`Confirm Close — Ticket #${String(ticketNumber).padStart(4, '0')}`)
    .setDescription(
      `<@${actorId}> requested to close this ticket.\n\n` +
        `Closing will lock the channel, generate an HTML transcript, log it to the transcripts channel (if configured), and allow staff to reopen or permanently delete the channel.`
    )
    .setFooter({ text: FOOTER_TEXT })
    .setTimestamp();
}

export function createTicketClosedEmbed(params: {
  ticketNumber: number;
  closedById: string;
  reason?: string | null;
  transcriptMessageCount: number;
}): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.DARK)
    .setTitle(`🔒 Ticket #${String(params.ticketNumber).padStart(4, '0')} Closed`)
    .setDescription(
      `This ticket was closed by <@${params.closedById}>.\n` +
        (params.reason ? `**Reason:** ${params.reason}\n` : '') +
        `**Transcript Saved:** ${params.transcriptMessageCount} messages archived.\n\n` +
        `Staff can use **🔓 Reopen**, **📄 Save Transcript**, or **🗑️ Delete Ticket** below.`
    )
    .setFooter({ text: `${FOOTER_TEXT} • Closed Ticket` })
    .setTimestamp();
}

export function createTicketTranscriptLogEmbed(params: {
  ticketNumber: number;
  ticketId: string;
  ownerId: string;
  ownerUsername?: string | null;
  category: string;
  priority?: string;
  subject?: string | null;
  claimedById?: string | null;
  closedById?: string | null;
  closeReason?: string | null;
  messageCount: number;
  createdAt: string;
  closedAt: string;
}): EmbedBuilder {
  const numStr = String(params.ticketNumber).padStart(4, '0');
  return new EmbedBuilder()
    .setColor(COLORS.PRIMARY)
    .setTitle(`📄 Ticket Transcript — #${numStr}`)
    .setDescription(params.subject ? `**Subject:** ${params.subject}` : null)
    .addFields(
      {
        name: 'Ticket Owner',
        value: `<@${params.ownerId}> (${params.ownerUsername || params.ownerId})`,
        inline: true,
      },
      { name: 'Category', value: params.category, inline: true },
      { name: 'Priority', value: formatTicketPriorityBadge(params.priority), inline: true },
      {
        name: 'Claimed By',
        value: params.claimedById ? `<@${params.claimedById}>` : 'Unclaimed',
        inline: true,
      },
      {
        name: 'Closed By',
        value: params.closedById ? `<@${params.closedById}>` : 'System',
        inline: true,
      },
      { name: 'Messages', value: String(params.messageCount), inline: true },
      {
        name: 'Timeline',
        value: `Opened: <t:${Math.floor(new Date(params.createdAt).getTime() / 1000)}:f>\nClosed: <t:${Math.floor(new Date(params.closedAt).getTime() / 1000)}:f>`,
      }
    )
    .addFields(
      ...(params.closeReason
        ? [{ name: 'Close Reason', value: params.closeReason.slice(0, 1000) }]
        : [])
    )
    .setFooter({ text: `Ticket ID: ${params.ticketId}` })
    .setTimestamp();
}

export function createTicketRatingPromptEmbed(params: {
  guildName: string;
  ticketNumber: number;
  subject?: string | null;
  closeReason?: string | null;
}): EmbedBuilder {
  const numStr = String(params.ticketNumber).padStart(4, '0');
  return new EmbedBuilder()
    .setColor(COLORS.SUCCESS)
    .setTitle(`Your ${params.guildName} Ticket #${numStr} was closed`)
    .setDescription(
      `${params.subject ? `**Subject:** ${params.subject}\n` : ''}` +
        `${params.closeReason ? `**Reason:** ${params.closeReason}\n\n` : '\n'}` +
        `Attached is a full transcript of your conversation.\n\n` +
        `**How would you rate the support you received?** Click a star below:`
    )
    .setFooter({ text: FOOTER_TEXT })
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

/**
 * Flantic-style Security & Anti-Nuke Alert Embed
 */
export function createSecurityAlertEmbed(params: {
  title: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  module: string;
  actionTaken: string;
  details: string;
  executorId?: string | null;
  executorTag?: string | null;
  targetId?: string | null;
  targetName?: string | null;
  restored?: boolean;
}): EmbedBuilder {
  const color =
    params.severity === 'critical' || params.severity === 'high'
      ? COLORS.DANGER
      : params.severity === 'medium'
        ? COLORS.WARNING
        : COLORS.INFO;

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`🛡️ ${params.title}`)
    .setDescription(params.details.slice(0, 1900))
    .addFields(
      { name: 'Module', value: `\`${params.module}\``, inline: true },
      { name: 'Severity', value: params.severity.toUpperCase(), inline: true },
      { name: 'Action Taken', value: params.actionTaken, inline: true }
    )
    .setFooter({ text: `${FOOTER_TEXT} • Flantic Security Shield` })
    .setTimestamp();

  if (params.executorId) {
    embed.addFields({
      name: 'Executor',
      value: `<@${params.executorId}> (${params.executorTag || params.executorId})`,
      inline: true,
    });
  }
  if (params.targetId || params.targetName) {
    embed.addFields({
      name: 'Target',
      value: params.targetName
        ? `${params.targetName}${params.targetId ? ` (\`${params.targetId}\`)` : ''}`
        : `\`${params.targetId}\``,
      inline: true,
    });
  }
  if (typeof params.restored === 'boolean') {
    embed.addFields({
      name: 'Auto-Restore',
      value: params.restored ? '✅ Reverted / Restored' : '➖ N/A',
      inline: true,
    });
  }

  return embed;
}
