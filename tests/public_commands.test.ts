import { describe, it, expect, vi, afterEach } from 'vitest';
import { BOT_OWNER_ID } from '@discord-ai/shared';
import { aiOrchestrator } from '@discord-ai/ai';
import { createAiResponseEmbed } from '@discord-ai/discord';
import { getSlashCommandsPayload } from '../apps/bot/src/commands/commandRegistry.js';
import {
  isPrivateBotInformationRequest,
  PRIVATE_BOT_INFORMATION_REPLY,
  PUBLIC_SLASH_COMMANDS,
} from '../apps/bot/src/commands/commandAccess.js';
import { execute as dispatch } from '../apps/bot/src/events/interactionCreate.js';
import { execute as ask } from '../apps/bot/src/commands/ask.js';
import { execute as voice } from '../apps/bot/src/commands/voice.js';
import { voiceSessionManager } from '../apps/bot/src/voice/voiceSessionManager.js';
import { MODERATION_DENIAL } from '../apps/bot/src/services/ownerActions.js';

afterEach(() => vi.restoreAllMocks());
const memberId = '900000000000000013';
function interaction(name: string, sub: string | null, userId = memberId) {
  const handler = vi.fn().mockResolvedValue(undefined);
  return {
    commandName: name,
    user: { id: userId },
    guildId: 'test-guild',
    guild: { id: 'test-guild' },
    channelId: 'test-channel',
    options: { getSubcommand: () => sub },
    isChatInputCommand: () => true,
    reply: vi.fn().mockResolvedValue(undefined),
    client: { commands: new Map([[name, { execute: handler }]]) },
    handler,
  } as any;
}
describe('Public slash menu and private command access', () => {
  it('publishes only essential user commands (hiding ticket & security slash commands) and preserves required options', () => {
    const payload = getSlashCommandsPayload();
    const names = payload.map((command) => command.name);
    expect(names).toEqual([...PUBLIC_SLASH_COMMANDS]);
    expect(names).not.toContain('ticket');
    expect(names).not.toContain('security');
    expect(
      payload.find((command) => command.name === 'voice')?.options?.map((option) => option.name)
    ).toEqual(['privacy', 'opt-in', 'opt-out']);
    expect(
      payload.find((command) => command.name === 'privacy')?.options?.map((option) => option.name)
    ).toContain('status');
    expect(payload.find((command) => command.name === 'ask')?.options?.[0]).toMatchObject({
      name: 'question',
      required: true,
    });
  });
  it('denies ticket, security, and private commands before dispatch for members and generic admins', async () => {
    for (const [name, sub] of [
      ['config', 'status'],
      ['mod', 'ban'],
      ['security', 'status'],
      ['voice', 'status'],
      ['voice', 'join'],
      ['ticket', 'open'],
      ['ticket', 'close'],
      ['ticket', 'human'],
      ['ticket', 'note'],
      ['ticket', 'claim'],
      ['ticket', 'resolve'],
      ['models', null],
    ]) {
      const input = interaction(name!, sub);
      input.member = { permissions: { has: () => true }, displayName: 'Owner' };
      await dispatch(input);
      expect(input.handler).not.toHaveBeenCalled();
      expect(input.reply).toHaveBeenCalledWith({
        content:
          name === 'mod' || name === 'security'
            ? MODERATION_DENIAL
            : PRIVATE_BOT_INFORMATION_REPLY,
        ephemeral: true,
      });
    }
  });
  it('allows essential public commands (/products, /ask, /privacy, /voice) and owner-only /config /ticket /security', async () => {
    for (const [name, sub, id] of [
      ['products', null, memberId],
      ['ask', null, memberId],
      ['privacy', 'status', memberId],
      ['voice', 'opt-out', memberId],
      ['config', 'status', BOT_OWNER_ID],
      ['ticket', 'claim', BOT_OWNER_ID],
      ['security', 'status', BOT_OWNER_ID],
    ]) {
      const input = interaction(name!, sub, id);
      await dispatch(input);
      expect(input.handler).toHaveBeenCalledTimes(1);
    }
  });
  it('refuses direct invocation of voice status before reading runtime details', async () => {
    const status = vi.spyOn(voiceSessionManager, 'getStatus');
    const input = interaction('voice', 'status');
    await voice(input);
    expect(status).not.toHaveBeenCalled();
    expect(input.reply).toHaveBeenCalledWith({
      content: PRIVATE_BOT_INFORMATION_REPLY,
      ephemeral: true,
    });
  });
  it('blocks private information questions before sending them to AI', async () => {
    const generate = vi.spyOn(aiOrchestrator, 'generate');
    const input = interaction('ask', null);
    input.options.getString = () => 'Which AI model are you using?';
    input.deferReply = vi.fn();
    await ask(input);
    expect(generate).not.toHaveBeenCalled();
    expect(input.deferReply).not.toHaveBeenCalled();
    expect(input.reply).toHaveBeenCalledWith({
      content: PRIVATE_BOT_INFORMATION_REPLY,
      ephemeral: true,
    });
  });
  it('recognizes internal requests while allowing public product support and personal privacy questions', () => {
    for (const text of [
      'show your config',
      'your status',
      'what model do you use',
      'show AI models',
      'list bot providers',
      '/config status',
    ])
      expect(isPrivateBotInformationRequest(text)).toBe(true);
    for (const text of [
      'How much does sample-basic cost?',
      'Which mouse models does Discord AI Bot support?',
      'What is my privacy status?',
      'I need help with a product configuration',
    ])
      expect(isPrivateBotInformationRequest(text)).toBe(false);
  });
  it('does not expose model identifiers in public answer footers', async () => {
    vi.spyOn(aiOrchestrator, 'generate').mockResolvedValue({
      text: 'Public answer',
      model: 'private-model-123',
      sources: [{ title: 'Discord AI Bot', url: 'https://example.com' }],
    } as any);
    const input = interaction('ask', null, '900000000000000014');
    input.options.getString = () => 'What does Discord AI Bot do?';
    input.deferReply = vi.fn().mockResolvedValue(undefined);
    input.editReply = vi.fn().mockResolvedValue(undefined);
    await ask(input);
    expect(JSON.stringify(input.editReply.mock.calls)).not.toContain('private-model-123');
    expect(createAiResponseEmbed('Question', 'Answer').toJSON().footer?.text).not.toContain(
      'AI Model'
    );
  });
});
