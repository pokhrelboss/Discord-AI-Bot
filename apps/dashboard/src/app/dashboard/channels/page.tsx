'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Check,
  RefreshCw,
  Hash,
  Info,
  Volume2,
  Folder,
  Megaphone,
  MessagesSquare,
  Search,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import { fetchChannels, updateChannelConfig, deleteChannelConfig } from '@/lib/api';

const CHANNEL_MODES = [
  {
    value: 'REPLY_ALL',
    label: 'Reply-All (#general)',
    desc: 'Natural conversation without /ask or pings',
  },
  {
    value: 'SMART_CONVERSATION',
    label: 'Smart Conversation',
    desc: 'Replies to mentions, questions & ongoing threads',
  },
  {
    value: 'MENTION_ONLY',
    label: 'Mention-Only (Default)',
    desc: 'Only responds on @mention, reply, or direct Discord AI Bot address',
  },
  {
    value: 'MODERATION_ONLY',
    label: 'Moderation-Only',
    desc: 'Runs automod filters; zero AI text replies',
  },
  {
    value: 'TICKET',
    label: 'Ticket Support',
    desc: 'Treated as customer support channel unless staff claims',
  },
  { value: 'DISABLED', label: 'Disabled / Off', desc: 'No AI replies in this channel' },
];

type ChannelFilterTab = 'all' | 'text' | 'voice' | 'category';

