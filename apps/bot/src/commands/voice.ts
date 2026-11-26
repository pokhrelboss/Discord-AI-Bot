import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
  ChannelType,
  GuildMember,
  PermissionsBitField,
} from 'discord.js';
import { localStore, prisma, withDbFallback } from '@discord-ai/db';
import { COLORS, FOOTER_TEXT } from '@discord-ai/discord';
import { voiceSessionManager } from '../voice/voiceSessionManager.js';
import { isBotOwner } from '@discord-ai/shared';
import { isPublicSlashCommand, PRIVATE_BOT_INFORMATION_REPLY } from './commandAccess.js';

export const data = new SlashCommandBuilder()
  .setName('voice')
  .setDescription('Voice channel presence, opt-in consent, and controls')
  .addSubcommand((sub) =>
    sub.setName('status').setDescription('Show current voice status and live session details')
  )
  .addSubcommand((sub) =>
    sub
      .setName('privacy')
      .setDescription('View AI voice listening disclosure and audio privacy policy')
  )
  .addSubcommand((sub) =>
    sub
      .setName('opt-in')
      .setDescription('Opt in to voice conversation with Discord AI Bot in General VC')
  )
  .addSubcommand((sub) =>
    sub
      .setName('opt-out')
      .setDescription('Opt out so Discord AI Bot ignores your microphone audio in voice')
  )
  .addSubcommand((sub) =>
    sub
      .setName('join')
      .setDescription('[Staff] Connect Discord AI Bot to a voice channel')
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Target voice channel (defaults to configured General VC)')
          .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
      )
  )
  .addSubcommand((sub) =>
    sub.setName('leave').setDescription('[Staff] Disconnect Discord AI Bot from voice')
  )
  .addSubcommand((sub) =>
    sub
      .setName('mute')
      .setDescription('[Staff] Toggle mute/unmute on Discord AI Bot voice audio')
      .addBooleanOption((opt) =>
        opt.setName('muted').setDescription('Mute AI voice').setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('deafen')
      .setDescription('[Staff] Toggle self-deafen on Discord AI Bot in voice channel')
      .addBooleanOption((opt) =>
        opt.setName('deafened').setDescription('Deafen bot in VC').setRequired(true)
      )
  );

function isAuthorizedStaff(member: GuildMember | null, staffRoleIds: string[] = []): boolean {
  if (!member) return false;
  if (
    member.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
    member.permissions.has(PermissionsBitField.Flags.MoveMembers)
  ) {
    return true;
  }
  return staffRoleIds.some((r) => member.roles.cache.has(r));
}

export async function execute(interaction: ChatInputCommandInteraction) {
  const guildId = interaction.guildId;
  if (!guildId) {
    return interaction
      .reply({ content: 'This command can only be used inside a server.', ephemeral: true })
      .catch(() => {});
  }

  const sub = interaction.options.getSubcommand();
  const userId = interaction.user.id;
  if (!isBotOwner(userId) && !isPublicSlashCommand('voice', sub)) {
    return interaction
      .reply({ content: PRIVATE_BOT_INFORMATION_REPLY, ephemeral: true })
      .catch(() => {});
  }
  const store = localStore.getData();

  if (sub === 'privacy') {
    const consent = (store.userConsents || []).find(
      (u) => u.guildId === guildId && u.userId === userId
    );
    const embed = new EmbedBuilder()
      .setColor(COLORS.INFO)
      .setTitle('Discord AI Bot — Voice Privacy & Listening Disclosure')
      .setDescription(
        `• **Live Audio Processing Only:** When enabled in an authorized voice channel, Discord AI Bot processes transient PCM audio only for real-time speech conversation.\n` +
          `• **No Audio Recording Storage:** Raw voice recordings are **never saved to disk or persisted** by default.\n` +
          `• **Consent Required:** Members must opt in via \`/voice opt-in\` before Discord AI Bot listens to or responds to their audio.\n` +
          `• **Isolation:** Private ticket notes and staff-only documentation are strictly excluded from voice sessions.\n\n` +
          `**Your Current Voice Consent:** ${consent?.voiceOptIn ? '🟢 Opted In' : '⚪ Not Opted In (Ignored in VC)'}`
      )
      .setFooter({ text: FOOTER_TEXT });
    return interaction.reply({ embeds: [embed], ephemeral: true }).catch(() => {});
  }

  if (sub === 'opt-in' || sub === 'opt-out') {
    const voiceOptIn = sub === 'opt-in';
    localStore.updateData((d) => {
      if (!d.userConsents) d.userConsents = [];
      const existing = d.userConsents.find((u) => u.guildId === guildId && u.userId === userId);
      if (existing) {
        existing.voiceOptIn = voiceOptIn;
        if (voiceOptIn && existing.consentState === 'OPTED_OUT') {
          existing.consentState = 'OPTED_IN';
        }
        existing.updatedAt = new Date().toISOString();
      } else {
        d.userConsents.push({
          guildId,
          userId,
          consentState: voiceOptIn ? 'OPTED_IN' : 'UNKNOWN',
          dmOptIn: false,
          salesOptIn: false,
          voiceOptIn,
          updatedAt: new Date().toISOString(),
        });
      }
    });

    void withDbFallback(
      () =>
        prisma.userConsent.upsert({
          where: { guildId_userId: { guildId, userId } },
          update: { voiceOptIn },
          create: {
            guildId,
            userId,
            voiceOptIn,
            consentState: voiceOptIn ? 'OPTED_IN' : 'UNKNOWN',
          },
        }),
      () => undefined
    );

    return interaction
      .reply({
        content: voiceOptIn
          ? '🎙️ You are now **opted in** for voice conversations with Discord AI Bot. Say "hey Bot" or chat naturally when Discord AI Bot is connected (no raw audio is stored).'
          : '🔇 You are **opted out** of voice conversations. Discord AI Bot will ignore your microphone audio.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  if (sub === 'status') {
    const rt = voiceSessionManager.getStatus();
    const cfg = store.guildConfig;
    const embed = new EmbedBuilder()
      .setColor(
        rt.status === 'error'
          ? COLORS.DANGER
          : rt.status === 'disconnected'
            ? COLORS.WARNING
            : COLORS.SUCCESS
      )
      .setTitle('Discord AI Bot — Voice Presence Status')
      .addFields(
        { name: 'Connection State', value: `\`${rt.status.toUpperCase()}\``, inline: true },
        { name: 'Mode', value: `\`${cfg.voiceMode}\``, inline: true },
        {
          name: 'Wake Trigger',
          value:
            cfg.voiceWakeWordEnabled !== false
              ? `\`${cfg.voiceWakeWord || 'Hey Bot'}\` (${rt.wakeWordActive ? '🟢 Active' : '💤 Standby'})`
              : '`Always Listening`',
          inline: true,
        },
        {
          name: 'Target Channel',
          value: rt.channelId
            ? `<#${rt.channelId}>`
            : cfg.voiceChannelId
              ? `<#${cfg.voiceChannelId}>`
              : 'Not configured',
          inline: true,
        },
        { name: 'Live Model', value: `\`${cfg.voiceModel}\``, inline: true },
        { name: 'Turns Handled', value: `${rt.turnsProcessed}`, inline: true }
      )
      .setFooter({ text: FOOTER_TEXT });

    if (rt.lastError) {
      embed.addFields({ name: 'Last Status Notice', value: rt.lastError.slice(0, 500) });
    }
    return interaction.reply({ embeds: [embed], ephemeral: true }).catch(() => {});
  }

  // Staff-only controls: join, leave, mute
  const member = interaction.member as GuildMember | null;
  if (!isBotOwner(userId)) {
    return interaction
      .reply({ content: 'Only Owner can control bot voice connections.', ephemeral: true })
      .catch(() => {});
  }

  if (sub === 'leave') {
    voiceSessionManager.leaveChannel('manual');
    return interaction
      .reply({ content: '👋 Left the voice channel.', ephemeral: true })
      .catch(() => {});
  }

  if (sub === 'mute') {
    const mute = interaction.options.getBoolean('muted', true);
    voiceSessionManager.setMuted(mute);
    return interaction
      .reply({
        content: mute ? '🔇 Discord AI Bot voice muted.' : '🔊 Discord AI Bot voice unmuted.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  if (sub === 'deafen') {
    const deaf = interaction.options.getBoolean('deafened', true);
    voiceSessionManager.setDeafened(deaf);
    return interaction
      .reply({
        content: deaf
          ? '🔕 Discord AI Bot is now deafened in voice.'
          : '👂 Discord AI Bot is now listening again.',
        ephemeral: true,
      })
      .catch(() => {});
  }

  if (sub === 'join') {
    await interaction.deferReply({ ephemeral: true }).catch(() => {});
    const chosen = interaction.options.getChannel('channel');
    const targetChannelId = chosen?.id || store.guildConfig.voiceChannelId;
    if (!targetChannelId) {
      return interaction
        .editReply({
          content: '⚠️ No voice channel specified and none configured in Dashboard Voice settings.',
        })
        .catch(() => {});
    }

    localStore.updateData((d) => {
      d.guildConfig.voiceEnabled = true;
      d.guildConfig.voiceGuildId = guildId;
      d.guildConfig.voiceChannelId = targetChannelId;
    });

    const res = await voiceSessionManager.joinChannel(guildId, targetChannelId);
    return interaction
      .editReply({
        content: res.ok
          ? `🎙️ Connected to <#${targetChannelId}> (members can use \`/voice opt-in\` to chat!).`
          : `❌ Could not join voice channel: ${res.error}`,
      })
      .catch(() => {});
  }
}
