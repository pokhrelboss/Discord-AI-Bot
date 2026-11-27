import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

export const COMPONENT_IDS = {
  // Panel Buttons & Quick Select
  PANEL_OPEN_TICKET: 'bot_panel_open_ticket',
  PANEL_ASK_AI: 'bot_panel_ask_ai',
  PANEL_VISIT_WEBSITE: 'bot_panel_visit_website',
  PANEL_CATEGORY_SELECT: 'bot_panel_category_select',
  PANEL_QUICK_CAT_PREFIX: 'bot_panel_quick_cat',

  // Ticket Interactive Buttons
  TICKET_REQUEST_HUMAN: 'bot_ticket_request_human',
  TICKET_CLOSE: 'bot_ticket_close',
  TICKET_CLOSE_REQUEST: 'bot_ticket_close_request',
  TICKET_KEEP_OPEN: 'bot_ticket_keep_open',
  TICKET_CLOSE_WITH_REASON: 'bot_ticket_close_with_reason',
  TICKET_CONFIRM_CLOSE: 'bot_ticket_confirm_close',
  TICKET_CANCEL_CLOSE: 'bot_ticket_cancel_close',
  TICKET_CLAIM: 'bot_ticket_claim',
  TICKET_UNCLAIM: 'bot_ticket_unclaim',
  TICKET_RESOLVE: 'bot_ticket_resolve',
  TICKET_REOPEN: 'bot_ticket_reopen',
  TICKET_DELETE: 'bot_ticket_delete',
  TICKET_TRANSCRIPT: 'bot_ticket_transcript',
  TICKET_ADD_USER: 'bot_ticket_add_user',
  TICKET_REMOVE_USER: 'bot_ticket_remove_user',
  TICKET_RENAME: 'bot_ticket_rename',
  TICKET_STAFF_NOTE: 'bot_ticket_staff_note',
  TICKET_RATING_PREFIX: 'bot_ticket_rating',

  // Select Menus
  TICKET_CATEGORY_SELECT: 'bot_ticket_category_select',
  TICKET_PRIORITY_SELECT: 'bot_ticket_priority_select',

  // Modals
  MODAL_TICKET_CREATE: 'bot_modal_ticket_create',
  MODAL_TICKET_REASON: 'bot_modal_ticket_reason',
  MODAL_TICKET_CLOSE_REASON: 'bot_modal_ticket_close_reason',
  MODAL_TICKET_ADD_USER: 'bot_modal_ticket_add_user',
  MODAL_TICKET_REMOVE_USER: 'bot_modal_ticket_remove_user',
  MODAL_TICKET_RENAME: 'bot_modal_ticket_rename',
  MODAL_STAFF_NOTE: 'bot_modal_staff_note',
} as const;

export interface PanelFormFieldOption {
  id: string;
  label: string;
  placeholder?: string | undefined;
  style: 'short' | 'paragraph';
  required: boolean;
  maxLength?: number | undefined;
}

export interface PanelCategoryOption {
  id: string;
  label: string;
  description: string;
  emoji?: string;
  enabled?: boolean;
  formFields?: PanelFormFieldOption[];
}

const DEFAULT_PANEL_CATEGORIES: PanelCategoryOption[] = [
  {
    id: 'TECHNICAL_SUPPORT',
    label: 'Technical Support',
    description: 'Assistance with troubleshooting or errors',
    emoji: '🛠️',
    enabled: true,
  },
  {
    id: 'ACCOUNT_LICENSE',
    label: 'Account & License',
    description: 'Key activations and account credentials',
    emoji: '🔑',
    enabled: true,
  },
  {
    id: 'ORDERS_BILLING',
    label: 'Orders & Billing',
    description: 'Payment status and receipt inquiries',
    emoji: '💳',
    enabled: true,
  },
  {
    id: 'SALES_INQUIRY',
    label: 'Sales Inquiry',
    description: 'Product questions and catalog discovery',
    emoji: '🛍️',
    enabled: true,
  },
  {
    id: 'GENERAL_QUESTION',
    label: 'General Question',
    description: 'Community questions and general help',
    emoji: '❓',
    enabled: true,
  },
  {
    id: 'REPORT_APPEAL',
    label: 'Report or Appeal',
    description: 'Report an issue or appeal a moderation action',
    emoji: '⚖️',
    enabled: true,
  },
];

/**
 * Creates persistent buttons for the main support panel
 */
