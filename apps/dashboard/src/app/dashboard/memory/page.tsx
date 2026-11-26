'use client';

import { useEffect, useState } from 'react';
import {
  Brain,
  Search,
  Plus,
  Trash2,
  Edit3,
  Save,
  RefreshCw,
  ShieldCheck,
  Zap,
  UserCheck,
  Database,
  Check,
  X,
} from 'lucide-react';
import {
  fetchMemories,
  createMemoryEntry,
  updateMemoryEntry,
  deleteMemoryEntry,
  wipeUserMemories,
  toggleUserMemoryConsent,
  pruneExpiredMemories,
  updateMemoryAndStreamingSettings,
} from '@/lib/api';

const MEMORY_TYPES = [
  { value: '', label: 'All Types' },
  { value: 'owner_knowledge', label: 'Owner Knowledge' },
  { value: 'server_knowledge', label: 'Server Knowledge' },
  { value: 'user_fact', label: 'User Facts' },
  { value: 'ticket_summary', label: 'Ticket Summaries' },
  { value: 'voice_context', label: 'Voice Context' },
];

export default function MemoryAndStreamingPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Filters
  const [typeFilter, setTypeFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [userFilter, setUserFilter] = useState('');

  // Loaded data
  const [items, setItems] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [userConsents, setUserConsents] = useState<any[]>([]);
  const [messagingMetrics, setMessagingMetrics] = useState<any>({});

  // Settings
  const [ownerDiscordId, setOwnerDiscordId] = useState('');
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [memoryDefaultOptIn, setMemoryDefaultOptIn] = useState(true);
  const [voiceMemoryEnabled, setVoiceMemoryEnabled] = useState(true);
  const [memoryRetentionDays, setMemoryRetentionDays] = useState(30);
  const [memoryMaxItemsPerUser, setMemoryMaxItemsPerUser] = useState(25);
  const [memorySemanticTopK, setMemorySemanticTopK] = useState(4);
  const [shortTermContextTurns, setShortTermContextTurns] = useState(10);
  const [shortTermTtlMinutes, setShortTermTtlMinutes] = useState(120);
  const [streamUpdateIntervalMs, setStreamUpdateIntervalMs] = useState(850);
  const [streamInitialDelayMs, setStreamInitialDelayMs] = useState(500);
  const [streamMinChunkChars, setStreamMinChunkChars] = useState(48);

  // New memory creation
  const [newType, setNewType] = useState<
    'owner_knowledge' | 'server_knowledge' | 'user_fact' | 'ticket_summary' | 'voice_context'
  >('owner_knowledge');
  const [newCategory, setNewCategory] = useState('owner');
  const [newUserId, setNewUserId] = useState('');
  const [newContent, setNewContent] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState('');

  async function loadAll(overrideFilters?: { type?: string; search?: string; userId?: string }) {
    setLoading(true);
    try {
      const res = await fetchMemories({
        type: overrideFilters?.type ?? typeFilter,
        search: overrideFilters?.search ?? searchQuery,
        userId: overrideFilters?.userId ?? userFilter,
      });
      setItems(res.items || []);
      setSessions(res.sessions || []);
      setUserConsents(res.userConsents || []);
      setMessagingMetrics(res.messagingMetrics || {});

      if (res.settings) {
        const s = res.settings;
        setOwnerDiscordId(s.ownerDiscordId || '');
        setMemoryEnabled(s.memoryEnabled ?? true);
        setMemoryDefaultOptIn(s.memoryDefaultOptIn ?? true);
        setVoiceMemoryEnabled(s.voiceMemoryEnabled ?? true);
        setMemoryRetentionDays(s.memoryRetentionDays ?? 30);
        setMemoryMaxItemsPerUser(s.memoryMaxItemsPerUser ?? 25);
        setMemorySemanticTopK(s.memorySemanticTopK ?? 4);
        setShortTermContextTurns(s.shortTermContextTurns ?? 10);
        setShortTermTtlMinutes(s.shortTermTtlMinutes ?? 120);
        setStreamUpdateIntervalMs(s.streamUpdateIntervalMs ?? 850);
        setStreamInitialDelayMs(s.streamInitialDelayMs ?? 500);
        setStreamMinChunkChars(s.streamMinChunkChars ?? 48);
      }
    } catch (err: any) {
      setFeedback({
        ok: false,
        msg: err?.response?.data?.error || 'Failed to load memory settings',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSaveSettings() {
    setSaving(true);
    setFeedback(null);
    try {
      await updateMemoryAndStreamingSettings({
        ownerDiscordId: ownerDiscordId.trim() || null,
        memoryEnabled,
        memoryDefaultOptIn,
        voiceMemoryEnabled,
        memoryRetentionDays,
        memoryMaxItemsPerUser,
        memorySemanticTopK,
        shortTermContextTurns,
        shortTermTtlMinutes,
        streamUpdateIntervalMs,
        streamInitialDelayMs,
        streamMinChunkChars,
      });
      setFeedback({
        ok: true,
        msg: 'Memory retention, owner Discord ID & streaming intervals saved and synced to the live bot.',
      });
    } catch (err: any) {
      setFeedback({ ok: false, msg: err?.response?.data?.error || 'Failed to save settings' });
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newContent.trim()) return;
    setFeedback(null);
    try {
      await createMemoryEntry({
        memoryType: newType,
        category: newCategory.trim() || 'manual',
        ...(newType !== 'owner_knowledge' && newType !== 'server_knowledge' && newUserId.trim()
          ? { userId: newUserId.trim() }
          : {}),
        content: newContent.trim(),
        isApproved: true,
      });
      setNewContent('');
      setFeedback({ ok: true, msg: 'Approved memory item stored & indexed cleanly.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({
        ok: false,
        msg: err?.response?.data?.error || 'Rejected by memory safety filter',
      });
    }
  }

  async function handleSaveEdit(id: string) {
    setFeedback(null);
    try {
      await updateMemoryEntry(id, { content: editContent, category: editCategory });
      setEditingId(null);
      await loadAll();
    } catch (err: any) {
      setFeedback({
        ok: false,
        msg: err?.response?.data?.error || 'Failed to update memory entry',
      });
    }
  }

  async function handleDelete(id: string) {
    await deleteMemoryEntry(id);
    await loadAll();
  }

  async function handlePrune() {
    const res = await pruneExpiredMemories();
    setFeedback({ ok: true, msg: `Pruned ${res.prunedCount || 0} expired memory item(s).` });
    await loadAll();
  }

  async function handleWipeUser(uid: string) {
    const res = await wipeUserMemories(uid);
    setFeedback({
      ok: true,
      msg: `Deleted ${res.deletedMemories || 0} memory item(s) and cleared ${res.clearedSessions || 0} session(s) for user ${uid}.`,
    });
    await loadAll();
  }

  async function handleToggleUserOptIn(uid: string, nextVal: boolean) {
    await toggleUserMemoryConsent(uid, nextVal);
    await loadAll();
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Brain className="w-6 h-6 text-indigo-400" />
            Memory &amp; streaming
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Manage what Discord AI Bot remembers, verify the server owner, and tune how replies
            appear.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handlePrune}
            className="px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
          >
            Prune Expired
          </button>
          <button
            onClick={() => loadAll()}
            disabled={loading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            feedback.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          <span>{feedback.msg}</span>
          <button onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Reliability Counters */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Stored Memories</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">{items.length}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5">Persisted across restarts</div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Active / Saved Sessions</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">{sessions.length}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5">
            Short-term TTL: {shortTermTtlMinutes}m
          </div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Duplicates Blocked</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1 font-mono">
            {messagingMetrics?.duplicateEventsBlocked ?? 0}
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5">
            Sent: {messagingMetrics?.totalResponsesSent ?? 0} | Splits:{' '}
            {messagingMetrics?.splitMessagesSent ?? 0}
          </div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Edits / Failed / Retries</div>
          <div className="text-2xl font-bold text-indigo-300 mt-1 font-mono">
            {messagingMetrics?.streamEditsPerformed ?? 0}
            <span className="text-sm text-zinc-500 font-normal">
              {' '}
              / {messagingMetrics?.failedMessageEdits ?? 0} /{' '}
              {messagingMetrics?.rateLimitRetries ?? 0}
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5">Serialized FIFO streaming</div>
        </div>
      </div>

      {/* Settings: Owner Identity + Retention + Streaming Intervals */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            Verified Owner Recognition &amp; Retention Policy
          </h2>

          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="memory-field-1"
            >
              Owner Discord User ID
            </label>
            <input
              id="memory-field-1"
              readOnly
              type="text"
              value={ownerDiscordId}
              onChange={(e) => setOwnerDiscordId(e.target.value)}
              placeholder="Numeric Discord User ID e.g. 900000000000000005"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-white font-mono"
            />
            <p className="text-[11px] text-zinc-500 mt-1">
              Configured with DISCORD_OWNER_ID at server startup. Display names and roles cannot
              acquire owner privileges.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-xs text-zinc-400 block mb-1" htmlFor="memory-field-2">
                Memory Retention (Days)
              </label>
              <input
                id="memory-field-2"
                type="number"
                min={1}
                max={3650}
                value={memoryRetentionDays}
                onChange={(e) => setMemoryRetentionDays(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label className="text-xs text-zinc-400 block mb-1" htmlFor="memory-field-3">
                Max Memories / User
              </label>
              <input
                id="memory-field-3"
                type="number"
                min={5}
                max={200}
                value={memoryMaxItemsPerUser}
                onChange={(e) => setMemoryMaxItemsPerUser(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label className="text-xs text-zinc-400 block mb-1" htmlFor="memory-field-4">
                Semantic Top-K Results
              </label>
              <input
                id="memory-field-4"
                type="number"
                min={1}
                max={12}
                value={memorySemanticTopK}
                onChange={(e) => setMemorySemanticTopK(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label className="text-xs text-zinc-400 block mb-1">
                Short-Term Turns / TTL (min)
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={shortTermContextTurns}
                  onChange={(e) => setShortTermContextTurns(Number(e.target.value))}
                  className="w-1/2 bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
                  title="Recent context turns"
                />
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={shortTermTtlMinutes}
                  onChange={(e) => setShortTermTtlMinutes(Number(e.target.value))}
                  className="w-1/2 bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
                  title="Session TTL in minutes"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-1 text-xs text-zinc-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={memoryEnabled}
                onChange={(e) => setMemoryEnabled(e.target.checked)}
              />
              <span>Enable persistent AI memory across restarts</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={memoryDefaultOptIn}
                onChange={(e) => setMemoryDefaultOptIn(e.target.checked)}
              />
              <span>
                Opt members into personal preference memory by default (users can run /privacy
                memory-opt-out)
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceMemoryEnabled}
                onChange={(e) => setVoiceMemoryEnabled(e.target.checked)}
              />
              <span>
                Allow voice conversation topic continuity (only for opted-in users; no raw private
                transcripts)
              </span>
            </label>
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400" />
              Discord Streaming Speed &amp; Edit Intervals
            </h2>
            <p className="text-xs text-zinc-400">
              Controls serialized single-message live editing so fast answers finish in 1 clean
              reply and long responses edit smoothly without hitting Discord rate limits.
            </p>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-300">Edit Interval (streamUpdateIntervalMs)</span>
                <span className="font-mono text-indigo-300">{streamUpdateIntervalMs} ms</span>
              </div>
              <input
                type="range"
                min={250}
                max={2500}
                step={50}
                value={streamUpdateIntervalMs}
                onChange={(e) => setStreamUpdateIntervalMs(Number(e.target.value))}
                className="w-full accent-indigo-500"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-300">Initial Preview Delay (streamInitialDelayMs)</span>
                <span className="font-mono text-indigo-300">{streamInitialDelayMs} ms</span>
              </div>
              <input
                type="range"
                min={150}
                max={1500}
                step={50}
                value={streamInitialDelayMs}
                onChange={(e) => setStreamInitialDelayMs(Number(e.target.value))}
                className="w-full accent-indigo-500"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-300">Minimum Preview Chunk (streamMinChunkChars)</span>
                <span className="font-mono text-indigo-300">{streamMinChunkChars} chars</span>
              </div>
              <input
                type="range"
                min={16}
                max={200}
                step={4}
                value={streamMinChunkChars}
                onChange={(e) => setStreamMinChunkChars(Number(e.target.value))}
                className="w-full accent-indigo-500"
              />
            </div>
          </div>

          <button
            onClick={handleSaveSettings}
            disabled={saving}
            className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white flex items-center justify-center gap-2 transition"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving ? 'Saving & Reloading Bot...' : 'Save Memory & Streaming Configuration'}
            </span>
          </button>
        </div>
      </div>

      {/* Add Curated / Approved Memory Entry */}
      <form
        onSubmit={handleCreateMemory}
        className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4"
      >
        <h2 className="text-sm font-semibold text-white flex items-center gap-2">
          <Plus className="w-4 h-4 text-indigo-400" />
          Add Approved Owner, Server, or User Memory
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as any)}
            className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-white"
          >
            <option value="owner_knowledge">owner_knowledge (Owner / Discord AI Bot)</option>
            <option value="server_knowledge">server_knowledge (Approved Info)</option>
            <option value="user_fact">user_fact (Scoped by User ID)</option>
          </select>
          <input
            type="text"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            placeholder="Category (e.g. owner, setup, rules)"
            className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-white"
          />
          <input
            type="text"
            value={newUserId}
            onChange={(e) => setNewUserId(e.target.value)}
            disabled={newType === 'owner_knowledge' || newType === 'server_knowledge'}
            placeholder="Discord User ID (for user_fact)"
            className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-white font-mono disabled:opacity-40"
          />
          <button
            type="submit"
            className="bg-indigo-600 hover:bg-indigo-500 rounded-lg px-4 py-2 text-xs font-semibold text-white"
          >
            Add Memory
          </button>
        </div>
        <textarea
          rows={2}
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          placeholder="Concise verified fact (passwords, API keys, and secrets are automatically blocked)..."
          className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-white"
        />
      </form>

      {/* Searchable Memory Table */}
      <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">Stored Memory Explorer</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadAll()}
                placeholder="Search memories..."
                className="bg-zinc-950 border border-zinc-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white"
              />
            </div>
            <input
              type="text"
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              placeholder="Filter User ID"
              className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono w-36"
            />
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                loadAll({ type: e.target.value });
              }}
              className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              {MEMORY_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <button
              onClick={() => loadAll()}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 text-xs text-white hover:bg-zinc-700"
            >
              Search
            </button>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No matching memories stored yet.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80 max-h-[420px] overflow-y-auto">
            {items.map((item) => (
              <div key={item.id} className="p-4 flex flex-col gap-2 hover:bg-zinc-900/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono">
                      {item.memoryType}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                      {item.category}
                    </span>
                    {item.userId && (
                      <span className="px-2 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400 font-mono">
                        UID: {item.userId}
                      </span>
                    )}
                    <span className="text-zinc-500 font-mono">
                      conf:{Number(item.confidence).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {editingId === item.id ? (
                      <>
                        <button
                          onClick={() => handleSaveEdit(item.id)}
                          className="p-1.5 rounded bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30"
                          title="Save edit"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setEditingId(null)}
                          className="p-1.5 rounded bg-zinc-800 text-zinc-400 hover:text-white"
                          title="Cancel"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => {
                          setEditingId(item.id);
                          setEditContent(item.content);
                          setEditCategory(item.category);
                        }}
                        className="p-1.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-white"
                        title="Edit memory"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(item.id)}
                      className="p-1.5 rounded bg-zinc-900 border border-zinc-800 text-rose-400 hover:bg-rose-500/20"
                      title="Delete memory"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {editingId === item.id ? (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                      className="w-36 bg-zinc-950 border border-zinc-700 rounded p-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="flex-1 bg-zinc-950 border border-zinc-700 rounded p-2 text-xs text-white"
                    />
                  </div>
                ) : (
                  <p className="text-xs text-zinc-200 leading-relaxed">{item.content}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* User Privacy Consent & Persisted Conversation Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-zinc-800 flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">
              User Memory Opt-In &amp; Deletion Controls
            </h2>
          </div>
          {userConsents.length === 0 ? (
            <div className="p-6 text-xs text-zinc-500">
              No explicit user consent overrides recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-zinc-800 max-h-64 overflow-y-auto">
              {userConsents.map((u) => (
                <div key={u.userId} className="p-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-mono text-zinc-200">{u.userId}</div>
                    <div className="text-[11px] text-zinc-500">
                      State: {u.consentState} | Memory:{' '}
                      {u.memoryOptIn === false ? 'Opted Out' : 'Opted In'} | Voice:{' '}
                      {u.voiceOptIn ? 'Yes' : 'No'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleToggleUserOptIn(u.userId, u.memoryOptIn === false)}
                      className="px-2.5 py-1 rounded bg-zinc-900 border border-zinc-700 text-[11px] text-zinc-200 hover:bg-zinc-800"
                    >
                      {u.memoryOptIn === false ? 'Enable Memory' : 'Opt Out'}
                    </button>
                    <button
                      onClick={() => handleWipeUser(u.userId)}
                      className="px-2.5 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-300 hover:bg-rose-500/20"
                    >
                      Wipe Data
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-zinc-800">
            <h2 className="text-sm font-semibold text-white">Persisted Conversation Scopes</h2>
          </div>
          {sessions.length === 0 ? (
            <div className="p-6 text-xs text-zinc-500">No persisted conversation sessions yet.</div>
          ) : (
            <div className="divide-y divide-zinc-800 max-h-64 overflow-y-auto">
              {sessions.map((s) => (
                <div key={s.scopeKey} className="p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-indigo-300">{s.scopeKey}</span>
                    <span className="text-[11px] text-zinc-500">{s.messageCount} msg(s)</span>
                  </div>
                  {s.summary && (
                    <p className="text-[11px] text-zinc-400 line-clamp-2">{s.summary}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
