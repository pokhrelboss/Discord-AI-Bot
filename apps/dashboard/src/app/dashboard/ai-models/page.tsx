'use client';

import { useEffect, useState } from 'react';
import {
  Bot,
  Play,
  Check,
  RefreshCw,
  Key,
  Sparkles,
  Plus,
  RotateCw,
  Ban,
  CheckCircle2,
  Sliders,
} from 'lucide-react';
import {
  fetchGuildConfig,
  updateAiProvider,
  testAiModel,
  discoverAiModels,
  fetchAiCredentials,
  addAiCredential,
  testAiCredential,
  activateAiCredential,
  rotateAiCredential,
  revokeAiCredential,
  fetchAiPrompts,
} from '@/lib/api';

const PROMPT_MODES = [
  { key: 'CASUAL_COMPANION', label: 'Casual Companion (#general banter)' },
  { key: 'COMMUNITY_RESPONDER', label: 'Community Responder (General Discord AI Bot)' },
  { key: 'CATALOG_ASSISTANT', label: 'Catalog & Pricing Assistant' },
  { key: 'SUPPORT_ASSISTANT', label: 'Private Support Ticket Assistant' },
  { key: 'STAFF_COPILOT', label: 'Staff Internal Copilot' },
  { key: 'VOICE_COMPANION', label: 'Gemini Live Voice Companion' },
];