export function createSupportPanelButtons(options?: {
  panelId?: string | undefined;
  buttonLabel?: string | undefined;
  buttonEmoji?: string | undefined;
  websiteUrl?: string | null | undefined;
  websiteButtonLabel?: string | null | undefined;
}): ActionRowBuilder<ButtonBuilder> {
  const customId =
    options?.panelId && options.panelId !== 'default'
      ? `${COMPONENT_IDS.PANEL_OPEN_TICKET}:${options.panelId}`
      : COMPONENT_IDS.PANEL_OPEN_TICKET;

  const openTicketBtn = new ButtonBuilder()
    .setCustomId(customId)
    .setLabel((options?.buttonLabel || 'Open Support Ticket').slice(0, 80))
    .setEmoji(options?.buttonEmoji || '🎫')
    .setStyle(ButtonStyle.Primary);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(openTicketBtn);

  if (!options) {
    const websiteBtn = new ButtonBuilder()
      .setLabel('Visit Website (example.com)')
      .setURL('https://example.com')
      .setStyle(ButtonStyle.Link);
    row.addComponents(websiteBtn);
  } else if (options.websiteUrl && /^https?:\/\//i.test(options.websiteUrl)) {
    const websiteBtn = new ButtonBuilder()
      .setLabel((options.websiteButtonLabel || 'Visit Website').slice(0, 80))
      .setURL(options.websiteUrl)
      .setStyle(ButtonStyle.Link);
    row.addComponents(websiteBtn);
  }

  return row;
}

/**
 * Creates full persistent support panel action rows supporting Ticket Tool styles:
 * - dropdown_and_button (default): button row + category dropdown
 * - buttons_only: individual category buttons (up to 4 rows x 5 buttons)
 * - dropdown_only: category dropdown (+ optional link button)
 */
export function createSupportPanelComponents(options?: {
  panelId?: string | undefined;
  buttonLabel?: string | undefined;
  buttonEmoji?: string | undefined;
  displayStyle?: 'dropdown_and_button' | 'buttons_only' | 'dropdown_only' | undefined;
  websiteUrl?: string | null | undefined;
  websiteButtonLabel?: string | null | undefined;
  categories?: PanelCategoryOption[];
}): Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> {
  const style = options?.displayStyle || 'dropdown_and_button';
  const panelId = options?.panelId || 'default';
  const enabledCats = (
    options?.categories && options.categories.length > 0
      ? options.categories.filter((c) => c.enabled !== false)
      : DEFAULT_PANEL_CATEGORIES
  ).slice(0, 20);

  if (style === 'buttons_only' && enabledCats.length > 0) {
    const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];
    for (let i = 0; i < enabledCats.length; i += 5) {
      const slice = enabledCats.slice(i, i + 5);
      const row = new ActionRowBuilder<ButtonBuilder>();
      for (const cat of slice) {
        const btn = new ButtonBuilder()
          .setCustomId(`${COMPONENT_IDS.PANEL_QUICK_CAT_PREFIX}:${panelId}:${cat.id}`)
          .setLabel(cat.label.slice(0, 80))
          .setStyle(ButtonStyle.Primary);
        if (cat.emoji) btn.setEmoji(cat.emoji);
        row.addComponents(btn);
      }
      rows.push(row);
    }
    if (options?.websiteUrl && /^https?:\/\//i.test(options.websiteUrl) && rows.length < 5) {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setLabel((options.websiteButtonLabel || 'Visit Website').slice(0, 80))
            .setURL(options.websiteUrl)
            .setStyle(ButtonStyle.Link)
        )
      );
    }
    return rows;
  }

  const selectCustomId =
    panelId !== 'default'
      ? `${COMPONENT_IDS.PANEL_CATEGORY_SELECT}:${panelId}`
      : COMPONENT_IDS.PANEL_CATEGORY_SELECT;
  const selectRow = createCategorySelectMenu(enabledCats, selectCustomId);

  if (style === 'dropdown_only') {
    if (options?.websiteUrl && /^https?:\/\//i.test(options.websiteUrl)) {
      return [
        selectRow,
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setLabel((options.websiteButtonLabel || 'Visit Website').slice(0, 80))
            .setURL(options.websiteUrl)
            .setStyle(ButtonStyle.Link)
        ),
      ];
    }
    return [selectRow];
  }

  const buttonRow = createSupportPanelButtons({
    panelId,
    buttonLabel: options?.buttonLabel,
    buttonEmoji: options?.buttonEmoji,
    websiteUrl: options?.websiteUrl ?? null,
    websiteButtonLabel: options?.websiteButtonLabel ?? null,
  });
  return [buttonRow, selectRow];
}

/**
 * Creates primary buttons inside an active ticket channel
 */
