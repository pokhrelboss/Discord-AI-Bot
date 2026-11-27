'use client';

import { useEffect, useState } from 'react';
import {
  BookOpen,
  Plus,
  Search,
  RefreshCw,
  RotateCcw,
  AlertTriangle,
  Sparkles,
  Lock,
  Globe,
} from 'lucide-react';
import {
  fetchKnowledge,
  fetchKnowledgeDetail,
  createKnowledgeDoc,
  updateKnowledgeDoc,
  publishKnowledgeDoc,
  rollbackKnowledgeRevision,
  reseedKnowledgeV2,
  seedKnifeBabyKnowledge,
  debugKnowledgeQuery,
  syncServerKnowledge,
  fetchGuildConfig,
  updateGuildConfig,
  fetchChannels,
} from '@/lib/api';

export default function KnowledgePage() {
  const [docs, setDocs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [editingDoc, setEditingDoc] = useState<any>(null);
  const [revisions, setRevisions] = useState<any[]>([]);

  // Live Server KB Auto-Sync state
  const [serverKbAutoSync, setServerKbAutoSync] = useState(true);
  const [serverKbAutoApprove, setServerKbAutoApprove] = useState(true);
  const [serverKbChannelIds, setServerKbChannelIds] = useState<string[]>([]);
  const [lastServerSyncAt, setLastServerSyncAt] = useState<string | null>(null);
  const [discordTextChannels, setDiscordTextChannels] = useState<any[]>([]);
  const [syncingServer, setSyncingServer] = useState(false);
  const [serverSyncMsg, setServerSyncMsg] = useState<string | null>(null);

  // Form states
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');
  const [sourceType, setSourceType] = useState('admin_approved');
  const [sourceUrl, setSourceUrl] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'staff_only'>('public');
  const [status, setStatus] = useState('PUBLISHED');
  const [saving, setSaving] = useState(false);

  // Relevance Debug & Preview
  const [debugQuery, setDebugQuery] = useState('tell me about firmware passthrough');
  const [debugStaff, setDebugStaff] = useState(false);
  const [debugging, setDebugging] = useState(false);
  const [debugResult, setDebugResult] = useState<any>(null);

  async function loadDocs() {
    setLoading(true);
    try {
      const [res, gCfg, chRes] = await Promise.all([
        fetchKnowledge(),
        fetchGuildConfig().catch(() => null),
        fetchChannels().catch(() => null),
      ]);
      setDocs(res.documents || []);
      if (gCfg) {
        setServerKbAutoSync(gCfg.serverKbAutoSync ?? true);
        setServerKbAutoApprove(gCfg.serverKbAutoApprove ?? true);
        setServerKbChannelIds(gCfg.serverKbChannelIds || []);
        setLastServerSyncAt(gCfg.lastServerKbSyncAt || null);
      }
      if (chRes?.discordChannels) {
        setDiscordTextChannels(
          chRes.discordChannels.filter((c: any) => !c.isVoice && !c.isCategory)
        );
      }
    } catch (err) {
      console.error('Failed to load docs', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveServerSyncSettings(
    nextAuto = serverKbAutoSync,
    nextApprove = serverKbAutoApprove,
    nextIds = serverKbChannelIds
  ) {
    await updateGuildConfig(undefined, {
      serverKbAutoSync: nextAuto,
      serverKbAutoApprove: nextApprove,
      serverKbChannelIds: nextIds,
    });
  }

  async function handleSyncServerNow() {
    setSyncingServer(true);
    setServerSyncMsg(null);
    try {
      await handleSaveServerSyncSettings();
      const res = await syncServerKnowledge();
      setServerSyncMsg(
        res.ok
          ? `Server KB synced (${res.channelsIndexed} channels, ${res.rolesIndexed} roles) -> ${res.status}`
          : `Sync notice: ${res.error}`
      );
      await loadDocs();
    } catch (err: any) {
      setServerSyncMsg(`Sync error: ${err?.response?.data?.error || err?.message}`);
    } finally {
      setSyncingServer(false);
    }
  }

  useEffect(() => {
    loadDocs();
  }, []);

  function handleOpenCreate() {
    setTitle('');
    setTopic('');
    setContent('');
    setTagsInput('');
    setAliasesInput('');
    setSourceType('admin_approved');
    setSourceUrl('');
    setVisibility('public');
    setStatus('PUBLISHED');
    setEditingDoc(null);
    setRevisions([]);
    setIsCreating(true);
  }

  async function handleOpenEdit(doc: any) {
    setEditingDoc(doc);
    setTitle(doc.title);
    setTopic(doc.topic || '');
    setContent(doc.content);
    setTagsInput(doc.tags ? doc.tags.join(', ') : '');
    setAliasesInput(doc.aliases ? doc.aliases.join(', ') : '');
    setSourceType(doc.sourceType || 'owner_supplied');
    setSourceUrl(doc.sourceUrl || '');
    setVisibility((doc.visibility as any) || 'public');
    setStatus(doc.status);
    setIsCreating(true);

    try {
      const detail = await fetchKnowledgeDetail(doc.id);
      setRevisions(detail.revisions || []);
    } catch {
      setRevisions([]);
    }
  }

  async function handleSave() {
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const aliases = aliasesInput
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);

    try {
      if (editingDoc) {
        await updateKnowledgeDoc(editingDoc.id, {
          title,
          topic: topic || undefined,
          content,
          tags,
          aliases,
          visibility,
          sourceType,
          sourceUrl,
          isStale: false,
        });
        if (status !== editingDoc.status) {
          await publishKnowledgeDoc(editingDoc.id, status);
        }
      } else {
        await createKnowledgeDoc({
          title,
          topic: topic || undefined,
          content,
          tags,
          aliases,
          visibility,
          sourceType,
          sourceUrl,
          status,
        });
      }
      setIsCreating(false);
      await loadDocs();
    } catch (err) {
      console.error('Failed to save document', err);
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePublish(doc: any) {
    const nextStatus = doc.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    await publishKnowledgeDoc(doc.id, nextStatus);
    await loadDocs();
  }

  async function handleToggleStale(doc: any) {
    await publishKnowledgeDoc(doc.id, doc.status, !doc.isStale);
    await loadDocs();
  }

  async function handleRollback(revId: string) {
    if (!editingDoc) return;
    await rollbackKnowledgeRevision(editingDoc.id, revId);
    setIsCreating(false);
    await loadDocs();
  }

  async function handleReseedV2() {
    await reseedKnowledgeV2();
    await loadDocs();
  }

  async function handleSeedKnifeBaby() {
    setSyncingServer(true);
    setServerSyncMsg(null);
    try {
      const res = await seedKnifeBabyKnowledge();
      setServerSyncMsg(
        `Loaded ${res.docsCount || 12} KNIFE.BABY KB articles, ${res.productsCount || 4} catalog editions, and system prompts.`
      );
      await loadDocs();
    } finally {
      setSyncingServer(false);
    }
  }

  async function handleDebugQuery() {
    if (!debugQuery.trim()) return;
    setDebugging(true);
    setDebugResult(null);
    try {
      const res = await debugKnowledgeQuery(debugQuery, debugStaff, true);
      setDebugResult(res);
    } finally {
      setDebugging(false);
    }
  }

  const filteredDocs = docs.filter((d) => {
    if (statusFilter && d.status !== statusFilter) return false;
    if (visibilityFilter && (d.visibility || 'public') !== visibilityFilter) return false;
    if (search) {
      const s = search.toLowerCase();
      return (
        d.title.toLowerCase().includes(s) ||
        d.content.toLowerCase().includes(s) ||
        (d.topic || '').toLowerCase().includes(s) ||
        (d.tags || []).some((t: string) => t.toLowerCase().includes(s))
      );
    }
    return true;
  });

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-emerald-400" />
            Knowledge Base v2 & Provenance Manager
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Give Discord AI Bot reliable answers. Manage sources, publishing, and who can see each
            article.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleSeedKnifeBaby}
            disabled={syncingServer}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600/20 border border-emerald-500/40 hover:bg-emerald-600/30 text-xs font-semibold text-emerald-300"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Load KNIFE.BABY KB &amp; Prompts</span>
          </button>
          <button
            onClick={handleReseedV2}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-xs font-medium text-zinc-300"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync KB v2 & Archive Legacy</span>
          </button>
          <button
            onClick={handleOpenCreate}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            <span>Add Chunk</span>
          </button>
        </div>
      </div>

      {/* Approved Discord Server Auto-Sync Control */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Sync server knowledge</h2>
            <p className="text-xs text-zinc-400">
              Automatically updates KB when Discord channels, roles, staff, rules, or announcements
              change.
              {lastServerSyncAt
                ? ` Last synced: ${new Date(lastServerSyncAt).toLocaleString()}`
                : ''}
            </p>
          </div>
          <button
            onClick={handleSyncServerNow}
            disabled={syncingServer}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingServer ? 'animate-spin' : ''}`} />
            <span>{syncingServer ? 'Syncing Server...' : 'Sync Server KB Now'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-6 text-xs text-zinc-200">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={serverKbAutoSync}
              onChange={(e) => {
                setServerKbAutoSync(e.target.checked);
                void handleSaveServerSyncSettings(
                  e.target.checked,
                  serverKbAutoApprove,
                  serverKbChannelIds
                );
              }}
            />
            <span>Auto-Update On Channel/Role/Rule Changes</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={serverKbAutoApprove}
              onChange={(e) => {
                setServerKbAutoApprove(e.target.checked);
                void handleSaveServerSyncSettings(
                  serverKbAutoSync,
                  e.target.checked,
                  serverKbChannelIds
                );
              }}
            />
            <span>Auto-Approve Updates (Uncheck to require manual Publish review)</span>
          </label>
        </div>

        {discordTextChannels.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] text-zinc-400">
              Watched Rules/Announcements Channels ({discordTextChannels.length} available):
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] max-h-36 overflow-y-auto">
              {discordTextChannels.map((ch) => {
                const watched = serverKbChannelIds.includes(ch.id);
                return (
                  <button
                    key={ch.id}
                    onClick={() => {
                      const next = watched
                        ? serverKbChannelIds.filter((id) => id !== ch.id)
                        : [...serverKbChannelIds, ch.id];
                      setServerKbChannelIds(next);
                      void handleSaveServerSyncSettings(
                        serverKbAutoSync,
                        serverKbAutoApprove,
                        next
                      );
                    }}
                    className={`px-2 py-0.5 rounded border ${
                      watched
                        ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                        : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    #{ch.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {serverSyncMsg && <div className="text-xs text-emerald-300 font-mono">{serverSyncMsg}</div>}
      </div>

      {/* Relevance Debugger & AI Preview */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-400" />
            Retrieval & Answer Debugger
          </h2>
          <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={debugStaff}
              onChange={(e) => setDebugStaff(e.target.checked)}
            />
            <span>Include staff_only docs</span>
          </label>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={debugQuery}
            onChange={(e) => setDebugQuery(e.target.value)}
            placeholder="Ask a question to inspect chunk matching & AI output..."
            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200"
          />
          <button
            onClick={handleDebugQuery}
            disabled={debugging || !debugQuery.trim()}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
          >
            {debugging ? 'Testing...' : 'Test Retrieval & Answer'}
          </button>
        </div>

        {debugResult && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
            <div className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 space-y-1.5">
              <div className="text-[11px] font-semibold text-zinc-300">
                Matched Chunks ({debugResult.retrieval?.count || 0}) ·{' '}
                {debugResult.retrieval?.latencyMs}ms
              </div>
              {debugResult.retrieval?.matches?.length ? (
                debugResult.retrieval.matches.map((m: any) => (
                  <div
                    key={m.id}
                    className="text-[11px] text-zinc-400 flex justify-between border-b border-zinc-800/60 py-1"
                  >
                    <span className="truncate">{m.title}</span>
                    <span className="font-mono text-indigo-300 ml-2">
                      score:{m.score} ({m.visibility})
                    </span>
                  </div>
                ))
              ) : (
                <div className="text-[11px] text-zinc-500">
                  No chunks matched (casual fast-path or no hit).
                </div>
              )}
            </div>
            <div className="p-3 rounded-lg bg-zinc-950 border border-zinc-800">
              <div className="text-[11px] font-semibold text-zinc-300 mb-1">
                Preview Answer ({debugResult.preview?.model}) · {debugResult.preview?.latencyMs}ms
              </div>
              <div className="text-xs text-zinc-200 whitespace-pre-wrap">
                {debugResult.preview?.text}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Editor Modal */}
      {isCreating && (
        <div className="p-6 bg-zinc-900 border border-zinc-800 rounded-xl space-y-4">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
            <h2 className="text-base font-semibold text-white">
              {editingDoc ? `Edit Chunk (v${editingDoc.version || 1})` : 'Create Knowledge Chunk'}
            </h2>
            <button
              onClick={() => setIsCreating(false)}
              className="text-xs text-zinc-400 hover:text-white"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-1"
              >
                Title
              </label>
              <input
                id="knowledge-field-1"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              />
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-2"
              >
                Topic Key
              </label>
              <input
                id="knowledge-field-2"
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. firmware_passthrough"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          <div>
            <label
              className="text-xs font-medium text-zinc-300 block mb-1"
              htmlFor="knowledge-field-3"
            >
              Content
            </label>
            <textarea
              id="knowledge-field-3"
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-4"
              >
                Tags (comma-separated)
              </label>
              <input
                id="knowledge-field-4"
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              />
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-5"
              >
                Aliases / Trigger Phrases
              </label>
              <input
                id="knowledge-field-5"
                type="text"
                value={aliasesInput}
                onChange={(e) => setAliasesInput(e.target.value)}
                placeholder="e.g. arduino leonardo, 1:1 passthrough"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-6"
              >
                Source Provenance
              </label>
              <select
                id="knowledge-field-6"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="live_api">live_api</option>
                <option value="admin_approved">admin_approved</option>
                <option value="owner_supplied">owner_supplied</option>
                <option value="site_snapshot">site_snapshot</option>
              </select>
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-7"
              >
                Visibility Boundary
              </label>
              <select
                id="knowledge-field-7"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as any)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="public">Public (Discord Chat)</option>
                <option value="staff_only">Staff-Only (Internal Copilot)</option>
              </select>
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-8"
              >
                Status
              </label>
              <select
                id="knowledge-field-8"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="PUBLISHED">PUBLISHED</option>
                <option value="DRAFT">DRAFT</option>
                <option value="ARCHIVED">ARCHIVED</option>
              </select>
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="knowledge-field-9"
              >
                Source URL
              </label>
              <input
                id="knowledge-field-9"
                type="text"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          {revisions.length > 0 && (
            <div className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 space-y-2">
              <div className="text-xs font-semibold text-zinc-300">Revision History</div>
              <div className="max-h-28 overflow-y-auto space-y-1">
                {revisions.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between text-[11px] text-zinc-400"
                  >
                    <span>
                      v{r.version} · {r.changeNote || 'Edit'} ·{' '}
                      {new Date(r.createdAt).toLocaleString()}
                    </span>
                    <button
                      onClick={() => handleRollback(r.id)}
                      className="flex items-center gap-1 text-indigo-400 hover:underline"
                    >
                      <RotateCcw className="w-3 h-3" /> Rollback
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-zinc-800">
            <button
              onClick={() => setIsCreating(false)}
              className="px-3.5 py-1.5 text-xs text-zinc-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || !title.trim() || !content.trim()}
              className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
            >
              {saving ? 'Saving...' : 'Save Chunk'}
            </button>
          </div>
        </div>
      )}

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center gap-3 bg-zinc-900/60 p-3 rounded-xl border border-zinc-800">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-zinc-500" />
          <input
            type="text"
            placeholder="Filter by title, topic, content, or tag..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-200"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-3 py-1.5"
        >
          <option value="">All Statuses</option>
          <option value="PUBLISHED">PUBLISHED (Active)</option>
          <option value="DRAFT">DRAFT</option>
          <option value="ARCHIVED">ARCHIVED (Legacy)</option>
        </select>
        <select
          value={visibilityFilter}
          onChange={(e) => setVisibilityFilter(e.target.value)}
          className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-3 py-1.5"
        >
          <option value="">All Visibility</option>
          <option value="public">Public</option>
          <option value="staff_only">Staff Only</option>
        </select>
      </div>

      {/* Documents Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {loading && docs.length === 0 ? (
          <div className="col-span-3 text-center py-12 text-xs text-zinc-500">
            Loading knowledge base...
          </div>
        ) : (
          filteredDocs.map((doc) => (
            <div
              key={doc.id}
              className={`bg-zinc-900/40 border rounded-xl p-5 flex flex-col justify-between ${
                doc.status === 'ARCHIVED'
                  ? 'border-zinc-800/40 opacity-60'
                  : 'border-zinc-800 hover:border-zinc-700'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                        doc.status === 'PUBLISHED'
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : doc.status === 'ARCHIVED'
                            ? 'bg-zinc-800 text-zinc-500'
                            : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {doc.status}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400 flex items-center gap-1">
                      {doc.visibility === 'staff_only' ? (
                        <Lock className="w-2.5 h-2.5 text-amber-400" />
                      ) : (
                        <Globe className="w-2.5 h-2.5 text-blue-400" />
                      )}
                      {doc.visibility || 'public'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500">v{doc.version || 1}</span>
                </div>

                <h3 className="text-sm font-semibold text-white line-clamp-1">{doc.title}</h3>
                {doc.sourceType && (
                  <div className="text-[10px] font-mono text-indigo-400 mt-0.5">
                    {doc.sourceType}{' '}
                    {doc.verifiedAt ? `· verified ${doc.verifiedAt.slice(0, 10)}` : ''}
                  </div>
                )}
                <p className="text-xs text-zinc-400 mt-2 line-clamp-3 whitespace-pre-wrap">
                  {doc.content}
                </p>
              </div>

              <div className="pt-4 mt-4 border-t border-zinc-800/80 flex items-center justify-between text-xs">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => handleTogglePublish(doc)}
                    className="text-zinc-400 hover:text-zinc-200 font-medium"
                  >
                    {doc.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                  </button>
                  <button
                    onClick={() => handleToggleStale(doc)}
                    className={`flex items-center gap-1 ${doc.isStale ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'}`}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>{doc.isStale ? 'Stale' : 'Fresh'}</span>
                  </button>
                </div>
                <button
                  onClick={() => handleOpenEdit(doc)}
                  className="text-indigo-400 hover:underline font-medium"
                >
                  Edit / History
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
