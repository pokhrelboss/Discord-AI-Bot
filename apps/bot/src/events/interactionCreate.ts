import {
  AttachmentBuilder,
  Events,
  GuildMember,
  Interaction,
} from 'discord.js';
import { localStore, TicketCategory } from '@discord-ai/db';
import { isBotOwner } from '@discord-ai/shared';
import { MODERATION_DENIAL } from '../services/ownerActions.js';
import { canConfigureSecurity } from '../services/securityService.js';
import { isPublicSlashCommand, PRIVATE_BOT_INFORMATION_REPLY } from '../commands/commandAccess.js';
import {
  COMPONENT_IDS,
  createCategorySelectMenu,
  createCloseConfirmButtons,
  createStaffNoteModal,
  createTicketCloseConfirmEmbed,
  createTicketCloseReasonModal,
  createTicketCreationModal,
  createTicketMemberModal,
  createTicketRenameModal,
  isTicketStaffMember,
} from '@discord-ai/discord';
import {
  addStaffNoteAction,
  canStaffModifyClaimedTicket,
  claimTicketAction,
  closeTicketAction,
  createTicketForUser,
  deleteTicketChannelAction,
  escalateTicketAction,
  findTicketByChannelId,
  generateAndSaveTranscript,
  getPanelCategories,
  getPanelConfig,
  getTicketSystemConfig,
  isUserBlacklistedFromTickets,
  recordTicketRatingAction,
  refreshTicketWelcomeMessage,
  renameTicketChannelAction,
  reopenTicketAction,
  resolveTicketAction,
  sendCloseRequestAction,
  unclaimTicketAction,
  updateTicketMemberAccessAction,
  updateTicketPriorityAction,
} from '../services/ticketService.js';

export const name = Events.InteractionCreate;