export function createTicketControlButtons(status: string): ActionRowBuilder<ButtonBuilder> {
  if (status === 'CLOSED') {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(COMPONENT_IDS.TICKET_REOPEN)
        .setLabel('Reopen')
        .setEmoji('🔓')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(COMPONENT_IDS.TICKET_TRANSCRIPT)
        .setLabel('Save Transcript')
        .setEmoji('📄')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(COMPONENT_IDS.TICKET_DELETE)
        .setLabel('Delete Ticket')
        .setEmoji('🗑️')
        .setStyle(ButtonStyle.Danger)
    );
  }

  const humanBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_REQUEST_HUMAN)
    .setLabel('Request Human')
    .setEmoji('🙋')
    .setStyle(ButtonStyle.Secondary);

  const claimBtn =
    status === 'STAFF_CLAIMED'
      ? new ButtonBuilder()
          .setCustomId(COMPONENT_IDS.TICKET_UNCLAIM)
          .setLabel('Unclaim')
          .setEmoji('↩️')
          .setStyle(ButtonStyle.Secondary)
      : new ButtonBuilder()
          .setCustomId(COMPONENT_IDS.TICKET_CLAIM)
          .setLabel('Claim')
          .setEmoji('📌')
          .setStyle(ButtonStyle.Primary);

  const closeRequestBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_CLOSE_REQUEST)
    .setLabel('Request Close')
    .setEmoji('📩')
    .setStyle(ButtonStyle.Secondary);

  const resolveBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_RESOLVE)
    .setLabel('Resolve')
    .setEmoji('✅')
    .setStyle(ButtonStyle.Success);

  const closeBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_CLOSE)
    .setLabel('Close')
    .setEmoji('🔒')
    .setStyle(ButtonStyle.Danger);

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (status !== 'STAFF_CLAIMED' && status !== 'ESCALATION_REQUESTED') {
    row.addComponents(humanBtn);
  }
  row.addComponents(claimBtn, closeRequestBtn, resolveBtn, closeBtn);
  return row;
}

/**
 * Creates the full multi-row Discord ticket control panel (Primary actions, Staff tools, Priority selector).
 */
export function createTicketControlRows(
  status: string,
  priority = 'NORMAL'
): Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> {
  const primaryRow = createTicketControlButtons(status);
  if (status === 'CLOSED') {
    return [primaryRow];
  }

  const toolsRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_ADD_USER)
      .setLabel('Add Member')
      .setEmoji('➕')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_REMOVE_USER)
      .setLabel('Remove Member')
      .setEmoji('➖')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_RENAME)
      .setLabel('Rename')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_STAFF_NOTE)
      .setLabel('Staff Note')
      .setEmoji('📝')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_TRANSCRIPT)
      .setLabel('Transcript')
      .setEmoji('📄')
      .setStyle(ButtonStyle.Secondary)
  );

  const prioritySelect = new StringSelectMenuBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_PRIORITY_SELECT)
    .setPlaceholder('Set Ticket Priority...')
    .addOptions(
      new StringSelectMenuOptionBuilder()
        .setLabel('Priority: Low')
        .setValue('LOW')
        .setEmoji('🟢')
        .setDefault(priority === 'LOW'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Priority: Normal')
        .setValue('NORMAL')
        .setEmoji('🟡')
        .setDefault(priority === 'NORMAL'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Priority: High')
        .setValue('HIGH')
        .setEmoji('🟠')
        .setDefault(priority === 'HIGH'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Priority: Urgent')
        .setValue('URGENT')
        .setEmoji('🔴')
        .setDefault(priority === 'URGENT')
    );

  const priorityRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(prioritySelect);
  return [primaryRow, toolsRow, priorityRow];
}

export function createCloseConfirmButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_CONFIRM_CLOSE)
      .setLabel('Confirm Close')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_CLOSE_WITH_REASON)
      .setLabel('Close with Reason')
      .setEmoji('📝')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_CANCEL_CLOSE)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary)
  );
}

export function createCloseRequestButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_CONFIRM_CLOSE)
      .setLabel('Confirm & Close')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(COMPONENT_IDS.TICKET_KEEP_OPEN)
      .setLabel('Keep Ticket Open')
      .setEmoji('💬')
      .setStyle(ButtonStyle.Secondary)
  );
}

export function createRatingButtons(ticketId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...[1, 2, 3, 4, 5].map((stars) =>
      new ButtonBuilder()
        .setCustomId(`${COMPONENT_IDS.TICKET_RATING_PREFIX}:${ticketId}:${stars}`)
        .setLabel(`${stars} ⭐`)
        .setStyle(
          stars >= 4 ? ButtonStyle.Success : stars === 3 ? ButtonStyle.Primary : ButtonStyle.Secondary
        )
    )
  );
}

/**
 * Ticket category selection menu
 */
