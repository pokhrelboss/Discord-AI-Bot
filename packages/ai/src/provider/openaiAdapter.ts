import { aiOrchestrator } from './aiOrchestrator.js';
import type { GenerateOptions, GenerateResult } from './aiOrchestrator.js';

export type { GenerateOptions, GenerateResult };
export { OpenAICompatibleClient, type OpenAIStreamParams } from './openaiCompatibleClient.js';

/**
 * Backward-compatible OpenAIAdapter class delegating cleanly to the unified AiOrchestrator
 * (which automatically handles fast-path routing, Gemini SDK, streaming, and OpenAI/OpenRouter fallback).
 */
export class OpenAIAdapter {
  async generate(options: GenerateOptions): Promise<GenerateResult> {
    return aiOrchestrator.generate(options);
  }

  async generateStream(
    options: GenerateOptions,
    onDelta?: (delta: string, fullText: string, ttftMs: number) => void
  ): Promise<GenerateResult> {
    return aiOrchestrator.generateStream(options, onDelta);
  }
}
