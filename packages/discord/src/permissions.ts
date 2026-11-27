import { PermissionsBitField, GuildMember, OverwriteResolvable } from 'discord.js';
import { isBotOwner } from '@discord-ai/shared';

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
export function memberHasRole(
  member: GuildMember | null | undefined,
  allowedRoleIds: string[]
): boolean {
  const cache: any = member?.roles?.cache;
  if (!cache || !allowedRoleIds || allowedRoleIds.length === 0) return false;
  if (typeof cache.has === 'function') {
    return allowedRoleIds.some((id) => cache.has(id));
  }
  if (typeof cache.some === 'function') {
    return cache.some((role: any) => allowedRoleIds.includes(role.id));
  }
  return false;
}

/**
 * Checks whether a Discord user is authorized to perform staff ticket actions
 * (either configured bot owner or holder of an explicitly mapped staff role).
 */
export function isTicketStaffMember(
  member: GuildMember | null | undefined,
  userId: string,
  staffRoleIds: string[] = []
): boolean {
  if (isBotOwner(userId)) return true;
  return memberHasRole(member, staffRoleIds);
}

/**
 * Formats a safe Discord ticket channel slug (max 90 chars).
 */
export function formatTicketChannelName(
  format: string | undefined,
  ticketNumber: number,
  category = 'general',
  username = 'user',
  prefix = ''
): string {
  const padded = String(ticketNumber).padStart(4, '0');
  const cleanCategory = category
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20) || 'support';
  const cleanUser = username
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20) || 'member';

  const base = (format || 'ticket-{num}')
    .replace(/\{num\}/gi, padded)
    .replace(/\{rawNum\}/gi, String(ticketNumber))
    .replace(/\{category\}/gi, cleanCategory)
    .replace(/\{user\}/gi, cleanUser);

  const combined = `${prefix || ''}${base}`
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);

  return combined || `ticket-${padded}`;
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
  staffRoleIds: string[],
  options?: {
    locked?: boolean;
    addedUserIds?: string[];
    claimedById?: string | null;
    restrictOtherStaff?: boolean;
  }
): OverwriteResolvable[] {
  const locked = Boolean(options?.locked);
  const restrictOthers = Boolean(options?.restrictOtherStaff && options?.claimedById && !locked);
  const memberAllow = locked
    ? [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory]
    : [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.EmbedLinks,
      ];
  const memberDeny = locked
    ? [PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AddReactions]
    : [];

  // @everyone: no access
  const overwrites: OverwriteResolvable[] = [
    {
      id: guildId,
      deny: [PermissionsBitField.Flags.ViewChannel],
    },
    // Ticket owner: read, send (unless locked), read history
    {
      id: ownerId,
      allow: memberAllow,
      ...(memberDeny.length > 0 ? { deny: memberDeny } : {}),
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

  // Added ticket participants
  for (const extraId of options?.addedUserIds || []) {
    if (extraId && extraId !== ownerId && extraId !== botUserId && extraId !== options?.claimedById) {
      overwrites.push({
        id: extraId,
        allow: memberAllow,
        ...(memberDeny.length > 0 ? { deny: memberDeny } : {}),
      });
    }
  }

  // Staff roles: view, send (unless restricted by an active claim), manage messages
  for (const roleId of staffRoleIds) {
    if (roleId) {
      if (restrictOthers) {
        overwrites.push({
          id: roleId,
          allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory],
          deny: [PermissionsBitField.Flags.SendMessages],
        });
      } else {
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
  }

  // Claiming staff member always retains full send/manage access
  if (options?.claimedById && options.claimedById !== ownerId && options.claimedById !== botUserId) {
    overwrites.push({
      id: options.claimedById,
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

  return overwrites;
}