export function createCategorySelectMenu(
  categories?: PanelCategoryOption[],
  customId: string = COMPONENT_IDS.TICKET_CATEGORY_SELECT
): ActionRowBuilder<StringSelectMenuBuilder> {
  const source =
    categories && categories.length > 0
      ? categories.filter((c) => c.enabled !== false)
      : DEFAULT_PANEL_CATEGORIES;
  const active = source.length > 0 ? source : DEFAULT_PANEL_CATEGORIES;

  const menu = new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder('Select a support category to open a ticket...')
    .addOptions(
      active.slice(0, 25).map((cat) => {
        const opt = new StringSelectMenuOptionBuilder()
          .setLabel(cat.label.slice(0, 100))
          .setDescription((cat.description || 'Support ticket').slice(0, 100))
          .setValue(cat.id.slice(0, 100));
        if (cat.emoji) opt.setEmoji(cat.emoji);
        return opt;
      })
    );

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

/**
 * Dynamic modal for creating a ticket (supports up to 5 custom form fields per category)
 */
export function createTicketCreationModal(
  category: string,
  categoryLabel?: string,
  formFields?: PanelFormFieldOption[],
  panelId?: string
): ModalBuilder {
  const modalCustomId = panelId
    ? `${COMPONENT_IDS.MODAL_TICKET_CREATE}:${category}:${panelId}`
    : `${COMPONENT_IDS.MODAL_TICKET_CREATE}:${category}`;

  const modal = new ModalBuilder()
    .setCustomId(modalCustomId)
    .setTitle(`Open Ticket: ${(categoryLabel || category).slice(0, 32)}`);

  const customFields = Array.isArray(formFields) ? formFields.filter((f) => f.label?.trim()) : [];
  if (customFields.length > 0) {
    const rows = customFields.slice(0, 5).map((field, idx) => {
      const input = new TextInputBuilder()
        .setCustomId((field.id || `field_${idx}`).slice(0, 100))
        .setLabel(field.label.trim().slice(0, 45))
        .setStyle(field.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setMaxLength(Math.max(10, Math.min(1000, field.maxLength || (field.style === 'paragraph' ? 1000 : 200))))
        .setRequired(Boolean(field.required));
      if (field.placeholder?.trim()) {
        input.setPlaceholder(field.placeholder.trim().slice(0, 100));
      }
      return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
    });
    modal.addComponents(...rows);
    return modal;
  }

  const subjectInput = new TextInputBuilder()
    .setCustomId('subject')
    .setLabel('Brief Subject')
    .setPlaceholder('e.g., Cannot access account or issue with order')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(100)
    .setRequired(true);

  const descriptionInput = new TextInputBuilder()
    .setCustomId('description')
    .setLabel('Detailed Description')
    .setPlaceholder('Describe the issue, any error messages, or relevant IDs...')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(1000)
    .setRequired(true);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(subjectInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(descriptionInput)
  );
  return modal;
}

export function createTicketCloseReasonModal(): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(COMPONENT_IDS.MODAL_TICKET_CLOSE_REASON)
    .setTitle('Close Ticket with Reason');

  const reasonInput = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel('Close Reason / Resolution Summary')
    .setPlaceholder('e.g., Resolved customer issue and provided updated steps.')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(500)
    .setRequired(false);

  modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput));
  return modal;
}

export function createTicketMemberModal(mode: 'add' | 'remove'): ModalBuilder {
  const isAdd = mode === 'add';
  const modal = new ModalBuilder()
    .setCustomId(isAdd ? COMPONENT_IDS.MODAL_TICKET_ADD_USER : COMPONENT_IDS.MODAL_TICKET_REMOVE_USER)
    .setTitle(isAdd ? 'Add Member to Ticket' : 'Remove Member from Ticket');

  const userInput = new TextInputBuilder()
    .setCustomId('targetUser')
    .setLabel('Discord User ID or @mention')
    .setPlaceholder('e.g., 123456789012345678 or <@123456789012345678>')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(64)
    .setRequired(true);

  modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(userInput));
  return modal;
}

export function createTicketRenameModal(currentName = ''): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(COMPONENT_IDS.MODAL_TICKET_RENAME)
    .setTitle('Rename Ticket Channel');

  const nameInput = new TextInputBuilder()
    .setCustomId('channelName')
    .setLabel('New Channel Name')
    .setPlaceholder('e.g., billing-0012 or urgent-user')
    .setValue(currentName.slice(0, 90))
    .setStyle(TextInputStyle.Short)
    .setMaxLength(90)
    .setRequired(true);

  modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
  return modal;
}

export function createStaffNoteModal(): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(COMPONENT_IDS.MODAL_STAFF_NOTE)
    .setTitle('Add Internal Staff Note');

  const noteInput = new TextInputBuilder()
    .setCustomId('content')
    .setLabel('Private Staff Note (Hidden from Member)')
    .setPlaceholder('Notes visible only to staff in the Dashboard...')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(1000)
    .setRequired(true);

  modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(noteInput));
  return modal;
}
