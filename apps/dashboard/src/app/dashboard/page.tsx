'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Bot,
  Ticket,
  Users,
  RefreshCw,
  Settings2,
  Mic,
  ShieldCheck,
  Hash,
  BookOpen,
  Zap,
  CircleDollarSign,
  Database,
  Radio,
  AlertCircle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { fetchOverview, fetchPerformanceAnalytics, toggleKillSwitch } from '@/lib/api';

const controls = [
  {
    key: 'aiKillSwitch',
    label: 'AI replies',
    description: 'Conversations across your enabled channels.',
  },
  {
    key: 'moderationKillSwitch',
    label: 'Auto moderation',
    description: 'Automatic rules and message enforcement.',
  },
  {
    key: 'salesKillSwitch',
    label: 'Product suggestions',
    description: 'Relevant catalog links in AI responses.',
  },
  {
    key: 'dmKillSwitch',
    label: 'Direct messages',
    description: 'Private replies to members who opt in.',
  },
];

function humanize(value?: string) {
  return value?.replaceAll('_', ' ').toLowerCase() || 'Disconnected';
}
function number(value: number | undefined) {
  return typeof value === 'number' ? value.toLocaleString() : '—';
}

export default function OverviewPage() {
  const [data, setData] = useState<any>(null);
  const [perf, setPerf] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingSwitch, setUpdatingSwitch] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const [overview, performance] = await Promise.allSettled([
        fetchOverview(),
        fetchPerformanceAnalytics(),
      ]);
      if (!mounted.current) return;
      if (overview.status === 'fulfilled') {
        setData(overview.value);
        setError(null);
        setLastUpdated(new Date());
      } else setError('Couldn’t update your overview. Check the API connection and try again.');
      setPerf(performance.status === 'fulfilled' ? performance.value : null);
    } finally {
      inFlight.current = false;
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    const interval = setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mounted.current = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  async function toggle(key: string, paused: boolean) {
    if (updatingSwitch || !data || error) return;
    setUpdatingSwitch(key);
    try {
      await toggleKillSwitch(undefined, { [key]: !paused });
      setData((previous: any) => ({
        ...previous,
        killSwitches: { ...previous.killSwitches, [key]: !paused },
      }));
    } catch {
      /* The shared API notification includes the reason. */
    } finally {
      setUpdatingSwitch(null);
    }
  }

  const stats = data?.serverStats;
  const traces = [...(perf?.recent || [])]
    .reverse()
    .filter((trace: any) => trace.path !== 'ignored' && Number.isFinite(trace.spans?.totalMs));
  const chart = traces.map((trace: any, index: number) => ({
    name: index + 1,
    total: Math.round(trace.spans.totalMs),
    firstToken: Math.round(trace.spans.ttftMs || 0),
    time: new Date(trace.timestamp || trace.createdAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
  }));
  const voiceConnected =
    data?.voiceStatus &&
    !['disconnected', 'error', 'disabled'].includes(data.voiceStatus.toLowerCase());
  const total = stats?.totalMembers || 0;
  const online = Math.min(stats?.onlineMembers || 0, total);
  const onlinePercent = total > 0 ? Math.round((online / total) * 100) : 0;
  const metricValue = (value: React.ReactNode) =>
    loading && !data ? <span className="skeleton">000</span> : value;
  const dbAvailable = perf?.dbHealth?.available;

  return (
    <div className="overview">
      <div className="overview-heading">
        <div>
          <span className="eyebrow">SERVER COMMAND CENTER</span>
          <h1>Your server, in focus.</h1>
          <p>A clear view of your community, conversations, and Discord AI Bot.</p>
        </div>
        <div className="overview-heading-actions">
          <button className="button-secondary" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <Link href="/dashboard/settings" className="button-primary">
            <Settings2 size={16} />
            Manage server
          </Link>
        </div>
      </div>
      {error && (
        <div className="inline-error" role="alert">
          <AlertCircle size={19} className="shrink-0" />
          <span>
            {error}
            {data ? ' Showing the last successful update.' : ''}
          </span>
          <button
            className="text-sm underline ml-auto shrink-0"
            onClick={() => void load()}
            disabled={loading}
          >
            Retry
          </button>
        </div>
      )}
      <div className="metric-grid" aria-busy={loading}>
        <Link href="/dashboard/stats" className="panel metric-card featured">
          <div className="metric-label">
            <span>Total members</span>
            <Users size={17} className="metric-icon" />
          </div>
          <div className="metric-value">{metricValue(number(stats?.totalMembers))}</div>
          <div className="metric-footnote">
            <strong>{number(stats?.onlineMembers)} online</strong>
            <span className="mx-2 text-zinc-600">/</span>
            {number(stats?.voiceMembers)} in voice
          </div>
        </Link>
        <Link href="/dashboard/analytics" className="panel metric-card">
          <div className="metric-label">
            <span>AI conversations today</span>
            <Bot size={17} className="metric-icon" />
          </div>
          <div className="metric-value">{metricValue(number(data?.aiInteractionsToday))}</div>
          <div className="metric-footnote">
            {data ? `${number(data.p50LatencyMs)} ms median response` : 'Waiting for live metrics'}
          </div>
        </Link>
        <Link href="/dashboard/tickets" className="panel metric-card">
          <div className="metric-label">
            <span>Open support tickets</span>
            <Ticket size={17} className="metric-icon" />
          </div>
          <div className="metric-value">{metricValue(number(data?.activeTickets))}</div>
          <div className="metric-footnote">
            {data?.escalatedTickets ? (
              <strong>{data.escalatedTickets} waiting for your team</strong>
            ) : data ? (
              'No escalations waiting'
            ) : (
              'Waiting for ticket data'
            )}
          </div>
        </Link>
        <Link href="/dashboard/ai-models" className="panel metric-card">
          <div className="metric-label">
            <span>AI spend today</span>
            <CircleDollarSign size={17} className="metric-icon" />
          </div>
          <div className="metric-value">
            {metricValue(data ? `$${Number(data.aiCostTodayUSD || 0).toFixed(4)}` : '—')}
          </div>
          <div className="metric-footnote">
            {data ? `$${data.budget?.dailyCeiling ?? '—'} daily budget` : 'Waiting for usage data'}
          </div>
        </Link>
      </div>
      <div className="overview-columns">
        <section className="panel min-w-0">
          <div className="panel-heading">
            <div>
              <h2 className="panel-title">Response performance</h2>
              <p className="panel-subtitle">Your latest AI responses, measured in milliseconds</p>
            </div>
            <Link className="text-link" href="/dashboard/analytics">
              View analytics
            </Link>
          </div>
          <div className="latency-summary">
            <div>
              <strong>
                {perf?.overall?.count ? number(perf.overall.p50TotalMs) : '—'}
                <small className="text-sm text-zinc-500 ml-1">ms</small>
              </strong>
              <span>Median total response</span>
            </div>
            <div className="border-l border-zinc-700 pl-6">
              <strong>
                {perf?.overall?.count ? number(perf.overall.p50TtftMs) : '—'}
                <small className="text-sm text-zinc-500 ml-1">ms</small>
              </strong>
              <span>Median first token</span>
            </div>
          </div>
          {chart.length > 1 ? (
            <div
              className="activity-chart"
              role="img"
              aria-label={`Latency for the latest ${chart.length} responses. Median total response ${perf?.overall?.p50TotalMs || 0} milliseconds.`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chart} margin={{ top: 15, right: 10, bottom: 4, left: 4 }}>
                  <defs>
                    <linearGradient id="responseFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#c4df9c" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="#c4df9c" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#303238" vertical={false} strokeDasharray="3 5" />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#7f8795', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={40}
                  />
                  <YAxis
                    tick={{ fill: '#7f8795', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      background: '#24262c',
                      border: '1px solid #43464f',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelFormatter={(value) => `Response ${value}`}
                    formatter={(value: number, name: string) => [
                      `${value.toLocaleString()} ms`,
                      name === 'total' ? 'Total response' : 'First token',
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#c4df9c"
                    strokeWidth={2}
                    fill="url(#responseFill)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="firstToken"
                    stroke="#a597ce"
                    strokeWidth={1.5}
                    fill="transparent"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="empty-chart">
              <Activity size={28} className="mx-auto text-zinc-600" />
              <strong className="text-zinc-300 font-medium">
                {perf ? 'Waiting for more conversations' : 'Performance data unavailable'}
              </strong>
              <span>
                {perf
                  ? 'Response timings appear after the bot handles messages.'
                  : 'Refresh to reconnect to performance metrics.'}
              </span>
            </div>
          )}
          <div className="chart-legend">
            <span>
              <i style={{ background: '#c4df9c' }} />
              Total response
            </span>
            <span>
              <i style={{ background: '#a597ce' }} />
              First token
            </span>
            <span className="ml-auto">{chart.length} recent responses</span>
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <h2 className="panel-title">System status</h2>
            <Link className="text-link" href="/dashboard/logs">
              Open logs
            </Link>
          </div>
          <div className="status-list">
            <div className="status-row">
              <span className="status-row-label">
                <Radio size={17} />
                Discord bot
              </span>
              <span className={`pill ${!data || error ? 'neutral' : data.botOnline ? '' : 'warn'}`}>
                {!data || error ? 'Unknown' : data.botOnline ? 'Connected' : 'Offline'}
              </span>
            </div>
            <div className="status-row">
              <span className="status-row-label">
                <Mic size={17} />
                Voice assistant
              </span>
              <Link
                href="/dashboard/voice"
                className={`pill capitalize ${voiceConnected && !error ? '' : 'neutral'}`}
              >
                {error ? 'Unknown' : humanize(data?.voiceStatus)}
              </Link>
            </div>
            <div className="status-row">
              <span className="status-row-label">
                <Database size={17} />
                Storage
              </span>
              <span className={`pill ${perf ? (dbAvailable ? '' : 'warn') : 'neutral'}`}>
                {perf ? (dbAvailable ? 'Database' : 'Local fallback') : 'Unknown'}
              </span>
            </div>
            <div className="status-row">
              <span className="status-row-label">
                <ShieldCheck size={17} />
                Runtime errors
              </span>
              <Link
                href="/dashboard/logs"
                className={`pill ${data?.errorCount ? 'warn' : data ? '' : 'neutral'}`}
              >
                {data ? `${number(data.errorCount)} logged` : 'Unknown'}
              </Link>
            </div>
          </div>
          <div className="model-label">
            <span className="eyebrow">Active AI model</span>
            <strong>{perf?.activeModel || 'Model data unavailable'}</strong>
          </div>
        </section>
      </div>
      <div className="overview-columns">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2 className="panel-title">Community at a glance</h2>
              <p className="panel-subtitle">A snapshot of your connected Discord server</p>
            </div>
            <Link className="text-link" href="/dashboard/stats">
              Server details
            </Link>
          </div>
          <div className="community-body">
            <div
              className="community-ring"
              style={{
                background: `conic-gradient(#c9df9f 0% ${onlinePercent}%, #30343b ${onlinePercent}% 100%)`,
              }}
              role="img"
              aria-label={`${onlinePercent}% of members online`}
            >
              <strong>{stats ? `${onlinePercent}%` : '—'}</strong>
            </div>
            <div className="community-grid">
              <div>
                <span>Human members</span>
                <strong>{number(stats?.humans)}</strong>
              </div>
              <div>
                <span>Online now</span>
                <strong className="text-[#c9df9f]">{number(stats?.onlineMembers)}</strong>
              </div>
              <div>
                <span>Bots</span>
                <strong>{number(stats?.bots)}</strong>
              </div>
              <div>
                <span>In voice</span>
                <strong>{number(stats?.voiceMembers)}</strong>
              </div>
            </div>
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2 className="panel-title">Voice, on your terms.</h2>
              <p className="panel-subtitle">Manage listening, responses, and session controls.</p>
            </div>
            <Mic size={20} className="text-[#b1a1ce]" />
          </div>
          <div className="px-6 pt-5 pb-6">
            <div className="flex items-center gap-3 mb-5">
              <span className={`pill capitalize ${voiceConnected ? '' : 'neutral'}`}>
                {humanize(data?.voiceStatus)}
              </span>
              <span className="text-xs text-zinc-500">Live session status</span>
            </div>
            <Link href="/dashboard/voice" className="button-secondary w-full">
              <Mic size={15} />
              Open voice controls
            </Link>
          </div>
        </section>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2 className="panel-title">Automation controls</h2>
            <p className="panel-subtitle">
              Changes apply immediately. Pause or resume each feature.
            </p>
          </div>
          <Zap size={18} className="text-zinc-500" />
        </div>
        <div className="control-grid">
          {controls.map((control) => {
            const paused = !!data?.killSwitches?.[control.key];
            return (
              <div key={control.key} className="control-item">
                <strong>{control.label}</strong>
                <p>{control.description}</p>
                <div className="control-bottom">
                  <span className={paused ? 'paused' : ''}>
                    {!data || error
                      ? 'Unavailable'
                      : updatingSwitch === control.key
                        ? 'Updating…'
                        : paused
                          ? 'Paused'
                          : 'Enabled'}
                  </span>
                  <button
                    role="switch"
                    aria-checked={!paused && !!data && !error}
                    aria-label={`${control.label} enabled`}
                    className={`switch ${!paused && data && !error ? 'on' : ''}`}
                    disabled={!data || !!error || !!updatingSwitch}
                    onClick={() => void toggle(control.key, paused)}
                  >
                    <span />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <div className="quick-links">
        {[
          {
            href: '/dashboard/channels',
            title: 'Fine-tune your channels',
            text: 'Choose where and how AI replies',
            icon: Hash,
          },
          {
            href: '/dashboard/knowledge',
            title: 'Give Discord AI Bot more context',
            text: 'Manage answers and server knowledge',
            icon: BookOpen,
          },
          {
            href: '/dashboard/ai-models',
            title: 'Make the AI your own',
            text: 'Models, prompts, and credentials',
            icon: Bot,
          },
        ].map(({ href, title, text, icon: Icon }) => (
          <Link href={href} key={href} className="panel quick-link">
            <Icon size={23} strokeWidth={1.5} />
            <div>
              <strong>{title}</strong>
              <span>{text}</span>
            </div>
          </Link>
        ))}
      </div>
      <footer className="overview-footer">
        <span>Discord AI Bot · Your community, connected.</span>
        <span>
          {lastUpdated
            ? `Last synced ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}${error ? ' · Update failed' : ' · Refreshes every 30 seconds'}`
            : 'Connecting to your workspace…'}
        </span>
      </footer>
    </div>
  );
}
