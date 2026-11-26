import { localStore } from '@discord-ai/db';

export interface DiscordEditableMessage {
  id: string;
  edit(options: { content: string; allowedMentions?: any }): Promise<any>;
}

export interface DiscordSendableTarget {
  reply(options: { content: string; allowedMentions?: any }): Promise<DiscordEditableMessage>;
}

export interface DiscordFollowupTarget {
  send(options: { content: string; allowedMentions?: any }): Promise<DiscordEditableMessage>;
}

export interface StreamerOptions {
  streamingEnabled?: boolean;
  initialDelayMs?: number;
  updateIntervalMs?: number;
  minChunkChars?: number;
  maxMessageLength?: number;
  allowedMentions?: any;
}

const DEFAULT_MAX_LEN = 1950;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Counts triple-backtick code fences in a string segment and returns the language
 * tag of the currently open fence (or null if all fences are closed).
 */
export function getOpenCodeFenceLang(text: string): string | null {
  const lines = text.split('\n');
  let openLang: string | null = null;
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('```')) {
      if (openLang !== null) {
        openLang = null;
      } else {
        openLang = trimmed.slice(3).trim();
      }
    }
  }
  return openLang;
}

/**
 * Splits long Markdown content into Discord-safe chunks (<= maxLen) preserving
 * paragraphs, line breaks, and code fences cleanly across message boundaries.
 */
export function splitDiscordMarkdown(rawText: string, maxLen = DEFAULT_MAX_LEN): string[] {
  const normalized = (rawText || '').trim();
  if (!normalized) return [''];
  if (normalized.length <= maxLen) {
    // Ensure balanced code fence even on single chunk
    const openLang = getOpenCodeFenceLang(normalized);
    if (openLang !== null && normalized.length + 4 <= 2000) {
      return [`${normalized}\n\`\`\``];
    }
    return [normalized];
  }

  const chunks: string[] = [];
  let remaining = normalized;
  const safeMax = Math.max(200, Math.min(maxLen, 1980));

  while (remaining.length > safeMax) {
    // Reserve space for closing ``` in case we split inside a code fence
    const searchCeiling = safeMax - 6;
    const window = remaining.slice(0, searchCeiling);
    const minSearchIdx = Math.floor(searchCeiling * 0.4);

    let splitIdx = -1;

    // 1. Prefer paragraph boundary (\n\n)
    const paraIdx = window.lastIndexOf('\n\n');
    if (paraIdx >= minSearchIdx) {
      splitIdx = paraIdx + 2;
    }

    // 2. Fallback to newline boundary (\n)
    if (splitIdx === -1) {
      const nlIdx = window.lastIndexOf('\n');
      if (nlIdx >= minSearchIdx) {
        splitIdx = nlIdx + 1;
      }
    }

    // 3. Fallback to sentence boundary
    if (splitIdx === -1) {
      const sentenceMatches = Array.from(window.matchAll(/[.!?]\s+/g));
      const lastSentence = sentenceMatches[sentenceMatches.length - 1];
      if (lastSentence && lastSentence.index !== undefined && lastSentence.index >= minSearchIdx) {
        splitIdx = lastSentence.index + lastSentence[0].length;
      }
    }

    // 4. Fallback to space boundary
    if (splitIdx === -1) {
      const spaceIdx = window.lastIndexOf(' ');
      if (spaceIdx >= minSearchIdx) {
        splitIdx = spaceIdx + 1;
      }
    }

    // 5. Hard slice if unbroken token
    if (splitIdx <= 0) {
      splitIdx = searchCeiling;
    }

    let chunk = remaining.slice(0, splitIdx).trimEnd();
    let rest = remaining.slice(splitIdx).trimStart();

    const openLang = getOpenCodeFenceLang(chunk);
    if (openLang !== null) {
      chunk = `${chunk}\n\`\`\``;
      rest = `\`\`\`${openLang}\n${rest}`;
    }

    if (chunk.length > 0) {
      chunks.push(chunk);
    }
    remaining = rest;
  }

  if (remaining.length > 0) {
    const tailOpen = getOpenCodeFenceLang(remaining);
    if (tailOpen !== null && remaining.length + 4 <= 2000) {
      remaining = `${remaining}\n\`\`\``;
    }
    chunks.push(remaining);
  }

  return chunks;
}

