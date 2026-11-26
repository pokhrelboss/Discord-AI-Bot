import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const botRequire = createRequire(path.resolve('apps/bot/package.json'));
const { OpusEncoder } = botRequire('@discordjs/opus');
const prism = botRequire('prism-media');

describe('Discord native audio codec', () => {
  it('uses native Opus and round-trips a stereo voice frame', () => {
    const codec = new OpusEncoder(48000, 2);
    const packet = codec.encode(Buffer.alloc(960 * 2 * 2));
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    expect(prism.opus.Decoder.type).toBe('@discordjs/opus');
    expect(codec.decode(packet).length).toBe(3840);
    decoder.destroy();
  });

  it('reports malformed packets as a stream error without aborting the process', async () => {
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    const failure = new Promise<Error>((resolve) => decoder.once('error', resolve));
    decoder.end(Buffer.from([255]));
    expect(await failure).toBeInstanceOf(Error);
    decoder.destroy();
  });
});
