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
  // Panel Buttons
  PANEL_OPEN_TICKET: 'bot_panel_open_ticket',
  PANEL_ASK_AI: 'bot_panel_ask_ai',
  PANEL_VISIT_WEBSITE: 'bot_panel_visit_website',

  // Ticket Interactive Buttons
  TICKET_REQUEST_HUMAN: 'bot_ticket_request_human',
  TICKET_CLOSE: 'bot_ticket_close',
  TICKET_CLAIM: 'bot_ticket_claim',
  TICKET_RESOLVE: 'bot_ticket_resolve',
  TICKET_REOPEN: 'bot_ticket_reopen',

  // Select Menus
  TICKET_CATEGORY_SELECT: 'bot_ticket_category_select',

  // Modals
  MODAL_TICKET_CREATE: 'bot_modal_ticket_create',
  MODAL_TICKET_REASON: 'bot_modal_ticket_reason',
  MODAL_STAFF_NOTE: 'bot_modal_staff_note',
} as const;

/**
 * Creates persistent buttons for the main support panel
 */
export function createSupportPanelButtons(): ActionRowBuilder<ButtonBuilder> {
  const openTicketBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.PANEL_OPEN_TICKET)
    .setLabel('Open Support Ticket')
    .setEmoji('🎫')
    .setStyle(ButtonStyle.Primary);

  const websiteBtn = new ButtonBuilder()
    .setLabel('Visit Website (example.com)')
    .setURL('https://example.com')
    .setStyle(ButtonStyle.Link);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(openTicketBtn, websiteBtn);
}

/**
 * Creates persistent buttons inside an active ticket channel
 */
export function createTicketControlButtons(status: string): ActionRowBuilder<ButtonBuilder> {
  const humanBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_REQUEST_HUMAN)
    .setLabel('Request Human')
    .setEmoji('🙋')
    .setStyle(ButtonStyle.Secondary);

  const claimBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_CLAIM)
    .setLabel('Staff Claim')
    .setEmoji('📌')
    .setStyle(ButtonStyle.Primary);

  const resolveBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_RESOLVE)
    .setLabel('Resolve')
    .setEmoji('✅')
    .setStyle(ButtonStyle.Success);

  const closeBtn = new ButtonBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_CLOSE)
    .setLabel('Close Ticket')
    .setEmoji('🔒')
    .setStyle(ButtonStyle.Danger);

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (status !== 'STAFF_CLAIMED') {
    row.addComponents(humanBtn);
  }
  row.addComponents(claimBtn, resolveBtn, closeBtn);
  return row;
}

/**
 * Ticket category selection menu
 */
export function createCategorySelectMenu(): ActionRowBuilder<StringSelectMenuBuilder> {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(COMPONENT_IDS.TICKET_CATEGORY_SELECT)
    .setPlaceholder('Select ticket category...')
    .addOptions(
      new StringSelectMenuOptionBuilder()
        .setLabel('Technical Support')
        .setDescription('Assistance with troubleshooting or errors')
        .setValue('TECHNICAL_SUPPORT')
        .setEmoji('🛠️'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Account & License')
        .setDescription('Key activations and account credentials')
        .setValue('ACCOUNT_LICENSE')
        .setEmoji('🔑'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Orders & Billing')
        .setDescription('Payment status and receipt inquiries')
        .setValue('ORDERS_BILLING')
        .setEmoji('💳'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Sales Inquiry')
        .setDescription('Product questions and catalog discovery')
        .setValue('SALES_INQUIRY')
        .setEmoji('🛍️'),
      new StringSelectMenuOptionBuilder()
        .setLabel('General Question')
        .setDescription('Community questions and general help')
        .setValue('GENERAL_QUESTION')
        .setEmoji('❓'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Report or Appeal')
        .setDescription('Report an issue or appeal a moderation action')
        .setValue('REPORT_APPEAL')
        .setEmoji('⚖️')
    );

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

/**
 * Modal for creating a ticket with subject/details
 */
export function createTicketCreationModal(category: string): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`${COMPONENT_IDS.MODAL_TICKET_CREATE}:${category}`)
    .setTitle(`New Ticket: ${category}`);

  const subjectInput = new TextInputBuilder()
    .setCustomId('subject')
    .setLabel('Brief Subject')
    .setPlaceholder('e.g., Cannot connect to portal or issue with order')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(100)
    .setRequired(true);

  const descriptionInput = new TextInputBuilder()
    .setCustomId('description')
    .setLabel('Detailed Description')
    .setPlaceholder('Provide any relevant details, error messages, or order numbers...')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(1000)
    .setRequired(true);

  const row1 = new ActionRowBuilder<TextInputBuilder>().addComponents(subjectInput);
  const row2 = new ActionRowBuilder<TextInputBuilder>().addComponents(descriptionInput);

  modal.addComponents(row1, row2);
  return modal;
}
