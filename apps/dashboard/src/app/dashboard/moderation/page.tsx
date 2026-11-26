'use client';

import { useEffect, useState } from 'react';
import {
  ShieldAlert,
  Play,
  CheckCircle,
  AlertTriangle,
  Eye,
  Trash2,
  Edit3,
  Power,
  RefreshCw,
} from 'lucide-react';
import {
  fetchModerationRules,
  createModerationRule,
  updateModerationRule,
  deleteModerationRule,
  testModerationText,
  fetchModerationEvents,
  fetchChannels,
} from '@/lib/api';

export default function ModerationPage() {
  const [rules, setRules] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [discordChannels, setDiscordChannels] = useState<any[]>([]);
  const [discordRoles, setDiscordRoles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Rule form (Create & Edit)
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState('keyword');
  const [keywordsInput, setKeywordsInput] = useState('');
  const [domainsInput, setDomainsInput] = useState('');
  const [patternInput, setPatternInput] = useState('');
  const [action, setAction] = useState('DELETE');
  const [exemptRoles, setExemptRoles] = useState<string[]>([]);
  const [exemptChannels, setExemptChannels] = useState<string[]>([]);
  const [isDryRun, setIsDryRun] = useState(false);
  const [saving, setSaving] = useState(false);

  // Test sandbox
  const [testText, setTestText] = useState(
    'Join our discord at discord.gg/freecheats or visit steamcommunlty.com'
  );
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [rulesRes, eventsRes, chRes] = await Promise.all([
        fetchModerationRules(),
        fetchModerationEvents(),
        fetchChannels().catch(() => null),
      ]);
      setRules(rulesRes.rules || []);
      setEvents(eventsRes.events || []);
      if (chRes) {
        setDiscordChannels((chRes.discordChannels || []).filter((c: any) => !c.isCategory));
        setDiscordRoles(chRes.discordRoles || []);
      }
    } catch (err) {
      console.error('Failed to load moderation data', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function resetForm() {
    setEditingRuleId(null);
    setRuleName('');
    setRuleType('keyword');
    setKeywordsInput('');
    setDomainsInput('');
    setPatternInput('');
    setAction('DELETE');
    setExemptRoles([]);
    setExemptChannels([]);
    setIsDryRun(false);
  }

  function startEdit(rule: any) {
    setEditingRuleId(rule.id);
    setRuleName(rule.name || '');
    setRuleType(rule.ruleType || 'keyword');
    setKeywordsInput((rule.keywords || []).join(', '));
    setDomainsInput((rule.domains || []).join(', '));
    setPatternInput(rule.pattern || '');
    setAction(rule.action || 'DELETE');
    setExemptRoles(rule.exemptRoles || []);
    setExemptChannels(rule.exemptChannels || []);
    setIsDryRun(Boolean(rule.isDryRun));
  }

  async function handleSaveRule() {
    if (!ruleName.trim()) return;
    setSaving(true);
    try {
      const keywords = keywordsInput
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      const domains = domainsInput
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);

      const payload = {
        name: ruleName.trim(),
        ruleType,
        keywords,
        domains,
        pattern: patternInput.trim() || undefined,
        action,
        exemptRoles,
        exemptChannels,
        isDryRun,
      };

      if (editingRuleId) {
        await updateModerationRule(editingRuleId, payload);
      } else {
        await createModerationRule(payload);
      }

      resetForm();
      await loadAll();
    } catch (err) {
      console.error('Failed to save rule', err);
    } finally {
      setSaving(false);
    }
  }

  async function handleRunTest() {
    if (!testText.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testModerationText(testText);
      setTestResult(res);
    } catch (err) {
      console.error('Test failed', err);
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <ShieldAlert className="w-6 h-6 text-rose-400" />
            Community Moderation, Rules &amp; Exemptions
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Create, edit, exempt roles/channels, simulate, and manage deterministic AutoMod rules
            with live bot hot-reload.
          </p>
        </div>
        <button
          onClick={loadAll}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <section className="panel p-5">
        <h2 className="text-base font-semibold mb-2">Owner’s moderation policy</h2>
        <p className="text-sm text-zinc-400">
          Only Owner can request manual moderation. Enabled rules and clear, direct abuse trigger
          warnings on violations 1–2, a 10-minute timeout on violations 3–5, and a ban on violation
          6. Counts persist across restarts and are separate for each server and member. Dry runs
          and log-only rules never punish members. The moderation pause switch stops enforcement.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Create / Edit Rule Panel */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              {editingRuleId ? 'Edit Moderation Rule' : 'Create Moderation Rule'}
            </h2>
            {editingRuleId && (
              <button
                onClick={resetForm}
                className="text-xs text-zinc-400 hover:text-zinc-200 underline"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="moderation-field-1"
              >
                Rule Name
              </label>
              <input
                id="moderation-field-1"
                type="text"
                placeholder="e.g. Block Phishing / Invite Links"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  className="text-xs font-medium text-zinc-300 block mb-1"
                  htmlFor="moderation-field-2"
                >
                  Trigger Type
                </label>
                <select
                  id="moderation-field-2"
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                >
                  <option value="domain">Domain / Link Blocklist</option>
                  <option value="keyword">Keywords / Banned Phrases</option>
                  <option value="regex">Regex Expression</option>
                </select>
              </div>

              <div>
                <label
                  className="text-xs font-medium text-zinc-300 block mb-1"
                  htmlFor="moderation-field-3"
                >
                  Automatic Action
                </label>
                <select
                  id="moderation-field-3"
                  value={action}
                  onChange={(e) => setAction(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                >
                  <option value="DELETE">Delete Message</option>
                  <option value="WARN">Warn Member</option>
                  <option value="TIMEOUT">Timeout (10 Minutes)</option>
                  <option value="LOG_ONLY">Log Only</option>
                </select>
              </div>
            </div>

            {ruleType === 'domain' && (
              <div>
                <label
                  className="text-xs font-medium text-zinc-300 block mb-1"
                  htmlFor="moderation-field-4"
                >
                  Blocked Domains (comma separated)
                </label>
                <input
                  id="moderation-field-4"
                  type="text"
                  placeholder="discord.gg, scam.com, malicious-site.ru"
                  value={domainsInput}
                  onChange={(e) => setDomainsInput(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                />
              </div>
            )}

            {ruleType === 'keyword' && (
              <div>
                <label
                  className="text-xs font-medium text-zinc-300 block mb-1"
                  htmlFor="moderation-field-5"
                >
                  Banned Keywords (comma separated)
                </label>
                <input
                  id="moderation-field-5"
                  type="text"
                  placeholder="nitro free, steam gift, buy cheat"
                  value={keywordsInput}
                  onChange={(e) => setKeywordsInput(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                />
              </div>
            )}

            {ruleType === 'regex' && (
              <div>
                <label
                  className="text-xs font-medium text-zinc-300 block mb-1"
                  htmlFor="moderation-field-6"
                >
                  Regex Pattern
                </label>
                <input
                  id="moderation-field-6"
                  type="text"
                  placeholder="https?:\/\/(www\.)?discord(app)?\.gift\/[a-zA-Z0-9]+"
                  value={patternInput}
                  onChange={(e) => setPatternInput(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
                />
              </div>
            )}

            {/* Exempt Roles & Exempt Channels Pickers */}
            {discordRoles.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-zinc-400">
                  Exempt Roles (Skipped by this rule):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {discordRoles.slice(0, 12).map((r) => {
                    const active = exemptRoles.includes(r.id);
                    return (
                      <button
                        type="button"
                        key={r.id}
                        onClick={() =>
                          setExemptRoles((prev) =>
                            active ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] border ${
                          active
                            ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/40'
                            : 'bg-zinc-950 text-zinc-400 border-zinc-800'
                        }`}
                      >
                        @{r.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {discordChannels.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-zinc-400">
                  Exempt Channels (Skipped by this rule):
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                  {discordChannels.slice(0, 16).map((c) => {
                    const active = exemptChannels.includes(c.id);
                    return (
                      <button
                        type="button"
                        key={c.id}
                        onClick={() =>
                          setExemptChannels((prev) =>
                            active ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] border ${
                          active
                            ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-zinc-950 text-zinc-400 border-zinc-800'
                        }`}
                      >
                        #{c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="dryRun"
                checked={isDryRun}
                onChange={(e) => setIsDryRun(e.target.checked)}
                className="rounded bg-zinc-950 border-zinc-800 text-indigo-600 focus:ring-0"
              />
              <label htmlFor="dryRun" className="text-xs text-zinc-300 cursor-pointer">
                Dry-Run Mode (Log matches only; do not delete or punish)
              </label>
            </div>
          </div>

          <div className="pt-3 border-t border-zinc-800 flex justify-end">
            <button
              onClick={handleSaveRule}
              disabled={saving || !ruleName.trim()}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-semibold"
            >
              {saving ? 'Saving...' : editingRuleId ? 'Update Rule' : 'Deploy Moderation Rule'}
            </button>
          </div>
        </div>

        {/* Rule Tester Sandbox */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Eye className="w-4 h-4 text-amber-400" />
              Rule Match Simulator (Dry-Run)
            </h2>
            <p className="text-xs text-zinc-400 mt-1 mb-3">
              Test sample text against all active rules before enforcing live deletions.
            </p>

            <textarea
              rows={4}
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-xs text-zinc-200 resize-none font-mono"
            />

            <button
              onClick={handleRunTest}
              disabled={testing || !testText.trim()}
              className="mt-3 flex items-center gap-2 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg text-xs font-medium"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{testing ? 'Evaluating...' : 'Simulate Evaluation'}</span>
            </button>
          </div>

          <div className="p-4 rounded-lg bg-zinc-950 border border-zinc-800 min-h-[140px] flex flex-col justify-center">
            {!testResult && !testing ? (
              <div className="text-xs text-zinc-500 text-center">
                Enter text and click Simulate to preview matches.
              </div>
            ) : testing ? (
              <div className="text-xs text-zinc-400 text-center">Testing rules...</div>
            ) : testResult.matched ? (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-rose-400 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Flagged! Matched{' '}
                  {testResult.matches?.length} rule(s)
                </div>
                {testResult.matches?.map((m: any, i: number) => (
                  <div
                    key={i}
                    className="text-xs text-zinc-300 bg-zinc-900 p-2 rounded border border-zinc-800"
                  >
                    Rule: <strong className="text-white">{m.ruleName}</strong> • Action:{' '}
                    <span className="text-rose-400 font-mono">{m.action}</span> • Matched:{' '}
                    <span className="font-mono text-zinc-400">{m.matched}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-emerald-400 text-center flex items-center justify-center gap-1.5">
                <CheckCircle className="w-4 h-4" /> Clean! No active rules triggered.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Configured Rules Table */}
      <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Configured Moderation Rules</h2>
          <span className="text-xs text-zinc-400 font-mono">{rules.length} rule(s)</span>
        </div>
        {rules.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No moderation rules configured.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {rules.map((r) => (
              <div
                key={r.id}
                className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs hover:bg-zinc-900/30"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{r.name}</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-rose-300">
                      {r.action}
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400">
                      {r.ruleType}
                    </span>
                    {r.isDryRun && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300">
                        DRY RUN
                      </span>
                    )}
                    {!r.isEnabled && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                        DISABLED
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono">
                    {r.domains?.length ? `domains: ${r.domains.join(', ')} ` : ''}
                    {r.keywords?.length ? `keywords: ${r.keywords.join(', ')} ` : ''}
                    {r.pattern ? `regex: ${r.pattern} ` : ''}
                    {r.exemptRoles?.length ? `• ${r.exemptRoles.length} exempt roles ` : ''}
                    {r.exemptChannels?.length ? `• ${r.exemptChannels.length} exempt channels` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      await updateModerationRule(r.id, { isEnabled: !r.isEnabled });
                      await loadAll();
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] ${
                      r.isEnabled
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                    }`}
                  >
                    <Power className="w-3 h-3" /> {r.isEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                  <button
                    onClick={() => startEdit(r)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-200 text-[11px]"
                  >
                    <Edit3 className="w-3 h-3" /> Edit
                  </button>
                  <button
                    onClick={async () => {
                      await deleteModerationRule(r.id);
                      await loadAll();
                    }}
                    className="p-1.5 rounded bg-rose-500/10 border border-rose-500/30 text-rose-400 hover:bg-rose-500/20"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Audit Log Table */}
      <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Recent Moderation Events</h2>
          <span className="text-xs text-zinc-400 font-mono">{events.length} event(s)</span>
        </div>

        {events.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No moderation events recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80 max-h-80 overflow-y-auto">
            {events.map((ev) => (
              <div key={ev.id} className="p-4 flex items-center justify-between text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-500/20 text-rose-400">
                      {ev.action}
                    </span>
                    <span className="font-medium text-white">{ev.targetUsername}</span>
                    <span className="font-mono text-zinc-500 text-[10px]">({ev.targetUserId})</span>
                  </div>
                  <div className="text-zinc-400 text-[11px] truncate max-w-xl">
                    {ev.actionResult || ev.contentSnippet || 'No snippet recorded'}
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] text-zinc-500">
                  {new Date(ev.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
