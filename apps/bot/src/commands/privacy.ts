import { SlashCommandBuilder, ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { prisma, localStore, withDbFallback, ConsentState } from '@discord-ai/db';
import { conversationMemory, buildScopeKey, memoryService } from '@discord-ai/ai';
import { COLORS, FOOTER_TEXT } from '@discord-ai/discord';

export const data = new SlashCommandBuilder()
  .setName('privacy')
  .setDescription('Manage your privacy preferences and data retention with Discord AI Bot')
  .addSubcommand((sub) =>
    sub.setName('status').setDescription('View your current privacy and consent status')
  )
  .addSubcommand((sub) =>
    sub
      .setName('opt-in')
      .setDescription('Re-enable AI responses and voice participation if previously opted out')
  )
  .addSubcommand((sub) =>
    sub
      .setName('opt-out')
      .setDescription('Opt out of automated AI replies, DMs, and voice listening')
  )
  .addSubcommand((sub) =>
    sub
      .setName('memory-opt-in')
      .setDescription('Allow Discord AI Bot to remember your preferences and context')
  )
  .addSubcommand((sub) =>
    sub
      .setName('memory-opt-out')
      .setDescription('Stop Discord AI Bot from saving or recalling personal memory for you')
  )
  .addSubcommand((sub) =>
    sub
      .setName('delete-data')
      .setDescription('Request deletion of your conversation history and context')
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  const guildId = interaction.guildId;
  if (!guildId) {
    return interaction
      .reply({ content: 'This command can only be used in a server.', ephemeral: true })
      .catch(() => {});
  }

  const subcommand = interaction.options.getSubcommand();
  const userId = interaction.user.id;

  if (subcommand === 'status') {
    const consent = await withDbFallback<any>(
      () => prisma.userConsent.findUnique({ where: { guildId_userId: { guildId, userId } } }),
      () =>
        (localStore.getData().userConsents || []).find(
          (c) => c.guildId === guildId && c.userId === userId
        ) || null
    );

    const embed = new EmbedBuilder()
      .setColor(COLORS.PRIMARY)
      .setTitle('Your Privacy & Data Status')
      .setDescription(
        `**Discord AI Bot Data Protection:**\n` +
          `• Public chat context is short-lived and partitioned by channel/ticket.\n` +
          `• Raw voice audio is never recorded or saved to disk by default.\n` +
          `• You can opt out or clear stored context anytime.\n\n` +
          `**Current Preferences:**\n` +
          `• Chat Consent: **${consent?.consentState || 'DEFAULT'}**\n` +
          `• AI Memory Opt-In: **${consent?.memoryOptIn === false ? 'Disabled' : 'Enabled'}**\n` +
          `• Voice Opt-In: **${consent?.voiceOptIn ? 'Enabled' : 'Disabled'}**\n` +
          `• DM Assistance: **${consent?.dmOptIn ? 'Enabled' : 'Disabled'}**\n` +
          `• Deletion Requested: **${consent?.deletionRequested ? 'Yes' : 'No'}**`
      )
      .setFooter({ text: FOOTER_TEXT });

    return interaction.reply({ embeds: [embed], ephemeral: true }).catch(() => {});
  }

  if (subcommand === 'opt-in') {
    localStore.updateData((d) => {
      if (!d.userConsents) d.userConsents = [];
      const rec = d.userConsents.find((u) => u.guildId === guildId && u.userId === userId);
      if (rec) {
        rec.consentState = 'OPTED_IN';
        rec.chatStoppedUntil = null;
        rec.updatedAt = new Date().toISOString();
      } else {
        d.userConsents.push({
          guildId,
          userId,
          consentState: 'OPTED_IN',
          dmOptIn: false,
          salesOptIn: false,
          voiceOptIn: false,
          chatStoppedUntil: null,
          updatedAt: new Date().toISOString(),
        });
      }
    });

    void withDbFallback(
      () =>
        prisma.userConsent.upsert({
          where: { guildId_userId: { guildId, userId } },
          update: { consentState: ConsentState.OPTED_IN, chatStoppedUntil: null },
          create: { guildId, userId, consentState: ConsentState.OPTED_IN },
        }),
      () => undefined
    );

    return interaction
      .reply({
        content:
          '✅ Opted back in for Discord AI Bot chat assistance (use `/voice opt-in` separately if you want VC speech interaction).',
        ephemeral: true,
      })
      .catch(() => {});
  }

  if (subcommand === 'opt-out') {
    localStore.updateData((d) => {
      if (!d.userConsents) d.userConsents = [];
      const rec = d.userConsents.find((u) => u.guildId === guildId && u.userId === userId);
      if (rec) {
        rec.consentState = 'OPTED_OUT';
        rec.dmOptIn = false;
        rec.salesOptIn = false;
        rec.voiceOptIn = false;
        rec.updatedAt = new Date().toISOString();
      } else {
        d.userConsents.push({
          guildId,
          userId,
          consentState: 'OPTED_OUT',
          dmOptIn: false,
          salesOptIn: false,
          voiceOptIn: false,
          updatedAt: new Date().toISOString(),
        });
      }
    });

    void withDbFallback(
      () =>
        prisma.userConsent.upsert({
          where: { guildId_userId: { guildId, userId } },
          update: {
            consentState: ConsentState.OPTED_OUT,
            dmOptIn: false,
            salesOptIn: false,
            voiceOptIn: false,
            optOutAt: new Date(),
          },
          create: {
            guildId,
            userId,
            consentState: ConsentState.OPTED_OUT,
            dmOptIn: false,
            salesOptIn: false,
            voiceOptIn: false,
            optOutAt: new Date(),
          },
        }),
      () => undefined
    );

    return interaction
      .reply({
        content: '✅ You have opted out of automated AI replies, DMs, and voice listening.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  if (subcommand === 'memory-opt-in') {
    await memoryService.setUserMemoryOptIn(guildId, userId, true);
    return interaction
      .reply({
        content:
          '🧠 Persistent AI memory is now **enabled** for your account (preferences & helpful context).',
        ephemeral: true,
      })
      .catch(() => {});
  }

  if (subcommand === 'memory-opt-out') {
    await memoryService.setUserMemoryOptIn(guildId, userId, false);
    return interaction
      .reply({
        content:
          '🔕 Persistent AI memory is now **disabled** for your account. Discord AI Bot will not recall or store personal facts.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  if (subcommand === 'delete-data') {
    const purged = await memoryService.deleteUserMemoryData(guildId, userId);
    conversationMemory.clearScope(
      buildScopeKey({ guildId, channelId: interaction.channelId, userId, isDm: true })
    );
    localStore.updateData((d) => {
      if (!d.userConsents) d.userConsents = [];
      const rec = d.userConsents.find((u) => u.guildId === guildId && u.userId === userId);
      if (rec) {
        rec.deletionRequested = true;
        rec.updatedAt = new Date().toISOString();
      } else {
        d.userConsents.push({
          guildId,
          userId,
          consentState: 'OPTED_OUT',
          dmOptIn: false,
          salesOptIn: false,
          voiceOptIn: false,
          deletionRequested: true,
          updatedAt: new Date().toISOString(),
        });
      }
    });

    void withDbFallback(
      () =>
        prisma.userConsent.upsert({
          where: { guildId_userId: { guildId, userId } },
          update: { deletionRequested: true, deletionAt: new Date() },
          create: { guildId, userId, deletionRequested: true, deletionAt: new Date() },
        }),
      () => undefined
    );

    return interaction
      .reply({
        content: `🗑️ Cleared ${purged.deletedMemories} stored memory item(s) and ${purged.clearedSessions} conversation session(s). Memory is now opted out.`,
        ephemeral: true,
      })
      .catch(() => {});
  }
}
