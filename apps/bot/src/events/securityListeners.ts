import { Client, Events, Guild, GuildAuditLogsEntry, GuildChannel, GuildMember, Role } from 'discord.js';
import {
  handleAuditLogSecurityEvent,
  handleMemberJoinSecurity,
  snapshotChannel,
  snapshotGuildStructure,
  snapshotRole,
} from '../services/securityService.js';

export function registerSecurityListeners(client: Client): void {
  const listeners: Array<[string, (...args: any[]) => Promise<void> | void]> = [
    [
      Events.GuildAuditLogEntryCreate,
      async (entry: GuildAuditLogsEntry, guild: Guild) => {
        try {
          await handleAuditLogSecurityEvent(entry, guild);
        } catch (err) {
          console.error('[Security] Audit log handler error:', err);
        }
      },
    ],
    [
      Events.GuildMemberAdd,
      async (member: GuildMember) => {
        try {
          await handleMemberJoinSecurity(member);
        } catch (err) {
          console.error('[Security] Member join handler error:', err);
        }
      },
    ],
    [
      Events.ChannelCreate,
      (ch: GuildChannel) => {
        try {
          snapshotChannel(ch);
        } catch {
          // ignore
        }
      },
    ],
    [
      Events.ChannelUpdate,
      (_oldCh: GuildChannel, newCh: GuildChannel) => {
        setTimeout(() => {
          try {
            snapshotChannel(newCh);
          } catch {
            // ignore
          }
        }, 4000).unref?.();
      },
    ],
    [
      Events.GuildRoleCreate,
      (role: Role) => {
        try {
          snapshotRole(role);
        } catch {
          // ignore
        }
      },
    ],
    [
      Events.GuildRoleUpdate,
      (_oldRole: Role, newRole: Role) => {
        setTimeout(() => {
          try {
            snapshotRole(newRole);
          } catch {
            // ignore
          }
        }, 4000).unref?.();
      },
    ],
    [
      Events.GuildCreate,
      (guild: Guild) => {
        try {
          snapshotGuildStructure(guild);
        } catch {
          // ignore
        }
      },
    ],
  ];

  for (const [evtName, fn] of listeners) {
    client.on(evtName as any, fn as any);
  }
}