export default function AiModelsPage() {
  const [config, setConfig] = useState<any>(null);
  const [credentials, setCredentials] = useState<any[]>([]);
  const [envDetected, setEnvDetected] = useState<{
    hasGeminiEnvKey?: boolean;
    hasOpenaiEnvKey?: boolean;
  }>({});
  const [promptDefaults, setPromptDefaults] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Provider & Tiered Model settings
  const [providerName, setProviderName] = useState('gemini');
  const [baseUrl, setBaseUrl] = useState('https://openrouter.ai/api/v1');
  const [fastModelId, setFastModelId] = useState('gemini-3.5-flash-lite');
  const [strongModelId, setStrongModelId] = useState('gemini-3.8-flash');
  const [geminiModelId, setGeminiModelId] = useState('gemini-3.5-flash-lite');
  const [voiceModelId, setVoiceModelId] = useState('gemini-3.1-flash-live-preview');
  const [fallbackProviderName, setFallbackProviderName] = useState('openai');
  const [fallbackModelId, setFallbackModelId] = useState('nvidia/nemotron-3.5-lightning:free');

  // Tuning
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState(400);
  const [thinkingBudget, setThinkingBudget] = useState(0);
  const [streamingEnabled, setStreamingEnabled] = useState(true);
  const [humorLevel, setHumorLevel] = useState<'neutral' | 'balanced' | 'playful'>('balanced');
  const [replyLength, setReplyLength] = useState<'short' | 'balanced' | 'detailed'>('short');
  const [retrievalTopK, setRetrievalTopK] = useState(3);
  const [retrievalMaxChars, setRetrievalMaxChars] = useState(1800);
  const [dailyCap, setDailyCap] = useState(10);
  const [monthlyCap, setMonthlyCap] = useState(100);

  // Prompts
  const [systemPrompt, setSystemPrompt] = useState('');
  const [promptOverrides, setPromptOverrides] = useState<Record<string, string>>({});
  const [selectedPromptKey, setSelectedPromptKey] = useState('CASUAL_COMPANION');

  // Credential Vault Add/Rotate state
  const [newCredLabel, setNewCredLabel] = useState('');
  const [newCredProvider, setNewCredProvider] = useState<
    'gemini' | 'openai' | 'openrouter' | 'custom'
  >('gemini');
  const [newCredBaseUrl, setNewCredBaseUrl] = useState('');
  const [newCredKey, setNewCredKey] = useState('');
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [rotateKeyInput, setRotateKeyInput] = useState('');
  const [credFeedback, setCredFeedback] = useState<Record<string, string>>({});

  // Discovery
  const [discovering, setDiscovering] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<{
    textModels: any[];
    liveModels: any[];
  }>({
    textModels: [],
    liveModels: [],
  });

  // Test Playground
  const [testPrompt, setTestPrompt] = useState('hey whats up, who developed bot?');
  const [testTier, setTestTier] = useState<'' | 'fast' | 'strong'>('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [cfgRes, credsRes, promptsRes] = await Promise.all([
        fetchGuildConfig(),
        fetchAiCredentials().catch(() => ({ credentials: [], envDetected: {} })),
        fetchAiPrompts().catch(() => ({ defaults: {}, overrides: {} })),
      ]);

      setConfig(cfgRes);
      setCredentials(credsRes.credentials || []);
      setEnvDetected(credsRes.envDetected || {});
      setPromptDefaults(promptsRes.defaults || {});

      const ai = cfgRes.aiProviderConfig;
      if (ai) {
        setProviderName(ai.providerName || 'gemini');
        setBaseUrl(ai.baseUrl || 'https://openrouter.ai/api/v1');
        setFastModelId(ai.fastModelId || ai.modelId || 'gemini-3.5-flash-lite');
        setStrongModelId(ai.strongModelId || ai.modelId || 'gemini-3.8-flash');
        setGeminiModelId(ai.geminiModelId || 'gemini-3.5-flash-lite');
        setVoiceModelId(ai.voiceModelId || cfgRes.voiceModel || 'gemini-3.1-flash-live-preview');
        setFallbackProviderName(ai.fallbackProviderName || 'openai');
        setFallbackModelId(ai.fallbackModelId || 'nvidia/nemotron-3.5-lightning:free');
        setTemperature(ai.temperature ?? 0.7);
        setMaxTokens(ai.maxTokens ?? 400);
        setThinkingBudget(ai.thinkingBudget ?? 0);
        setStreamingEnabled(ai.streamingEnabled ?? true);
        setHumorLevel(ai.humorLevel || 'balanced');
        setReplyLength(ai.replyLength || 'short');
        setRetrievalTopK(ai.retrievalTopK ?? 3);
        setRetrievalMaxChars(ai.retrievalMaxChars ?? 1800);
        setDailyCap(ai.dailyCostCeiling ?? 10);
        setMonthlyCap(ai.monthlyCostCeiling ?? 100);
        setSystemPrompt(ai.systemPrompt || '');
        setPromptOverrides(ai.promptOverrides || {});
      }
    } catch (err) {
      console.error('Failed to load AI settings', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSaveConfig() {
    setSaving(true);
    setFeedback(null);
    try {
      await updateAiProvider(undefined, {
        providerName,
        baseUrl,
        modelId: fastModelId,
        fastModelId,
        strongModelId,
        geminiModelId,
        voiceModelId,
        fallbackProviderName,
        fallbackModelId,
        temperature: Number(temperature),
        maxTokens: Number(maxTokens),
        thinkingBudget: Number(thinkingBudget),
        streamingEnabled,
        humorLevel,
        replyLength,
        retrievalTopK: Number(retrievalTopK),
        retrievalMaxChars: Number(retrievalMaxChars),
        dailyCostCeiling: Number(dailyCap),
        monthlyCostCeiling: Number(monthlyCap),
        systemPrompt,
        promptOverrides,
      });
      setFeedback(
        'AI models, tiered routing, prompts & speed tuning saved and hot-reloaded to live bot.'
      );
      await loadAll();
      setTimeout(() => setFeedback(null), 4000);
    } catch (err: any) {
      setFeedback(`Save failed: ${err?.response?.data?.error || err?.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleAddCredential() {
    if (!newCredLabel.trim() || !newCredKey.trim()) return;
    try {
      await addAiCredential({
        label: newCredLabel.trim(),
        provider: newCredProvider,
        ...(newCredBaseUrl.trim() ? { baseUrl: newCredBaseUrl.trim() } : {}),
        apiKey: newCredKey.trim(),
        setDefault: true,
      });
      setNewCredLabel('');
      setNewCredBaseUrl('');
      setNewCredKey('');
      setFeedback('New API key encrypted & saved in vault.');
      await loadAll();
    } catch (err: any) {
      setFeedback(err?.response?.data?.error || 'Failed to add key');
    }
  }

  async function handleTestCred(id: string) {
    setCredFeedback((prev) => ({ ...prev, [id]: 'Testing...' }));
    try {
      const res = await testAiCredential(id);
      setCredFeedback((prev) => ({
        ...prev,
        [id]: res.ok
          ? `🟢 Verified in ${res.latencyMs}ms (${res.model})`
          : `🔴 Failed: ${res.error}`,
      }));
      await loadAll();
    } catch (err: any) {
      setCredFeedback((prev) => ({ ...prev, [id]: `🔴 ${err?.message || 'Error'}` }));
    }
  }

  async function handleDiscoverModels() {
    setDiscovering(true);
    try {
      const res = await discoverAiModels({ providerName, baseUrl });
      if (res.ok) {
        setDiscoveredModels({ textModels: res.textModels || [], liveModels: res.liveModels || [] });
        setFeedback(
          `Discovered ${res.textModels?.length || 0} text models & ${res.liveModels?.length || 0} voice live models.`
        );
      } else {
        setFeedback(`Discovery error: ${res.error}`);
      }
    } catch (err: any) {
      setFeedback(`Discovery failed: ${err?.message}`);
    } finally {
      setDiscovering(false);
    }
  }

  async function handleTestPlayground() {
    if (!testPrompt.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAiModel(undefined, testPrompt, testTier || undefined);
      setTestResult(res);
    } catch (err: any) {
      setTestResult({
        success: false,
        error: err?.response?.data?.error || err?.message || 'Test run failed',
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Bot className="w-6 h-6 text-indigo-400" />
            AI models &amp; prompts
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Connect your AI providers, choose your models, and shape how Discord AI Bot responds.
          </p>
        </div>

        <button
          onClick={handleDiscoverModels}
          disabled={discovering}
          className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${discovering ? 'animate-spin' : ''}`} />
          <span>Discover Supported Models ({providerName})</span>
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-zinc-900 border border-indigo-500/40 text-xs text-indigo-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Credential Vault */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-amber-400" />
              Encrypted API Credential Vault
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              AES-256-GCM encrypted at rest. Env fallback status: Gemini{' '}
              {envDetected.hasGeminiEnvKey ? '🟢' : '⚪'} • OpenAI/OpenRouter{' '}
              {envDetected.hasOpenaiEnvKey ? '🟢' : '⚪'}
            </p>
          </div>
        </div>

        {/* Add Key Form */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5 p-3.5 rounded-lg bg-zinc-950 border border-zinc-800">
          <input
            type="text"
            value={newCredLabel}
            onChange={(e) => setNewCredLabel(e.target.value)}
            placeholder="Label (e.g. Gemini Prod)"
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
          />
          <select
            value={newCredProvider}
            onChange={(e) => setNewCredProvider(e.target.value as any)}
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
          >
            <option value="gemini">Google Gemini SDK</option>
            <option value="openrouter">OpenRouter</option>
            <option value="openai">OpenAI Compatible</option>
            <option value="custom">Custom Endpoint</option>
          </select>
          <input
            type="text"
            value={newCredBaseUrl}
            onChange={(e) => setNewCredBaseUrl(e.target.value)}
            placeholder="Base URL (optional)"
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
          />
          <input
            type="password"
            value={newCredKey}
            onChange={(e) => setNewCredKey(e.target.value)}
            placeholder="Paste API Key (never echoed)"
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
          />
          <button
            onClick={handleAddCredential}
            disabled={!newCredLabel.trim() || !newCredKey.trim()}
            className="flex items-center justify-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold px-3 py-2 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" /> Add &amp; Activate
          </button>
        </div>

        {/* Vault Rows */}
        <div className="divide-y divide-zinc-800 border border-zinc-800 rounded-lg bg-zinc-950/60">
          {credentials.length === 0 ? (
            <div className="p-4 text-xs text-zinc-500 text-center">
              No vault keys added yet — add a Gemini or OpenRouter key above.
            </div>
          ) : (
            credentials.map((c) => (
              <div key={c.id} className="p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="px-2 py-0.5 rounded font-mono text-[10px] uppercase bg-zinc-900 border border-zinc-800 text-indigo-300">
                      {c.provider}
                    </span>
                    <div>
                      <div className="font-semibold text-white flex items-center gap-2">
                        <span>{c.label}</span>
                        {c.isDefault && !c.revokedAt && (
                          <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-1.5 py-0.5 rounded">
                            DEFAULT
                          </span>
                        )}
                        {c.revokedAt && (
                          <span className="text-[10px] bg-rose-500/20 text-rose-300 border border-rose-500/30 px-1.5 py-0.5 rounded">
                            REVOKED
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-400">
                        Hint: {c.keyHint} {c.baseUrl ? `• ${c.baseUrl}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!c.revokedAt && (
                      <>
                        <button
                          onClick={() => handleTestCred(c.id)}
                          className="px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-200"
                        >
                          Test
                        </button>
                        {!c.isDefault && (
                          <button
                            onClick={async () => {
                              await activateAiCredential(c.id);
                              await loadAll();
                            }}
                            className="px-2.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30"
                          >
                            Set Default
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setRotatingId(rotatingId === c.id ? null : c.id);
                            setRotateKeyInput('');
                          }}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-amber-300"
                        >
                          <RotateCw className="w-3 h-3" /> Rotate
                        </button>
                        <button
                          onClick={async () => {
                            await revokeAiCredential(c.id);
                            await loadAll();
                          }}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20"
                        >
                          <Ban className="w-3 h-3" /> Revoke
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {credFeedback[c.id] && (
                  <div className="text-[11px] font-mono text-zinc-300 pl-2">
                    {credFeedback[c.id]}
                  </div>
                )}

                {rotatingId === c.id && (
                  <div className="flex gap-2 pt-1 pl-2">
                    <input
                      type="password"
                      value={rotateKeyInput}
                      onChange={(e) => setRotateKeyInput(e.target.value)}
                      placeholder="Enter replacement secret key..."
                      className="flex-1 bg-zinc-900 border border-zinc-700 rounded-lg p-2 text-xs text-zinc-200 font-mono"
                    />
                    <button
                      onClick={async () => {
                        if (!rotateKeyInput.trim()) return;
                        await rotateAiCredential(c.id, rotateKeyInput.trim());
                        setRotatingId(null);
                        setRotateKeyInput('');
                        await loadAll();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
                    >
                      Commit Rotation
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Main Config + Playground */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Sliders className="w-4 h-4 text-blue-400" />
            Tiered Model Selection &amp; Tuning
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-1"
              >
                Primary Adapter
              </label>
              <select
                id="ai-models-field-1"
                value={providerName}
                onChange={(e) => setProviderName(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
              >
                <option value="gemini">Google Gemini SDK (@google/genai)</option>
                <option value="openai">OpenRouter / OpenAI Compatible</option>
                <option value="custom">Custom Local / Ollama / vLLM</option>
              </select>
            </div>

            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-2"
              >
                OpenAI / OpenRouter Base URL
              </label>
              <input
                id="ai-models-field-2"
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
              />
            </div>

            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-3"
              >
                Fast Chat Model (Ordinary Chat)
              </label>
              <input
                id="ai-models-field-3"
                type="text"
                value={fastModelId}
                onChange={(e) => setFastModelId(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
              />
            </div>

            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-4"
              >
                Strong Model (Deep / Staff Copilot)
              </label>
              <input
                id="ai-models-field-4"
                type="text"
                value={strongModelId}
                onChange={(e) => setStrongModelId(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
              />
            </div>

            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-5"
              >
                Dedicated Gemini Text Model
              </label>
              <input
                id="ai-models-field-5"
                type="text"
                value={geminiModelId}
                onChange={(e) => setGeminiModelId(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
              />
            </div>

            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-6"
              >
                Gemini Live Voice Model
              </label>
              <input
                id="ai-models-field-6"
                type="text"
                value={voiceModelId}
                onChange={(e) => setVoiceModelId(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
              />
            </div>

            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-7"
              >
                Fallback Provider
              </label>
              <select
                id="ai-models-field-7"
                value={fallbackProviderName}
                onChange={(e) => setFallbackProviderName(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
              >
                <option value="openai">OpenAI / OpenRouter</option>
                <option value="gemini">Google Gemini SDK</option>
              </select>
            </div>

            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="ai-models-field-8"
              >
                Fallback Model ID
              </label>
              <input
                id="ai-models-field-8"
                type="text"
                value={fallbackModelId}
                onChange={(e) => setFallbackModelId(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          {discoveredModels.textModels.length > 0 && (
            <div className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 space-y-2">
              <div className="text-[11px] font-semibold text-indigo-300">
                Discovered Text Models (Click to set Fast Model):
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {discoveredModels.textModels.slice(0, 20).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setFastModelId(m.id)}
                    className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 hover:border-indigo-500"
                  >
                    {m.id}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Personality & Tuning */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-zinc-800">
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-9">
                Humor
              </label>
              <select
                id="ai-models-field-9"
                value={humorLevel}
                onChange={(e) => setHumorLevel(e.target.value as any)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="neutral">Neutral</option>
                <option value="balanced">Balanced</option>
                <option value="playful">Playful</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-10">
                Default Length
              </label>
              <select
                id="ai-models-field-10"
                value={replyLength}
                onChange={(e) => setReplyLength(e.target.value as any)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="short">Short</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-11">
                Temperature
              </label>
              <input
                id="ai-models-field-11"
                type="number"
                step="0.1"
                min="0"
                max="1.5"
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-12">
                Max Tokens
              </label>
              <input
                id="ai-models-field-12"
                type="number"
                value={maxTokens}
                onChange={(e) => setMaxTokens(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-13">
                Thinking Budget
              </label>
              <input
                id="ai-models-field-13"
                type="number"
                value={thinkingBudget}
                onChange={(e) => setThinkingBudget(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-14">
                KB Top-K Chunks
              </label>
              <input
                id="ai-models-field-14"
                type="number"
                min={1}
                max={8}
                value={retrievalTopK}
                onChange={(e) => setRetrievalTopK(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-15">
                Daily Cap (USD)
              </label>
              <input
                id="ai-models-field-15"
                type="number"
                value={dailyCap}
                onChange={(e) => setDailyCap(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="ai-models-field-16">
                Monthly Cap (USD)
              </label>
              <input
                id="ai-models-field-16"
                type="number"
                value={monthlyCap}
                onChange={(e) => setMonthlyCap(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={streamingEnabled}
              onChange={(e) => setStreamingEnabled(e.target.checked)}
              className="rounded bg-zinc-950 border-zinc-800 text-indigo-600"
            />
            Enable low-latency incremental streaming edits
          </label>

          {/* Editable System Prompts */}
          <div className="pt-3 border-t border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-white" htmlFor="ai-models-field-17">
                System Prompts &amp; Persona Overrides
              </label>
              <select
                id="ai-models-field-17"
                value={selectedPromptKey}
                onChange={(e) => setSelectedPromptKey(e.target.value)}
                className="bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-200"
              >
                {PROMPT_MODES.map((pm) => (
                  <option key={pm.key} value={pm.key}>
                    {pm.label}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              rows={5}
              value={promptOverrides[selectedPromptKey] ?? promptDefaults[selectedPromptKey] ?? ''}
              onChange={(e) =>
                setPromptOverrides((prev) => ({ ...prev, [selectedPromptKey]: e.target.value }))
              }
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
            />
            <div className="flex justify-between items-center text-[11px]">
              <button
                type="button"
                onClick={() =>
                  setPromptOverrides((prev) => {
                    const copy = { ...prev };
                    delete copy[selectedPromptKey];
                    return copy;
                  })
                }
                className="text-zinc-400 hover:text-zinc-200 underline"
              >
                Reset this mode to built-in default
              </button>
              <span className="text-zinc-500">
                {promptOverrides[selectedPromptKey]
                  ? 'Custom override active'
                  : 'Using default prompt'}
              </span>
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1" htmlFor="ai-models-field-18">
                Global Admin Style Note (Appended to prompts)
              </label>
              <input
                id="ai-models-field-18"
                type="text"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="Optional extra instruction e.g. mention weekend event briefly if asked"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-zinc-800 flex justify-end">
            <button
              onClick={handleSaveConfig}
              disabled={saving}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold"
            >
              {saving ? 'Saving...' : 'Save AI Settings & Hot-Reload Bot'}
            </button>
          </div>
        </div>

        {/* Live Playground */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-400" />
                Live Tiered Playground
              </h2>
              <select
                value={testTier}
                onChange={(e) => setTestTier(e.target.value as any)}
                className="bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-300"
              >
                <option value="">Auto Tier Routing</option>
                <option value="fast">Force Fast Tier</option>
                <option value="strong">Force Strong Tier</option>
              </select>
            </div>

            <textarea
              rows={4}
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              placeholder="Enter any casual or Discord AI Bot question..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-xs text-zinc-200 resize-none"
            />

            <button
              onClick={handleTestPlayground}
              disabled={testing || !testPrompt.trim()}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{testing ? 'Streaming Test...' : 'Run Pipeline Test'}</span>
            </button>
          </div>

          <div className="p-4 rounded-lg bg-zinc-950 border border-zinc-800 flex-1 min-h-[220px] flex flex-col justify-between">
            {!testResult && !testing ? (
              <div className="text-xs text-zinc-500 my-auto text-center">
                Test fast-path routing, tiered model selection, KB citations, and real latency
                spans.
              </div>
            ) : testing ? (
              <div className="text-xs text-zinc-400 my-auto text-center flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
                Executing live pipeline...
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2 text-[11px]">
                  <span
                    className={`font-semibold px-2 py-0.5 rounded ${
                      testResult.success
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'bg-rose-500/20 text-rose-400'
                    }`}
                  >
                    {testResult.success ? 'Success' : 'Error'}
                  </span>
                  <span className="font-mono text-zinc-400">
                    tier={testResult.modelTier} • path={testResult.path} • model={testResult.model}
                  </span>
                  <span className="font-mono text-indigo-300">
                    {testResult.latencyMs}ms (TTFT: {testResult.spans?.ttftMs ?? '—'}ms)
                  </span>
                </div>

                <div className="text-xs text-zinc-200 whitespace-pre-wrap max-h-56 overflow-y-auto">
                  {testResult.response || testResult.error}
                </div>

                {testResult.sources?.length > 0 && (
                  <div className="text-[11px] text-zinc-400 border-t border-zinc-800 pt-2">
                    KB Sources: {testResult.sources.join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
