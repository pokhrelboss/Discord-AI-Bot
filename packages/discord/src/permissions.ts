import { PermissionsBitField, GuildMember, Channel, GuildTextBasedChannel, Role } from 'discord.js';

export const BOT_REQUIRED_PERMISSIONS = [
  PermissionsBitField.Flags.ViewChannel,
  PermissionsBitField.Flags.SendMessages,
  PermissionsBitField.Flags.EmbedLinks,
  PermissionsBitField.Flags.ReadMessageHistory,
  PermissionsBitField.Flags.UseExternalEmojis,
];

export const TICKET_MANAGEMENT_PERMISSIONS = [
  PermissionsBitField.Flags.ManageChannels,
  PermissionsBitField.Flags.ManageMessages,
];

export const MODERATION_PERMISSIONS = [
  PermissionsBitField.Flags.ModerateMembers,
  PermissionsBitField.Flags.KickMembers,
  PermissionsBitField.Flags.BanMembers,
  PermissionsBitField.Flags.ManageMessages,
];

/**
 * Checks if a member has any of the configured staff roles
 */
export function memberHasRole(member: GuildMember, allowedRoleIds: string[]): boolean {
  if (!allowedRoleIds || allowedRoleIds.length === 0) return false;
  return member.roles.cache.some((role) => allowedRoleIds.includes(role.id));
}

/**
 * Checks if the bot can moderate the target member (role hierarchy check)
 */
export function canModerateMember(
  moderator: GuildMember,
  target: GuildMember,
  botMember: GuildMember
): { allowed: boolean; reason?: string } {
  // Guild owner check
  if (target.id === target.guild.ownerId) {
    return { allowed: false, reason: 'Target is the server owner' };
  }

  // Moderator cannot moderate someone higher than or equal to themselves
  if (
    moderator.id !== moderator.guild.ownerId &&
    target.roles.highest.position >= moderator.roles.highest.position
  ) {
    return {
      allowed: false,
      reason: 'Target has an equal or higher role than the moderator',
    };
  }

  // Bot cannot moderate someone higher than or equal to its highest role
  if (target.roles.highest.position >= botMember.roles.highest.position) {
    return {
      allowed: false,
      reason: 'Bot role hierarchy is lower than or equal to the target',
    };
  }

  return { allowed: true };
}

/**
 * Builds permission overwrites for a private ticket channel
 */
export function buildTicketChannelOverwrites(
  guildId: string,
  ownerId: string,
  botUserId: string,
  staffRoleIds: string[]
) {
  // @everyone: no access
  const overwrites = [
    {
      id: guildId,
      deny: [PermissionsBitField.Flags.ViewChannel],
    },
    // Ticket owner: read, send, read history
    {
      id: ownerId,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.EmbedLinks,
      ],
    },
    // Bot: full channel manage in this ticket
    {
      id: botUserId,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.ManageMessages,
        PermissionsBitField.Flags.ManageChannels,
        PermissionsBitField.Flags.EmbedLinks,
        PermissionsBitField.Flags.AttachFiles,
      ],
    },
  ];

  // Staff roles: view, send, manage messages
  for (const roleId of staffRoleIds) {
    if (roleId) {
      overwrites.push({
        id: roleId,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
          PermissionsBitField.Flags.ManageMessages,
          PermissionsBitField.Flags.AttachFiles,
          PermissionsBitField.Flags.EmbedLinks,
        ],
      });
    }
  }

  return overwrites;
}
