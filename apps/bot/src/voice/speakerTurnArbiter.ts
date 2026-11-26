export interface VoiceTurnContextEntry {
  speakerId: string;
  speakerName: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
}

export interface ArbiterConfig {
  cooldownMs: number;
  maxSessionTurns: number;
  bargeInHoldMs: number;
}

/**
 * Coordinates multi-user Discord voice turns safely:
 * - Prevents overlapping simultaneous speakers from interleaving into one model audio stream
 * - Gates out bot self-echo unless sustained opted-in speech triggers barge-in
 * - Keeps transient session-only speaker memory isolated from staff-only KB/tickets
 */
export class SpeakerTurnArbiter {
  private activeSpeakerId: string | null = null;
  private activeSpeakerName: string | null = null;
  private activeStartedAt = 0;
  private lastReplyCompletedAt = 0;
  private isBotSpeaking = false;
  private suppressedSpeechSince = 0;
  private sessionTurns: VoiceTurnContextEntry[] = [];
  private config: ArbiterConfig;

  constructor(config: Partial<ArbiterConfig> = {}) {
    this.config = {
      cooldownMs: config.cooldownMs ?? 800,
      maxSessionTurns: config.maxSessionTurns ?? 6,
      bargeInHoldMs: config.bargeInHoldMs ?? 240,
    };
  }

  public setConfig(config: Partial<ArbiterConfig>): void {
    if (config.cooldownMs !== undefined) this.config.cooldownMs = config.cooldownMs;
    if (config.maxSessionTurns !== undefined) this.config.maxSessionTurns = config.maxSessionTurns;
    if (config.bargeInHoldMs !== undefined) this.config.bargeInHoldMs = config.bargeInHoldMs;
  }

  public setBotSpeaking(speaking: boolean): void {
    this.isBotSpeaking = speaking;
    if (!speaking) {
      this.lastReplyCompletedAt = Date.now();
      this.suppressedSpeechSince = 0;
    }
  }

  public getIsBotSpeaking(): boolean {
    return this.isBotSpeaking;
  }

  public getActiveSpeaker(): { userId: string; displayName: string } | null {
    if (!this.activeSpeakerId || !this.activeSpeakerName) return null;
    return { userId: this.activeSpeakerId, displayName: this.activeSpeakerName };
  }

  /**
   * Attempts to acquire speaking floor for a given user.
   * Returns `{ allowed: true, bargeIn: true }` if opted-in user interrupts bot playback cleanly.
   */
  public tryAcquireTurn(
    userId: string,
    displayName: string,
    isOptedIn: boolean,
    rmsEnergy = 0
  ): { allowed: boolean; bargeIn: boolean; reason: string } {
    if (!isOptedIn) {
      return { allowed: false, bargeIn: false, reason: 'user_not_opted_in' };
    }

    const now = Date.now();

    // Gate bot's own playback unless strong human speech is sustained (barge-in)
    if (this.isBotSpeaking) {
      if (rmsEnergy < 0.025) {
        this.suppressedSpeechSince = 0;
        return { allowed: false, bargeIn: false, reason: 'echo_guard' };
      }
      if (this.suppressedSpeechSince === 0) {
        this.suppressedSpeechSince = now;
        if (this.config.bargeInHoldMs > 0) {
          return { allowed: false, bargeIn: false, reason: 'barge_in_pending' };
        }
      }
      if (now - this.suppressedSpeechSince < this.config.bargeInHoldMs) {
        return { allowed: false, bargeIn: false, reason: 'barge_in_verifying' };
      }
      // Confirmed barge-in
      this.activeSpeakerId = userId;
      this.activeSpeakerName = displayName;
      this.activeStartedAt = now;
      this.suppressedSpeechSince = 0;
      return { allowed: true, bargeIn: true, reason: 'barge_in_granted' };
    }

    // Cooldown right after reply finished to avoid clipped trailing echo
    if (now - this.lastReplyCompletedAt < 250 && this.activeSpeakerId === null) {
      return { allowed: false, bargeIn: false, reason: 'post_speech_echo_cooldown' };
    }

    // If another speaker actively holds the floor (within 15s cap), reject overlap cleanly
    if (this.activeSpeakerId && this.activeSpeakerId !== userId) {
      if (now - this.activeStartedAt < 15_000) {
        return { allowed: false, bargeIn: false, reason: 'another_speaker_active' };
      }
    }

    this.activeSpeakerId = userId;
    this.activeSpeakerName = displayName;
    if (!this.activeStartedAt) this.activeStartedAt = now;

    return { allowed: true, bargeIn: false, reason: 'acquired' };
  }

  public releaseTurn(userId?: string): void {
    if (!userId || this.activeSpeakerId === userId) {
      this.activeSpeakerId = null;
      this.activeSpeakerName = null;
      this.activeStartedAt = 0;
    }
  }

  public recordTurnTranscript(entry: Omit<VoiceTurnContextEntry, 'timestamp'>): void {
    if (!entry.text.trim()) return;
    this.sessionTurns.push({
      ...entry,
      timestamp: Date.now(),
    });
    if (this.sessionTurns.length > this.config.maxSessionTurns) {
      this.sessionTurns = this.sessionTurns.slice(-this.config.maxSessionTurns);
    }
  }

  public getRecentSessionSummary(): VoiceTurnContextEntry[] {
    return [...this.sessionTurns];
  }

  public clearSession(): void {
    this.activeSpeakerId = null;
    this.activeSpeakerName = null;
    this.activeStartedAt = 0;
    this.isBotSpeaking = false;
    this.suppressedSpeechSince = 0;
    this.sessionTurns = [];
  }
}
