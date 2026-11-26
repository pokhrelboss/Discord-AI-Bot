import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  ChannelType,
  GuildMember,
} from 'discord.js';
import {
  prisma,
  localStore,
  withDbFallback,
  TicketStatus,
  TicketCategory,
  TicketPriority,
} from '@discord-ai/db';
import { memoryService } from '@discord-ai/ai';
import { isBotOwner } from '@discord-ai/shared';
import {
  createTicketWelcomeEmbed,
  createTicketControlButtons,
  buildTicketChannelOverwrites,
  createStaffHandoverEmbed,
} from '@discord-ai/discord';

export const data = new SlashCommandBuilder()
  .setName('ticket')
  .setDescription('Manage support tickets')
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
  )
  .addSubcommand((sub) => sub.setName('close').setDescription('Close the current ticket'))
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

  // 1. /ticket open
  if (subcommand === 'open') {
    const categoryChoice =
      (interaction.options.getString('category') as TicketCategory | null) || 'GENERAL_QUESTION';
    await interaction.deferReply({ ephemeral: true }).catch(() => {});

    const existing = await withDbFallback<any>(
      () =>
        prisma.ticket.findFirst({
          where: {
            guildId,
            ownerId: userId,
            status: {
              in: [
                TicketStatus.NEW,
                TicketStatus.AI_ACTIVE,
                TicketStatus.WAITING_CUSTOMER,
                TicketStatus.ESCALATION_REQUESTED,
                TicketStatus.STAFF_CLAIMED,
              ],
            },
          },
        }),
      () =>
        (localStore.getData().tickets || []).find(
          (t: any) =>
            t.guildId === guildId &&
            t.ownerId === userId &&
            [
              'NEW',
              'AI_ACTIVE',
              'WAITING_CUSTOMER',
              'ESCALATION_REQUESTED',
              'STAFF_CLAIMED',
            ].includes(t.status)
        ) || null
    );

    if (existing && existing.channelId) {
      return interaction
        .editReply({
          content: `❌ You already have an open ticket in this server: <#${existing.channelId}>.`,
        })
        .catch(() => {});
    }

    const count = await withDbFallback<number>(
      () => prisma.ticket.count({ where: { guildId } }),
      () => (localStore.getData().tickets || []).length
    );
    const ticketNumber = count + 1;

    const guildConfig = await withDbFallback<any>(
      () => prisma.guildConfig.findUnique({ where: { guildId } }),
      () => localStore.getData().guildConfig
    );

    const staffRoleIds = guildConfig?.staffRoleIds || [];
    const parentCategory = guildConfig?.supportCategoryId || undefined;

    const botUser = interaction.client.user;
    const overwrites = buildTicketChannelOverwrites(guildId, userId, botUser.id, staffRoleIds);

    let ticketChannel;
    try {
      ticketChannel = await guild.channels.create({
        name: `ticket-${ticketNumber}`,
        type: ChannelType.GuildText,
        parent: parentCategory || null,
        permissionOverwrites: overwrites,
        topic: `Discord AI Bot Support Ticket #${ticketNumber} | Owner: ${interaction.user.tag} (${userId})`,
      });
    } catch (err: any) {
      return interaction
        .editReply({
          content: `❌ Failed to create ticket channel: ${err?.message || 'Missing permissions'}`,
        })
        .catch(() => {});
    }

    const ticketRecord = {
      id: `ticket_${Date.now()}_${ticketNumber}`,
      guildId,
      ticketNumber,
      ownerId: userId,
      ownerUsername: interaction.user.tag,
      channelId: ticketChannel.id,
      category: categoryChoice,
      status: TicketStatus.AI_ACTIVE,
      priority: TicketPriority.NORMAL,
      notes: [] as any[],
      events: [
        {
          id: `ev_${Date.now()}`,
          eventType: 'TICKET_CREATED',
          createdAt: new Date().toISOString(),
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    localStore.updateData((data) => {
      if (!data.tickets) data.tickets = [];
      data.tickets.push(ticketRecord);
    });

    void withDbFallback(
      () =>
        prisma.ticket.create({
          data: {
            id: ticketRecord.id,
            guildId,
            ticketNumber,
            ownerId: userId,
            ownerUsername: interaction.user.tag,
            channelId: ticketChannel.id,
            category: categoryChoice,
            status: TicketStatus.AI_ACTIVE,
            priority: TicketPriority.NORMAL,
          },
        }),
      () => undefined
    );

    const welcomeEmbed = createTicketWelcomeEmbed(ticketNumber, categoryChoice, userId);
    const buttons = createTicketControlButtons(ticketRecord.status);

    await ticketChannel
      .send({
        content: `<@${userId}> Welcome to your private support channel.`,
        embeds: [welcomeEmbed],
        components: [buttons],
      })
      .catch(() => {});

    return interaction
      .editReply({
        content: `✅ Your ticket has been created: <#${ticketChannel.id}>`,
      })
      .catch(() => {});
  }

  // 2. /ticket close
  if (subcommand === 'close') {
    const channelId = interaction.channelId;
    const ticket = await withDbFallback<any>(
      () => prisma.ticket.findFirst({ where: { channelId } }),
      () => (localStore.getData().tickets || []).find((t: any) => t.channelId === channelId) || null
    );

    if (!ticket) {
      return interaction
        .reply({
          content: 'This command can only be used inside a ticket channel.',
          ephemeral: true,
        })
        .catch(() => {});
    }
    if (ticket.ownerId !== userId && !isBotOwner(userId))
      return interaction.reply({
        content: 'You can only close your own ticket. Owner can manage staff actions.',
        ephemeral: true,
      });

    localStore.updateData((data) => {
      const t = (data.tickets || []).find(
        (x: any) => x.id === ticket.id || x.channelId === channelId
      );
      if (t) {
        t.status = 'CLOSED';
        t.closedAt = new Date().toISOString();
      }
    });

    void withDbFallback(
      () =>
        prisma.ticket.update({
          where: { id: ticket.id },
          data: { status: TicketStatus.CLOSED, closedAt: new Date() },
        }),
      () => undefined
    );

    void memoryService.saveTicketResolutionFromRecord(ticket, 'CLOSED');

    await interaction
      .reply({
        content: '🔒 Ticket marked as closed. This channel will be removed shortly.',
      })
      .catch(() => {});

    setTimeout(async () => {
      try {
        await interaction.channel?.delete('Ticket closed');
      } catch {
        // channel already deleted
      }
    }, 5000);

    return;
  }

  // 3. /ticket human
  if (subcommand === 'human') {
    const channelId = interaction.channelId;
    const ticket = await withDbFallback<any>(
      () => prisma.ticket.findFirst({ where: { channelId } }),
      () => (localStore.getData().tickets || []).find((t: any) => t.channelId === channelId) || null
    );

    if (!ticket) {
      return interaction
        .reply({
          content: 'This command can only be used inside a ticket channel.',
          ephemeral: true,
        })
        .catch(() => {});
    }

    localStore.updateData((data) => {
      const t = (data.tickets || []).find(
        (x: any) => x.id === ticket.id || x.channelId === channelId
      );
      if (t) {
        t.status = 'ESCALATION_REQUESTED';
        t.lastActivityAt = new Date().toISOString();
      }
    });

    void withDbFallback(
      () =>
        prisma.ticket.update({
          where: { id: ticket.id },
          data: { status: TicketStatus.ESCALATION_REQUESTED, lastActivityAt: new Date() },
        }),
      () => undefined
    );

    const handoverEmbed = createStaffHandoverEmbed(
      ticket.ticketNumber,
      ticket.ownerUsername || 'Customer',
      'Customer explicitly requested human staff takeover.'
    );

    await interaction
      .reply({
        content:
          '🙋 Human support requested! Staff have been notified and automated AI replies are now paused.',
      })
      .catch(() => {});

    if (interaction.channel && 'send' in interaction.channel) {
      await (interaction.channel as any).send({ embeds: [handoverEmbed] }).catch(() => {});
    }
    return;
  }

  // 4. Staff commands: claim, resolve, note
  const member = interaction.member as GuildMember;
  const guildConfig = await withDbFallback<any>(
    () => prisma.guildConfig.findUnique({ where: { guildId } }),
    () => localStore.getData().guildConfig
  );
  const staffRoleIds = guildConfig?.staffRoleIds || [];
  const isUserStaff =
    staffRoleIds.some((r: string) => member?.roles?.cache?.has(r)) ||
    member?.permissions?.has('ManageChannels');

  if (!isBotOwner(userId)) {
    return interaction
      .reply({
        content: '⛔ You do not have permission to perform staff ticket actions.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  const channelId = interaction.channelId;
  const ticket = await withDbFallback<any>(
    () => prisma.ticket.findFirst({ where: { channelId } }),
    () => (localStore.getData().tickets || []).find((t: any) => t.channelId === channelId) || null
  );

  if (!ticket) {
    return interaction
      .reply({ content: 'Not inside a ticket channel.', ephemeral: true })
      .catch(() => {});
  }

  if (subcommand === 'claim') {
    localStore.updateData((data) => {
      const t = (data.tickets || []).find(
        (x: any) => x.id === ticket.id || x.channelId === channelId
      );
      if (t) {
        t.status = 'STAFF_CLAIMED';
        t.assignments = [{ staffId: userId, staffUsername: interaction.user.tag, isActive: true }];
      }
    });

    void withDbFallback(
      async () => {
        await prisma.ticket.update({
          where: { id: ticket.id },
          data: { status: TicketStatus.STAFF_CLAIMED },
        });
        await prisma.ticketAssignment.create({
          data: {
            ticketId: ticket.id,
            staffId: userId,
            staffUsername: interaction.user.tag,
          },
        });
      },
      () => undefined
    );

    return interaction
      .reply({
        content: `📌 <@${userId}> has claimed Ticket #${ticket.ticketNumber}. Customer-facing AI replies are now paused.`,
      })
      .catch(() => {});
  }

  if (subcommand === 'resolve') {
    localStore.updateData((data) => {
      const t = (data.tickets || []).find(
        (x: any) => x.id === ticket.id || x.channelId === channelId
      );
      if (t) {
        t.status = 'RESOLVED';
        t.resolvedAt = new Date().toISOString();
      }
    });

    void withDbFallback(
      () =>
        prisma.ticket.update({
          where: { id: ticket.id },
          data: { status: TicketStatus.RESOLVED, resolvedAt: new Date() },
        }),
      () => undefined
    );

    void memoryService.saveTicketResolutionFromRecord(ticket, 'RESOLVED');

    return interaction
      .reply({
        content: `✅ Ticket #${ticket.ticketNumber} marked as resolved.`,
      })
      .catch(() => {});
  }

  if (subcommand === 'note') {
    const content = interaction.options.getString('content', true);
    localStore.updateData((data) => {
      const t = (data.tickets || []).find(
        (x: any) => x.id === ticket.id || x.channelId === channelId
      );
      if (t) {
        if (!t.notes) t.notes = [];
        t.notes.unshift({
          id: `note_${Date.now()}`,
          authorId: userId,
          authorName: interaction.user.tag,
          content,
          createdAt: new Date().toISOString(),
        });
      }
    });

    void withDbFallback(
      () =>
        prisma.ticketInternalNote.create({
          data: {
            ticketId: ticket.id,
            authorId: userId,
            authorName: interaction.user.tag,
            content,
          },
        }),
      () => undefined
    );

    return interaction
      .reply({
        content: '📝 Internal note recorded (visible only to staff in dashboard).',
        ephemeral: true,
      })
      .catch(() => {});
  }
}