/**
 * Formats an in-progress streaming preview safely under Discord's length cap
 * while temporarily closing open code fences so live Markdown never glitches.
 */
export function formatStreamingPreview(rawText: string, maxLen = DEFAULT_MAX_LEN): string {
  const cap = Math.max(120, Math.min(maxLen - 14, 1940));
  let slice = rawText.trimStart();
  if (slice.length > cap) {
    const window = slice.slice(0, cap);
    const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
    slice = (cut > Math.floor(cap * 0.6) ? window.slice(0, cut) : window).trimEnd();
  }
  const openLang = getOpenCodeFenceLang(slice);
  if (openLang !== null) {
    return `${slice}\n\`\`\`\n▍`;
  }
  return `${slice} ▍`;
}

/**
 * Serializes all Discord message replies and edits onto a strict FIFO promise chain.
 * Guarantees at most one primary reply message, no out-of-order edit overwrites,
 * automatic rate-limit retries, and complete final delivery.
 */
export class DiscordMessageStreamer {
  private chain: Promise<void> = Promise.resolve();
  private primaryMessage: DiscordEditableMessage | null = null;
  private latestText = '';
  private lastSentContent = '';
  private finalized = false;
  private aborted = false;
  private lastEmitAt = 0;
  private readonly startedAt = Date.now();
  private readonly streamingEnabled: boolean;
  private readonly initialDelayMs: number;
  private readonly updateIntervalMs: number;
  private readonly minChunkChars: number;
  private readonly maxMessageLength: number;
  private readonly allowedMentions: any;
  private flushScheduled = false;

  constructor(
    private readonly replyTarget: DiscordSendableTarget,
    options: StreamerOptions = {}
  ) {
    this.streamingEnabled = options.streamingEnabled ?? true;
    this.initialDelayMs = Math.max(150, options.initialDelayMs ?? 500);
    this.updateIntervalMs = Math.max(250, options.updateIntervalMs ?? 850);
    this.minChunkChars = Math.max(16, options.minChunkChars ?? 48);
    this.maxMessageLength = Math.max(
      400,
      Math.min(options.maxMessageLength ?? DEFAULT_MAX_LEN, 1980)
    );
    this.allowedMentions = options.allowedMentions ?? { repliedUser: false };
  }

