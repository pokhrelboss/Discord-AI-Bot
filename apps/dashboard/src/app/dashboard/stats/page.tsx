'use client';

import { useEffect, useState } from 'react';
import {
  Users,
  UserCheck,
  Bot,
  Wifi,
  Volume2,
  RefreshCw,
  Plus,
  Trash2,
  Save,
  Check,
  ShieldCheck,
  Hash,
} from 'lucide-react';
import { fetchServerStats, updateServerStatsConfig, refreshServerStats } from '@/lib/api';

const COUNTER_TYPES = [
  { value: 'total_members', label: 'Total Members', defaultTemplate: '👥 Members: {count}' },
  { value: 'humans', label: 'Human Members', defaultTemplate: '🧑 Humans: {count}' },
  { value: 'bots', label: 'Bot Accounts', defaultTemplate: '🤖 Bots: {count}' },
  { value: 'online_members', label: 'Online Members', defaultTemplate: '🟢 Online: {count}' },
  { value: 'voice_members', label: 'In Voice Channels', defaultTemplate: '🔊 In VC: {count}' },
  { value: 'role_count', label: 'Specific Role Count', defaultTemplate: '🏷️ {role}: {count}' },
];

export default function StatsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [snapshot, setSnapshot] = useState<any>(null);
  const [discordChannels, setDiscordChannels] = useState<any[]>([]);
  const [discordRoles, setDiscordRoles] = useState<any[]>([]);
  const [botOnline, setBotOnline] = useState(false);

  const [enabled, setEnabled] = useState(true);
  const [updateIntervalMinutes, setUpdateIntervalMinutes] = useState(10);
  const [perChannelCooldownSeconds, setPerChannelCooldownSeconds] = useState(330);
  const [trackedRoleIds, setTrackedRoleIds] = useState<string[]>([]);
  const [counterChannels, setCounterChannels] = useState<any[]>([]);

  // New counter form
  const [newChannelId, setNewChannelId] = useState('');
  const [newType, setNewType] = useState('total_members');
  const [newRoleId, setNewRoleId] = useState('');
  const [newTemplate, setNewTemplate] = useState('👥 Members: {count}');

  async function loadStats(hydrateConfig = true) {
    setLoading(true);
    try {
      const res = await fetchServerStats();
      setSnapshot(res.snapshot || null);
      setDiscordChannels(res.discordChannels || []);
      setDiscordRoles(res.discordRoles || []);
      setBotOnline(Boolean(res.botOnline));
      if (res.config && hydrateConfig) {
        setEnabled(res.config.enabled ?? true);
        setUpdateIntervalMinutes(res.config.updateIntervalMinutes ?? 10);
        setPerChannelCooldownSeconds(res.config.perChannelCooldownSeconds ?? 330);
        setTrackedRoleIds(res.config.trackedRoleIds || []);
        setCounterChannels(res.config.counterChannels || []);
      }
    } catch (err: any) {
      setFeedback(err?.response?.data?.error || 'Failed to load server stats');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStats();
    const onSwitch = () => {
      void loadStats();
    };
    window.addEventListener('bot:guild-changed', onSwitch);
    return () => window.removeEventListener('bot:guild-changed', onSwitch);
  }, []);

  async function handleSaveConfig(nextCounters = counterChannels, nextTracked = trackedRoleIds) {
    setSaving(true);
    setFeedback(null);
    try {
      await updateServerStatsConfig({
        enabled,
        updateIntervalMinutes: Number(updateIntervalMinutes),
        perChannelCooldownSeconds: Math.max(330, Number(perChannelCooldownSeconds)),
        trackedRoleIds: nextTracked,
        counterChannels: nextCounters,
      });
      setFeedback('Statistics & counter configuration saved persistently.');
      await loadStats();
    } catch (err: any) {
      setFeedback(err?.response?.data?.error || err?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleRefresh(syncChannels: boolean) {
    setRefreshing(true);
    setFeedback(null);
    try {
      const res = await refreshServerStats(syncChannels);
      if (res.snapshot) setSnapshot(res.snapshot);
      if (syncChannels) {
        const countUpdated = (res.channelSyncReport || []).filter(
          (x: any) => x.status === 'updated'
        ).length;
        const skippedCooldown = (res.channelSyncReport || []).filter(
          (x: any) => x.status === 'cooldown_skipped'
        ).length;
        setFeedback(
          `Stats refreshed! Discord channel sync: ${countUpdated} updated, ${skippedCooldown} deferred by rate-limit cooldown.`
        );
      } else {
        setFeedback('Live member and role counts recalculated.');
      }
      await loadStats(false);
    } catch (err: any) {
      setFeedback(err?.message || 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  }

  function handleAddCounter() {
    if (!newChannelId) return;
    if (newType === 'role_count' && !newRoleId) {
      setFeedback('Choose a role before adding a role counter.');
      return;
    }
    if (counterChannels.some((counter) => counter.channelId === newChannelId)) {
      setFeedback('This channel already has a counter. Choose a different channel.');
      return;
    }
    const ch = discordChannels.find((c) => c.id === newChannelId);
    const next = [
      ...counterChannels,
      {
        id: `stat_${Date.now()}`,
        channelId: newChannelId,
        channelName: ch ? `#${ch.name}` : newChannelId,
        type: newType,
        roleId: newType === 'role_count' ? newRoleId || null : null,
        template: newTemplate || 'Members: {count}',
        enabled: true,
      },
    ];
    setCounterChannels(next);
    setNewChannelId('');
  }

  function handleToggleTrackedRole(roleId: string) {
    setTrackedRoleIds((prev) =>
      prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId]
    );
  }

  const allRoles = snapshot?.roleCounts?.length ? snapshot.roleCounts : discordRoles;

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Users className="w-6 h-6 text-indigo-400" />
            Server Statistics &amp; Role Counters
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Live member composition, Discord role counts, and rate-limit-safe automatic counter
            channels.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => handleRefresh(false)}
            disabled={refreshing}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Recount Members</span>
          </button>
          <button
            onClick={() => handleRefresh(true)}
            disabled={refreshing || !botOnline}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Hash className="w-3.5 h-3.5" />
            <span>Sync Stats Channels</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-zinc-900 border border-indigo-500/40 text-xs text-indigo-200 flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* KPI Member Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Total Members</span>
            <Users className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono mt-2">
            {loading && !snapshot ? '...' : (snapshot?.totalMembers ?? 0)}
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Humans</span>
            <UserCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono mt-2">
            {loading && !snapshot ? '...' : (snapshot?.humans ?? 0)}
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Bots</span>
            <Bot className="w-4 h-4 text-blue-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono mt-2">
            {loading && !snapshot ? '...' : (snapshot?.bots ?? 0)}
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Online</span>
            <Wifi className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono mt-2">
            {loading && !snapshot ? '...' : (snapshot?.onlineMembers ?? 0)}
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>In Voice</span>
            <Volume2 className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono mt-2">
            {loading && !snapshot ? '...' : (snapshot?.voiceMembers ?? 0)}
          </div>
        </div>
      </div>

      {/* Rate-Limit Guard Info */}
      <div className="p-4 rounded-xl bg-zinc-900/40 border border-zinc-800 flex items-start gap-3">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs text-zinc-300 space-y-1">
          <div className="font-semibold text-white">
            Discord Channel-Rename Rate-Limit Protection Active:
          </div>
          <div>
            Discord strictly caps channel renames to{' '}
            <strong>2 edits per 10 minutes per channel</strong>. Counters only rename on actual
            value change with a minimum <strong>{Math.max(330, perChannelCooldownSeconds)}s</strong>{' '}
            per-channel cooldown ({snapshot?.rateLimitEvents ?? 0} rate-limit events logged).
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Counter Channel Configurator */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              Statistics Channels &amp; Cadence
            </h2>
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="rounded bg-zinc-950 border-zinc-800 text-indigo-600"
              />
              Auto-Update Enabled
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-zinc-400 block mb-1" htmlFor="stats-field-1">
                Sync Interval (minutes, min 5)
              </label>
              <input
                id="stats-field-1"
                type="number"
                min={5}
                value={updateIntervalMinutes}
                onChange={(e) => setUpdateIntervalMinutes(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <div>
              <label className="text-xs text-zinc-400 block mb-1" htmlFor="stats-field-2">
                Per-Channel Cooldown (sec, min 330)
              </label>
              <input
                id="stats-field-2"
                type="number"
                min={330}
                value={perChannelCooldownSeconds}
                onChange={(e) => setPerChannelCooldownSeconds(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          {/* Add Counter Rule */}
          <div className="p-4 rounded-lg bg-zinc-950/70 border border-zinc-800 space-y-3">
            <div className="text-xs font-semibold text-zinc-200">Bind Discord Counter Channel</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={newChannelId}
                onChange={(e) => setNewChannelId(e.target.value)}
                className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="">-- Select Discord Channel (Voice/Text) --</option>
                {discordChannels
                  .filter((c) => c.type === 2 || c.type === 0 || c.type === 13)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.type === 2 || c.type === 13 ? '🔊' : '#'} {c.name} ({c.id})
                    </option>
                  ))}
              </select>

              <select
                value={newType}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewType(val);
                  const found = COUNTER_TYPES.find((t) => t.value === val);
                  if (found) setNewTemplate(found.defaultTemplate);
                }}
                className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                {COUNTER_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>

              {newType === 'role_count' && (
                <select
                  value={newRoleId}
                  onChange={(e) => setNewRoleId(e.target.value)}
                  className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 sm:col-span-2"
                >
                  <option value="">-- Select Discord Role to Count --</option>
                  {allRoles.map((r: any) => (
                    <option key={r.roleId || r.id} value={r.roleId || r.id}>
                      @{r.name} ({r.count ?? 0} members)
                    </option>
                  ))}
                </select>
              )}

              <input
                type="text"
                value={newTemplate}
                onChange={(e) => setNewTemplate(e.target.value)}
                placeholder="Template e.g. 👥 Members: {count}"
                className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono sm:col-span-2"
              />
            </div>

            <button
              onClick={handleAddCounter}
              disabled={!newChannelId}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-white disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> Add Counter Channel
            </button>
          </div>

          {/* Configured Counter List */}
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {counterChannels.length === 0 ? (
              <div className="text-xs text-zinc-500 py-4 text-center">
                No Discord counter channels bound yet. Pick any channel above (locked Voice Channels
                work best!).
              </div>
            ) : (
              counterChannels.map((cc) => (
                <div
                  key={cc.id}
                  className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 flex items-center justify-between text-xs gap-2"
                >
                  <div className="truncate">
                    <div className="font-semibold text-zinc-200 truncate">
                      {cc.channelName || cc.channelId} —{' '}
                      <span className="font-mono text-indigo-300">{cc.template}</span>
                    </div>
                    <div className="text-[10px] text-zinc-500 font-mono">
                      {cc.type}
                      {cc.lastValue !== null && cc.lastValue !== undefined
                        ? ` • Last value: ${cc.lastValue}`
                        : ''}
                      {cc.lastUpdatedAt
                        ? ` • Synced ${new Date(cc.lastUpdatedAt).toLocaleTimeString()}`
                        : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() =>
                        setCounterChannels((prev) =>
                          prev.map((x) => (x.id === cc.id ? { ...x, enabled: !x.enabled } : x))
                        )
                      }
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        cc.enabled
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {cc.enabled ? 'Active' : 'Paused'}
                    </button>
                    <button
                      onClick={() =>
                        setCounterChannels((prev) => prev.filter((x) => x.id !== cc.id))
                      }
                      className="text-rose-400 hover:text-rose-300 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="pt-2 flex justify-end">
            <button
              onClick={() => handleSaveConfig()}
              disabled={saving}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Counter Configuration'}</span>
            </button>
          </div>
        </div>

        {/* Individual Discord Role Counts */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Discord Role Member Counts</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Live member breakdown across server roles. Check roles to highlight them in Overview
                KPIs.
              </p>
            </div>
            <span className="text-xs font-mono text-zinc-400">{allRoles.length} role(s)</span>
          </div>

          <div className="divide-y divide-zinc-800/80 max-h-[420px] overflow-y-auto border border-zinc-800 rounded-lg bg-zinc-950/60">
            {allRoles.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">
                No custom roles discovered yet. Click Recount Members when bot is online.
              </div>
            ) : (
              allRoles.map((role: any) => {
                const rId = role.roleId || role.id;
                const isTracked = trackedRoleIds.includes(rId);
                const maxCount = Math.max(1, snapshot?.totalMembers || 1);
                const pct = Math.min(100, Math.round(((role.count || 0) / maxCount) * 100));

                return (
                  <div key={rId} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isTracked}
                        onChange={() => handleToggleTrackedRole(rId)}
                        className="rounded bg-zinc-900 border-zinc-700 text-indigo-600"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            role.color && role.color !== '#000000' ? role.color : '#6366f1',
                        }}
                      />
                      <div className="truncate">
                        <div className="font-medium text-zinc-200 truncate">@{role.name}</div>
                        <div className="w-36 h-1.5 bg-zinc-900 rounded-full overflow-hidden mt-1">
                          <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="font-mono font-bold text-white text-sm">
                        {role.count ?? 0}
                      </span>
                      <div className="text-[10px] text-zinc-500 font-mono">{rId.slice(-6)}</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex justify-end">
            <button
              onClick={() => handleSaveConfig()}
              disabled={saving}
              className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200"
            >
              Save Highlighted Roles
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
