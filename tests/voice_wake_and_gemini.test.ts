import { BOT_OWNER_ID } from '@discord-ai/shared';
import fs from 'node:fs';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const tempStorePath = vi.hoisted(() => {
  const os = require('node:os');
  const path = require('node:path');
  const p = path.join(os.tmpdir(), `bot-voice-gemini-test-${process.pid}-${Date.now()}.json`);
  process.env['LOCAL_STORE_PATH'] = p;
  return p;
});

import { localStore } from '@discord-ai/db';
import {
  OWNER_REGEX,
  guardBotIdentityText,
  classifyMessageIntent,
  memoryService,
  invalidateKnowledgeCache,
  invalidateMemoryCache,
} from '@discord-ai/ai';
import { buildApp } from '../apps/api/src/index.js';
import {
  matchesWakePhrase,
  encodePcm16kToWav,
} from '../apps/bot/src/voice/voiceTriggerDetector.js';
import { voiceSessionManager } from '../apps/bot/src/voice/voiceSessionManager.js';

describe('Voice Wake Word ("Hey Bot"), Gemini Defaults & Owner Identity Guard', () => {
  let storeBackupJson = '';

  beforeAll(() => {
    storeBackupJson = JSON.stringify(localStore.getData());
  });

  afterAll(() => {
    voiceSessionManager.clearWakeWindow(false);
    vi.restoreAllMocks();
    invalidateKnowledgeCache();
    invalidateMemoryCache();
    try {
      localStore.updateData(() => JSON.parse(storeBackupJson));
    } catch {
      // ignored
    }
    try {
      if (fs.existsSync(tempStorePath)) fs.unlinkSync(tempStorePath);
    } catch {
      // ignore temp cleanup error
    }
  });

  it('matches "Hey Bot" wake phrases accurately and ignores ordinary VC banter', () => {
    expect(matchesWakePhrase('Hey Bot')).toEqual({
      triggered: true,
      commandText: '',
      isDismissal: false,
    });

    expect(matchesWakePhrase('Hey Bot, what does sample-pro cost?')).toEqual({
      triggered: true,
      commandText: 'what does sample-pro cost?',
      isDismissal: false,
    });

    // Tolerant ASR misspellings
    expect(matchesWakePhrase('okay assistant tell me the rules')).toEqual({
      triggered: true,
      commandText: 'tell me the rules',
      isDismissal: false,
    });

    // Custom configured wake phrase
    expect(matchesWakePhrase('Yo Buddy check server stats', 'Yo Buddy')).toEqual({
      triggered: true,
      commandText: 'check server stats',
      isDismissal: false,
    });

    // Casual VC chatter should NOT trigger wake mode
    expect(matchesWakePhrase('hey guys lets queue ranked')).toEqual({
      triggered: false,
      commandText: '',
      isDismissal: false,
    });
    expect(matchesWakePhrase('pass me the bot skin in val')).toEqual({
      triggered: false,
      commandText: '',
      isDismissal: false,
    });
    expect(matchesWakePhrase('')).toEqual({
      triggered: false,
      commandText: '',
      isDismissal: false,
    });

    // Dismissal phrases return to standby
    expect(matchesWakePhrase('stop listening')).toEqual({
      triggered: false,
      commandText: '',
      isDismissal: true,
    });
    expect(matchesWakePhrase('bye bot')).toEqual({
      triggered: false,
      commandText: '',
      isDismissal: true,
    });
  });

  it('encodes 16kHz mono PCM to valid RIFF WAVE bytes purely in memory', () => {
    const pcm = Buffer.alloc(6400); // 200ms at 16kHz 16-bit mono
    const wav = encodePcm16kToWav(pcm);
    expect(wav.length).toBe(44 + 6400);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(40)).toBe(6400);
  });

  it('manages standby vs active follow-up wake window cleanly in VoiceSessionManager', () => {
    localStore.updateData((d) => {
      d.guildConfig.guildId = '900000000000000012';
      d.guildConfig.voiceConsentMode = 'auto_with_opt_out';
      d.guildConfig.voiceWakeWordEnabled = true;
      d.guildConfig.voiceWakeWord = 'Hey Bot';
      d.guildConfig.voiceWakeWindowSeconds = 35;
      d.userConsents = [];
    });

    voiceSessionManager.clearWakeWindow(true, '900000000000000012', 'vc1', 'General VC');
    let status = voiceSessionManager.getStatus();
    expect(status.wakeWordEnabled).toBe(true);
    expect(status.wakeWordPhrase).toBe('Hey Bot');
    expect(status.wakeWordActive).toBe(false);

    // Triggering "Hey Bot" activates follow-up window
    voiceSessionManager.activateWakeWindow('Owner', 35, '900000000000000012', 'vc1', 'General VC');
    (voiceSessionManager as any).syncRuntimeStatus(
      'listening',
      '900000000000000012',
      'vc1',
      'General VC'
    );
    status = voiceSessionManager.getStatus();
    expect(status.wakeWordActive).toBe(true);
    expect(status.lastWakeTriggerBy).toBe('Owner');
    expect(status.wakeExpiresAt).toBeTruthy();

    // Dismissal returns immediately to standby
    voiceSessionManager.clearWakeWindow(true, '900000000000000012', 'vc1', 'General VC');
    status = voiceSessionManager.getStatus();
    expect(status.wakeWordActive).toBe(false);
    expect(status.wakeExpiresAt).toBeNull();
  });

  it('routes creator questions without imposing an identity or relationship', async () => {
    expect(OWNER_REGEX.test('who created you')).toBe(true);
    expect(classifyMessageIntent('who created you').intent).toBe('OWNER_IDENTITY');
    const response = 'My identity is configured by the server operator.';
    expect(guardBotIdentityText(response, { userInput: 'who are you?' })).toBe(response);
    const verified = await memoryService.resolveVerifiedIdentity(
      'fixture-guild',
      BOT_OWNER_ID,
      'Owner',
      []
    );
    expect(verified.isVerifiedOwner).toBe(true);
    expect(verified.ownerHandle).toBe('');
    expect(verified.identityBlock).toBeNull();
    const stranger = await memoryService.resolveVerifiedIdentity(
      'fixture-guild',
      'fixture-stranger',
      'Owner',
      []
    );
    expect(stranger.isVerifiedOwner).toBe(false);
  });

  it('persists wake-word voice config and auto-switches primary provider to working Gemini models on key activation', async () => {
    const app = await buildApp();
    await app.ready();

    const putVoice = await app.inject({
      method: 'PUT',
      url: '/api/v1/voice/900000000000000012',
      payload: {
        voiceWakeWordEnabled: true,
        voiceWakeWord: 'Hey Bot',
        voiceWakeWindowSeconds: 45,
        voiceConsentMode: 'auto_with_opt_out',
        voiceModel: 'gemini-3.1-flash-live-preview',
      },
    });
    expect(putVoice.statusCode).toBe(200);

    const getVoice = await app.inject({
      method: 'GET',
      url: '/api/v1/voice/900000000000000012',
    });
    expect(getVoice.statusCode).toBe(200);
    const voiceJson = JSON.parse(getVoice.payload);
    expect(voiceJson.config.voiceWakeWordEnabled).toBe(true);
    expect(voiceJson.config.voiceWakeWord).toBe('Hey Bot');
    expect(voiceJson.config.voiceWakeWindowSeconds).toBe(45);
    expect(voiceJson.config.voiceConsentMode).toBe('auto_with_opt_out');
    expect(voiceJson.config.voiceModel).toBe('gemini-3.1-flash-live-preview');

    // Simulate store previously using OpenRouter/Nemotron before adding a default Gemini key
    localStore.updateData((d) => {
      d.guildConfig.aiProviderConfig.providerName = 'openai';
      d.guildConfig.aiProviderConfig.fastModelId = 'nvidia/nemotron-3.5-lightning:free';
      d.guildConfig.aiProviderConfig.strongModelId = 'gemini-2.5-flash';
      d.guildConfig.aiProviderConfig.geminiModelId = 'gemini-2.5-flash-lite';
      d.guildConfig.aiProviderConfig.modelId = 'nvidia/nemotron-3.5-lightning:free';
    });

    const addCred = await app.inject({
      method: 'POST',
      url: '/api/v1/ai/credentials/900000000000000012',
      payload: {
        provider: 'gemini',
        label: 'Primary Gemini Test Key',
        apiKey: 'AIzaSyFakeTestKey900000000000000006',
        isDefault: true,
      },
    });
    expect(addCred.statusCode).toBe(201);

    const aiAfter = localStore.getData().guildConfig.aiProviderConfig;
    expect(aiAfter.providerName).toBe('gemini');
    expect(aiAfter.fastModelId).toBe('gemini-3.5-flash-lite');
    expect(aiAfter.strongModelId).toBe('gemini-3.8-flash');
    expect(aiAfter.geminiModelId).toBe('gemini-3.5-flash-lite');
    expect(aiAfter.voiceModelId).toBe('gemini-3.1-flash-live-preview');

    await app.close();
  });
});
