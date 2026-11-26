/**
 * Pure in-memory PCM audio format converters for Discord Voice <-> Gemini Live API.
 * Discord sends/receives 48 kHz signed 16-bit LE stereo PCM (960 frames / 20ms = 3840 bytes).
 * Gemini Live expects 16 kHz signed 16-bit LE mono PCM input and emits 24 kHz signed 16-bit LE mono PCM.
 * No temporary disk files or external ffmpeg subprocesses required.
 */

/**
 * Downsamples 48 kHz signed 16-bit LE Stereo PCM -> 16 kHz signed 16-bit LE Mono PCM (exact 3:1).
 */
export function downsample48kStereoTo16kMono(input: Buffer): Buffer {
  // Each stereo frame is 4 bytes (L: Int16LE, R: Int16LE). 3 stereo frames = 12 bytes -> 1 mono sample (2 bytes).
  const frameCount = Math.floor(input.length / 4);
  const outSamples = Math.floor(frameCount / 3);
  if (outSamples <= 0) return Buffer.alloc(0);

  const output = Buffer.allocUnsafe(outSamples * 2);
  for (let i = 0; i < outSamples; i++) {
    const baseFrame = i * 3;
    let acc = 0;
    for (let k = 0; k < 3; k++) {
      const byteIdx = (baseFrame + k) * 4;
      const left = input.readInt16LE(byteIdx);
      const right = input.readInt16LE(byteIdx + 2);
      acc += (left + right) * 0.5;
    }
    const avg = Math.max(-32768, Math.min(32767, Math.round(acc / 3)));
    output.writeInt16LE(avg, i * 2);
  }
  return output;
}

/**
 * Upsamples 24 kHz signed 16-bit LE Mono PCM -> 48 kHz signed 16-bit LE Stereo PCM (exact 1:2 linear interp).
 */
export function upsample24kMonoTo48kStereo(input: Buffer, volumePercent = 100): Buffer {
  const sampleCount = Math.floor(input.length / 2);
  if (sampleCount <= 0) return Buffer.alloc(0);

  const gain = Math.max(0, Math.min(2, volumePercent / 100));
  // 1 mono sample -> 2 stereo frames (8 bytes total)
  const output = Buffer.allocUnsafe(sampleCount * 8);

  for (let i = 0; i < sampleCount; i++) {
    const s0 = input.readInt16LE(i * 2);
    const s1 = i + 1 < sampleCount ? input.readInt16LE((i + 1) * 2) : s0;
    const mid = Math.round((s0 + s1) * 0.5);

    const v0 = Math.max(-32768, Math.min(32767, Math.round(s0 * gain)));
    const v1 = Math.max(-32768, Math.min(32767, Math.round(mid * gain)));

    const outOffset = i * 8;
    output.writeInt16LE(v0, outOffset);
    output.writeInt16LE(v0, outOffset + 2);
    output.writeInt16LE(v1, outOffset + 4);
    output.writeInt16LE(v1, outOffset + 6);
  }

  return output;
}

/**
 * Computes normalized RMS energy [0..1] for signed 16-bit LE PCM audio.
 */
export function computePcmRms(pcm16Le: Buffer): number {
  const samples = Math.floor(pcm16Le.length / 2);
  if (samples === 0) return 0;

  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const normalized = pcm16Le.readInt16LE(i * 2) / 32768;
    sumSq += normalized * normalized;
  }
  return Math.sqrt(sumSq / samples);
}
