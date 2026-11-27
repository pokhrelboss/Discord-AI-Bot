import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  GuildMember,
  PermissionsBitField,
} from 'discord.js';
import { localStore, TicketCategory } from '@discord-ai/db';
import { isBotOwner } from '@discord-ai/shared';
import { createTicketCreationModal, isTicketStaffMember } from '@discord-ai/discord';
import {
  addStaffNoteAction,
  claimTicketAction,
  closeTicketAction,
  createTicketForUser,
  escalateTicketAction,
  findTicketByChannelId,
  getTicketSystemConfig,
  isUserBlacklistedFromTickets,
  resolveTicketAction,
} from '../services/ticketService.js';

export const data = new SlashCommandBuilder()
  .setName('ticket')
  .setDescription('[Staff / Owner] Manage support tickets')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .addSubcommand((sub) =>
    sub
      .setName('open')
      .setDescription('Open a new support ticket')
      .addStringOption((opt) =>
        opt
          .setName('category')
          .setDescription('Select category')
          .addChoices(
            { name: 'Technical Support', value: 'TECHNICAL_SUPPORT' },
            { name: 'Account & License', value: 'ACCOUNT_LICENSE' },
            { name: 'Orders & Billing', value: 'ORDERS_BILLING' },
            { name: 'Sales Inquiry', value: 'SALES_INQUIRY' },
            { name: 'General Question', value: 'GENERAL_QUESTION' },
            { name: 'Report or Appeal', value: 'REPORT_APPEAL' }
          )
      )
      .addStringOption((opt) =>
        opt.setName('subject').setDescription('Brief summary of your request').setMaxLength(100)
      )
      .addStringOption((opt) =>
        opt
          .setName('description')
          .setDescription('Detailed explanation of your issue')
          .setMaxLength(1000)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('close')
      .setDescription('Close the current ticket')
      .addStringOption((opt) =>
        opt.setName('reason').setDescription('Optional close reason').setMaxLength(500)
      )
  )
  .addSubcommand((sub) => sub.setName('human').setDescription('Request a human team member'))
  .addSubcommand((sub) => sub.setName('claim').setDescription('[Staff] Claim this ticket'))
  .addSubcommand((sub) =>
    sub.setName('resolve').setDescription('[Staff] Mark this ticket as resolved')
  )
  .addSubcommand((sub) =>
    sub
      .setName('note')
      .setDescription('[Staff] Add an internal staff note')
      .addStringOption((opt) =>
        opt.setName('content').setDescription('Internal note').setRequired(true)
      )
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  const guildId = interaction.guildId;
  const guild = interaction.guild;
  if (!guildId || !guild) {
    return interaction
      .reply({ content: 'This command can only be used in a server.', ephemeral: true })
      .catch(() => {});
  }

  const subcommand = interaction.options.getSubcommand();
  const userId = interaction.user.id;
  const guildConfig = localStore.getData().guildConfig;
  const staffRoleIds = guildConfig.staffRoleIds || [];
  const member = interaction.member as GuildMember | null;

  // 1. /ticket open
  if (subcommand === 'open') {
    const categoryChoice =
      (interaction.options.getString('category') as TicketCategory | null) || 'GENERAL_QUESTION';
    const subject = interaction.options.getString('subject')?.trim();
    const description = interaction.options.getString('description')?.trim();
    const ticketCfg = getTicketSystemConfig();
    const bl = isUserBlacklistedFromTickets(userId, member);
    if (bl.blacklisted) {
      return interaction
        .reply({ content: `⛔ ${bl.reason || 'You cannot open tickets.'}`, ephemeral: true })
        .catch(() => {});
    }

    if (!subject && !description && ticketCfg.requireIntakeModal && typeof interaction.showModal === 'function') {
      const catCfg = ticketCfg.categories.find((c) => c.id === categoryChoice);
      await interaction.showModal(
        createTicketCreationModal(categoryChoice, catCfg?.label, catCfg?.formFields)
      );
      return;
    }

    await interaction.deferReply({ ephemeral: true }).catch(() => {});

    const created = await createTicketForUser({
      client: interaction.client,
      guild,
      user: interaction.user,
      member,
      category: categoryChoice,
      sourceChannel: interaction.channel as any,
      subject,
      description,
    });

    if (!created.ok || !created.channel) {
      return interaction
        .editReply({ content: `❌ ${created.error || 'Could not create ticket.'}` })
        .catch(() => {});
    }

    return interaction
      .editReply({
        content: `✅ Your ticket has been created: <#${created.channel.id}>`,
      })
      .catch(() => {});
  }

  // 2. /ticket close
  if (subcommand === 'close') {
    const channelId = interaction.channelId;
    const ticket = await findTicketByChannelId(channelId);

    if (!ticket) {
      return interaction
        .reply({
          content: 'This command can only be used inside a ticket channel.',
          ephemeral: true,
        })
        .catch(() => {});
    }

    const isStaff = isTicketStaffMember(member, userId, staffRoleIds);
    if (ticket.ownerId !== userId && !isStaff) {
      return interaction.reply({
        content: 'You can only close your own ticket unless you are server staff.',
        ephemeral: true,
      });
    }

    if (ticket.status === 'CLOSED') {
      return interaction
        .reply({ content: 'This ticket is already closed.', ephemeral: true })
        .catch(() => {});
    }

    const reason = interaction.options.getString('reason')?.trim();
    await interaction.deferReply().catch(() => {});

    const closed = await closeTicketAction({
      client: interaction.client,
      guild,
      ticket,
      actorId: userId,
      actorUsername: interaction.user.tag || interaction.user.username,
      reason,
    });

    return interaction
      .editReply({
        content: `🔒 Ticket #${String(ticket.ticketNumber).padStart(4, '0')} closed (${closed.messageCount} messages archived). Use the buttons below to reopen or delete the channel.`,
      })
      .catch(() => {});
  }

  // 3. /ticket human
  if (subcommand === 'human') {
    const channelId = interaction.channelId;
    const ticket = await findTicketByChannelId(channelId);

    if (!ticket) {
      return interaction
        .reply({
          content: 'This command can only be used inside a ticket channel.',
          ephemeral: true,
        })
        .catch(() => {});
    }

    await interaction.deferReply().catch(() => {});
    await escalateTicketAction({
      guild,
      ticket,
      actorId: userId,
      reason: 'Customer explicitly requested human staff takeover via /ticket human.',
    });

    return interaction
      .editReply({
        content:
          '🙋 Human support requested! Staff have been notified and automated AI replies are now paused.',
      })
      .catch(() => {});
  }

  // 4. Staff commands: claim, resolve, note (owner-gated at slash dispatch)
  if (!isBotOwner(userId)) {
    return interaction
      .reply({
        content: '⛔ You do not have permission to perform staff ticket actions.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  const channelId = interaction.channelId;
  const ticket = await findTicketByChannelId(channelId);

  if (!ticket) {
    return interaction
      .reply({ content: 'Not inside a ticket channel.', ephemeral: true })
      .catch(() => {});
  }

  if (subcommand === 'claim') {
    await claimTicketAction({
      guild,
      ticket,
      staffId: userId,
      staffUsername: interaction.user.tag || interaction.user.username,
    });

    return interaction
      .reply({
        content: `📌 <@${userId}> has claimed Ticket #${ticket.ticketNumber}. Customer-facing AI replies are now paused.`,
      })
      .catch(() => {});
  }

  if (subcommand === 'resolve') {
    await resolveTicketAction({ guild, ticket, actorId: userId });

    return interaction
      .reply({
        content: `✅ Ticket #${ticket.ticketNumber} marked as resolved.`,
      })
      .catch(() => {});
  }

  if (subcommand === 'note') {
    const content = interaction.options.getString('content', true);
    addStaffNoteAction({
      ticket,
      authorId: userId,
      authorName: interaction.user.tag || interaction.user.username,
      content,
    });

    return interaction
      .reply({
        content: '📝 Internal note recorded (visible only to staff in dashboard).',
        ephemeral: true,
      })
      .catch(() => {});
  }
}
