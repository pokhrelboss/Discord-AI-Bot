import { localStore, LocalTelemetryTrace } from '@discord-ai/db';

export interface SpanCollector {
  eventReceivedMs: number;
  routeCompleteMs?: number;
  retrievalDoneMs?: number;
  modelRequestStartMs?: number;
  firstTokenMs?: number;
  firstResponseVisibleMs?: number;
  responseCompleteMs?: number;
}

export function createSpanCollector(): SpanCollector {
  return {
    eventReceivedMs: performance.now(),
  };
}

export function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1)
  );
  return Math.round(sortedValues[idx]!);
}

export function recordTraceTelemetry(trace: LocalTelemetryTrace): void {
  localStore.updateDataDeferred((data) => {
    if (!data.telemetryTraces) data.telemetryTraces = [];
    data.telemetryTraces.push(trace);
    if (data.telemetryTraces.length > 200) {
      data.telemetryTraces = data.telemetryTraces.slice(-200);
    }
  });
}

export interface AggregatedLatencyBucket {
  count: number;
  errorCount: number;
  p50TtftMs: number;
  p95TtftMs: number;
  p50TotalMs: number;
  p95TotalMs: number;
  p50FirstVisibleMs: number;
  p95FirstVisibleMs: number;
}

function summarizeBucket(traces: LocalTelemetryTrace[]): AggregatedLatencyBucket {
  const ttfts = traces
    .map((t) => t.spans.ttftMs)
    .filter((v): v is number => typeof v === 'number' && v >= 0)
    .sort((a, b) => a - b);

  const firstVisibles = traces
    .map((t) => t.spans.firstVisibleMs)
    .filter((v): v is number => typeof v === 'number' && v >= 0)
    .sort((a, b) => a - b);

  const totals = traces
    .map((t) => t.spans.totalMs)
    .filter((v) => typeof v === 'number' && v >= 0)
    .sort((a, b) => a - b);

  return {
    count: traces.length,
    errorCount: traces.filter((t) => !t.success).length,
    p50TtftMs: percentile(ttfts, 50),
    p95TtftMs: percentile(ttfts, 95),
    p50TotalMs: percentile(totals, 50),
    p95TotalMs: percentile(totals, 95),
    p50FirstVisibleMs: percentile(firstVisibles, 50),
    p95FirstVisibleMs: percentile(firstVisibles, 95),
  };
}

export function aggregateTelemetry(traces: LocalTelemetryTrace[]) {
  const valid = traces.filter((t) => t.path !== 'ignored');
  const byModel: Record<string, AggregatedLatencyBucket> = {};
  const byPath: Record<string, AggregatedLatencyBucket> = {};
  const byChannel: Record<string, AggregatedLatencyBucket> = {};
  const byTier: Record<string, AggregatedLatencyBucket> = {};

  const group = (
    keyFn: (t: LocalTelemetryTrace) => string,
    target: Record<string, AggregatedLatencyBucket>
  ) => {
    const groups = new Map<string, LocalTelemetryTrace[]>();
    for (const t of valid) {
      const k = keyFn(t) || 'unknown';
      const arr = groups.get(k) || [];
      arr.push(t);
      groups.set(k, arr);
    }
    for (const [k, items] of groups.entries()) {
      target[k] = summarizeBucket(items);
    }
  };

  group((t) => t.model, byModel);
  group((t) => t.path, byPath);
  group((t) => t.channelId, byChannel);
  group((t) => t.modelTier || 'fast', byTier);

  return {
    overall: summarizeBucket(valid),
    byModel,
    byPath,
    byChannel,
    byTier,
    recent: traces.slice(-50).reverse(),
  };
}