function renderChannelIcon(ch: any) {
  if (ch.isCategory || ch.type === 4) return <Folder className="w-4 h-4 text-amber-400" />;
  if (ch.isVoice || ch.type === 2 || ch.type === 13)
    return <Volume2 className="w-4 h-4 text-emerald-400" />;
  if (ch.isAnnouncement || ch.type === 5) return <Megaphone className="w-4 h-4 text-sky-400" />;
  if (ch.isForum || ch.type === 15 || ch.type === 16)
    return <MessagesSquare className="w-4 h-4 text-purple-400" />;
  return <Hash className="w-4 h-4 text-zinc-400" />;
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState<any[]>([]);
  const [discordChannels, setDiscordChannels] = useState<any[]>([]);
  const [discordRoles, setDiscordRoles] = useState<any[]>([]);
  const [generalChannelId, setGeneralChannelId] = useState<string | null>(null);
  const [activeGuildId, setActiveGuildId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const mutationPending = useRef(false);

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<ChannelFilterTab>('all');

  const [newChannelId, setNewChannelId] = useState('');
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelMode, setNewChannelMode] = useState('SMART_CONVERSATION');
  const [savedId, setSavedId] = useState<string | null>(null);

  async function loadChannels() {
    setLoading(true);
    try {
      const res = await fetchChannels();
      setChannels(res.channels || []);
      setDiscordChannels(res.discordChannels || []);
      setDiscordRoles(res.discordRoles || []);
      setGeneralChannelId(res.generalChannelId || null);
      setActiveGuildId(res.guildId || null);
    } catch (err) {
      console.error('Failed to load channels', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadChannels();
    const onSwitch = () => {
      void loadChannels();
    };
    window.addEventListener('bot:guild-changed', onSwitch);
    return () => window.removeEventListener('bot:guild-changed', onSwitch);
  }, []);

  async function handleUpdate(channelId: string, patch: any) {
    if (mutationPending.current) return;
    mutationPending.current = true;
    setSaving(true);
    try {
      await updateChannelConfig(activeGuildId || undefined, channelId, patch);
      setSavedId(channelId);
      await loadChannels();
      setTimeout(() => setSavedId(null), 2000);
    } catch (err) {
      console.error('Failed to update channel', err);
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  }

  async function handleRemovePolicy(channelId: string) {
    if (mutationPending.current) return;
    mutationPending.current = true;
    setSaving(true);
    try {
      await deleteChannelConfig(activeGuildId || undefined, channelId);
      await loadChannels();
    } catch (err) {
      console.error('Failed to remove channel override', err);
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  }

  function handleSelectDiscordChannel(id: string) {
    setNewChannelId(id);
    const match = discordChannels.find((c) => c.id === id);
    if (match) setNewChannelName(`#${match.name}`);
  }

  const policyMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const c of channels) map.set(c.channelId, c);
    return map;
  }, [channels]);

  const liveIdSet = useMemo(() => new Set(discordChannels.map((c) => c.id)), [discordChannels]);
  const stalePolicies = useMemo(
    () => channels.filter((c) => discordChannels.length > 0 && !liveIdSet.has(c.channelId)),
    [channels, discordChannels.length, liveIdSet]
  );

  const counts = useMemo(() => {
    const textCount = discordChannels.filter(
      (c) => c.isText || (!c.isVoice && !c.isCategory)
    ).length;
    const voiceCount = discordChannels.filter((c) => c.isVoice).length;
    const catCount = discordChannels.filter((c) => c.isCategory).length;
    return {
      total: discordChannels.length,
      textCount,
      voiceCount,
      catCount,
    };
  }, [discordChannels]);

  const filteredLiveChannels = useMemo(() => {
    const q = search.trim().toLowerCase().normalize('NFKC');
    return discordChannels.filter((c) => {
      if (filterTab === 'text' && (c.isVoice || c.isCategory)) return false;
      if (filterTab === 'voice' && !c.isVoice) return false;
      if (filterTab === 'category' && !c.isCategory) return false;
      if (!q) return true;
      const nameNorm = String(c.normalizedName || c.name || '').toLowerCase();
      const parentNorm = String(c.parentName || '')
        .normalize('NFKC')
        .toLowerCase();
      return (
        nameNorm.includes(q) ||
        String(c.name || '')
          .toLowerCase()
          .includes(q) ||
        parentNorm.includes(q) ||
        String(c.id || '').includes(q)
      );
    });
  }, [discordChannels, filterTab, search]);

  return (
    <fieldset disabled={saving} aria-busy={saving} className="space-y-8 max-w-7xl mx-auto min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <MessageSquare className="w-6 h-6 text-indigo-400" />
            Channel controls
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Choose where Discord AI Bot replies and adjust its tone, reply length, and streaming
            behavior.
          </p>
        </div>
        <button
          onClick={loadChannels}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Channels
        </button>
      </div>

      {/* Live Channel Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[11px] text-zinc-400">All Live Discord Channels</div>
          <div className="text-xl font-bold text-white font-mono mt-1">{counts.total}</div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[11px] text-zinc-400">Text / Announcement / Forum</div>
          <div className="text-xl font-bold text-indigo-300 font-mono mt-1">{counts.textCount}</div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[11px] text-zinc-400">Voice &amp; Stage Channels</div>
          <div className="text-xl font-bold text-emerald-300 font-mono mt-1">
            {counts.voiceCount}
          </div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[11px] text-zinc-400">Categories / Custom Policies</div>
          <div className="text-xl font-bold text-amber-300 font-mono mt-1">
            {counts.catCount} / {channels.length}
          </div>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-zinc-900/60 border border-zinc-800 flex items-start gap-3">
        <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
        <div className="text-xs text-zinc-300 space-y-1">
          <div className="font-semibold text-white">Live Hot-Reload Policy Routing:</div>
          <div>
            • Changes save persistently and immediately update live bot message routing without
            restarting.
          </div>
          <div>
            • If a channel shows a <strong>Missing View/Send</strong> warning, grant the bot role
            permission in that Discord channel so it can read/reply there.
          </div>
        </div>
      </div>

      {/* All Live Server Channels Explorer */}
      <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">All Live Discord Server Channels</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Showing {filteredLiveChannels.length} of {discordChannels.length} server channel(s)
              {activeGuildId ? ` · Server ${activeGuildId}` : ''}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-zinc-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search channel or category..."
                className="pl-8 pr-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-200 w-52"
              />
            </div>

            <div className="flex rounded-lg bg-zinc-950 p-0.5 border border-zinc-800 text-[11px]">
              {(
                [
                  { id: 'all', label: `All (${counts.total})` },
                  { id: 'text', label: `Text (${counts.textCount})` },
                  { id: 'voice', label: `Voice (${counts.voiceCount})` },
                  { id: 'category', label: `Categories (${counts.catCount})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setFilterTab(t.id)}
                  className={`px-2.5 py-1 rounded font-medium ${
                    filterTab === t.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading && discordChannels.length === 0 ? (
          <div className="p-10 text-center text-xs text-zinc-500">
            Loading live Discord server channels...
          </div>
        ) : filteredLiveChannels.length === 0 ? (
          <div className="p-10 text-center text-xs text-zinc-500">
            No live server channels found. Check that the bot is online and invited to the active
            server in the left sidebar.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {filteredLiveChannels.map((ch) => {
              const policy = policyMap.get(ch.id);
              const isGeneralDefault = generalChannelId === ch.id;
              const effectiveMode =
                policy?.mode || (isGeneralDefault ? 'REPLY_ALL' : 'MENTION_ONLY');
              const canManageMessagePolicy = !ch.isCategory && !ch.isVoice;

              return (
                <div
                  key={ch.id}
                  className={`p-3.5 space-y-2.5 ${
                    ch.isCategory ? 'bg-zinc-950/80' : 'hover:bg-zinc-900/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0">
                        {renderChannelIcon(ch)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-white truncate">
                            {ch.isCategory ? ch.name : `#${ch.name}`}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400 uppercase">
                            {ch.typeLabel || 'channel'}
                          </span>
                          {ch.parentName && !ch.isCategory && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                              📁 {ch.parentName}
                            </span>
                          )}
                          {isGeneralDefault && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 font-semibold">
                              Default #general
                            </span>
                          )}
                          {policy && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium">
                              Custom Policy
                            </span>
                          )}
                          {ch.botCanView === false && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-300 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> Missing ViewChannel
                            </span>
                          )}
                          {canManageMessagePolicy &&
                            ch.botCanView !== false &&
                            ch.botCanSend === false && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" /> Read-Only for Bot
                              </span>
                            )}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500">{ch.id}</div>
                      </div>
                    </div>

                    {canManageMessagePolicy ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <select
                          value={effectiveMode}
                          onChange={(e) =>
                            handleUpdate(ch.id, {
                              channelName: `#${ch.name}`,
                              mode: e.target.value,
                            })
                          }
                          className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-200 px-2.5 py-1.5"
                        >
                          {CHANNEL_MODES.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>

                        <select
                          value={policy?.humorLevel || 'balanced'}
                          onChange={(e) =>
                            handleUpdate(ch.id, {
                              channelName: `#${ch.name}`,
                              mode: effectiveMode,
                              humorLevel: e.target.value,
                            })
                          }
                          className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-2 py-1.5"
                        >
                          <option value="neutral">Humor: Neutral</option>
                          <option value="balanced">Humor: Balanced</option>
                          <option value="playful">Humor: Playful</option>
                        </select>

                        <select
                          value={policy?.replyLength || 'short'}
                          onChange={(e) =>
                            handleUpdate(ch.id, {
                              channelName: `#${ch.name}`,
                              mode: effectiveMode,
                              replyLength: e.target.value,
                            })
                          }
                          className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-2 py-1.5"
                        >
                          <option value="short">Length: Short</option>
                          <option value="balanced">Length: Balanced</option>
                          <option value="detailed">Length: Detailed</option>
                        </select>

                        <label className="flex items-center gap-1.5 text-zinc-300 px-1.5">
                          <input
                            type="checkbox"
                            checked={policy?.streamingEnabled ?? true}
                            onChange={(e) =>
                              handleUpdate(ch.id, {
                                channelName: `#${ch.name}`,
                                mode: effectiveMode,
                                streamingEnabled: e.target.checked,
                              })
                            }
                            className="rounded bg-zinc-950 border-zinc-800 text-indigo-600"
                          />
                          Stream
                        </label>

                        {savedId === ch.id && (
                          <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" /> Saved
                          </span>
                        )}

                        {policy && (
                          <button
                            onClick={() => handleRemovePolicy(ch.id)}
                            className="p-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-rose-400 hover:border-rose-500/40"
                            title="Reset to default channel policy"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] text-zinc-500 font-mono">
                        {ch.isVoice
                          ? 'Configure voice behavior on General VC page'
                          : 'Discord Category Container'}
                      </div>
                    )}
                  </div>

                  {canManageMessagePolicy && policy && discordRoles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-11 text-[11px]">
                      <span className="text-zinc-500 mr-1">Ignored Roles:</span>
                      {discordRoles.map((role: any) => {
                        const ignored = (policy.ignoreRoleIds || []).includes(role.id);
                        return (
                          <button
                            key={role.id}
                            onClick={() => {
                              const prev: string[] = policy.ignoreRoleIds || [];
                              const next = ignored
                                ? prev.filter((id) => id !== role.id)
                                : [...prev, role.id];
                              handleUpdate(ch.id, { ignoreRoleIds: next });
                            }}
                            className={`px-2 py-0.5 rounded border transition-colors ${
                              ignored
                                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:border-zinc-700'
                            }`}
                          >
                            @{role.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Bind Channel Manually */}
      <div className="p-5 bg-zinc-900/60 border border-zinc-800 rounded-xl space-y-4">
        <h2 className="text-sm font-semibold text-white">
          Configure Channel Override by Selection or ID
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="channels-field-1"
            >
              Select Server Channel
            </label>
            <select
              id="channels-field-1"
              value={newChannelId}
              onChange={(e) => handleSelectDiscordChannel(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
            >
              <option value="">-- Choose live channel --</option>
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
            <label className="text-xs font-medium text-zinc-300 block mb-1">
              Or Enter Channel ID &amp; Label
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="ID"
                value={newChannelId}
                onChange={(e) => setNewChannelId(e.target.value)}
                className="w-1/2 bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
              <input
                type="text"
                placeholder="#name"
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                className="w-1/2 bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              />
            </div>
          </div>

          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="channels-field-2"
            >
              Operating Mode
            </label>
            <select
              id="channels-field-2"
              value={newChannelMode}
              onChange={(e) => setNewChannelMode(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
            >
              {CHANNEL_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <button
              onClick={() => {
                if (newChannelId) {
                  handleUpdate(newChannelId, {
                    channelName: newChannelName || `#${newChannelId.slice(-4)}`,
                    mode: newChannelMode,
                  });
                  setNewChannelId('');
                  setNewChannelName('');
                }
              }}
              disabled={!newChannelId}
              className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold disabled:opacity-50"
            >
              Save Channel Mode
            </button>
          </div>
        </div>
      </div>

      {/* Stale Policies Cleanup (if any remain from previous servers) */}
      {stalePolicies.length > 0 && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-amber-300">
              Previous Server Channel Overrides ({stalePolicies.length} stale channel IDs not in
              this server)
            </div>
          </div>
          <div className="space-y-2">
            {stalePolicies.map((ch) => (
              <div
                key={ch.channelId}
                className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs"
              >
                <div>
                  <span className="font-semibold text-zinc-200">
                    {ch.channelName || ch.channelId}
                  </span>
                  <span className="ml-2 font-mono text-zinc-500">{ch.channelId}</span>
                </div>
                <button
                  onClick={() => handleRemovePolicy(ch.channelId)}
                  className="px-2.5 py-1 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 hover:bg-rose-500/25 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Remove Stale
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </fieldset>
  );
}
