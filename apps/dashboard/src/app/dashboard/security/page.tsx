'use client';

import { useEffect, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Lock,
  Unlock,
  RefreshCw,
  Crown,
  UserCheck,
  UserX,
  RotateCcw,
  Trash2,
  AlertTriangle,
  Plus,
} from 'lucide-react';
import {
  fetchChannels,
  fetchSecurityEvents,
  fetchSecuritySettings,
  quarantineSecurityUser,
  toggleSecurityPanic,
  unquarantineSecurityUser,
  updateSecurityExtraOwner,
  updateSecuritySettings,
  updateSecurityWhitelist,
} from '@/lib/api';

const MODULE_GROUPS = [
  {
    title: 'Server Structure Protection',
    items: [
      ['antiChannelCreate', 'Anti-Channel Create', 'Delete & punish unwhitelisted channels'],
      ['antiChannelDelete', 'Anti-Channel Delete', 'Recreate deleted channels automatically'],
      ['antiChannelUpdate', 'Anti-Channel Update', 'Revert unauthorized renames & edits'],
      ['antiRoleCreate', 'Anti-Role Create', 'Remove unauthorized created roles'],
      ['antiRoleDelete', 'Anti-Role Delete', 'Recreate deleted roles & permissions'],
      ['antiRoleUpdate', 'Anti-Role Escalation', 'Block & revert admin/danger perm grants'],
    ],
  },
  {
    title: 'Member & Admin Enforcement',
    items: [
      ['antiBan', 'Anti-Ban', 'Unban targets & punish rogue staff on mass ban'],
      ['antiKick', 'Anti-Kick', 'Catch & punish mass member kicks'],
      ['antiPrune', 'Anti-Prune', 'Immediately block unauthorized member prunes'],
      ['antiBotAdd', 'Anti-Bot Addition', 'Kick/ban unverified bots & punish inviter'],
      ['antiWebhook', 'Anti-Webhook', 'Block rogue webhooks & @everyone webhook spam'],
      ['antiGuildUpdate', 'Anti-Server / Vanity', 'Protect server name, settings & vanity changes'],
      ['antiEmojiSticker', 'Anti-Emoji / Sticker', 'Detect mass emoji & sticker deletions'],
    ],
  },
  {
    title: 'Anti-Raid & Chat Shield',
    items: [
      ['antiRaidJoinGate', 'Anti-Raid Join Gate', 'Auto-lockdown & isolate mass join bursts'],
      ['antiAltAccount', 'Minimum Account Age', 'Block newly created alt accounts on join'],
      ['antiMentionEveryone', 'Anti-@everyone / Mass Ping', 'Delete & punish mass mentions'],
      ['antiLinkInvite', 'Anti-Invite & Link Filter', 'Block unauthorized Discord invites & links'],
    ],
  },
] as const;

const WHITELIST_SCOPES = [
  'all',
  'ban',
  'kick',
  'channel',
  'role',
  'bot',
  'webhook',
  'guild',
  'emoji',
  'prune',
  'mention',
  'raid',
] as const;

const SEVERITY_BADGE: Record<string, string> = {
  critical: 'bg-rose-500/20 text-rose-300 border border-rose-500/40',
  high: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
  medium: 'bg-yellow-500/15 text-yellow-300 border border-yellow-500/30',
  low: 'bg-zinc-800 text-zinc-300 border border-zinc-700',
};

