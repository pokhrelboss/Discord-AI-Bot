import type {
  ProviderGenerateResponse,
  ProviderMessage,
  StreamGenerateParams,
} from './geminiAdapter.js';

export interface OpenAIStreamParams extends StreamGenerateParams {
  baseUrl: string;
}

/**
 * High-speed OpenAI-compatible & OpenRouter SSE streaming client using native fetch connection pooling.
 */
export class OpenAICompatibleClient {
  public async generateStream(params: OpenAIStreamParams): Promise<ProviderGenerateResponse> {
    const baseUrl = (params.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const apiKey = params.apiKey;
    const model = params.model;
    const timeoutMs = params.timeoutMs ?? 15000;

    const fullMessages: ProviderMessage[] = [
      ...(params.systemInstruction.trim()
        ? [{ role: 'system' as const, content: params.systemInstruction }]
        : []),
      ...params.messages.filter((m) => m.role !== 'system' && m.content.trim().length > 0),
    ];

    const executeRequest = async (
      includeFastReasoningFlags: boolean
    ): Promise<ProviderGenerateResponse> => {
      const startTime = performance.now();
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = params.abortSignal
        ? AbortSignal.any([params.abortSignal, timeoutSignal])
        : timeoutSignal;

      const body: Record<string, any> = {
        model,
        messages: fullMessages,
        temperature: params.temperature ?? 0.7,
        max_tokens: params.maxTokens ?? 400,
        stream: true,
        stream_options: { include_usage: true },
      };

      // Suppress chain-of-thought on reasoning models when fast chat mode is desired
      if (
        includeFastReasoningFlags &&
        params.thinkingBudget === 0 &&
        baseUrl.includes('openrouter.ai')
      ) {
        body.reasoning = { exclude: true, effort: 'none' };
      }

      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Title': 'Discord AI Bot',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${errBody.slice(0, 300)}`);
      }

      if (!response.body) {
        throw new Error('Streaming response body unavailable');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      let ttftMs: number | null = null;
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;

          try {
            const parsed = JSON.parse(payload);
            const delta = parsed?.choices?.[0]?.delta?.content || '';
            if (delta) {
              if (ttftMs === null) {
                ttftMs = Math.round(performance.now() - startTime);
              }
              fullText += delta;
              if (params.onDelta) {
                params.onDelta(delta, fullText, ttftMs);
              }
            }
            if (parsed?.usage) {
              promptTokens = parsed.usage.prompt_tokens ?? promptTokens;
              completionTokens = parsed.usage.completion_tokens ?? completionTokens;
              totalTokens = parsed.usage.total_tokens ?? promptTokens + completionTokens;
            }
          } catch {
            // Skip malformed partial SSE lines safely
          }
        }
      }

      return {
        text: fullText.trim() || '...',
        model,
        tokens: {
          prompt: promptTokens,
          completion: completionTokens,
          total: totalTokens || promptTokens + completionTokens,
        },
        ttftMs,
      };
    };

    try {
      return await executeRequest(true);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (!params.abortSignal?.aborted && msg.includes('HTTP 400')) {
        return await executeRequest(false);
      }
      throw err;
    }
  }
}
