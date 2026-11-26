'use client';

import { useEffect, useState } from 'react';
import { BarChart3, Clock, DollarSign, RefreshCw, Zap, Activity, Database } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { fetchOverview, fetchPerformanceAnalytics, apiClient, getActiveGuildId } from '@/lib/api';

export default function AnalyticsPage() {
  const [overview, setOverview] = useState<any>(null);
  const [aiUsage, setAiUsage] = useState<any>(null);
  const [perf, setPerf] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  async function loadData() {
    setLoading(true);
    try {
      const gid = await getActiveGuildId();
      const [ov, usageRes, perfRes] = await Promise.all([
        fetchOverview(gid),
        apiClient
          .get('/api/v1/ai/usage', { params: { guildId: gid, days: 7 } })
          .then((r) => r.data)
          .catch(() => null),
        fetchPerformanceAnalytics().catch(() => null),
      ]);
      setOverview(ov);
      setAiUsage(usageRes);
      setPerf(perfRes);
    } catch (err) {
      console.error('Failed to load analytics', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const overall = perf?.overall || {
    count: 0,
    p50TtftMs: 0,
    p95TtftMs: 0,
    p50TotalMs: 0,
    p95TotalMs: 0,
  };
  const pathData = Object.entries(perf?.byPath || {}).map(([pathName, stats]: any) => ({
    name: pathName,
    p50Ttft: stats.p50TtftMs,
    p95Total: stats.p95TotalMs,
    count: stats.count,
  }));

  const totalTokens = aiUsage?.summary?.totalTokens || overview?.aiTokensToday || 0;
  const totalCost = aiUsage?.summary?.totalCostUSD || overview?.aiCostTodayUSD || 0;

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-indigo-400" />
            Latency Percentiles & Performance Analytics
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Understand response speed, model usage, and reliability across your server.
          </p>
        </div>
        <button
          onClick={loadData}
          disabled={loading}
          className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Analytics</span>
        </button>
      </div>

      {/* Latency & Usage KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Median TTFT (p50)</span>
            <Zap className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-3 font-mono">
            {loading ? '...' : `${overall.p50TtftMs} ms`}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">p95 TTFT: {overall.p95TtftMs} ms</div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Median Total (p50)</span>
            <Clock className="w-4 h-4 text-blue-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-3 font-mono">
            {loading ? '...' : `${overall.p50TotalMs} ms`}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">p95 Total: {overall.p95TotalMs} ms</div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Tokens (7 Days)</span>
            <Activity className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-3 font-mono">
            {loading ? '...' : totalTokens.toLocaleString()}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">Measured traces: {overall.count}</div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Estimated Spend (7d)</span>
            <DollarSign className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white mt-3 font-mono">
            ${loading ? '...' : totalCost.toFixed(4)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            Monthly Cap: ${overview?.budget?.monthlyCeiling || 100}.00
          </div>
        </div>
      </div>

      {/* System Health & Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-zinc-900/40 border border-zinc-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white mb-4">
            Latency Breakdown by Pipeline Path (ms)
          </h2>
          {pathData.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-zinc-500">
              Send messages or run AI playground tests to populate path latency metrics.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pathData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis dataKey="name" stroke="#a1a1aa" fontSize={11} />
                  <YAxis stroke="#a1a1aa" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#09090b',
                      border: '1px solid #27272a',
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="p50Ttft"
                    name="p50 TTFT (ms)"
                    fill="#6366f1"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="p95Total"
                    name="p95 Total (ms)"
                    fill="#3b82f6"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-400" />
            Runtime & Circuit Health
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">Active Provider</span>
              <span className="font-mono text-white">{perf?.activeProvider || '—'}</span>
            </div>
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">Fast / Strong Model</span>
              <span className="font-mono text-indigo-300 truncate max-w-[180px]">
                {perf?.activeModel || '—'} / {perf?.strongModel || '—'}
              </span>
            </div>
            {perf?.byTier && (
              <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
                <span className="text-zinc-400">Tier p50 (Fast vs Strong)</span>
                <span className="font-mono text-zinc-200">
                  {perf.byTier.fast?.p50TotalMs ?? 0}ms ({perf.byTier.fast?.count ?? 0}) /{' '}
                  {perf.byTier.strong?.p50TotalMs ?? 0}ms ({perf.byTier.strong?.count ?? 0})
                </span>
              </div>
            )}
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">Gemini Circuit Breaker</span>
              <span className="font-mono text-emerald-400">
                {perf?.providerHealth?.geminiBreaker || 'closed'}
              </span>
            </div>
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">OpenAI/OR Breaker</span>
              <span className="font-mono text-emerald-400">
                {perf?.providerHealth?.openaiBreaker || 'closed'}
              </span>
            </div>
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">Storage Mode</span>
              <span className="font-mono text-zinc-200">
                {perf?.dbHealth?.available ? 'PostgreSQL + Cache' : 'Fast LocalStore (DB Offline)'}
              </span>
            </div>
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">Discord Replies / Edits</span>
              <span className="font-mono text-zinc-200">
                {perf?.messagingMetrics?.totalResponsesSent ?? 0} /{' '}
                {perf?.messagingMetrics?.streamEditsPerformed ?? 0}
              </span>
            </div>
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">Duplicates Blocked / Retries</span>
              <span className="font-mono text-amber-300">
                {perf?.messagingMetrics?.duplicateEventsBlocked ?? 0} /{' '}
                {perf?.messagingMetrics?.rateLimitRetries ?? 0}
              </span>
            </div>
            <div className="flex justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-zinc-400">Failed Edits / API Errors</span>
              <span className="font-mono text-rose-300">
                {perf?.messagingMetrics?.failedMessageEdits ?? 0} /{' '}
                {perf?.messagingMetrics?.apiErrors ?? 0}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Trace Explorer */}
      <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">
            Trace Explorer (No Secrets / Redacted)
          </h2>
          <span className="text-xs font-mono text-zinc-400">
            {perf?.recent?.length || 0} trace(s)
          </span>
        </div>

        {!perf?.recent?.length ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No traces captured yet. Chat in #general or run AI tests to populate telemetry traces.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80 max-h-96 overflow-y-auto">
            {perf.recent.map((tr: any) => (
              <div
                key={tr.id}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-zinc-900/30"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`w-2 h-2 rounded-full ${tr.success ? 'bg-emerald-400' : 'bg-rose-400'}`}
                  />
                  <span className="font-mono text-indigo-300 bg-zinc-950 px-2 py-0.5 rounded border border-zinc-800">
                    {tr.path}
                  </span>
                  <span className="text-zinc-300 font-medium">{tr.intent}</span>
                  <span className="font-mono text-zinc-500">{tr.model}</span>
                </div>
                <div className="flex items-center gap-4 font-mono text-[11px] text-zinc-400">
                  <span>route:{tr.spans?.routeMs}ms</span>
                  <span>kb:{tr.spans?.retrievalMs}ms</span>
                  <span className="text-blue-400">ttft:{tr.spans?.ttftMs ?? '—'}ms</span>
                  <span className="text-white">total:{tr.spans?.totalMs}ms</span>
                  <span>{tr.tokens?.total ?? 0} tok</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
