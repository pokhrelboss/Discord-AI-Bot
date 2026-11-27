import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { localStore } from '@discord-ai/db';
import { createSupportPanelEmbed, createSupportPanelComponents } from '@discord-ai/discord';
import { getPanelCategories, getPanelConfig, getTicketSystemConfig } from '../services/ticketService.js';

export const data = new SlashCommandBuilder()
  .setName('support')
  .setDescription('Display the support panel and open a ticket');

export async function execute(interaction: ChatInputCommandInteraction) {
  const ticketCfg = getTicketSystemConfig();
  const panel = getPanelConfig();
  const integrationUrl = localStore.getData().integrationConfig?.websiteBaseUrl || null;
  const websiteUrl = panel.websiteUrl ?? ticketCfg.websiteUrl ?? integrationUrl ?? null;
  const categories = getPanelCategories(panel);

  const embed = createSupportPanelEmbed(interaction.guild?.name, {
    title: panel.title || ticketCfg.panelTitle,
    description: panel.description || ticketCfg.panelDescription,
    color: panel.color || ticketCfg.panelColor,
    websiteUrl,
    categories,
  });
  const components = createSupportPanelComponents({
    panelId: panel.id,
    buttonLabel: panel.buttonLabel,
    buttonEmoji: panel.buttonEmoji,
    displayStyle: panel.displayStyle,
    websiteUrl,
    websiteButtonLabel: panel.websiteButtonLabel || ticketCfg.websiteButtonLabel,
    categories,
  });

  return interaction
    .reply({
      embeds: [embed],
      components,
      ephemeral: true,
    })
    .catch(() => {});
}
