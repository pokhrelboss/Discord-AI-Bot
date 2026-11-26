import { randomInt } from 'node:crypto';
import type { Guild } from 'discord.js';
import { localStore } from '@discord-ai/db';
import { isBotOwner } from '@discord-ai/shared';
import {
  executeOwnerAction,
  MODERATION_DENIAL,
  parseOwnerCommand,
  type ActionRequest,
  type OwnerAction,
} from '../services/ownerActions.js';

export interface VoiceModerationContext {
  // These fields must come from the Discord receiver, never a model transcript or display name.
  speakerId: string;
  guild: Guild;
  channelId: string;
  sessionId: string;
  utteranceId: string;
  transcript: string;
  wakePhrase: string;
  isCurrent: () => boolean;
}
export interface VoiceModerationResult {
  handled: boolean;
  reply?: string;
  performed?: boolean;
}
interface Target {
  id: string;
  name: string;
}
interface Pending {
  request: ActionRequest;
  name: string;
  code: string;
  sessionId: string;
  expiresAt: number;
}
interface Dependencies {
  execute?: typeof executeOwnerAction;
  resolveTarget?: (guild: Guild, action: OwnerAction, name: string) => Promise<Target>;
  now?: () => number;
  code?: () => string;
}

export function normalizeVoiceName(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function wakeCommand(transcript: string, phrase: string): string | null {
  const escaped = phrase
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\s,.-]+');
  // Accept the same known ASR spellings as conversation wake detection, anchored at the start.
  const prefix = /^hey\s+bot$/i.test(phrase.trim())
    ? '(?:hey|hi|yo|ok|okay|ay|he|a)[\\s,.-]+(?:bot|assistant)(?:\\s+ai)?'
    : escaped;
  const match = transcript.trim().match(new RegExp(`^${prefix}(?:[\\s,!?.:-]+)(.+)$`, 'i'));
  return match ? match[1]!.trim().replace(/[.!?]+$/, '') : null;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  sixty: 60,
};
function confirmationCode(value: string): string {
  return value
    .toLowerCase()
    .replace(/[.,!?-]/g, ' ')
    .trim()
    .split(/\s+/)
    .map((word) =>
      word === 'zero' || word === 'oh'
        ? '0'
        : NUMBER_WORDS[word] && NUMBER_WORDS[word]! < 10
          ? String(NUMBER_WORDS[word])
          : word
    )
    .join('');
}

export async function resolveVoiceModerationTarget(
  guild: Guild,
  action: OwnerAction,
  spokenName: string
): Promise<Target> {
  const name = spokenName.trim().replace(/^@/, '');
  const id = name.replace(/\s+/g, '');
  if (/^\d{15,22}$/.test(id)) {
    if (action === 'unban') return { id, name: id };
    const member = await guild.members.fetch(id).catch(() => null);
    if (!member) throw new Error('That user ID is not a member of this server.');
    return { id: member.id, name: `${member.displayName} (@${member.user.username})` };
  }
  if (
    !name ||
    /^(?:everyone|everybody|all|all users|him|her|them|that user|that member|someone)$/i.test(name)
  )
    throw new Error('Say one exact username or server nickname. I won’t guess who you mean.');
  const key = normalizeVoiceName(name);
  if (!key) throw new Error('Say the member’s exact username or server nickname.');
  const matches = new Map<string, Target>();
  if (action === 'unban') {
    const bans = await guild.bans.fetch();
    for (const ban of bans.values()) {
      if (
        [ban.user.username, ban.user.globalName, ban.user.tag].some(
          (alias) => alias && normalizeVoiceName(alias) === key
        )
      )
        matches.set(ban.user.id, { id: ban.user.id, name: ban.user.username });
    }
  } else {
    // A fresh complete list is required to detect duplicate nicknames safely.
    const members = await guild.members.fetch({ time: 5000 });
    for (const member of members.values()) {
      if (
        [member.displayName, member.user.username, member.user.globalName, member.user.tag].some(
          (alias) => alias && normalizeVoiceName(alias) === key
        )
      )
        matches.set(member.id, {
          id: member.id,
          name: `${member.displayName} (@${member.user.username})`,
        });
    }
  }
  if (matches.size > 1)
    throw new Error(
      'More than one member matches that name. Say the exact username or use a user ID in text.'
    );
  if (!matches.size)
    throw new Error(
      'I couldn’t match that name exactly. Try the exact username, server nickname, or a typed user ID.'
    );
  return [...matches.values()][0]!;
}

export class VoiceModerationController {
  private pending = new Map<string, Pending>();
  private seen = new Set<string>();
  private execute: typeof executeOwnerAction;
  private resolveTarget: typeof resolveVoiceModerationTarget;
  private now: () => number;
  private code: () => string;
  constructor(dependencies: Dependencies = {}) {
    this.execute = dependencies.execute || executeOwnerAction;
    this.resolveTarget = dependencies.resolveTarget || resolveVoiceModerationTarget;
    this.now = dependencies.now || Date.now;
    this.code = dependencies.code || (() => String(randomInt(100, 1000)));
  }
  public clear(): void {
    this.pending.clear();
    this.seen.clear();
  }