export default function SecurityPage() {
  const [activeTab, setActiveTab] = useState<'antinuke' | 'raid' | 'trust' | 'quarantine'>(
    'antinuke'
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [config, setConfig] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [quarantinedUsers, setQuarantinedUsers] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [severityFilter, setSeverityFilter] = useState('');
  const [discordChannels, setDiscordChannels] = useState<any[]>([]);
  const [discordRoles, setDiscordRoles] = useState<any[]>([]);

  // Trust & Quarantine Inputs
  const [extraOwnerInput, setExtraOwnerInput] = useState('');
  const [wlTargetType, setWlTargetType] = useState<'user' | 'role'>('user');
  const [wlTargetId, setWlTargetId] = useState('');
  const [wlScopes, setWlScopes] = useState<string[]>(['all']);
  const [quarantineUserId, setQuarantineUserId] = useState('');
  const [quarantineReason, setQuarantineReason] = useState('');

  async function loadAll() {
    setLoading(true);
    try {
      const [secRes, eventsRes, chRes] = await Promise.all([
        fetchSecuritySettings(),
        fetchSecurityEvents({ limit: 120 }),
        fetchChannels().catch(() => null),
      ]);
      setConfig(secRes.securityConfig || null);
      setSummary(secRes.summary || null);
      setQuarantinedUsers(secRes.quarantinedUsers || []);
      setEvents(eventsRes.events || []);
      if (chRes) {
        setDiscordChannels(chRes.discordChannels || []);
        setDiscordRoles(chRes.discordRoles || []);
      }
    } catch (err) {
      console.error('Failed to load security data', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleSaveConfig() {
    if (!config) return;
    setSaving(true);
    setBanner(null);
    try {
      const res = await updateSecuritySettings(config);
      setConfig(res.securityConfig || config);
      setBanner('Flantic Security settings saved and synced to Discord bot.');
      await loadAll();
    } finally {
      setSaving(false);
    }
  }

  async function handlePanicToggle() {
    if (!config) return;
    setBusy(true);
    setBanner(null);
    try {
      const nextState = !config.panicMode;
      const res = await toggleSecurityPanic(
        nextState,
        nextState ? 'Manual Emergency Panic Lockdown from Dashboard' : 'Lockdown lifted from Dashboard'
      );
      setBanner(
        res.panicMode
          ? `PANIC LOCKDOWN ENABLED (${res.lockedChannels || 0} channel(s) locked on Discord).`
          : `Panic Lockdown lifted (${res.lockedChannels || 0} channel(s) restored).`
      );
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddExtraOwner() {
    const cleanId = extraOwnerInput.trim().replace(/[<@!>]/g, '');
    if (!/^\d{15,22}$/.test(cleanId)) return;
    setBusy(true);
    setBanner(null);
    try {
      await updateSecurityExtraOwner('add', cleanId);
      setExtraOwnerInput('');
      setBanner(`Added Extraowner ${cleanId}.`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveExtraOwner(userId: string) {
    setBusy(true);
    setBanner(null);
    try {
      await updateSecurityExtraOwner('remove', userId);
      setBanner(`Removed Extraowner ${userId}.`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddWhitelist() {
    const cleanId = wlTargetId.trim().replace(/[<@!&>]/g, '');
    if (!/^\d{15,22}$/.test(cleanId)) return;
    setBusy(true);
    setBanner(null);
    try {
      const label =
        wlTargetType === 'role'
          ? discordRoles.find((r) => r.id === cleanId)?.name
          : undefined;
      await updateSecurityWhitelist({
        action: 'add',
        targetId: cleanId,
        targetType: wlTargetType,
        permissions: wlScopes.length > 0 ? wlScopes : ['all'],
        ...(label ? { label } : {}),
      });
      setWlTargetId('');
      setWlScopes(['all']);
      setBanner(`Added ${wlTargetType} ${cleanId} to Security Whitelist.`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveWhitelist(targetId: string) {
    setBusy(true);
    setBanner(null);
    try {
      await updateSecurityWhitelist({ action: 'remove', targetId });
      setBanner(`Removed ${targetId} from Security Whitelist.`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleQuarantineMember() {
    const cleanId = quarantineUserId.trim().replace(/[<@!>]/g, '');
    if (!/^\d{15,22}$/.test(cleanId)) return;
    setBusy(true);
    setBanner(null);
    try {
      await quarantineSecurityUser(cleanId, quarantineReason.trim() || 'Quarantined via Dashboard');
      setQuarantineUserId('');
      setQuarantineReason('');
      setBanner(`User ${cleanId} quarantined.`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleUnquarantineMember(userId: string) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await unquarantineSecurityUser(userId);
      setBanner(`Released ${userId} and restored ${res.restoredRoles || 0} role(s).`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  if (loading || !config) {
    return (
      <div className="max-w-7xl mx-auto p-12 text-center text-xs text-zinc-500 bg-zinc-900/40 rounded-xl border border-zinc-800">
        Loading Flantic Security &amp; Anti-Nuke configuration...
      </div>
    );
  }

  const visibleEvents = severityFilter
    ? events.filter((e) => e.severity === severityFilter)
    : events;

  return (
    <fieldset disabled={busy || saving} className="space-y-6 max-w-7xl mx-auto min-w-0">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <ShieldAlert className="w-6 h-6 text-rose-400" />
            Security &amp; Anti-Nuke Shield
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Flantic-grade server protection: Anti-Nuke, Auto-Restore, Granular Whitelist,
            Extraowners, Quarantine, and Emergency Panic Lockdown.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePanicToggle}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition ${
              config.panicMode
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500'
                : 'bg-rose-600/90 hover:bg-rose-600 text-white border-rose-500'
            }`}
          >
            {config.panicMode ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {config.panicMode ? 'Lift Panic Lockdown' : 'Emergency Panic Lockdown'}
          </button>

          <button
            type="button"
            onClick={handleSaveConfig}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          >
            {saving ? 'Saving...' : 'Save Security Settings'}
          </button>

          <button
            type="button"
            onClick={() => void loadAll()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-xs text-zinc-300"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {config.panicMode && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            EMERGENCY PANIC MODE IS ACTIVE — Public text channels are locked and new server joins are
            being intercepted.
          </span>
        </div>
      )}

      {banner && (
        <div className="p-3 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-xs text-indigo-200">
          {banner}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Anti-Nuke Status</div>
          <div className="mt-1 text-lg font-bold text-white flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                config.enabled ? 'bg-emerald-400' : 'bg-zinc-600'
              }`}
            />
            {config.enabled
              ? `${summary?.activeModules ?? 0}/${summary?.totalModules ?? 17} Active`
              : 'Shield Paused'}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            Punishment: {config.punishment} | Threshold: {config.actionThreshold} in{' '}
            {config.windowSeconds}s
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Trust Registry</div>
          <div className="mt-1 text-lg font-bold text-white">
            {(config.whitelistEntries || []).length} Whitelisted
          </div>
          <div className="text-[11px] text-amber-300/90 mt-1">
            {(config.extraOwnerIds || []).length} Extraowner(s)
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Quarantined Members</div>
          <div className="mt-1 text-lg font-bold text-white">{quarantinedUsers.length}</div>
          <div className="text-[11px] text-zinc-500 mt-1">
            {config.quarantineRestoreRoles ? 'Auto-restore roles enabled' : 'Manual role restore'}
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Security Alerts</div>
          <div className="mt-1 text-lg font-bold text-white">{events.length}</div>
          <div className="text-[11px] text-rose-300/90 mt-1">
            {events.filter((e) => e.severity === 'critical').length} Critical incident(s)
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-zinc-800 pb-2 text-xs">
        {(
          [
            ['antinuke', 'Anti-Nuke & Modules'],
            ['raid', 'Anti-Raid & Chat Shield'],
            ['trust', 'Whitelist & Extraowners'],
            ['quarantine', 'Quarantine & Alert Logs'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-3.5 py-2 rounded-lg font-medium transition ${
              activeTab === id
                ? 'bg-indigo-600 text-white'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Anti-Nuke & Modules */}
      {activeTab === 'antinuke' && (
        <div className="space-y-6">
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-white">Core Anti-Nuke Policy</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Triggers automatic punishment and recovery whenever a non-whitelisted user exceeds
                  the threshold within the sliding window.
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-zinc-200 cursor-pointer bg-zinc-950 border border-zinc-800 px-3 py-2 rounded-lg">
                <input
                  type="checkbox"
                  checked={Boolean(config.enabled)}
                  onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                />
                <span>Master Security Shield Enabled</span>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Default Punishment</label>
                <select
                  value={config.punishment || 'quarantine'}
                  onChange={(e) => setConfig({ ...config, punishment: e.target.value })}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                >
                  <option value="quarantine">Quarantine (Isolate &amp; Save Roles)</option>
                  <option value="strip_roles">Strip All Dangerous Roles</option>
                  <option value="ban">Permanent Ban</option>
                  <option value="kick">Kick from Server</option>
                  <option value="timeout">1-Hour Timeout</option>
                </select>
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1">
                  Action Threshold (1 = Instant Zero-Tolerance)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={config.actionThreshold ?? 2}
                  onChange={(e) =>
                    setConfig({ ...config, actionThreshold: Number(e.target.value) || 1 })
                  }
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
                />
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1">Sliding Window (Seconds)</label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={config.windowSeconds ?? 10}
                  onChange={(e) =>
                    setConfig({ ...config, windowSeconds: Number(e.target.value) || 10 })
                  }
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
                />
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1">
                  Security Alert Logs Channel
                </label>
                <select
                  value={config.logsChannelId || ''}
                  onChange={(e) =>
                    setConfig({ ...config, logsChannelId: e.target.value || null })
                  }
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                >
                  <option value="">-- Optional Discord Log Channel --</option>
                  {discordChannels
                    .filter((c) => !c.isVoice && !c.isCategory)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        #{c.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1">Quarantine Role</label>
                <select
                  value={config.quarantineRoleId || ''}
                  onChange={(e) =>
                    setConfig({ ...config, quarantineRoleId: e.target.value || null })
                  }
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                >
                  <option value="">-- Auto-Create @Quarantined Role --</option>
                  {discordRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      @{r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col justify-end gap-2 text-xs text-zinc-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config.autoRestore)}
                    onChange={(e) => setConfig({ ...config, autoRestore: e.target.checked })}
                  />
                  <span>Auto-Restore deleted channels/roles &amp; unban targets</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config.quarantineRestoreRoles)}
                    onChange={(e) =>
                      setConfig({ ...config, quarantineRestoreRoles: e.target.checked })
                    }
                  />
                  <span>Restore member roles automatically on Unquarantine</span>
                </label>
              </div>
            </div>
          </div>

          {MODULE_GROUPS.map((group) => (
            <div
              key={group.title}
              className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-3"
            >
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                {group.title}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {group.items.map(([key, title, desc]) => {
                  const enabled = Boolean(config.modules?.[key]);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setConfig({
                          ...config,
                          modules: { ...(config.modules || {}), [key]: !enabled },
                        })
                      }
                      className={`text-left p-3.5 rounded-xl border transition ${
                        enabled
                          ? 'bg-emerald-500/10 border-emerald-500/35 text-white'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{title}</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-mono ${
                            enabled
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-zinc-800 text-zinc-500'
                          }`}
                        >
                          {enabled ? 'ON' : 'OFF'}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-1">{desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Anti-Raid & Chat Shield */}
      {activeTab === 'raid' && (
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
          <h2 className="text-base font-semibold text-white">
            Anti-Raid Join Gate, Alt Account Gate &amp; Mention/Link Filters
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs text-zinc-400 block mb-1">
                Join Burst Limit (Members)
              </label>
              <input
                type="number"
                min={3}
                max={50}
                value={config.raidThresholdCount ?? 8}
                onChange={(e) =>
                  setConfig({ ...config, raidThresholdCount: Number(e.target.value) || 8 })
                }
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
              />
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">
                Join Burst Window (Seconds)
              </label>
              <input
                type="number"
                min={5}
                max={60}
                value={config.raidWindowSeconds ?? 10}
                onChange={(e) =>
                  setConfig({ ...config, raidWindowSeconds: Number(e.target.value) || 10 })
                }
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
              />
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">On Join Raid Detected</label>
              <select
                value={config.raidAction || 'quarantine'}
                onChange={(e) => setConfig({ ...config, raidAction: e.target.value })}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
              >
                <option value="quarantine">Quarantine Raiders</option>
                <option value="lockdown">Trigger Emergency Panic Lockdown</option>
                <option value="kick">Kick Raiders</option>
                <option value="ban">Ban Raiders</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">
                Minimum Account Age (Days, 0 = Disabled)
              </label>
              <input
                type="number"
                min={0}
                max={365}
                value={config.minAccountAgeDays ?? 0}
                onChange={(e) =>
                  setConfig({ ...config, minAccountAgeDays: Number(e.target.value) || 0 })
                }
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
              />
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">Alt Account Action</label>
              <select
                value={config.antiAltAction || 'quarantine'}
                onChange={(e) => setConfig({ ...config, antiAltAction: e.target.value })}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
              >
                <option value="quarantine">Quarantine Alt Account</option>
                <option value="kick">Kick Alt Account</option>
                <option value="ban">Ban Alt Account</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">
                Max User/Role Mentions / Message
              </label>
              <input
                type="number"
                min={2}
                max={50}
                value={config.maxMentionsPerMessage ?? 5}
                onChange={(e) =>
                  setConfig({ ...config, maxMentionsPerMessage: Number(e.target.value) || 5 })
                }
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
              />
            </div>

            <div className="md:col-span-3">
              <label className="text-xs text-zinc-400 block mb-1">
                Allowed Invite Codes (comma-separated, when Anti-Invite is ON)
              </label>
              <input
                type="text"
                value={(config.allowedInviteCodes || []).join(', ')}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    allowedInviteCodes: e.target.value
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="my-community, partner-code"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
              />
            </div>

            <div className="md:col-span-3">
              <label className="text-xs text-zinc-400 block mb-1">
                Allowed Link Domains (comma-separated; leave empty to allow normal URLs)
              </label>
              <input
                type="text"
                value={(config.allowedLinkDomains || []).join(', ')}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    allowedLinkDomains: e.target.value
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="example.com, github.com, youtube.com"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
              />
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Whitelist & Extraowners */}
      {activeTab === 'trust' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Extraowners */}
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Crown className="w-4 h-4 text-amber-400" />
                Extraowners (Co-Owner Security Trust)
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Extraowners bypass all Anti-Nuke modules and can run{' '}
                <code className="text-zinc-300">!antinuke</code>,{' '}
                <code className="text-zinc-300">!wl</code>, <code className="text-zinc-300">!panic</code>,
                and <code className="text-zinc-300">/security</code>.
              </p>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={extraOwnerInput}
                onChange={(e) => setExtraOwnerInput(e.target.value)}
                placeholder="Discord User ID (17-20 digits)"
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200"
              />
              <button
                type="button"
                disabled={!extraOwnerInput.trim()}
                onClick={handleAddExtraOwner}
                className="flex items-center gap-1 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>

            <div className="space-y-2">
              {(config.extraOwnerIds || []).length === 0 ? (
                <div className="text-xs text-zinc-500 py-4 text-center border border-dashed border-zinc-800 rounded-lg">
                  No Extraowners assigned yet.
                </div>
              ) : (
                (config.extraOwnerIds || []).map((uid: string) => (
                  <div
                    key={uid}
                    className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs"
                  >
                    <span className="font-mono text-amber-300">👑 {uid}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveExtraOwner(uid)}
                      className="text-rose-400 hover:text-rose-300 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Granular Whitelist */}
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-400" />
                Granular Security Whitelist
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Allow trusted admins, bots, or roles to bypass all or specific Anti-Nuke checks.
              </p>
            </div>

            <div className="space-y-3 bg-zinc-950/60 border border-zinc-800 rounded-xl p-4">
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={wlTargetType}
                  onChange={(e) => {
                    setWlTargetType(e.target.value as 'user' | 'role');
                    setWlTargetId('');
                  }}
                  className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                >
                  <option value="user">User / Bot ID</option>
                  <option value="role">Server Role</option>
                </select>

                {wlTargetType === 'role' && discordRoles.length > 0 ? (
                  <select
                    value={wlTargetId}
                    onChange={(e) => setWlTargetId(e.target.value)}
                    className="col-span-2 bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                  >
                    <option value="">-- Select Role --</option>
                    {discordRoles.map((r) => (
                      <option key={r.id} value={r.id}>
                        @{r.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={wlTargetId}
                    onChange={(e) => setWlTargetId(e.target.value)}
                    placeholder="Discord User / Bot / Role ID"
                    className="col-span-2 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200"
                  />
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {WHITELIST_SCOPES.map((scope) => {
                  const selected = wlScopes.includes(scope);
                  return (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => {
                        if (scope === 'all') {
                          setWlScopes(['all']);
                        } else {
                          const base = wlScopes.filter((s) => s !== 'all');
                          const next = selected
                            ? base.filter((s) => s !== scope)
                            : [...base, scope];
                          setWlScopes(next.length > 0 ? next : ['all']);
                        }
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] border font-mono ${
                        selected
                          ? 'bg-emerald-600/25 text-emerald-300 border-emerald-500/40'
                          : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                      }`}
                    >
                      {scope}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={!wlTargetId.trim()}
                onClick={handleAddWhitelist}
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-40"
              >
                Add Whitelist Entry
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {(config.whitelistEntries || []).map((entry: any) => (
                <div
                  key={`${entry.targetType}-${entry.targetId}`}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs"
                >
                  <div>
                    <div className="font-mono text-zinc-200">
                      {entry.targetType === 'role' ? '@' : ''}
                      {entry.label || entry.targetId}{' '}
                      <span className="text-[10px] text-zinc-500">({entry.targetType})</span>
                    </div>
                    <div className="text-[11px] text-emerald-400 font-mono">
                      {(entry.permissions || ['all']).join(', ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveWhitelist(entry.targetId)}
                    className="text-rose-400 hover:text-rose-300 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Quarantine & Alert Logs */}
      {activeTab === 'quarantine' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Quarantine Roster */}
          <div className="lg:col-span-5 bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <UserX className="w-4 h-4 text-rose-400" />
              Quarantine Control
            </h2>

            <div className="space-y-2 bg-zinc-950/60 border border-zinc-800 rounded-xl p-3.5">
              <input
                type="text"
                value={quarantineUserId}
                onChange={(e) => setQuarantineUserId(e.target.value)}
                placeholder="Target Discord User ID"
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200"
              />
              <input
                type="text"
                value={quarantineReason}
                onChange={(e) => setQuarantineReason(e.target.value)}
                placeholder="Reason (optional)"
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200"
              />
              <button
                type="button"
                disabled={!quarantineUserId.trim()}
                onClick={handleQuarantineMember}
                className="w-full py-2 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-semibold disabled:opacity-40"
              >
                Quarantine Member
              </button>
            </div>

            <div className="space-y-2 max-h-80 overflow-y-auto">
              {quarantinedUsers.length === 0 ? (
                <div className="text-xs text-zinc-500 text-center py-6 border border-dashed border-zinc-800 rounded-lg">
                  No members currently quarantined.
                </div>
              ) : (
                quarantinedUsers.map((q) => (
                  <div
                    key={q.id}
                    className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-rose-300 font-semibold">
                        {q.username || q.userId}
                      </span>
                      <span className="text-[10px] text-zinc-500">
                        {(q.savedRoleIds || []).length} saved role(s)
                      </span>
                    </div>
                    <div className="text-zinc-400 text-[11px]">{q.reason}</div>
                    <button
                      type="button"
                      onClick={() => handleUnquarantineMember(q.userId)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium"
                    >
                      <RotateCcw className="w-3 h-3" /> Unquarantine &amp; Restore Roles
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Live Security Alert Feed */}
          <div className="lg:col-span-7 bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">Security Event Feed</h2>
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200"
              >
                <option value="">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>

            <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {visibleEvents.length === 0 ? (
                <div className="text-xs text-zinc-500 text-center py-12 border border-dashed border-zinc-800 rounded-lg">
                  No security incidents recorded yet.
                </div>
              ) : (
                visibleEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 space-y-1 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full uppercase font-semibold ${
                            SEVERITY_BADGE[ev.severity] || SEVERITY_BADGE.low
                          }`}
                        >
                          {ev.severity}
                        </span>
                        <span className="font-mono font-semibold text-white">{ev.eventType}</span>
                        <span className="text-[11px] text-zinc-500">[{ev.module}]</span>
                      </div>
                      <span className="text-[11px] text-zinc-500">
                        {new Date(ev.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-zinc-300">{ev.details}</div>
                    <div className="text-[11px] text-zinc-500 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>Action: {ev.actionTaken}</span>
                      {ev.executorId && <span>Executor: {ev.executorTag || ev.executorId}</span>}
                      {ev.targetId && <span>Target: {ev.targetName || ev.targetId}</span>}
                      {ev.restored && <span className="text-emerald-400">Auto-Restored</span>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
}
