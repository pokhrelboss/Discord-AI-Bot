import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_OWNER_ID, isBotOwner } from '@discord-ai/shared';
import { buildPersonaInstruction } from '../packages/ai/src/prompts/systemPrompts.js';
import { guardBotIdentityText } from '../packages/ai/src/routing/intentRouter.js';

const fixture = vi.hoisted(() => ({ store: {} as any }));
vi.mock('@discord-ai/db', () => ({
  localStore: {
    getData: () => fixture.store,
    updateData: (fn: (store: any) => void) => fn(fixture.store),
    appendAuditLog: vi.fn(),
    appendErrorLog: vi.fn(),
  },
  prisma: {},
  withDbFallback: async (_db: unknown, fallback: () => unknown) => fallback(),
  ModerationAction: {
    WARN: 'WARN',
    TIMEOUT: 'TIMEOUT',
    BAN: 'BAN',
    KICK: 'KICK',
    LOG_ONLY: 'LOG_ONLY',
  },
}));
import { executeOwnerAction, parseOwnerCommand } from '../apps/bot/src/services/ownerActions.js';
import {
  applyViolationPolicy,
  DIRECT_ABUSE_PATTERN,
  getEscalationAction,
} from '../apps/bot/src/services/moderationPolicy.js';
import { isPublicKnowledgeChannel } from '../apps/bot/src/services/knowledgePrivacy.js';

const targetId = '900000000000000010';
function makeGuild() {
  const member = {
    user: { tag: 'TestMember' },
    bannable: true,
    kickable: true,
    moderatable: true,
    timeout: vi.fn().mockResolvedValue(undefined),
    ban: vi.fn().mockResolvedValue(undefined),
    kick: vi.fn().mockResolvedValue(undefined),
  };
  const guild = {
    id: 'guild-one',
    ownerId: '900000000000000016',
    client: { user: { id: '900000000000000015' } },
    members: {
      fetch: vi.fn().mockResolvedValue(member),
      fetchMe: vi.fn().mockResolvedValue({ permissions: { has: () => true } }),
    },
    bans: { remove: vi.fn().mockResolvedValue(undefined) },
  };
  return { guild: guild as any, member };
}

describe('Pinned owner, persona, and automatic moderation policy', () => {
  beforeEach(() => {
    fixture.store = {
      guildConfig: { moderationKillSwitch: false, ownerDiscordId: targetId },
      moderationEvents: [],
    };
  });
  it('authorizes only the configured ID without injecting a persona', () => {
    expect(isBotOwner(BOT_OWNER_ID)).toBe(true);
    for (const id of ['Owner', 'owner', targetId, '', null]) expect(isBotOwner(id)).toBe(false);
    expect(buildPersonaInstruction(BOT_OWNER_ID)).toBe('');
    expect(buildPersonaInstruction(targetId)).toBe('');
    expect(
      guardBotIdentityText('A runtime-configured identity', { userInput: 'who are you?' })
    ).toBe('A runtime-configured identity');
  });
  it('parses explicit targets and bounded durations, refusing ambiguity and mass actions', () => {
    expect(
      parseOwnerCommand(`Hey Bot, timeout <@${targetId}> for 10 minutes because spam`)
    ).toMatchObject({ action: 'timeout', targetId, durationMs: 600000, reason: 'spam' });
    expect(parseOwnerCommand(`ban <@${targetId}> and <@900000000000000009>`)).toHaveProperty(
      'error'
    );
    expect(parseOwnerCommand(`timeout ${targetId} 29 days`)).toHaveProperty('error');
    expect(parseOwnerCommand('ban everybody')).toHaveProperty('error');
    expect(parseOwnerCommand('Someone said "ban this person"')).toBeNull();
  });
  it('rejects unauthorized moderation before touching Discord, even with a configured owner mismatch', async () => {
    const { guild } = makeGuild();
    expect(
      (
        await executeOwnerAction({
          actorId: targetId,
          guild,
          targetId: '900000000000000011',
          action: 'ban',
        })
      ).ok
    ).toBe(false);
    expect(guild.members.fetchMe).not.toHaveBeenCalled();
  });
  it('never reports success or records a successful case when Discord rejects an action', async () => {
    const { guild, member } = makeGuild();
    member.timeout.mockRejectedValueOnce(new Error('Missing permissions'));
    expect(
      (
        await executeOwnerAction({
          actorId: BOT_OWNER_ID,
          guild,
          targetId,
          action: 'timeout',
          durationMs: 60000,
        })
      ).ok
    ).toBe(false);
    expect(fixture.store.moderationEvents).toHaveLength(0);
  });
  it('protects Owner and the server owner and respects the moderation pause switch', async () => {
    const { guild, member } = makeGuild();
    for (const id of [BOT_OWNER_ID, guild.ownerId, guild.client.user.id])
      expect(
        (await executeOwnerAction({ actorId: BOT_OWNER_ID, guild, targetId: id, action: 'ban' })).ok
      ).toBe(false);
    fixture.store.guildConfig.moderationKillSwitch = true;
    expect(
      (await executeOwnerAction({ actorId: BOT_OWNER_ID, guild, targetId, action: 'ban' })).ok
    ).toBe(false);
    expect(member.ban).not.toHaveBeenCalled();
  });
  it('counts concurrent violations durably and applies warning, timeout, then ban at exact thresholds', async () => {
    const { guild, member } = makeGuild();
    const reply = vi.fn().mockResolvedValue(undefined);
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        applyViolationPolicy(
          {
            guild,
            guildId: guild.id,
            author: { id: targetId, username: 'TestMember' },
            id: `policy-${i}`,
            channelId: 'channel',
            reply,
          } as any,
          'Test rule'
        )
      )
    );
    expect(fixture.store.moderationStrikes[0].count).toBe(6);
    expect(member.timeout).toHaveBeenCalledTimes(3);
    expect(member.ban).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0]![0].content).toContain('Warning 1/2');
    expect(reply.mock.calls[1]![0].content).toContain('Warning 2/2');
    expect([1, 2, 3, 5, 6].map(getEscalationAction)).toEqual([
      'warn',
      'warn',
      'timeout',
      'timeout',
      'ban',
    ]);
    await applyViolationPolicy(
      {
        guild,
        guildId: guild.id,
        author: { id: targetId },
        id: 'policy-5',
        channelId: 'channel',
        reply,
      } as any,
      'Test rule'
    );
    expect(member.ban).toHaveBeenCalledTimes(1);
  });
  it('does not treat disagreement, quoted insults, or an isolated swear as direct abuse', () => {
    expect(DIRECT_ABUSE_PATTERN.test('Bot, fuck you')).toBe(true);
    for (const text of [
      'I disagree',
      'fuck',
      'Please do not say "fuck you"',
      'That answer is wrong',
    ])
      expect(DIRECT_ABUSE_PATTERN.test(text)).toBe(false);
  });
  it('excludes private channels and fails closed when channel permissions are unavailable', () => {
    const channel = {
      name: 'announcements',
      guild: { roles: { everyone: {} } },
      permissionsFor: () => ({ has: () => true }),
    };
    expect(isPublicKnowledgeChannel(channel)).toBe(true);
    expect(isPublicKnowledgeChannel({ ...channel, name: 'ticket-1' })).toBe(false);
    expect(
      isPublicKnowledgeChannel({ ...channel, permissionsFor: () => ({ has: () => false }) })
    ).toBe(false);
    expect(isPublicKnowledgeChannel({ name: 'unknown' })).toBe(false);
  });
});
