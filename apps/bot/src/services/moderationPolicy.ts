import type { Message } from 'discord.js';
import { localStore } from '@discord-ai/db';
import { isBotOwner, BOT_OWNER_ID } from '@discord-ai/shared';
import { executeOwnerAction, type OwnerAction } from './ownerActions.js';

// Deliberately narrow: a disagreement, an isolated swear, or a quoted insult is not a violation.
export const DIRECT_ABUSE_PATTERN =
  /^(?:(?:<@!?\d+>|(?:hey\s+)?bot(?:\s+ai)?)\s*[,!:.]?\s*)?(?:fuck\s+you|you(?:'re|\s+are)\s+(?:a\s+)?(?:fucking\s+)?(?:idiot|bitch)|shut\s+up\s+(?:you\s+)?(?:fucking\s+)?bitch)[.!\s]*$/i;
export function getEscalationAction(count: number): OwnerAction {
  return count > 5 ? 'ban' : count > 2 ? 'timeout' : 'warn';
}
const queues = new Map<string, Promise<void>>();

export async function applyViolationPolicy(message: Message, ruleName: string): Promise<void> {
  if (!message.guild || isBotOwner(message.author.id)) return;
  const key = `${message.guildId}:${message.author.id}`;
  const previous = queues.get(key) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      let count = 0;
      localStore.updateData((store) => {
        const strikes = (store.moderationStrikes ||= []);
        const entry = strikes.find(
          (item) => item.guildId === message.guildId && item.userId === message.author.id
        );
        if (entry?.lastMessageId === message.id) return;
        if (entry) {
          entry.count++;
          entry.lastMessageId = message.id;
          entry.updatedAt = new Date().toISOString();
          count = entry.count;
        } else {
          count = 1;
          strikes.push({
            guildId: message.guildId!,
            userId: message.author.id,
            count,
            lastMessageId: message.id,
            updatedAt: new Date().toISOString(),
          });
        }
      });
      if (!count) return;
      const action = getEscalationAction(count);
      const result = await executeOwnerAction({
        actorId: BOT_OWNER_ID,
        source: 'automatic_policy',
        guild: message.guild!,
        targetId: message.author.id,
        action,
        ...(action === 'timeout' ? { durationMs: 10 * 60000 } : {}),
        channelId: message.channelId,
        reason: `Violation ${count}: ${ruleName}. Owner’s policy: warnings 1–2, 10-minute timeout 3–5, ban at 6.`,
      });
      const content = result.ok
        ? action === 'warn'
          ? `Keep it respectful, ${message.member?.displayName || message.author.username}. Warning ${count}/2 — a third violation means a 10-minute timeout; a sixth means a ban.`
          : result.message
        : `Violation ${count} recorded. I couldn’t apply the ${action}; Owner needs to check my Discord permissions and role position.`;
      await message
        .reply({ content, allowedMentions: { parse: [], repliedUser: false } })
        .catch(() => {});
    });
  queues.set(key, next);
  try {
    await next;
  } finally {
    if (queues.get(key) === next) queues.delete(key);
  }
}