  public async handle(context: VoiceModerationContext): Promise<VoiceModerationResult> {
    const command = wakeCommand(context.transcript, context.wakePhrase);
    if (!command) return { handled: false };
    const confirmation = command.match(/^confirm(?:\s+(?:action|code))?\s+(.+)$/i);
    const cancellation = /^(?:cancel(?:\s+action)?|never\s*mind)$/i.test(command);
    const actionMatch = command.match(
      /^[!/]?(?:mod\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(ban|unban|kick|timeout|time\s+out|untimeout|remove\s+timeout|warn)\b\s*(.*)$/i
    );
    if (!actionMatch && !confirmation && !cancellation) return { handled: false };
    if (!context.isCurrent()) return { handled: true };
    if (!isBotOwner(context.speakerId)) {
      if (cancellation) return { handled: false };
      localStore.appendAuditLog({
        guildId: context.guild.id,
        actorId: context.speakerId,
        actorRole: 'MEMBER',
        action: 'MOD_ACTION_DENIED',
        resourceType: 'VoiceModeration',
        details: { channelId: context.channelId, source: 'voice', reason: 'not_owner' },
      });
      return { handled: true, reply: MODERATION_DENIAL, performed: false };
    }
    const seenKey = `${context.sessionId}:${context.speakerId}:${context.utteranceId}`;
    if (this.seen.has(seenKey)) return { handled: true };
    this.seen.add(seenKey);
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value!);
    const key = `${context.guild.id}:${context.channelId}`;
    if (
      /\b(?:never\s*mind|cancel\s+that|actually\s+no|(?:don't|do\s+not)\s+(?:ban|kick|timeout|warn|do\s+that))\b/i.test(
        command
      )
    ) {
      this.pending.delete(key);
      return { handled: true, reply: 'Cancelled, friend. No action taken.' };
    }
    if (cancellation) {
      this.pending.delete(key);
      return { handled: true, reply: 'Cancelled, friend. No action taken.' };
    }
    if (confirmation) {
      const pending = this.pending.get(key);
      if (!pending || pending.sessionId !== context.sessionId || pending.expiresAt < this.now()) {
        this.pending.delete(key);
        return {
          handled: true,
          reply: 'There’s no current moderation action to confirm. Ask me again, friend.',
        };
      }
      if (confirmationCode(confirmation[1]!) !== pending.code)
        return { handled: true, reply: 'That confirmation code didn’t match. No action taken.' };
      this.pending.delete(key); // Consume before awaiting Discord so repeat confirmations cannot execute twice.
      if (!context.isCurrent()) return { handled: true };
      try {
        const result = await this.execute({
          ...pending.request,
          actorId: context.speakerId,
          requestId: context.utteranceId,
        });
        return { handled: true, reply: result.message, performed: result.ok };
      } catch {
        return {
          handled: true,
          reply:
            'I couldn’t verify that action’s result. Check the dashboard logs before trying again.',
          performed: false,
        };
      }
    }
    this.pending.delete(key);
    const action = actionMatch![1]!
      .toLowerCase()
      .replace(/\s/g, '')
      .replace('removetimeout', 'untimeout') as OwnerAction;
    let rest = actionMatch![2]!.trim();
    if (/\b(?:and|then|also)\s+(?:ban|kick|timeout|time\s+out|unban|warn)\b/i.test(rest))
      return { handled: true, reply: 'Give me one member and one action at a time, friend.' };
    if (/\n|```|@everyone|@here|<@&/i.test(rest))
      return { handled: true, reply: 'Give me one member and one action at a time, friend.' };
    let targetName: string;
    if (action === 'timeout') {
      const timeout = rest.match(
        /^(.+?)\s+(?:for\s+)?(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|sixty)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?)\b\s*(.*)$/i
      );
      if (!timeout)
        return {
          handled: true,
          reply:
            'Say the member and duration, friend. For example: Hey Bot, timeout Alex for ten minutes.',
        };
      targetName = timeout[1]!.trim();
      const amount = NUMBER_WORDS[timeout[2]!.toLowerCase()] || Number(timeout[2]);
      rest = `for ${amount} ${timeout[3]} ${timeout[4]}`;
    } else {
      const parts = rest.split(/\s+(?:because|reason\s+is|for)\s+/i);
      targetName = parts.shift()!.trim();
      rest = parts.join(' ').trim();
    }
    let executing = false;
    try {
      const target = await this.resolveTarget(
        context.guild,
        action,
        targetName.replace(/^(?:the\s+)?(?:member|user)\s+/i, '')
      );
      if (!context.isCurrent()) return { handled: true };
      const parsed = parseOwnerCommand(`${action} ${target.id} ${rest}`);
      if (!parsed || 'error' in parsed)
        return {
          handled: true,
          reply:
            parsed && 'error' in parsed
              ? parsed.error
              : 'I couldn’t parse that action. No action taken.',
        };
      const request: ActionRequest = {
        ...parsed,
        actorId: context.speakerId,
        guild: context.guild,
        channelId: context.channelId,
        source: 'owner_voice',
        requestId: context.utteranceId,
      };
      if (action === 'ban' || action === 'kick') {
        const code = this.code();
        this.pending.set(key, {
          request,
          name: target.name,
          code,
          sessionId: context.sessionId,
          expiresAt: this.now() + 45000,
        });
        return {
          handled: true,
          reply: `friend, ${action} ${target.name}? Say "${context.wakePhrase}, confirm ${code.split('').join(' ')}" within 45 seconds, or say "${context.wakePhrase}, cancel".`,
        };
      }
      executing = true;
      const result = await this.execute(request);
      return { handled: true, reply: result.message, performed: result.ok };
    } catch {
      // Do not leak library payloads or attempt fuzzy target guesses after a lookup failure.
      return {
        handled: true,
        reply: executing
          ? 'I couldn’t verify that action’s result. Check the dashboard logs before trying again.'
          : 'I couldn’t identify one exact member. No action taken. Try their exact username, or mention me with an action and user ID in text.',
        performed: false,
      };
    }
  }
}
