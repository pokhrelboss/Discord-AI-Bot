import { EventEmitter } from 'node:events';
import { GoogleGenAI, Modality, Session } from '@google/genai';

export type VoiceResponseStyle = 'natural' | 'concise' | 'playful' | 'staff_helper';

export interface GeminiLiveOptions {
  apiKey: string;
  model: string;
  voiceName?: string;
  voiceMode?: 'listen_only' | 'social' | 'push_to_talk';
  voiceResponseStyle?: VoiceResponseStyle;
  customVoicePrompt?: string;
  serverContextSummary?: string;
  systemExtra?: string;
}

export class GeminiLiveClient extends EventEmitter {
  private ai: GoogleGenAI;
  private options: GeminiLiveOptions;
  private session: Session | null = null;
  private resumptionHandle: string | undefined;
  private connectingPromise: Promise<Session> | null = null;
  private connected = false;

  constructor(options: GeminiLiveOptions) {
    super();
    this.options = options;
    this.ai = new GoogleGenAI({
      apiKey: options.apiKey,
      httpOptions: { apiVersion: 'v1beta' },
    });
  }

  public isConnected(): boolean {
    return this.connected && this.session !== null;
  }

  public async connect(): Promise<Session> {
    if (this.connected && this.session) {
      return this.session;
    }
    if (this.connectingPromise) {
      return this.connectingPromise;
    }

    const systemInstruction = [
      this.options.customVoicePrompt?.trim(),
      this.options.systemExtra?.trim(),
    ]
      .filter(Boolean)
      .join('\n\n');

    this.connectingPromise = this.ai.live
      .connect({
        model: this.options.model,
        config: {
          responseModalities: [Modality.AUDIO],
          ...(systemInstruction ? { systemInstruction } : {}),
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: this.options.voiceName || 'Puck',
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          sessionResumption: this.resumptionHandle ? { handle: this.resumptionHandle } : {},
        },
        callbacks: {
          onopen: () => {
            this.connected = true;
            this.emit('open');
          },
          onmessage: (msg) => {
            if (msg.sessionResumptionUpdate?.newHandle) {
              this.resumptionHandle = msg.sessionResumptionUpdate.newHandle;
            }
            if (msg.goAway) {
              this.emit('goAway', msg.goAway.timeLeft);
            }
            const sc = msg.serverContent;
            if (!sc) return;

            if (sc.interrupted) {
              this.emit('interrupted');
            }
            if (sc.inputTranscription?.text) {
              this.emit('transcript', { role: 'user', text: sc.inputTranscription.text });
            }
            if (sc.outputTranscription?.text) {
              this.emit('transcript', { role: 'model', text: sc.outputTranscription.text });
            }
            if (sc.modelTurn?.parts) {
              for (const part of sc.modelTurn.parts) {
                if (part.inlineData?.data && part.inlineData.mimeType?.includes('audio')) {
                  const pcmBuf = Buffer.from(part.inlineData.data, 'base64');
                  this.emit('audio', pcmBuf);
                }
              }
            }
            if (sc.turnComplete) {
              this.emit('turnComplete');
            }
          },
          onerror: (errEvent) => {
            this.emit('error', new Error(errEvent?.message || 'Gemini Live WebSocket error'));
          },
          onclose: () => {
            this.connected = false;
            this.session = null;
            this.emit('close');
          },
        },
      })
      .then((sess) => {
        this.session = sess;
        this.connected = true;
        this.connectingPromise = null;
        return sess;
      })
      .catch((err) => {
        this.connected = false;
        this.session = null;
        this.connectingPromise = null;
        throw err;
      });

    return this.connectingPromise;
  }

  public sendPcm16kChunk(pcm16kMono: Buffer): void {
    if (!this.session || !this.connected || pcm16kMono.length === 0) return;
    this.session.sendRealtimeInput({
      audio: {
        data: pcm16kMono.toString('base64'),
        mimeType: 'audio/pcm;rate=16000',
      },
    });
  }

  public endAudioTurn(): void {
    if (!this.session || !this.connected) return;
    this.session.sendRealtimeInput({ audioStreamEnd: true });
  }

  public sendSpeakerContext(speakerName: string, speakerId?: string): void {
    if (!this.session || !this.connected) return;
    this.session.sendClientContent({
      turns: [
        {
          role: 'user',
          parts: [
            {
              text: JSON.stringify({ speakerId: speakerId || null, speakerName }),
            },
          ],
        },
      ],
      turnComplete: false,
    });
  }

  public sendTextTurn(text: string): void {
    if (!this.session || !this.connected) return;
    this.session.sendClientContent({
      turns: [
        {
          role: 'user',
          parts: [{ text }],
        },
      ],
      turnComplete: true,
    });
  }

  /**
   * Pushes updated Discord server channels/roles/rules context into an active live voice session.
   */
  public sendServerContextUpdate(summary: string): void {
    this.options.serverContextSummary = summary;
    if (!this.session || !this.connected || !summary.trim()) return;
    this.session.sendClientContent({
      turns: [
        {
          role: 'user',
          parts: [
            {
              text: `[UPDATED SERVER INFO — DO NOT READ ALOUD UNLESS ASKED]:\n${summary.slice(0, 1400)}`,
            },
          ],
        },
      ],
      turnComplete: false,
    });
  }

  public close(): void {
    this.connected = false;
    try {
      this.session?.close();
    } catch {
      // ignored
    }
    this.session = null;
    this.connectingPromise = null;
  }
}