export async function execute(interaction: Interaction) {
  // 1. Slash commands
  if (interaction.isChatInputCommand()) {
    const staffRoles = localStore.getData().guildConfig?.staffRoleIds || [];
    const canSecurityCmd =
      interaction.commandName === 'security' &&
      canConfigureSecurity(interaction.guild, interaction.user.id);
    const canStaffTicketCmd =
      interaction.commandName === 'ticket' &&
      staffRoles.length > 0 &&
      Boolean(
        interaction.member &&
          staffRoles.some((r: string) =>
            (interaction.member as GuildMember)?.roles?.cache?.has?.(r)
          )
      );
    if (
      !canSecurityCmd &&
      !canStaffTicketCmd &&
      !isBotOwner(interaction.user.id) &&
      !isPublicSlashCommand(interaction.commandName, interaction.options.getSubcommand(false))
    ) {
      return interaction
        .reply({
          content:
            interaction.commandName === 'mod' || interaction.commandName === 'security'
              ? MODERATION_DENIAL
              : PRIVATE_BOT_INFORMATION_REPLY,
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
    const userId = interaction.user.id;

    // 2a. DM CSAT Feedback Rating (works outside guild!)
    if (customId.startsWith(`${COMPONENT_IDS.TICKET_RATING_PREFIX}:`)) {
      const parts = customId.split(':');
      const ticketId = parts[1];
      const rating = Number(parts[2]);
      if (!ticketId || !Number.isFinite(rating)) return;

      const rated = recordTicketRatingAction({ ticketId, userId, rating });
      if (!rated.ok) {
        return interaction
          .reply({ content: `❌ ${rated.error || 'Could not record feedback.'}`, ephemeral: true })
          .catch(() => {});
      }
      return interaction
        .update({
          content: `⭐ Thank you! You rated Ticket #${String(rated.ticket.ticketNumber).padStart(4, '0')} **${rating}/5**.`,
          components: [],
        })
        .catch(async () => {
          await interaction
            .reply({ content: `⭐ Thank you for rating this ticket **${rating}/5**!`, ephemeral: true })
            .catch(() => {});
        });
    }

    const guildId = interaction.guildId;
    const guild = interaction.guild;
    if (!guildId || !guild) return;

    const guildConfig = localStore.getData().guildConfig;
    const staffRoleIds = guildConfig.staffRoleIds || [];
    const member = interaction.member as GuildMember | null;
    const isStaff = isTicketStaffMember(member, userId, staffRoleIds);
    const ticketCfg = getTicketSystemConfig();

    // 2b. Panel Open Ticket button (supports multi-panel suffix :panelId)
    if (
      customId === COMPONENT_IDS.PANEL_OPEN_TICKET ||
      customId.startsWith(`${COMPONENT_IDS.PANEL_OPEN_TICKET}:`)
    ) {
      const bl = isUserBlacklistedFromTickets(userId, member);
      if (bl.blacklisted) {
        return interaction
          .reply({ content: `⛔ ${bl.reason}`, ephemeral: true })
          .catch(() => {});
      }
      const panelId = customId.includes(':') ? customId.split(':')[1] : 'default';
      const panel = getPanelConfig(panelId);
      const cats = getPanelCategories(panel);
      const selectCustomId =
        panel.id !== 'default'
          ? `${COMPONENT_IDS.TICKET_CATEGORY_SELECT}:${panel.id}`
          : COMPONENT_IDS.TICKET_CATEGORY_SELECT;
      const selectMenu = createCategorySelectMenu(cats, selectCustomId);
      return interaction
        .reply({
          content: 'Please choose the category for your support ticket:',
          components: [selectMenu],
          ephemeral: true,
        })
        .catch(() => {});
    }

    // 2c. Panel Quick Category Buttons (Ticket Tool buttons_only mode: bot_panel_quick_cat:<panelId>:<catId>)
    if (customId.startsWith(`${COMPONENT_IDS.PANEL_QUICK_CAT_PREFIX}:`)) {
      const bl = isUserBlacklistedFromTickets(userId, member);
      if (bl.blacklisted) {
        return interaction
          .reply({ content: `⛔ ${bl.reason}`, ephemeral: true })
          .catch(() => {});
      }
      const [, panelId = 'default', category = 'GENERAL_QUESTION'] = customId.split(':');
      const catCfg = ticketCfg.categories.find((c) => c.id === category);
      if (ticketCfg.requireIntakeModal) {
        return interaction
          .showModal(
            createTicketCreationModal(category, catCfg?.label, catCfg?.formFields, panelId)
          )
          .catch(() => {});
      }
      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      const created = await createTicketForUser({
        client: interaction.client,
        guild,
        user: interaction.user,
        member,
        category,
        panelId,
        sourceChannel: interaction.channel as any,
      });
      if (!created.ok || !created.channel) {
        return interaction
          .editReply({ content: `❌ ${created.error || 'Could not create ticket.'}` })
          .catch(() => {});
      }
      return interaction
        .editReply({ content: `✅ Your ticket has been created: <#${created.channel.id}>` })
        .catch(() => {});
    }

    // Staff-only ticket management buttons
    const staffOnlyButtons = new Set<string>([
      COMPONENT_IDS.TICKET_CLAIM,
      COMPONENT_IDS.TICKET_UNCLAIM,
      COMPONENT_IDS.TICKET_CLOSE_REQUEST,
      COMPONENT_IDS.TICKET_RESOLVE,
      COMPONENT_IDS.TICKET_REOPEN,
      COMPONENT_IDS.TICKET_DELETE,
      COMPONENT_IDS.TICKET_ADD_USER,
      COMPONENT_IDS.TICKET_REMOVE_USER,
      COMPONENT_IDS.TICKET_RENAME,
      COMPONENT_IDS.TICKET_STAFF_NOTE,
    ]);
    if (staffOnlyButtons.has(customId) && !isStaff) {
      return interaction
        .reply({
          content: '⛔ Only authorized staff members can perform that ticket action.',
          ephemeral: true,
        })
        .catch(() => {});
    }

    const ticket = await findTicketByChannelId(interaction.channelId);
    if (!ticket) {
      return interaction.reply({ content: 'Ticket not found.', ephemeral: true }).catch(() => {});
    }

    const claimLockedButtons = new Set<string>([
      COMPONENT_IDS.TICKET_UNCLAIM,
      COMPONENT_IDS.TICKET_CLOSE_REQUEST,
      COMPONENT_IDS.TICKET_RESOLVE,
      COMPONENT_IDS.TICKET_ADD_USER,
      COMPONENT_IDS.TICKET_REMOVE_USER,
      COMPONENT_IDS.TICKET_RENAME,
    ]);
    if (isStaff && claimLockedButtons.has(customId)) {
      const claimCheck = canStaffModifyClaimedTicket(ticket, userId);
      if (!claimCheck.allowed) {
        return interaction
          .reply({
            content: `⛔ This ticket is currently claimed by <@${claimCheck.claimedById}>.`,
            ephemeral: true,
          })
          .catch(() => {});
      }
    }

    if (customId === COMPONENT_IDS.TICKET_REQUEST_HUMAN) {
      if (ticket.status === 'CLOSED') {
        return interaction
          .reply({ content: 'This ticket is closed. Reopen it first.', ephemeral: true })
          .catch(() => {});
      }
      await interaction.deferReply().catch(() => {});
      await escalateTicketAction({
        guild,
        ticket,
        actorId: userId,
        reason: 'Customer requested human assistance via ticket button.',
      });
      return interaction
        .editReply({
          content:
            '🙋 Human support requested! Staff have been notified and automated AI replies are now paused.',
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_CLAIM) {
      await interaction.deferReply().catch(() => {});
      await claimTicketAction({
        guild,
        ticket,
        staffId: userId,
        staffUsername: interaction.user.tag || interaction.user.username,
      });
      return interaction
        .editReply({
          content: `📌 <@${userId}> has claimed this ticket. Customer-facing AI replies are now paused.`,
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_UNCLAIM) {
      await interaction.deferReply().catch(() => {});
      await unclaimTicketAction({
        guild,
        ticket,
        actorId: userId,
        actorUsername: interaction.user.tag || interaction.user.username,
      });
      return interaction
        .editReply({
          content: `↩️ <@${userId}> released this ticket back to the queue.`,
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_CLOSE_REQUEST) {
      if (ticket.status === 'CLOSED') {
        return interaction
          .reply({ content: 'This ticket is already closed.', ephemeral: true })
          .catch(() => {});
      }
      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      await sendCloseRequestAction({ guild, ticket, actorId: userId });
      return interaction
        .editReply({ content: '📩 Close request sent to the ticket owner.' })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_KEEP_OPEN) {
      if (ticket.ownerId !== userId && !isStaff) {
        return interaction
          .reply({ content: 'Only the ticket owner or staff can respond.', ephemeral: true })
          .catch(() => {});
      }
      localStore.updateData((d) => {
        const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
        if (t && t.status === 'WAITING_CUSTOMER') {
          t.status = t.assignments?.some((a: any) => a.isActive !== false)
            ? 'STAFF_CLAIMED'
            : 'AI_ACTIVE';
        }
      });
      const updated = (localStore.getData().tickets || []).find((x: any) => x.id === ticket.id);
      if (updated) await refreshTicketWelcomeMessage(guild, updated);
      return interaction
        .update({
          content: `💬 <@${userId}> kept this ticket open.`,
          embeds: [],
          components: [],
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_RESOLVE) {
      await interaction.deferReply().catch(() => {});
      await resolveTicketAction({ guild, ticket, actorId: userId });
      return interaction
        .editReply({
          content: '✅ This ticket has been marked as resolved. Use **Close** when finished.',
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_ADD_USER) {
      return interaction.showModal(createTicketMemberModal('add')).catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_REMOVE_USER) {
      return interaction.showModal(createTicketMemberModal('remove')).catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_RENAME) {
      const currentName = (interaction.channel as any)?.name || '';
      return interaction.showModal(createTicketRenameModal(currentName)).catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_STAFF_NOTE) {
      return interaction.showModal(createStaffNoteModal()).catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_TRANSCRIPT) {
      if (ticket.ownerId !== userId && !isStaff) {
        return interaction
          .reply({ content: 'Only the ticket owner or staff can export transcripts.', ephemeral: true })
          .catch(() => {});
      }
      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      const transcript = await generateAndSaveTranscript(guild, ticket, isStaff);
      const attachment = new AttachmentBuilder(Buffer.from(transcript.html, 'utf8'), {
        name: transcript.fileName,
      });
      return interaction
        .editReply({
          content: `📄 Generated transcript (**${transcript.messageCount}** messages).`,
          files: [attachment],
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_CLOSE) {
      if (ticket.ownerId !== userId && !isStaff) {
        return interaction
          .reply({
            content: 'You can only close your own ticket unless you are server staff.',
            ephemeral: true,
          })
          .catch(() => {});
      }
      if (ticket.status === 'CLOSED') {
        return interaction
          .reply({ content: 'This ticket is already closed.', ephemeral: true })
          .catch(() => {});
      }
      if (isStaff) {
        const claimCheck = canStaffModifyClaimedTicket(ticket, userId);
        if (!claimCheck.allowed) {
          return interaction
            .reply({
              content: `⛔ This ticket is claimed by <@${claimCheck.claimedById}>.`,
              ephemeral: true,
            })
            .catch(() => {});
        }
      }

      if (ticketCfg.confirmClose) {
        const confirmEmbed = createTicketCloseConfirmEmbed(ticket.ticketNumber, userId);
        const confirmRow = createCloseConfirmButtons();
        return interaction
          .reply({
            embeds: [confirmEmbed],
            components: [confirmRow],
            ephemeral: true,
          })
          .catch(() => {});
      }

      await interaction.deferReply().catch(() => {});
      const closed = await closeTicketAction({
        client: interaction.client,
        guild,
        ticket,
        actorId: userId,
        actorUsername: interaction.user.tag || interaction.user.username,
      });
      return interaction
        .editReply({
          content: `🔒 Ticket #${String(ticket.ticketNumber).padStart(4, '0')} closed (${closed.messageCount} messages archived).`,
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_CLOSE_WITH_REASON) {
      if (ticket.ownerId !== userId && !isStaff) {
        return interaction
          .reply({ content: 'You cannot close this ticket.', ephemeral: true })
          .catch(() => {});
      }
      return interaction.showModal(createTicketCloseReasonModal()).catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_CONFIRM_CLOSE) {
      if (ticket.ownerId !== userId && !isStaff) {
        return interaction
          .reply({ content: 'You cannot close this ticket.', ephemeral: true })
          .catch(() => {});
      }
      await interaction.deferUpdate().catch(async () => {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
      });
      const closed = await closeTicketAction({
        client: interaction.client,
        guild,
        ticket,
        actorId: userId,
        actorUsername: interaction.user.tag || interaction.user.username,
      });
      return interaction
        .editReply({
          content: `🔒 Ticket closed and transcript saved (${closed.messageCount} messages).`,
          embeds: [],
          components: [],
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_CANCEL_CLOSE) {
      return interaction
        .update({
          content: 'Close cancelled — ticket remains open.',
          embeds: [],
          components: [],
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_REOPEN) {
      await interaction.deferReply().catch(() => {});
      await reopenTicketAction({
        client: interaction.client,
        guild,
        ticket,
        actorId: userId,
        actorUsername: interaction.user.tag || interaction.user.username,
      });
      return interaction
        .editReply({
          content: `🔓 <@${userId}> reopened Ticket #${String(ticket.ticketNumber).padStart(4, '0')}.`,
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.TICKET_DELETE) {
      await interaction
        .reply({
          content: '🗑️ Transcript archived. Deleting this ticket channel in 3 seconds...',
        })
        .catch(() => {});
      await deleteTicketChannelAction({
        guild,
        ticket,
        actorId: userId,
        actorUsername: interaction.user.tag || interaction.user.username,
      });
      return;
    }
  }

  // 3. String Select Menus
  if (interaction.isStringSelectMenu()) {
    const guildId = interaction.guildId;
    const guild = interaction.guild;
    const userId = interaction.user.id;
    if (!guildId || !guild) return;

    const cid = interaction.customId;
    const member = interaction.member as GuildMember | null;

    if (
      cid === COMPONENT_IDS.TICKET_CATEGORY_SELECT ||
      cid === COMPONENT_IDS.PANEL_CATEGORY_SELECT ||
      cid.startsWith(`${COMPONENT_IDS.TICKET_CATEGORY_SELECT}:`) ||
      cid.startsWith(`${COMPONENT_IDS.PANEL_CATEGORY_SELECT}:`)
    ) {
      const bl = isUserBlacklistedFromTickets(userId, member);
      if (bl.blacklisted) {
        return interaction
          .reply({ content: `⛔ ${bl.reason}`, ephemeral: true })
          .catch(() => {});
      }
      const panelId = cid.includes(':') ? cid.split(':')[1] : 'default';
      const category = (interaction.values[0] || 'GENERAL_QUESTION') as TicketCategory;
      const ticketCfg = getTicketSystemConfig();
      const catCfg = ticketCfg.categories.find((c) => c.id === category);

      if (ticketCfg.requireIntakeModal) {
        return interaction
          .showModal(
            createTicketCreationModal(category, catCfg?.label, catCfg?.formFields, panelId)
          )
          .catch(() => {});
      }

      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      const created = await createTicketForUser({
        client: interaction.client,
        guild,
        user: interaction.user,
        member,
        category,
        panelId,
        sourceChannel: interaction.channel as any,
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

    if (cid === COMPONENT_IDS.TICKET_PRIORITY_SELECT) {
      const guildConfig = localStore.getData().guildConfig;
      const isStaff = isTicketStaffMember(member, userId, guildConfig.staffRoleIds || []);
      if (!isStaff) {
        return interaction
          .reply({ content: '⛔ Only staff can change ticket priority.', ephemeral: true })
          .catch(() => {});
      }

      const ticket = await findTicketByChannelId(interaction.channelId);
      if (!ticket) {
        return interaction.reply({ content: 'Ticket not found.', ephemeral: true }).catch(() => {});
      }
      const claimCheck = canStaffModifyClaimedTicket(ticket, userId);
      if (!claimCheck.allowed) {
        return interaction
          .reply({
            content: `⛔ This ticket is claimed by <@${claimCheck.claimedById}>.`,
            ephemeral: true,
          })
          .catch(() => {});
      }

      const nextPriority = (interaction.values[0] || 'NORMAL') as
        | 'LOW'
        | 'NORMAL'
        | 'HIGH'
        | 'URGENT';
      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      await updateTicketPriorityAction({
        guild,
        ticket,
        priority: nextPriority,
        actorId: userId,
      });

      return interaction
        .editReply({ content: `✅ Priority updated to **${nextPriority}**.` })
        .catch(() => {});
    }
  }

  // 4. Modal Submissions
  if (interaction.isModalSubmit()) {
    const guildId = interaction.guildId;
    const guild = interaction.guild;
    const userId = interaction.user.id;
    if (!guildId || !guild) return;

    const customId = interaction.customId;
    const guildConfig = localStore.getData().guildConfig;
    const member = interaction.member as GuildMember | null;
    const isStaff = isTicketStaffMember(member, userId, guildConfig.staffRoleIds || []);

    if (customId.startsWith(`${COMPONENT_IDS.MODAL_TICKET_CREATE}:`)) {
      const rest = customId.slice(COMPONENT_IDS.MODAL_TICKET_CREATE.length + 1);
      const [category = 'GENERAL_QUESTION', panelId = 'default'] = rest.split(':');
      const ticketCfg = getTicketSystemConfig();
      const catCfg = ticketCfg.categories.find((c) => c.id === category);

      const customFields = catCfg?.formFields?.filter((f) => f.label?.trim()) || [];
      let subject: string | undefined;
      let description: string | undefined;
      const formAnswers: Array<{ label: string; value: string }> = [];

      if (customFields.length > 0) {
        for (let i = 0; i < Math.min(5, customFields.length); i++) {
          const f = customFields[i]!;
          const fid = (f.id || `field_${i}`).slice(0, 100);
          const val = interaction.fields.getTextInputValue(fid)?.trim() || '';
          if (val) {
            formAnswers.push({ label: f.label, value: val });
          }
        }
        subject = formAnswers[0]?.value?.slice(0, 100);
        description = formAnswers.map((a) => `**${a.label}:** ${a.value}`).join('\n');
      } else {
        subject = interaction.fields.getTextInputValue('subject')?.trim();
        description = interaction.fields.getTextInputValue('description')?.trim();
      }

      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      const created = await createTicketForUser({
        client: interaction.client,
        guild,
        user: interaction.user,
        member,
        category: category as TicketCategory,
        panelId,
        sourceChannel: interaction.channel as any,
        subject,
        description,
        formAnswers,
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

    const ticket = await findTicketByChannelId(interaction.channelId || '');
    if (!ticket) {
      return interaction.reply({ content: 'Ticket not found.', ephemeral: true }).catch(() => {});
    }

    if (customId === COMPONENT_IDS.MODAL_TICKET_CLOSE_REASON) {
      if (ticket.ownerId !== userId && !isStaff) {
        return interaction
          .reply({ content: 'You cannot close this ticket.', ephemeral: true })
          .catch(() => {});
      }
      const reason = interaction.fields.getTextInputValue('reason')?.trim();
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
          content: `🔒 Ticket #${String(ticket.ticketNumber).padStart(4, '0')} closed (${closed.messageCount} messages archived).`,
        })
        .catch(() => {});
    }

    if (!isStaff) {
      return interaction
        .reply({ content: '⛔ Only authorized staff can perform that action.', ephemeral: true })
        .catch(() => {});
    }

    if (
      customId === COMPONENT_IDS.MODAL_TICKET_ADD_USER ||
      customId === COMPONENT_IDS.MODAL_TICKET_REMOVE_USER
    ) {
      const rawUser = interaction.fields.getTextInputValue('targetUser');
      const mode = customId === COMPONENT_IDS.MODAL_TICKET_ADD_USER ? 'add' : 'remove';
      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      const res = await updateTicketMemberAccessAction({
        guild,
        ticket,
        rawUserInput: rawUser,
        mode,
        actorId: userId,
      });
      if (!res.ok) {
        return interaction.editReply({ content: `❌ ${res.error}` }).catch(() => {});
      }
      if (interaction.channel && 'send' in interaction.channel) {
        await (interaction.channel as any)
          .send({
            content:
              mode === 'add'
                ? `➕ <@${res.targetUserId}> was added to this ticket by <@${userId}>.`
                : `➖ <@${res.targetUserId}> was removed from this ticket by <@${userId}>.`,
            allowedMentions: { parse: [] },
          })
          .catch(() => {});
      }
      return interaction
        .editReply({
          content: `✅ ${mode === 'add' ? 'Added' : 'Removed'} <@${res.targetUserId}>.`,
        })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.MODAL_TICKET_RENAME) {
      const nextName = interaction.fields.getTextInputValue('channelName');
      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      const res = await renameTicketChannelAction({
        guild,
        ticket,
        newName: nextName,
        actorId: userId,
      });
      if (!res.ok) {
        return interaction.editReply({ content: `❌ ${res.error}` }).catch(() => {});
      }
      return interaction
        .editReply({ content: `✅ Ticket channel renamed to **#${res.channelName}**.` })
        .catch(() => {});
    }

    if (customId === COMPONENT_IDS.MODAL_STAFF_NOTE) {
      const content = interaction.fields.getTextInputValue('content');
      addStaffNoteAction({
        ticket,
        authorId: userId,
        authorName: interaction.user.tag || interaction.user.username,
        content,
      });
      return interaction
        .reply({
          content: '📝 Internal staff note saved (visible only in the Dashboard).',
          ephemeral: true,
        })
        .catch(() => {});
    }
  }
}
