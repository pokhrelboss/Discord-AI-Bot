import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getGeminiClient,
  transcribeShortAudioWav,
} from '../packages/ai/src/provider/geminiAdapter.js';
import { transcribeWakeUtterance } from '../apps/bot/src/voice/voiceTriggerDetector.js';

afterEach(() => vi.restoreAllMocks());
describe('Wake speech recognition', () => {
  it('allows 12 seconds for speech recognition and preserves the complete spoken request', async () => {
    const client = getGeminiClient('test-voice-transcription');
    const generate = vi.spyOn(client.models, 'generateContent').mockResolvedValue({
      text: 'Hey Bot, timeout Alex for ten minutes',
      candidates: [{ finishReason: 'STOP' }],
    } as any);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    expect(
      await transcribeWakeUtterance('test-voice-transcription', Buffer.alloc(6400))
    ).toMatchObject({ ok: true, transcript: 'Hey Bot, timeout Alex for ten minutes' });
    expect(timeout).toHaveBeenCalledWith(12000);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ config: expect.objectContaining({ maxOutputTokens: 128 }) })
    );
  });
  it('does not act on a truncated transcript or disguise provider errors as silence', async () => {
    const client = getGeminiClient('test-voice-transcription');
    const generate = vi.spyOn(client.models, 'generateContent').mockResolvedValue({
      text: 'Hey Bot, ban Alex',
      candidates: [{ finishReason: 'MAX_TOKENS' }],
    } as any);
    expect(await transcribeShortAudioWav('test-voice-transcription', 'test-audio')).toMatchObject({
      ok: false,
      transcript: '',
      error: 'Audio transcript was incomplete',
    });
    generate.mockRejectedValue(new Error('Recognition timed out'));
    expect(await transcribeShortAudioWav('test-voice-transcription', 'test-audio')).toMatchObject({
      ok: false,
      transcript: '',
      error: 'Recognition timed out',
    });
    expect(generate).toHaveBeenCalledTimes(4);
  });
  it('uses the first complete result and aborts the slower request without waiting for its timeout', async () => {
    const client = getGeminiClient('test-voice-transcription');
    let slowerSignal: AbortSignal | undefined;
    vi.spyOn(client.models, 'generateContent').mockImplementation(async (input: any) => {
      if (input.model === 'gemini-3.5-flash-lite') {
        slowerSignal = input.config.abortSignal;
        return await new Promise((_resolve, reject) =>
          input.config.abortSignal.addEventListener(
            'abort',
            () => reject(new Error('Cancelled slower recognizer')),
            { once: true }
          )
        );
      }
      return { text: 'Hey Bot, hello', candidates: [{ finishReason: 'STOP' }] } as any;
    });
    expect(await transcribeShortAudioWav('test-voice-transcription', 'test-audio')).toMatchObject({
      ok: true,
      transcript: 'Hey Bot, hello',
    });
    expect(slowerSignal?.aborted).toBe(true);
  });
  it('ignores an unavailable or incomplete recognizer when the other returns a complete transcript', async () => {
    const client = getGeminiClient('test-voice-transcription');
    vi.spyOn(client.models, 'generateContent').mockImplementation(async (input: any) => {
      if (input.model === 'gemini-3.1-flash-lite') throw new Error('Model unavailable');
      return {
        text: 'Hey Bot, timeout Alex for ten minutes, never mind',
        candidates: [{ finishReason: 'STOP' }],
      } as any;
    });
    expect(await transcribeShortAudioWav('test-voice-transcription', 'test-audio')).toMatchObject({
      ok: true,
      transcript: 'Hey Bot, timeout Alex for ten minutes, never mind',
    });
  });
});