  private async executeWithRetry<T>(opName: string, fn: () => Promise<T>): Promise<T> {
    let lastErr: any;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        lastErr = err;
        const status = Number(err?.status ?? err?.httpStatus ?? err?.code ?? 0);
        const retryAfterSec = Number(
          err?.rawError?.retry_after ?? err?.retryAfter ?? err?.retry_after ?? 0
        );
        const isRateLimit = status === 429 || retryAfterSec > 0;
        const isTransient =
          status >= 500 || err?.code === 'ECONNRESET' || err?.code === 'ETIMEDOUT';

        if (attempt < 3 && (isRateLimit || isTransient)) {
          localStore.recordMessagingMetric({ rateLimitRetries: isRateLimit ? 1 : 0 });
          const waitMs = Math.min(
            5000,
            isRateLimit && retryAfterSec > 0 ? Math.ceil(retryAfterSec * 1000) + 100 : attempt * 450
          );
          await sleep(waitMs);
          continue;
        }
        break;
      }
    }

    localStore.appendErrorLog({
      source: isRateLimitError(lastErr) ? 'discord_rate_limit' : 'bot',
      level: 'warn',
      code: opName,
      message: lastErr?.message || `Discord REST ${opName} failed`,
    });
    throw lastErr;
  }

  public onDelta(fullText: string): void {
    if (!this.streamingEnabled || this.finalized || this.aborted) return;
    this.latestText = fullText;

    const now = Date.now();
    if (fullText.trim().length < this.minChunkChars) return;
    if (!this.primaryMessage && now - this.startedAt < this.initialDelayMs) return;
    if (this.primaryMessage && now - this.lastEmitAt < this.updateIntervalMs) return;
    if (this.flushScheduled) return;

    this.flushScheduled = true;
    this.lastEmitAt = now;

    this.chain = this.chain
      .then(async () => {
        this.flushScheduled = false;
        if (this.finalized || this.aborted) return;
        const preview = formatStreamingPreview(this.latestText, this.maxMessageLength);
        if (!preview.trim() || preview === this.lastSentContent) return;

        if (!this.primaryMessage) {
          this.primaryMessage = await this.executeWithRetry('STREAM_INITIAL_REPLY', () =>
            this.replyTarget.reply({
              content: preview,
              allowedMentions: this.allowedMentions,
            })
          );
          this.lastSentContent = preview;
        } else {
          await this.executeWithRetry('STREAM_EDIT', () =>
            this.primaryMessage!.edit({
              content: preview,
              allowedMentions: this.allowedMentions,
            })
          );
          this.lastSentContent = preview;
          localStore.recordMessagingMetric({ streamEditsPerformed: 1 });
        }
      })
      .catch((err) => {
        this.flushScheduled = false;
        localStore.recordMessagingMetric(
          { failedMessageEdits: 1 },
          err?.message || 'Streaming preview failed'
        );
      });
  }

  public async finalize(
    finalText: string,
    followupChannel?: DiscordFollowupTarget
  ): Promise<{ chunksSent: number; editedPrimary: boolean }> {
    this.finalized = true;
    const cleanFinal = (finalText || '').trim();
    this.latestText = cleanFinal;
    let chunksSent = 0;
    let editedPrimary = false;

    const task = this.chain.then(async () => {
      if (this.aborted) return;
      if (!cleanFinal) return;

      const chunks = splitDiscordMarkdown(cleanFinal, this.maxMessageLength);
      const firstChunk = chunks[0] || cleanFinal.slice(0, this.maxMessageLength);

      if (this.primaryMessage) {
        if (firstChunk !== this.lastSentContent) {
          try {
            await this.executeWithRetry('FINAL_EDIT', () =>
              this.primaryMessage!.edit({
                content: firstChunk,
                allowedMentions: this.allowedMentions,
              })
            );
            this.lastSentContent = firstChunk;
            editedPrimary = true;
            localStore.recordMessagingMetric({ streamEditsPerformed: 1 });
          } catch {
            // If primary message was manually deleted during streaming, send cleanly once
            localStore.recordMessagingMetric({ failedMessageEdits: 1 });
            this.primaryMessage = await this.executeWithRetry('FINAL_RECOVERY_REPLY', () =>
              this.replyTarget.reply({
                content: firstChunk,
                allowedMentions: this.allowedMentions,
              })
            );
            this.lastSentContent = firstChunk;
          }
        } else {
          editedPrimary = true;
        }
      } else {
        this.primaryMessage = await this.executeWithRetry('FINAL_REPLY', () =>
          this.replyTarget.reply({
            content: firstChunk,
            allowedMentions: this.allowedMentions,
          })
        );
        this.lastSentContent = firstChunk;
      }
      chunksSent = 1;

      for (let i = 1; i < chunks.length; i++) {
        const part = chunks[i]!;
        if (!part.trim()) continue;
        await this.executeWithRetry('SPLIT_FOLLOWUP_SEND', async () => {
          if (followupChannel && typeof followupChannel.send === 'function') {
            await followupChannel.send({
              content: part,
              allowedMentions: { parse: [] },
            });
          } else {
            await this.replyTarget.reply({
              content: part,
              allowedMentions: { parse: [] },
            });
          }
        });
        chunksSent += 1;
        if (i + 1 < chunks.length) {
          await sleep(150);
        }
      }

      localStore.recordMessagingMetric({
        totalResponsesSent: 1,
        splitMessagesSent: Math.max(0, chunksSent - 1),
      });
    });

    this.chain = task.catch((err) => {
      localStore.recordMessagingMetric(
        { failedMessageEdits: 1 },
        err?.message || 'Finalize delivery error'
      );
    });

    await this.chain;
    return { chunksSent, editedPrimary };
  }

  public abort(): void {
    this.aborted = true;
    this.finalized = true;
  }

  public getPrimaryMessageId(): string | null {
    return this.primaryMessage?.id ?? null;
  }
}

function isRateLimitError(err: any): boolean {
  if (!err) return false;
  const status = Number(err?.status ?? err?.httpStatus ?? err?.code ?? 0);
  return status === 429 || Number(err?.rawError?.retry_after ?? err?.retryAfter ?? 0) > 0;
}
