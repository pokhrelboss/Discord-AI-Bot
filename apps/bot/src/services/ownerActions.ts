import type { Guild, Message } from 'discord.js';
import { PermissionsBitField } from 'discord.js';
import { randomUUID } from 'node:crypto';
import { localStore, prisma, withDbFallback, ModerationAction } from '@discord-ai/db';
import { BOT_OWNER_ID, isBotOwner } from '@discord-ai/shared';

export type OwnerAction = 'ban' | 'unban' | 'kick' | 'timeout' | 'untimeout' | 'warn';
export const MODERATION_DENIAL =
  'Only the configured bot owner can perform moderation actions. You are not authorized.';
export interface ActionRequest {
  actorId: string;
  guild: Guild;
  targetId: string;
  action: OwnerAction;
  durationMs?: number;
  reason?: string;
  channelId?: string;
  source?: 'owner' | 'owner_voice' | 'automatic_policy';
  requestId?: string;
}
export type ParsedOwnerCommand =
  | { action: OwnerAction; targetId: string; durationMs?: number; reason: string }
  | { error: string };

export function parseOwnerCommand(content: string, botId?: string): ParsedOwnerCommand | null {
  const text = (botId ? content.replace(new RegExp(`<@!?${botId}>`, 'g'), '') : content).trim();
  if (/\n|```/.test(text)) return null;
  const command = text.match(
    /^(?:(?:hey\s+)?(?:bot(?:\s+ai)?|friend|babe)[,!:.]?\s+)?[!/]?(?:mod\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(ban|unban|kick|timeout|time\s+out|untimeout|remove\s+timeout|warn)\b\s*(.*)$/i
  );
  if (!command) return null;
  const verb = command[1]!.toLowerCase().replace(/\s+/g, '');
  const action = (verb === 'removetimeout' ? 'untimeout' : verb) as OwnerAction;
  const target = command[2]!.match(/^(?:<@!?(\d{15,22})>|(\d{15,22}))\s*(.*)$/);
  if (!target)
    return {
      error:
        'Mention exactly one member or give their Discord user ID. Example: timeout @member for 10 minutes.',
    };
  let rest = target[3]!.trim();
  if (/<@!?\d+>|@everyone|@here/i.test(rest))
    return { error: 'Please give one target per command.' };
  let durationMs: number | undefined;
  if (action === 'timeout') {
    const duration = rest.match(
      /^(?:for\s+)?(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)\b\s*(.*)$/i
    );
    if (!duration)
      return { error: 'How long, friend? Use a duration such as 10 minutes, 2 hours, or 1 day.' };
    const unit = duration[2]!.toLowerCase()[0];
    durationMs =
      Number(duration[1]) *
      ({ s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[unit!] || 0);
    if (!Number.isFinite(durationMs) || durationMs < 1000 || durationMs > 28 * 86400000)
      return { error: 'Discord timeouts must be between 1 second and 28 days.' };
    rest = duration[3]!.trim();
  }
  return {
    action,
    targetId: target[1] || target[2]!,
    ...(durationMs ? { durationMs } : {}),
    reason:
      rest.replace(/^(?:because|reason[:\s]*|for)\s*/i, '').slice(0, 400) || 'Requested by Owner',
  };
}

export async function executeOwnerAction(
  request: ActionRequest
): Promise<{ ok: boolean; message: string }> {
  if (!isBotOwner(request.actorId))
    return {
      ok: false,
      message: MODERATION_DENIAL,
    };
  if (localStore.getData().guildConfig.moderationKillSwitch)
    return {
      ok: false,
      message: 'Moderation is paused in the dashboard. Resume it before applying actions.',
    };
  const { guild, targetId, action } = request;
  if (!['ban', 'unban', 'kick', 'timeout', 'untimeout', 'warn'].includes(action))
    return { ok: false, message: 'That administrative action is not supported.' };
  if (!/^\d{15,22}$/.test(targetId))
    return { ok: false, message: 'I need a valid Discord user ID or member mention.' };
  if (targetId === BOT_OWNER_ID || targetId === guild.ownerId || targetId === guild.client.user?.id)
    return { ok: false, message: 'I can’t moderate Owner, the server owner, or myself.' };
  if (
    action === 'timeout' &&
    (!request.durationMs || request.durationMs < 1000 || request.durationMs > 28 * 86400000)
  )
    return { ok: false, message: 'Choose a timeout between 1 second and 28 days.' };
  const reason = (request.reason || 'Requested by Owner').slice(0, 400);
  let completedResult: string | null = null;
  try {
    const bot = await guild.members.fetchMe();
    const needed =
      action === 'ban' || action === 'unban'
        ? PermissionsBitField.Flags.BanMembers
        : action === 'kick'
          ? PermissionsBitField.Flags.KickMembers
          : action === 'warn'
            ? null
            : PermissionsBitField.Flags.ModerateMembers;
    if (needed && !bot.permissions.has(needed))
      return {
        ok: false,
        message: `I need the Discord permission for ${action} before I can do that, friend.`,
      };
    let targetName = targetId;
    if (action === 'unban') {
      await guild.bans.remove(targetId, reason);
    } else {
      const member = await guild.members.fetch(targetId).catch(() => null);
      if (!member)
        return {
          ok: false,
          message: 'That member isn’t in this server. Check the mention or user ID.',
        };
      targetName = member.user.tag;
      if (
        (action === 'ban' && !member.bannable) ||
        (action === 'kick' && !member.kickable) ||
        (['timeout', 'untimeout'].includes(action) && !member.moderatable)
      )
        return {
          ok: false,
          message:
            'Discord’s role hierarchy prevents that action. My role must be above the target’s role.',
        };
      if (action === 'ban') await member.ban({ reason });
      else if (action === 'kick') await member.kick(reason);
      else if (action === 'timeout') await member.timeout(request.durationMs!, reason);
      else if (action === 'untimeout') await member.timeout(null, reason);
    }
    const result =
      action === 'timeout'
        ? `Timed out ${targetName} for ${Math.round(request.durationMs! / 1000)} seconds`
        : `${{ ban: 'Banned', unban: 'Unbanned', kick: 'Kicked', untimeout: 'Removed timeout from', warn: 'Warned' }[action as Exclude<OwnerAction, 'timeout'>]} ${targetName}`;
    completedResult = result;
    const dbAction = {
      ban: ModerationAction.BAN,
      unban: ModerationAction.LOG_ONLY,
      kick: ModerationAction.KICK,
      timeout: ModerationAction.TIMEOUT,
      untimeout: ModerationAction.LOG_ONLY,
      warn: ModerationAction.WARN,
    }[action];
    const event = {
      id: `mod_${randomUUID()}`,
      guildId: guild.id,
      targetUserId: targetId,
      targetUsername: targetName,
      actorId: request.actorId,
      actorType: request.source === 'automatic_policy' ? 'owner_policy' : 'owner',
      channelId: request.channelId || null,
      action: dbAction,
      actionResult: `${result}: ${reason}`,
      createdAt: new Date().toISOString(),
    };
    localStore.updateData((store) => {
      store.moderationEvents.unshift(event);
      store.moderationEvents = store.moderationEvents.slice(0, 500);
    });
    void withDbFallback(
      () =>
        prisma.moderationEvent.create({ data: { ...event, createdAt: new Date(event.createdAt) } }),
      () => undefined
    );
    localStore.appendAuditLog({
      guildId: guild.id,
      actorId: request.actorId,
      actorName:
        request.source === 'automatic_policy' ? 'Owner’s automatic moderation policy' : 'Owner',
      actorRole: 'OWNER',
      action: 'MOD_ACTION',
      resourceType: 'DiscordMember',
      resourceId: targetId,
      details: {
        action,
        reason,
        source: request.source || 'owner',
        durationMs: request.durationMs,
        requestId: request.requestId,
      },
    });
    return {
      ok: true,
      message:
        request.source === 'automatic_policy'
          ? `${result}. ${reason}`
          : `${result}, friend. ${reason === 'Requested by Owner' ? '' : `Reason: ${reason}`}`.trim(),
    };
  } catch (error: any) {
    try {
      localStore.appendErrorLog({
        source: 'bot',
        level: 'error',
        code: completedResult ? 'MOD_AUDIT_FAILED' : 'OWNER_ACTION_FAILED',
        message: error?.message || 'Discord moderation failed',
        context: { action, guildId: guild.id, targetId },
      });
    } catch {
      console.error('Moderation audit storage unavailable');
    }
    if (completedResult)
      return {
        ok: true,
        message: `${completedResult}. Audit storage is unavailable; check the server logs.`,
      };
    return {
      ok: false,
      message:
        'Discord rejected that action. Check my permissions and role position, then try again.',
    };
  }
}

export async function handleOwnerCommand(message: Message): Promise<boolean> {
  const parsed = parseOwnerCommand(message.content, message.client.user?.id);
  if (!parsed) return false;
  let content: string;
  if (!isBotOwner(message.author.id)) content = MODERATION_DENIAL;
  else if ('error' in parsed) content = parsed.error;
  else if (!message.guild) content = 'Use moderation commands inside a server, friend.';
  else
    content = (
      await executeOwnerAction({
        ...parsed,
        actorId: message.author.id,
        guild: message.guild,
        channelId: message.channelId,
      })
    ).message;
  await message.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
  return true;
}
