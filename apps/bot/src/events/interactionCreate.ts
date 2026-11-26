import { Interaction, Events, ChannelType, GuildMember } from 'discord.js';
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
import { MODERATION_DENIAL } from '../services/ownerActions.js';
import { isPublicSlashCommand, PRIVATE_BOT_INFORMATION_REPLY } from '../commands/commandAccess.js';
import {
  COMPONENT_IDS,
  createTicketWelcomeEmbed,
  createTicketControlButtons,
  createStaffHandoverEmbed,
  buildTicketChannelOverwrites,
  createCategorySelectMenu,
} from '@discord-ai/discord';

export const name = Events.InteractionCreate;

export async function execute(interaction: Interaction) {
  // 1. Slash commands
  if (interaction.isChatInputCommand()) {
    if (
      !isBotOwner(interaction.user.id) &&
      !isPublicSlashCommand(interaction.commandName, interaction.options.getSubcommand(false))
    ) {
      return interaction
        .reply({
          content:
            interaction.commandName === 'mod' ? MODERATION_DENIAL : PRIVATE_BOT_INFORMATION_REPLY,
          ephemeral: true,
        })
        .catch(() => {});
    }
    const enabledMap = localStore.getData().guildConfig.enableCommands;
    if (enabledMap && enabledMap[interaction.commandName] === false) {
      return interaction
        .reply({
          content: `⛔ The \`/${interaction.commandName}\` command is currently disabled by server administrators.`,
          ephemeral: true,
        })
        .catch(() => {});
    }

    const client = interaction.client as any;
    const command = client.commands.get(interaction.commandName);
    if (!command) return;

    try {
      await command.execute(interaction);
    } catch (error: any) {
      console.error(`Error executing ${interaction.commandName}:`, error);
      localStore.appendErrorLog({
        source: 'bot',
        level: 'error',
        code: 'COMMAND_EXECUTE_ERROR',
        message: `Slash command /${interaction.commandName} failed: ${error?.message || 'unknown'}`,
        context: { guildId: interaction.guildId, commandName: interaction.commandName },
      });
      try {
        if (interaction.replied || interaction.deferred) {
          await interaction
            .followUp({
              content: 'There was an error while executing this command!',
              ephemeral: true,
            })
            .catch(() => {});
        } else {
          await interaction
            .reply({ content: 'There was an error while executing this command!', ephemeral: true })
            .catch(() => {});
        }
      } catch {
        // Interaction already acknowledged or expired
      }
    }
    return;
  }

  // 2. Button interactions
  if (interaction.isButton()) {
    const customId = interaction.customId;
    const guildId = interaction.guildId;
    const userId = interaction.user.id;

    if (!guildId) return;

    if (
      [COMPONENT_IDS.TICKET_CLAIM, COMPONENT_IDS.TICKET_RESOLVE].includes(customId as any) &&
      !isBotOwner(userId)
    )
      return interaction.reply({
        content: 'Only Owner can perform staff ticket actions.',
        ephemeral: true,
      });

    if (customId === COMPONENT_IDS.PANEL_OPEN_TICKET) {
      const selectMenu = createCategorySelectMenu();
      return interaction
        .reply({
          content: 'Please choose the category for your support ticket:',
          components: [selectMenu],
          ephemeral: true,
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_REQUEST_HUMAN) {
      const ticket = await withDbFallback<any>(
        () => prisma.ticket.findFirst({ where: { channelId: interaction.channelId } }),
        () =>
          (localStore.getData().tickets || []).find(
            (t: any) => t.channelId === interaction.channelId
          ) || null
      );

      if (!ticket) {
        return interaction.reply({ content: 'Ticket not found.', ephemeral: true }).catch(() => {});
      }

      localStore.updateData((data) => {
        const t = (data.tickets || []).find(
          (x: any) => x.id === ticket.id || x.channelId === interaction.channelId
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
        'Customer requested human assistance via ticket button.'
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

    if (customId === COMPONENT_IDS.TICKET_CLAIM) {
      const member = interaction.member as GuildMember;
      const guildConfig = await withDbFallback<any>(
        () => prisma.guildConfig.findUnique({ where: { guildId } }),
        () => localStore.getData().guildConfig
      );
      const staffRoleIds = guildConfig?.staffRoleIds || [];
      const isStaff =
        staffRoleIds.some((r: string) => member?.roles?.cache?.has(r)) ||
        member?.permissions?.has('ManageChannels');

      if (!isBotOwner(userId)) {
        return interaction
          .reply({ content: '⛔ Only staff members can claim tickets.', ephemeral: true })
          .catch(() => {});
      }

      const ticket = await withDbFallback<any>(
        () => prisma.ticket.findFirst({ where: { channelId: interaction.channelId } }),
        () =>
          (localStore.getData().tickets || []).find(
            (t: any) => t.channelId === interaction.channelId
          ) || null
      );

      if (!ticket) {
        return interaction.reply({ content: 'Ticket not found.', ephemeral: true }).catch(() => {});
      }

      localStore.updateData((data) => {
        const t = (data.tickets || []).find(
          (x: any) => x.id === ticket.id || x.channelId === interaction.channelId
        );
        if (t) {
          t.status = 'STAFF_CLAIMED';
          t.assignments = [
            { staffId: userId, staffUsername: interaction.user.tag, isActive: true },
          ];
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
          content: `📌 <@${userId}> has claimed this ticket. Customer-facing AI replies are now paused.`,
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_RESOLVE) {
      const ticket = await withDbFallback<any>(
        () => prisma.ticket.findFirst({ where: { channelId: interaction.channelId } }),
        () =>
          (localStore.getData().tickets || []).find(
            (t: any) => t.channelId === interaction.channelId
          ) || null
      );

      if (!ticket)
        return interaction.reply({ content: 'Ticket not found.', ephemeral: true }).catch(() => {});

      localStore.updateData((data) => {
        const t = (data.tickets || []).find(
          (x: any) => x.id === ticket.id || x.channelId === interaction.channelId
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
          content: '✅ This ticket has been marked as resolved. You can close it when finished.',
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_CLOSE) {
      const ticket = await withDbFallback<any>(
        () => prisma.ticket.findFirst({ where: { channelId: interaction.channelId } }),
        () =>
          (localStore.getData().tickets || []).find(
            (t: any) => t.channelId === interaction.channelId
          ) || null
      );

      if (!ticket)
        return interaction.reply({ content: 'Ticket not found.', ephemeral: true }).catch(() => {});
      if (ticket.ownerId !== userId && !isBotOwner(userId))
        return interaction.reply({
          content: 'You can only close your own ticket. Owner can manage staff actions.',
          ephemeral: true,
        });

      localStore.updateData((data) => {
        const t = (data.tickets || []).find(
          (x: any) => x.id === ticket.id || x.channelId === interaction.channelId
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
          content: '🔒 Closing ticket. This channel will be removed in 5 seconds...',
        })
        .catch(() => {});

      setTimeout(async () => {
        try {
          await interaction.channel?.delete('Ticket closed via button');
        } catch {
          // channel already gone
        }
      }, 5000);
      return;
    }
  }

  // 3. String Select Menus
  if (interaction.isStringSelectMenu()) {
    if (interaction.customId === COMPONENT_IDS.TICKET_CATEGORY_SELECT) {
      const category = interaction.values[0] as TicketCategory;
      const guildId = interaction.guildId;
      const guild = interaction.guild;
      const userId = interaction.user.id;

      if (!guildId || !guild) return;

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
        category,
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
              category,
              status: TicketStatus.AI_ACTIVE,
              priority: TicketPriority.NORMAL,
            },
          }),
        () => undefined
      );

      const welcomeEmbed = createTicketWelcomeEmbed(ticketNumber, category, userId);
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
  }
}
