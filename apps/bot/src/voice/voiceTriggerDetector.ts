import { transcribeShortAudioWav } from '@discord-ai/ai';

export interface WakePhraseMatch {
  triggered: boolean;
  commandText: string;
  isDismissal: boolean;
}

const DISMISSAL_REGEX =
  /\b(?:stop\s+listening|go\s+to\s+sleep|sleep\s+mode|bye\s+bot|goodbye\s+bot|mute\s+yourself|stop\s+bot|never\s*mind)\b/i;

const DEFAULT_WAKE_VARIANTS =
  /(?:^|\b)(?:(?:hey|hi|yo|ok|okay|ay|he|a)\s+(?:bot|assistant)(?:\s+ai)?|bot\s+ai)(?:[\s,!?.:-]+(.*))?$/i;

/**
 * Encodes 16kHz 16-bit mono PCM bytes into an in-memory RIFF WAV buffer (never touches disk).
 */
export function encodePcm16kToWav(pcm16kMono: Buffer): Buffer {
  const sampleRate = 16000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcm16kMono.length;

  const wav = Buffer.allocUnsafe(44 + dataSize);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16); // PCM subchunk size
  wav.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  wav.writeUInt16LE(numChannels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(bitsPerSample, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataSize, 40);
  pcm16kMono.copy(wav, 44);
  return wav;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Checks if a short voice transcript contains the configured wake phrase (e.g. "Hey Bot")
 * or a verbal dismissal ("stop listening", "bye bot").
 */
export function matchesWakePhrase(
  transcript: string,
  configuredWakePhrase = 'Hey Bot'
): WakePhraseMatch {
  const raw = (transcript || '').trim();
  if (!raw) {
    return { triggered: false, commandText: '', isDismissal: false };
  }

  if (DISMISSAL_REGEX.test(raw)) {
    return { triggered: false, commandText: '', isDismissal: true };
  }

  const normalizedPhrase = (configuredWakePhrase || 'Hey Bot').trim().replace(/\s+/g, ' ');

  if (normalizedPhrase) {
    const tokens = normalizedPhrase
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    if (tokens.length > 0) {
      const customPattern = new RegExp(
        `(?:^|\\b)${tokens.map(escapeRegex).join('[\\s,.-]+')}(?:[\\s,!?.:-]+(.*))?$`,
        'i'
      );
      const customMatch = raw.match(customPattern);
      if (customMatch) {
        return {
          triggered: true,
          commandText: (customMatch[1] || '').trim(),
          isDismissal: false,
        };
      }
    }
  }

  // Tolerant phonetic/ASR matching when default "Hey Bot" (or a bot-based phrase) is active
  if (!normalizedPhrase || /bot/i.test(normalizedPhrase)) {
    const fuzzyMatch = raw.match(DEFAULT_WAKE_VARIANTS);
    if (fuzzyMatch) {
      return {
        triggered: true,
        commandText: (fuzzyMatch[1] || '').trim(),
        isDismissal: false,
      };
    }
  }

  return { triggered: false, commandText: '', isDismissal: false };
}

/**
 * Fast low-cost speech transcription in RAM using Gemini 3.5 Flash-Lite so VC chatter
 * never spins up a billing-heavy Gemini Live audio turn unless the wake phrase is spoken.
 */
export async function transcribeWakeUtterance(
  apiKey: string,
  pcm16kMono: Buffer
): Promise<{ ok: boolean; transcript: string; error?: string }> {
  if (!apiKey) {
    return { ok: false, transcript: '' };
  }
  if (pcm16kMono.length < 3200) return { ok: false, transcript: '' };

  const wavBase64 = encodePcm16kToWav(pcm16kMono).toString('base64');
  return transcribeShortAudioWav(apiKey, wavBase64);
}
