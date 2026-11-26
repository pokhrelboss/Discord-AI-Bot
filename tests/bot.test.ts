import { describe, it, expect } from 'vitest';
import {
  createAiResponseEmbed,
  createSupportPanelEmbed,
  createTicketWelcomeEmbed,
  createModActionEmbed,
  createSupportPanelButtons,
  createTicketControlButtons,
  createCategorySelectMenu,
  COMPONENT_IDS,
  COLORS,
  FOOTER_TEXT,
} from '@discord-ai/discord';

import * as askCmd from '../apps/bot/src/commands/ask.js';
import * as helpCmd from '../apps/bot/src/commands/help.js';
import * as supportCmd from '../apps/bot/src/commands/support.js';
import * as productsCmd from '../apps/bot/src/commands/products.js';
import * as privacyCmd from '../apps/bot/src/commands/privacy.js';
import * as ticketCmd from '../apps/bot/src/commands/ticket.js';
import * as configCmd from '../apps/bot/src/commands/config.js';
import * as modCmd from '../apps/bot/src/commands/mod.js';

describe('Discord Bot Components, Embeds & Commands Tests', () => {
  describe('Embed Builders & Visual Compliance', () => {
    it('creates AI response embed with transparent AI notice in footer', () => {
      const embed = createAiResponseEmbed(
        'What is Discord AI Bot?',
        'Discord AI Bot is an operations and software platform.',
        ['FAQ Docs', 'Getting Started'],
        'gpt-4o-mini'
      );

      const json = embed.toJSON();
      expect(json.title).toBe('Discord AI Bot Assistant');
      expect(json.description).toContain('Discord AI Bot is an operations');
      expect(json.footer?.text).toContain('AI-generated assistance');
      expect(json.footer?.text).toContain('gpt-4o-mini');
      expect(json.fields).toHaveLength(1);
      expect(json.fields?.[0]?.name).toBe('Sources & Approved Documentation');
      expect(json.fields?.[0]?.value).toContain('FAQ Docs');
    });

    it('creates Support Panel embed with transparent AI disclaimer', () => {
      const embed = createSupportPanelEmbed('Discord AI Bot Community');
      const json = embed.toJSON();

      expect(json.title).toBe('Welcome to Discord AI Bot Community Support');
      expect(json.description).toContain('example.com');
      expect(json.description).toContain('automated AI assistant');
      expect(json.footer?.text).toBe(FOOTER_TEXT);
    });

    it('creates Ticket Welcome embed with category, priority, and owner info', () => {
      const embed = createTicketWelcomeEmbed(42, 'TECHNICAL_SUPPORT', '900000000000000005');

      const json = embed.toJSON();
      expect(json.title).toContain('Ticket #42');
      expect(json.fields).toBeDefined();
      expect(
        json.fields?.some((f) => f.name === 'Category' && f.value === 'TECHNICAL_SUPPORT')
      ).toBe(true);
      expect(json.fields?.some((f) => f.name === 'Status' && f.value.includes('AI Active'))).toBe(
        true
      );
    });

    it('creates Moderation Alert embed with reason and severity', () => {
      const embed = createModActionEmbed(
        'TIMEOUT',
        'bad_actor',
        '900000000000000005',
        'StaffMod',
        'Spamming invites',
        '1h'
      );

      const json = embed.toJSON();
      expect(json.title).toContain('Moderation Action: TIMEOUT');
      expect(json.fields?.some((f) => f.name === 'Reason' && f.value === 'Spamming invites')).toBe(
        true
      );
    });
  });

  describe('Interactive Discord Components & CustomIds', () => {
    it('creates Support Panel buttons with open ticket and external example.com link', () => {
      const row = createSupportPanelButtons();
      const json = row.toJSON();

      expect(json.components).toHaveLength(2);
      // Button 1: Open Ticket
      expect((json.components[0] as any).custom_id).toBe(COMPONENT_IDS.PANEL_OPEN_TICKET);
      // Button 2: Link to example.com
      expect((json.components[1] as any).url).toBe('https://example.com');
    });

    it('creates active ticket controls with Request Human and Close buttons', () => {
      const row = createTicketControlButtons('AI_ACTIVE');
      const json = row.toJSON();

      expect(json.components.length).toBeGreaterThanOrEqual(2);
      const customIds = json.components.map((c: any) => c.custom_id);
      expect(customIds).toContain(COMPONENT_IDS.TICKET_REQUEST_HUMAN);
      expect(customIds).toContain(COMPONENT_IDS.TICKET_CLOSE);
    });

    it('creates ticket category select dropdown with PRD categories', () => {
      const select = createCategorySelectMenu();
      const json = select.toJSON();

      expect(json.components).toHaveLength(1);
      const menu: any = json.components[0];
      expect(menu.custom_id).toBe(COMPONENT_IDS.TICKET_CATEGORY_SELECT);
      expect(menu.options.length).toBeGreaterThanOrEqual(5);
      const values = menu.options.map((o: any) => o.value);
      expect(values).toContain('TECHNICAL_SUPPORT');
      expect(values).toContain('SALES_INQUIRY');
      expect(values).toContain('ORDERS_BILLING');
    });
  });

  describe('Slash Command Definitions & Schemas', () => {
    const commands = [
      { name: 'ask', cmd: askCmd },
      { name: 'help', cmd: helpCmd },
      { name: 'support', cmd: supportCmd },
      { name: 'products', cmd: productsCmd },
      { name: 'privacy', cmd: privacyCmd },
      { name: 'ticket', cmd: ticketCmd },
      { name: 'config', cmd: configCmd },
      { name: 'mod', cmd: modCmd },
    ];

    it('defines all 8 PRD slash commands with valid data schemas', () => {
      expect(commands).toHaveLength(8);

      for (const { name, cmd } of commands) {
        expect(cmd.data).toBeDefined();
        const json = cmd.data.toJSON();
        expect(json.name).toBe(name);
        expect(json.description).toBeTruthy();
        expect(typeof cmd.execute).toBe('function');
      }
    });

    it('/ask requires question string option', () => {
      const json = askCmd.data.toJSON();
      expect(json.options).toBeDefined();
      const questionOpt = json.options?.find((o: any) => o.name === 'question');
      expect(questionOpt).toBeDefined();
      expect((questionOpt as any).required).toBe(true);
    });

    it('/ticket contains open, close, human, claim subcommands', () => {
      const json = ticketCmd.data.toJSON();
      const subcommands = json.options?.map((o: any) => o.name);
      expect(subcommands).toContain('open');
      expect(subcommands).toContain('close');
      expect(subcommands).toContain('claim');
      expect(subcommands).toContain('human');
    });

    it('/privacy contains status, opt-out, delete-data subcommands for explicit consent', () => {
      const json = privacyCmd.data.toJSON();
      const subcommands = json.options?.map((o: any) => o.name);
      expect(subcommands).toContain('status');
      expect(subcommands).toContain('opt-out');
      expect(subcommands).toContain('delete-data');
    });

    it('/config contains status and publish-panel subcommands', () => {
      const json = configCmd.data.toJSON();
      const subcommands = json.options?.map((o: any) => o.name);
      expect(subcommands).toContain('status');
      expect(subcommands).toContain('publish-panel');
    });

    it('/mod contains warn, timeout, and history subcommands', () => {
      const json = modCmd.data.toJSON();
      const subcommands = json.options?.map((o: any) => o.name);
      expect(subcommands).toContain('warn');
      expect(subcommands).toContain('timeout');
      expect(subcommands).toContain('history');
    });
  });
});
