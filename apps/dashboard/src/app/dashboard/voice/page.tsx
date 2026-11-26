'use client';

import { useEffect, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Check,
  ShieldCheck,
  Volume2,
  RefreshCw,
  Headphones,
  VolumeX,
  MessageSquare,
} from 'lucide-react';
import { fetchVoiceSettings, updateVoiceSettings, triggerVoiceAction } from '@/lib/api';

export default function VoicePage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceAutoJoin, setVoiceAutoJoin] = useState(true);
  const [voiceChannelId, setVoiceChannelId] = useState('');
  const [voiceMode, setVoiceMode] = useState('social');
  const [voiceModel, setVoiceModel] = useState('gemini-3.1-flash-live-preview');
  const [voicePersona, setVoicePersona] = useState('Puck');
  const [voiceVolume, setVoiceVolume] = useState(100);
  const [voiceSelfDeaf, setVoiceSelfDeaf] = useState(false);
  const [voiceConsentMode, setVoiceConsentMode] = useState('auto_with_opt_out');
  const [voiceResponseStyle, setVoiceResponseStyle] = useState('natural');
  const [voiceVadThreshold, setVoiceVadThreshold] = useState(0.008);
  const [voiceBargeInHoldMs, setVoiceBargeInHoldMs] = useState(240);
  const [voiceSilenceEndMs, setVoiceSilenceEndMs] = useState(420);
  const [voiceWakeWordEnabled, setVoiceWakeWordEnabled] = useState(true);
  const [voiceWakeWord, setVoiceWakeWord] = useState('Hey Bot');
  const [voiceWakeWindowSeconds, setVoiceWakeWindowSeconds] = useState(35);
  const [voiceSendPrivacyNotice, setVoiceSendPrivacyNotice] = useState(true);
  const [voiceIdleBehavior, setVoiceIdleBehavior] = useState('stay');
  const [voiceMaxSessionMinutes, setVoiceMaxSessionMinutes] = useState(30);

  async function loadVoice(hydrateConfig = true) {
    if (hydrateConfig) setLoading(true);
    try {
      const res = await fetchVoiceSettings();
      setData(res);
      if (res?.config && hydrateConfig) {
        setDirty(false);
        setVoiceEnabled(Boolean(res.config.voiceEnabled));
        setVoiceAutoJoin(res.config.voiceAutoJoin ?? true);
        setVoiceChannelId(res.config.voiceChannelId || '');
        setVoiceMode(res.config.voiceMode || 'social');
        setVoiceModel(res.config.voiceModel || 'gemini-3.1-flash-live-preview');
        setVoicePersona(res.config.voicePersona || 'Puck');
        setVoiceVolume(res.config.voiceVolume ?? 100);
        setVoiceSelfDeaf(Boolean(res.config.voiceSelfDeaf));
        setVoiceConsentMode(res.config.voiceConsentMode || 'auto_with_opt_out');
        setVoiceResponseStyle(res.config.voiceResponseStyle || 'natural');
        setVoiceVadThreshold(res.config.voiceVadThreshold ?? 0.008);
        setVoiceBargeInHoldMs(res.config.voiceBargeInHoldMs ?? 240);
        setVoiceSilenceEndMs(res.config.voiceSilenceEndMs ?? 420);
        setVoiceWakeWordEnabled(res.config.voiceWakeWordEnabled ?? true);
        setVoiceWakeWord(res.config.voiceWakeWord || 'Hey Bot');
        setVoiceWakeWindowSeconds(res.config.voiceWakeWindowSeconds ?? 35);
        setVoiceSendPrivacyNotice(res.config.voiceSendPrivacyNotice ?? true);
        setVoiceIdleBehavior(res.config.voiceIdleBehavior || 'stay');
        setVoiceMaxSessionMinutes(res.config.voiceMaxSessionMinutes ?? 30);
      }
    } catch (err: any) {
      setFeedback(`Error loading voice data: ${err?.message || 'API unavailable'}`);
    } finally {
      if (hydrateConfig) setLoading(false);
    }
  }

  useEffect(() => {
    loadVoice();
    const onSwitch = () => {
      void loadVoice();
    };
    window.addEventListener('bot:guild-changed', onSwitch);
    // Live status may refresh while the operator is editing configuration.
    const id = setInterval(() => {
      if (!document.hidden) void loadVoice(false);
    }, 8000);
    return () => {
      clearInterval(id);
      window.removeEventListener('bot:guild-changed', onSwitch);
    };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function handleSave() {
    setSaving(true);
    setFeedback(null);
    try {
      await updateVoiceSettings({
        voiceEnabled,
        voiceAutoJoin,
        voiceChannelId: voiceChannelId || null,
        voiceMode,
        voiceModel,
        voicePersona,
        voiceVolume: Number(voiceVolume),
        voiceSelfDeaf,
        voiceConsentMode,
        voiceResponseStyle,
        voiceVadThreshold: Number(voiceVadThreshold),
        voiceBargeInHoldMs: Number(voiceBargeInHoldMs),
        voiceSilenceEndMs: Number(voiceSilenceEndMs),
        voiceWakeWordEnabled,
        voiceWakeWord: voiceWakeWord.trim() || 'Hey Bot',
        voiceWakeWindowSeconds: Number(voiceWakeWindowSeconds),
        voiceSendPrivacyNotice,
        voiceIdleBehavior,
        voiceMaxSessionMinutes: Number(voiceMaxSessionMinutes),
      });
      setFeedback('Voice settings saved and hot-reloaded to active VC manager.');
      await loadVoice();
    } catch (err: any) {
      setFeedback(`Failed to save: ${err?.response?.data?.error || err?.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleAction(
    action: 'join' | 'leave' | 'mute' | 'unmute' | 'deafen' | 'undeafen'
  ) {
    if (actionBusy) return;
    setActionBusy(action);
    setFeedback(null);
    try {
      const res = await triggerVoiceAction(action, voiceChannelId || undefined);
      setFeedback(res.ok ? `Voice action '${action}' executed.` : `Notice: ${res.error}`);
      // This live control also persists the default. Keep the form in sync so a later
      // Save cannot silently restore the previous deafen setting.
      if (res.ok && (action === 'deafen' || action === 'undeafen')) {
        setVoiceSelfDeaf(action === 'deafen');
      }
      await loadVoice(false);
    } catch (err: any) {
      setFeedback(err?.response?.data?.error || err?.message || 'Action failed');
    } finally {
      setActionBusy(null);
    }
  }

  if (!data)
    return (
      <div className="panel p-8 max-w-3xl mx-auto" role="status">
        <h1 className="text-2xl font-semibold mb-3">Voice assistant</h1>
        <p className="text-zinc-400 mb-5">
          {loading
            ? 'Loading your voice settings…'
            : feedback || 'Voice settings are unavailable. Check the API connection and try again.'}
        </p>
        {!loading && (
          <button className="button-secondary" onClick={() => void loadVoice()}>
            Try again
          </button>
        )}
      </div>
    );

  const runtime = data?.runtime || {
    status: 'disconnected',
    activeSpeakers: [],
    turnsProcessed: 0,
    recentTranscripts: [],
  };
  const vcs = data?.discordVoiceChannels || [];

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Mic className="w-6 h-6 text-indigo-400" />
            Voice assistant
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Choose a voice channel, set your wake phrase, and manage live conversations.
          </p>
        </div>
        <button
          onClick={() => void loadVoice()}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh State</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-zinc-900/60 border border-zinc-800 flex items-start gap-3">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs text-zinc-300 space-y-1">
            <div className="font-semibold text-white">
              Voice Privacy, Server Knowledge &amp; Consent
            </div>
            <div>
              • RAM-only live streaming: raw voice audio is <strong>never written to disk</strong>.
            </div>
            <div>
              • Active policy: <code className="font-mono text-indigo-300">{voiceConsentMode}</code>
              . Gemini Live automatically receives approved Server Context.
            </div>
            <div>
              • Voice moderation: only the configured owner account{' '}
              <code className="break-all">DISCORD_OWNER_ID</code> can request actions.
            </div>
            <div>
              • Say “Hey Bot, timeout exact username for ten minutes”. Bans and kicks ask for a
              spoken confirmation code. Other members receive a permission warning.
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-zinc-900/60 border border-zinc-800 flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-white">Voice connection</div>
            <div className="text-xs text-zinc-400 mt-1">
              {data?.hasGeminiKey
                ? 'Gemini API key configured. Connection status appears below.'
                : '🟡 No Gemini key configured yet — add one in AI Models & Key Vault.'}
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded text-xs font-mono uppercase border ${
              runtime.status === 'speaking' || runtime.status === 'listening'
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : runtime.status === 'connected_idle'
                  ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                  : runtime.status === 'error'
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-700'
            }`}
          >
            {runtime.status}
          </span>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-zinc-900 border border-indigo-500/40 text-xs text-indigo-200">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div
          className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4"
          onChangeCapture={() => setDirty(true)}
        >
          <h2 className="text-base font-semibold text-white">Voice settings</h2>

          <div className="flex flex-wrap gap-5 py-1 text-xs text-zinc-200">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceEnabled}
                onChange={(e) => setVoiceEnabled(e.target.checked)}
              />
              <span>Enable Voice</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceAutoJoin}
                onChange={(e) => setVoiceAutoJoin(e.target.checked)}
              />
              <span>Auto-Join VC</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceSendPrivacyNotice}
                onChange={(e) => setVoiceSendPrivacyNotice(e.target.checked)}
              />
              <span>Post Privacy Notice on Join</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceSelfDeaf}
                onChange={(e) => setVoiceSelfDeaf(e.target.checked)}
              />
              <span>Self-Deafen Default</span>
            </label>
          </div>

          <div>
            <label
              htmlFor="voice-target-channel"
              className="text-xs font-medium text-zinc-300 block mb-1"
            >
              Target General Voice Channel
            </label>
            {vcs.length > 0 ? (
              <select
                id="voice-target-channel"
                value={voiceChannelId}
                onChange={(e) => setVoiceChannelId(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
              >
                <option value="">Select a server voice channel...</option>
                {vcs.map((v: any) => (
                  <option key={v.id} value={v.id}>
                    🔊 {v.name} ({v.id})
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="voice-target-channel"
                type="text"
                value={voiceChannelId}
                onChange={(e) => setVoiceChannelId(e.target.value)}
                placeholder="Paste Voice Channel ID (create a VC in server if none exists)"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 font-mono"
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="voice-field-1"
              >
                Participation Mode
              </label>
              <select
                id="voice-field-1"
                value={voiceMode}
                onChange={(e) => setVoiceMode(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="social">Natural Social (No command needed)</option>
                <option value="listen_only">Listen Only (Strict trigger)</option>
                <option value="push_to_talk">Explicit Turn Only</option>
              </select>
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="voice-field-2"
              >
                Listening Consent Policy
              </label>
              <select
                id="voice-field-2"
                value={voiceConsentMode}
                onChange={(e) => setVoiceConsentMode(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="opt_in_required">Opt-In Required (/voice opt-in)</option>
                <option value="auto_with_opt_out">Open With Notice (/voice opt-out)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="voice-field-3"
              >
                Speaking Style
              </label>
              <select
                id="voice-field-3"
                value={voiceResponseStyle}
                onChange={(e) => setVoiceResponseStyle(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="natural">Natural &amp; Funny</option>
                <option value="concise">Ultra-Concise</option>
                <option value="playful">Playful Companion</option>
                <option value="staff_helper">Server / Support Helper</option>
              </select>
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="voice-field-4"
              >
                Empty VC Idle Behavior
              </label>
              <select
                id="voice-field-4"
                value={voiceIdleBehavior}
                onChange={(e) => setVoiceIdleBehavior(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                <option value="stay">Stay Connected (Suspend Live WS)</option>
                <option value="leave">Leave VC When Empty</option>
              </select>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-zinc-950/90 border border-indigo-500/30 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-indigo-300">
                  Wake-Word Standby Trigger
                </div>
                <div className="text-[11px] text-zinc-400">
                  Stay silent on random VC banter until someone says the trigger phrase (e.g.
                  &quot;Hey Bot&quot;).
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={voiceWakeWordEnabled}
                  onChange={(e) => setVoiceWakeWordEnabled(e.target.checked)}
                />
                <span>Enabled</span>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="voice-field-5">
                  Trigger Phrase
                </label>
                <input
                  id="voice-field-5"
                  type="text"
                  value={voiceWakeWord}
                  onChange={(e) => setVoiceWakeWord(e.target.value)}
                  placeholder="Hey Bot"
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                />
              </div>
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="voice-field-6">
                  Follow-Up Window (sec, 0=every turn)
                </label>
                <input
                  id="voice-field-6"
                  type="number"
                  min="0"
                  max="180"
                  value={voiceWakeWindowSeconds}
                  onChange={(e) => setVoiceWakeWindowSeconds(Number(e.target.value))}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="voice-field-7"
              >
                Gemini Live Model ID
              </label>
              <input
                id="voice-field-7"
                type="text"
                list="bot-voice-models"
                value={voiceModel}
                onChange={(e) => setVoiceModel(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
              <datalist id="bot-voice-models">
                <option value="gemini-3.1-flash-live-preview" />
                <option value="gemini-3.8-live" />
                <option value="gemini-2.5-flash-native-audio-preview-09-2025" />
              </datalist>
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="voice-field-8"
              >
                Voice Persona
              </label>
              <select
                id="voice-field-8"
                value={voicePersona}
                onChange={(e) => setVoicePersona(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
              >
                {['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede'].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-1">
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="voice-field-9">
                VAD Energy Threshold
              </label>
              <input
                id="voice-field-9"
                type="number"
                step="0.002"
                min="0.002"
                max="0.1"
                value={voiceVadThreshold}
                onChange={(e) => setVoiceVadThreshold(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="voice-field-10">
                Barge-In Hold (ms)
              </label>
              <input
                id="voice-field-10"
                type="number"
                step="20"
                min="0"
                max="1000"
                value={voiceBargeInHoldMs}
                onChange={(e) => setVoiceBargeInHoldMs(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1" htmlFor="voice-field-11">
                VAD Silence End (ms)
              </label>
              <input
                id="voice-field-11"
                type="number"
                step="20"
                min="300"
                max="1500"
                value={voiceSilenceEndMs}
                onChange={(e) => setVoiceSilenceEndMs(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="voice-volume"
                className="text-xs font-medium text-zinc-300 block mb-1 flex items-center gap-1"
              >
                <Volume2 className="w-3.5 h-3.5" /> Volume ({voiceVolume}%)
              </label>
              <input
                id="voice-volume"
                type="range"
                min={10}
                max={150}
                value={voiceVolume}
                onChange={(e) => setVoiceVolume(Number(e.target.value))}
                className="w-full accent-indigo-500"
              />
            </div>
            <div>
              <label
                className="text-xs font-medium text-zinc-300 block mb-1"
                htmlFor="voice-field-12"
              >
                Max Session Budget (min)
              </label>
              <input
                id="voice-field-12"
                type="number"
                min={5}
                max={120}
                value={voiceMaxSessionMinutes}
                onChange={(e) => setVoiceMaxSessionMinutes(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-zinc-800 flex items-center justify-between gap-3">
            <span className="text-xs text-amber-200" role="status">
              {dirty ? 'Unsaved changes' : 'Settings up to date'}
            </span>
            <button
              onClick={handleSave}
              disabled={saving || loading || !data || !dirty}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Voice Settings'}</span>
            </button>
          </div>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
          <h2 className="text-base font-semibold text-white">Live session</h2>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <button
              onClick={() => handleAction('join')}
              disabled={actionBusy !== null || !voiceChannelId}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Join VC</span>
            </button>

            <button
              onClick={() => handleAction('leave')}
              disabled={actionBusy !== null}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span>Leave VC</span>
            </button>

            <button
              onClick={() => handleAction(runtime.muted ? 'unmute' : 'mute')}
              disabled={actionBusy !== null}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold"
            >
              {runtime.muted ? (
                <Mic className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <MicOff className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>{runtime.muted ? 'Unmute' : 'Mute'}</span>
            </button>

            <button
              onClick={() => handleAction(runtime.deafened ? 'undeafen' : 'deafen')}
              disabled={actionBusy !== null}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold"
            >
              {runtime.deafened ? (
                <Headphones className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>{runtime.deafened ? 'Undeafen' : 'Deafen'}</span>
            </button>
          </div>

          <div className="p-4 rounded-lg bg-zinc-950 border border-zinc-800 space-y-2 text-xs">
            <div className="flex justify-between text-zinc-400">
              <span>Channel / Flags:</span>
              <span className="text-white font-mono">
                {runtime.channelName || runtime.channelId || 'None'} (
                {runtime.muted ? 'Muted' : 'Mic On'} / {runtime.deafened ? 'Deafened' : 'Listening'}
                )
              </span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>Replies / Last response delay:</span>
              <span className="text-white font-mono">
                {runtime.turnsProcessed ?? 0} turns •{' '}
                {runtime.lastLatencyMs ? `${runtime.lastLatencyMs}ms` : '—'}
              </span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>Wake Trigger State:</span>
              <span
                className={`font-mono ${runtime.wakeWordActive ? 'text-emerald-400' : 'text-indigo-300'}`}
              >
                {runtime.wakeWordEnabled === false
                  ? 'Always Listening'
                  : runtime.wakeWordActive
                    ? `Active Listening${runtime.lastWakeTriggerBy ? ` (${runtime.lastWakeTriggerBy})` : ''}`
                    : `Standby — Say "${runtime.wakeWordPhrase || voiceWakeWord || 'Hey Bot'}"`}
              </span>
            </div>
            {runtime.diagnostics && (
              <div className="space-y-2 border-t border-zinc-800 pt-3">
                <div className="flex justify-between gap-3 text-zinc-400">
                  <span>Voice input / Recognized:</span>
                  <span className="text-white font-mono">
                    {runtime.diagnostics.receivedUtterances} /{' '}
                    {runtime.diagnostics.recognizedUtterances}
                  </span>
                </div>
                <div className="flex justify-between gap-3 text-zinc-400">
                  <span>Last input stage:</span>
                  <span className="text-white">
                    {String(runtime.diagnostics.lastStage).replaceAll('_', ' ')}
                  </span>
                </div>
                {runtime.diagnostics.lastRecognitionMs != null && (
                  <div className="flex justify-between gap-3 text-zinc-400">
                    <span>Speech recognition:</span>
                    <span className="text-white font-mono">
                      {runtime.diagnostics.lastRecognitionMs}ms
                    </span>
                  </div>
                )}
                {runtime.diagnostics.lastHeard && (
                  <p className="break-words text-zinc-300">
                    Last heard: “{runtime.diagnostics.lastHeard}”
                  </p>
                )}
                {runtime.diagnostics.receivedUtterances === 0 &&
                  !runtime.muted &&
                  !runtime.deafened && (
                    <p className="text-zinc-500">
                      No microphone audio received yet. Join this channel, check your Discord input
                      device, and say “Hey Bot, hello”.
                    </p>
                  )}
              </div>
            )}
            {runtime.lastError && (
              <div className="pt-2 border-t border-zinc-800 text-rose-400 text-[11px]">
                Notice: {runtime.lastError}
              </div>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-zinc-300 mb-2">
              Current VC Participants ({runtime.activeSpeakers?.length || 0})
            </h3>
            {!runtime.activeSpeakers?.length ? (
              <div className="p-4 text-center rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-500">
                No active members detected in connected voice channel.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {runtime.activeSpeakers.map((s: any) => (
                  <div
                    key={s.userId}
                    className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs"
                  >
                    <span className="text-zinc-200 font-medium">{s.displayName}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded font-mono ${
                        s.optedIn
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {s.optedIn ? 'VOICE LISTENING ACTIVE' : 'IGNORED (OPT-IN / OPTED-OUT)'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-zinc-300 mb-2 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-indigo-400" />
              Live Ephemeral Session Transcripts ({runtime.recentTranscripts?.length || 0})
            </h3>
            <div className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 max-h-48 overflow-y-auto space-y-2">
              {!runtime.recentTranscripts?.length ? (
                <div className="text-xs text-zinc-500 text-center py-4">
                  Live voice turn transcripts appear in memory during active sessions and vanish
                  when closed.
                </div>
              ) : (
                runtime.recentTranscripts.map((t: any, i: number) => (
                  <div key={i} className="text-xs">
                    <span
                      className={`font-semibold ${t.role === 'assistant' ? 'text-indigo-400' : 'text-emerald-400'}`}
                    >
                      {t.speakerName}:{' '}
                    </span>
                    <span className="text-zinc-300">{t.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
