'use client';

import { useEffect, useState } from 'react';
import {
  Sliders,
  Check,
  Shield,
  Plus,
  RotateCw,
  Trash2,
  Copy,
  Bot,
  Server,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import {
  fetchGuildConfig,
  updateGuildConfig,
  fetchChannels,
  fetchAvailableGuilds,
  switchActiveGuild,
  deploySlashCommands,
  fetchRbacSettings,
  updateRbacMode,
  createRbacUser,
  updateRbacUser,
  deleteRbacUser,
} from '@/lib/api';

const COMMAND_KEYS = ['ask', 'voice', 'products', 'support', 'ticket', 'privacy', 'help'];

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [discordChannels, setDiscordChannels] = useState<any[]>([]);
  const [discordRoles, setDiscordRoles] = useState<any[]>([]);
  const [availableGuilds, setAvailableGuilds] = useState<any[]>([]);
  const [activeGuildId, setActiveGuildId] = useState('');
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [switchingGuildId, setSwitchingGuildId] = useState<string | null>(null);
  const [deployingCommands, setDeployingCommands] = useState(false);

  // Guild & Bot Config
  const [guildName, setGuildName] = useState('');
  const [ownerDiscordId, setOwnerDiscordId] = useState('');
  const [generalChannelId, setGeneralChannelId] = useState('');
  const [supportCategoryId, setSupportCategoryId] = useState('');
  const [transcriptsChannelId, setTranscriptsChannelId] = useState('');
  const [modLogsChannelId, setModLogsChannelId] = useState('');
  const [staffRoleIds, setStaffRoleIds] = useState<string[]>([]);
  const [botStatusText, setBotStatusText] = useState('Ready to help');
  const [botActivityType, setBotActivityType] = useState('Listening');
  const [botPresenceStatus, setBotPresenceStatus] = useState('online');
  const [commandPrefix, setCommandPrefix] = useState('!');
  const [respondToNameTriggers, setRespondToNameTriggers] = useState(true);
  const [maxOpenTicketsPerUser, setMaxOpenTicketsPerUser] = useState(3);
  const [enableCommands, setEnableCommands] = useState<Record<string, boolean>>({});

  // RBAC Security State
  const [authMode, setAuthMode] = useState<'hybrid_local_or_token' | 'strict_token'>(
    'hybrid_local_or_token'
  );
  const [rbacUsers, setRbacUsers] = useState<any[]>([]);
  const [newUsername, setNewUsername] = useState('');
  const [newRole, setNewRole] = useState<
    'OWNER' | 'ADMIN' | 'MANAGER' | 'MODERATOR' | 'SUPPORT_STAFF' | 'VIEWER'
  >('ADMIN');
  const [newDiscordId, setNewDiscordId] = useState('');
  const [issuedTokenBanner, setIssuedTokenBanner] = useState<string | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [availRes, res, chRes, rbacRes] = await Promise.all([
        fetchAvailableGuilds().catch(() => null),
        fetchGuildConfig(),
        fetchChannels().catch(() => null),
        fetchRbacSettings().catch(() => ({ authMode: 'hybrid_local_or_token', users: [] })),
      ]);

      if (availRes) {
        setAvailableGuilds(availRes.guilds || []);
        setActiveGuildId(availRes.activeGuildId || res?.guildId || '');
        setInviteUrl(availRes.inviteUrl || null);
      }

      setGuildName(res.guildName || '');
      setOwnerDiscordId(res.ownerDiscordId || '');
      setGeneralChannelId(res.generalChannelId || '');
      setSupportCategoryId(res.supportCategoryId || '');
      setTranscriptsChannelId(res.transcriptsChannelId || '');
      setModLogsChannelId(res.modLogsChannelId || '');
      setStaffRoleIds(res.staffRoleIds || []);
      setBotStatusText(res.botStatusText || 'Ready to help');
      setBotActivityType(res.botActivityType || 'Listening');
      setBotPresenceStatus(res.botPresenceStatus || 'online');
      setCommandPrefix(res.commandPrefix || '!');
      setRespondToNameTriggers(res.respondToNameTriggers ?? true);
      setMaxOpenTicketsPerUser(res.maxOpenTicketsPerUser ?? 3);
      setEnableCommands(res.enableCommands || {});

      if (chRes) {
        setDiscordChannels(chRes.discordChannels || []);
        setDiscordRoles(chRes.discordRoles || []);
      }

      setAuthMode(rbacRes.authMode || 'hybrid_local_or_token');
      setRbacUsers(rbacRes.users || []);
    } catch (err) {
      console.error('Failed to load settings', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    const onSwitch = () => {
      void loadAll();
    };
    window.addEventListener('bot:guild-changed', onSwitch);
    return () => window.removeEventListener('bot:guild-changed', onSwitch);
  }, []);

  async function handleSwitchServer(targetGuildId: string) {
    setSwitchingGuildId(targetGuildId);
    setFeedback(null);
    try {
      const res = await switchActiveGuild(targetGuildId, true);
      setFeedback(
        `Switched active server to ${res.guildName} (${res.channelsCount} channels loaded, slash commands ${res.commandsDeployed ? 'deployed' : 'ready'}).`
      );
      await loadAll();
    } catch (err: any) {
      setFeedback(`Server switch failed: ${err?.response?.data?.error || err?.message}`);
    } finally {
      setSwitchingGuildId(null);
    }
  }

  async function handleDeployCommands() {
    setDeployingCommands(true);
    setFeedback(null);
    try {
      const res = await deploySlashCommands(activeGuildId || undefined);
      setFeedback(
        res.ok
          ? `Successfully registered ${res.count} slash commands in guild ${res.guildId}.`
          : `Command deploy failed: ${res.error}`
      );
    } catch (err: any) {
      setFeedback(`Command deploy failed: ${err?.response?.data?.error || err?.message}`);
    } finally {
      setDeployingCommands(false);
    }
  }

  async function handleSaveSettings() {
    setSaving(true);
    setFeedback(null);
    try {
      await updateGuildConfig(undefined, {
        guildName,
        ownerDiscordId: ownerDiscordId || null,
        generalChannelId: generalChannelId || null,
        supportCategoryId: supportCategoryId || null,
        transcriptsChannelId: transcriptsChannelId || null,
        modLogsChannelId: modLogsChannelId || null,
        staffRoleIds,
        botStatusText,
        botActivityType,
        botPresenceStatus,
        commandPrefix,
        respondToNameTriggers,
        maxOpenTicketsPerUser: Number(maxOpenTicketsPerUser),
        enableCommands,
      });
      setFeedback('Settings saved & live Discord bot hot-reloaded.');
      await loadAll();
      setTimeout(() => setFeedback(null), 4000);
    } catch (err: any) {
      setFeedback(`Save failed: ${err?.response?.data?.error || err?.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateRbacUser() {
    if (!newUsername.trim()) return;
    setFeedback(null);
    try {
      const res = await createRbacUser({
        username: newUsername.trim(),
        role: newRole,
        discordUserId: newDiscordId.trim() || undefined,
        issueToken: true,
      });
      if (res.issuedTokenOnce) {
        setIssuedTokenBanner(res.issuedTokenOnce);
      }
      setNewUsername('');
      setNewDiscordId('');
      await loadAll();
    } catch (err: any) {
      setFeedback(err?.response?.data?.error || 'Failed creating user');
    }
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
          <Sliders className="w-6 h-6 text-zinc-300" />
          Server settings
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Set up your bot’s presence, commands, server channels, and operator access.
        </p>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-zinc-900 border border-indigo-500/40 text-xs text-indigo-200 flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {issuedTokenBanner && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-2">
          <div className="text-xs font-semibold text-amber-300">
            Save This Operator API Token Now (Shown Once Only):
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 bg-zinc-950 p-2 rounded border border-zinc-800 text-xs text-emerald-300 font-mono break-all">
              {issuedTokenBanner}
            </code>
            <button
              onClick={() => navigator.clipboard?.writeText(issuedTokenBanner)}
              className="px-3 py-2 rounded bg-zinc-900 border border-zinc-700 text-xs text-white flex items-center gap-1"
            >
              <Copy className="w-3.5 h-3.5" /> Copy
            </button>
          </div>
        </div>
      )}

      {/* Discord Server Connection & Switcher */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-indigo-400" />
              Connected Discord Server &amp; Bot Invite
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Switch which Discord server Discord AI Bot manages, invite the bot to a new server, or
              re-deploy slash commands.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {inviteUrl && (
              <>
                <a
                  href={inviteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Invite Bot to New Server</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(inviteUrl);
                    setFeedback('Copied OAuth2 bot invite link to clipboard.');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 hover:bg-zinc-800 text-zinc-300 text-xs flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Invite URL</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleDeployCommands}
              disabled={deployingCommands || !activeGuildId}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${deployingCommands ? 'animate-spin' : ''}`} />
              <span>{deployingCommands ? 'Deploying...' : 'Deploy Slash Commands'}</span>
            </button>
          </div>
        </div>

        {availableGuilds.length === 0 ? (
          <div className="p-4 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-amber-300">
            No Discord servers detected from the live bot right now. Invite Discord AI Bot using the
            button above and refresh this page.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {availableGuilds.map((g) => {
              const isActive = g.id === activeGuildId;
              return (
                <div
                  key={g.id}
                  className={`p-3.5 rounded-lg border flex items-center justify-between gap-3 ${
                    isActive
                      ? 'bg-indigo-600/15 border-indigo-500/40'
                      : 'bg-zinc-950 border-zinc-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">{g.name}</div>
                    <div className="text-[11px] font-mono text-zinc-400">
                      {g.id} · {g.memberCount ?? 0} members
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isActive || switchingGuildId !== null}
                    onClick={() => handleSwitchServer(g.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 ${
                      isActive
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-zinc-800 hover:bg-indigo-600 text-white'
                    }`}
                  >
                    {switchingGuildId === g.id
                      ? 'Switching...'
                      : isActive
                        ? 'Active Server'
                        : 'Switch Here'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bot Runtime & Discord Presence */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-6">
        <h2 className="text-base font-semibold text-white flex items-center gap-2">
          <Bot className="w-4 h-4 text-indigo-400" />
          Discord Bot Presence, Prefix &amp; Guild Channels
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-1"
            >
              Bot Activity Status Text
            </label>
            <input
              id="settings-field-1"
              type="text"
              value={botStatusText}
              onChange={(e) => setBotStatusText(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            />
          </div>
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-2"
            >
              Activity Type
            </label>
            <select
              id="settings-field-2"
              value={botActivityType}
              onChange={(e) => setBotActivityType(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            >
              <option value="Listening">Listening</option>
              <option value="Watching">Watching</option>
              <option value="Playing">Playing</option>
              <option value="Competing">Competing</option>
            </select>
          </div>
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-3"
            >
              Presence State
            </label>
            <select
              id="settings-field-3"
              value={botPresenceStatus}
              onChange={(e) => setBotPresenceStatus(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            >
              <option value="online">Online</option>
              <option value="idle">Idle</option>
              <option value="dnd">Do Not Disturb</option>
            </select>
          </div>

          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-4"
            >
              Text Command Prefix
            </label>
            <input
              id="settings-field-4"
              type="text"
              value={commandPrefix}
              onChange={(e) => setCommandPrefix(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
            />
          </div>
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-5"
            >
              Max Open Tickets / User
            </label>
            <input
              id="settings-field-5"
              type="number"
              min={1}
              max={10}
              value={maxOpenTicketsPerUser}
              onChange={(e) => setMaxOpenTicketsPerUser(Number(e.target.value))}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
            />
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={respondToNameTriggers}
                onChange={(e) => setRespondToNameTriggers(e.target.checked)}
              />
              <span>Respond to &quot;Hey Bot&quot; triggers across channels</span>
            </label>
          </div>

          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-6"
            >
              Server Display Name
            </label>
            <input
              id="settings-field-6"
              type="text"
              value={guildName}
              onChange={(e) => setGuildName(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            />
          </div>
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-7"
            >
              Owner Discord ID
            </label>
            <input
              id="settings-field-7"
              type="text"
              value={ownerDiscordId}
              readOnly
              onChange={(e) => setOwnerDiscordId(e.target.value)}
              placeholder="Numeric Discord User ID"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
            />
            <p className="text-[11px] text-zinc-500 mt-1">
              Set DISCORD_OWNER_ID on the server before starting. Authorization never uses display
              names.
            </p>
          </div>
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-8"
            >
              Default #general Channel
            </label>
            <select
              id="settings-field-8"
              value={generalChannelId}
              onChange={(e) => setGeneralChannelId(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            >
              <option value="">-- Select channel --</option>
              {discordChannels
                .filter((c) => !c.isVoice && !c.isCategory)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                    {c.parentName ? ` [${c.parentName}]` : ''} ({c.id})
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-9"
            >
              Ticket Category
            </label>
            <select
              id="settings-field-9"
              value={supportCategoryId}
              onChange={(e) => setSupportCategoryId(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            >
              <option value="">-- Optional Discord Category --</option>
              {discordChannels
                .filter((c) => c.isCategory || c.type === 4)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    📁 {c.name} ({c.id})
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-10"
            >
              Ticket Transcripts Channel
            </label>
            <select
              id="settings-field-10"
              value={transcriptsChannelId}
              onChange={(e) => setTranscriptsChannelId(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            >
              <option value="">-- Select text channel --</option>
              {discordChannels
                .filter((c) => !c.isVoice && !c.isCategory)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                    {c.parentName ? ` [${c.parentName}]` : ''}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="settings-field-11"
            >
              Moderation Log Channel
            </label>
            <select
              id="settings-field-11"
              value={modLogsChannelId}
              onChange={(e) => setModLogsChannelId(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
            >
              <option value="">-- Select text channel --</option>
              {discordChannels
                .filter((c) => !c.isVoice && !c.isCategory)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                    {c.parentName ? ` [${c.parentName}]` : ''}
                  </option>
                ))}
            </select>
          </div>
        </div>

        {/* Staff Role Picker */}
        {discordRoles.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-zinc-800">
            <div className="text-xs font-medium text-zinc-300">
              Authorized Staff Roles (Ticket claim, Mod, /voice join):
            </div>
            <div className="flex flex-wrap gap-1.5">
              {discordRoles.map((r) => {
                const selected = staffRoleIds.includes(r.id);
                return (
                  <button
                    type="button"
                    key={r.id}
                    onClick={() =>
                      setStaffRoleIds((prev) =>
                        selected ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                      )
                    }
                    className={`px-2.5 py-1 rounded text-xs border ${
                      selected
                        ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/40 font-medium'
                        : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    @{r.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Slash Command Toggles */}
        <div className="space-y-2 pt-2 border-t border-zinc-800">
          <div className="text-xs font-medium text-zinc-300">Enabled Discord Slash Commands:</div>
          <div className="flex flex-wrap gap-2">
            {COMMAND_KEYS.map((cmd) => {
              const on = enableCommands[cmd] !== false;
              return (
                <button
                  type="button"
                  key={cmd}
                  onClick={() => setEnableCommands((prev) => ({ ...prev, [cmd]: !on }))}
                  className={`px-3 py-1 rounded-lg text-xs font-mono border ${
                    on
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-zinc-950 text-zinc-500 border-zinc-800 line-through'
                  }`}
                >
                  /{cmd}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-3 border-t border-zinc-800 flex justify-end">
          <button
            onClick={handleSaveSettings}
            disabled={saving}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold"
          >
            {saving ? 'Saving...' : 'Save Settings & Hot-Reload Bot'}
          </button>
        </div>
      </div>

      {/* Role-Based Access Control (RBAC) Management */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-400" />
              Role-Based Dashboard Permissions &amp; Operator Tokens
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Enforce token authentication or assign scoped staff permissions (`OWNER`, `ADMIN`,
              `MANAGER`, `MODERATOR`, `SUPPORT_STAFF`, `VIEWER`).
            </p>
          </div>

          <select
            value={authMode}
            onChange={async (e) => {
              const nextMode = e.target.value as any;
              try {
                await updateRbacMode(nextMode);
                setAuthMode(nextMode);
                setFeedback(`RBAC mode switched to ${nextMode}.`);
              } catch (err: any) {
                setFeedback(err?.response?.data?.error || 'Could not change RBAC mode');
              }
            }}
            className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200"
          >
            <option value="hybrid_local_or_token">Hybrid Local Console / RBAC Token</option>
            <option value="strict_token">Strict Token Required (Production)</option>
          </select>
        </div>

        {/* Create Staff Operator */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 p-3.5 rounded-lg bg-zinc-950 border border-zinc-800">
          <input
            type="text"
            placeholder="Operator Name (e.g. Support Mod)"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as any)}
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
          >
            <option value="OWNER">OWNER (Full Control + Secrets)</option>
            <option value="ADMIN">ADMIN (Config + AI + Voice + Rules)</option>
            <option value="MANAGER">MANAGER (Stats + Voice + KB + Tickets)</option>
            <option value="MODERATOR">MODERATOR (AutoMod + Tickets Read)</option>
            <option value="SUPPORT_STAFF">SUPPORT_STAFF (Tickets Claim/Notes)</option>
            <option value="VIEWER">VIEWER (Read-Only Dashboard)</option>
          </select>
          <input
            type="text"
            placeholder="Discord User ID (optional)"
            value={newDiscordId}
            onChange={(e) => setNewDiscordId(e.target.value)}
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
          />
          <button
            onClick={handleCreateRbacUser}
            disabled={!newUsername.trim()}
            className="flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold px-3 py-2"
          >
            <Plus className="w-3.5 h-3.5" /> Add &amp; Issue Token
          </button>
        </div>

        {/* Users List */}
        <div className="divide-y divide-zinc-800 border border-zinc-800 rounded-lg bg-zinc-950/60">
          {rbacUsers.map((u) => (
            <div
              key={u.id}
              className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div>
                <div className="font-semibold text-white flex items-center gap-2">
                  <span>{u.username}</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-indigo-300">
                    {u.role}
                  </span>
                  {!u.active && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                      DISABLED
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-zinc-500">
                  Token: {u.tokenHint} {u.discordUserId ? `• Discord: ${u.discordUserId}` : ''}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    const res = await updateRbacUser(u.id, { rotateToken: true });
                    if (res.issuedTokenOnce) setIssuedTokenBanner(res.issuedTokenOnce);
                    await loadAll();
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-amber-300"
                >
                  <RotateCw className="w-3 h-3" /> Rotate Token
                </button>
                <button
                  onClick={async () => {
                    await updateRbacUser(u.id, { active: !u.active });
                    await loadAll();
                  }}
                  className="px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-300"
                >
                  {u.active ? 'Disable' : 'Enable'}
                </button>
                {u.id !== 'rbac_owner_default' && (
                  <button
                    onClick={async () => {
                      await deleteRbacUser(u.id);
                      await loadAll();
                    }}
                    className="p-1.5 rounded bg-rose-500/10 border border-rose-500/30 text-rose-400 hover:bg-rose-500/20"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
