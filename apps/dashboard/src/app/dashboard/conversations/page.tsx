'use client';

import { useEffect, useState } from 'react';
import { MessagesSquare, RefreshCw, Trash2, UserX, UserCheck, Shield } from 'lucide-react';
import { fetchConversations, clearConversationScope, updateUserConsent } from '@/lib/api';

export default function ConversationsPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    try {
      const res = await fetchConversations();
      setData(res);
    } catch (err) {
      console.error('Failed to load conversations', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleClearScope(scopeKey: string) {
    await clearConversationScope(scopeKey);
    await loadAll();
  }

  async function handleToggleUserOptOut(userId: string, currentlyOptedOut: boolean) {
    await updateUserConsent(userId, {
      consentState: currentlyOptedOut ? 'OPTED_IN' : 'OPTED_OUT',
      clearStop: true,
    });
    await loadAll();
  }

  const scopes = data?.activeScopes || [];
  const activity = data?.channelActivity || [];
  const consents = data?.userConsents || [];

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <MessagesSquare className="w-6 h-6 text-indigo-400" />
            Conversations & Member Opt-Out Controls
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Review recent activity and manage conversation context and member preferences.
          </p>
        </div>
        <button
          onClick={loadAll}
          disabled={loading}
          className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Active Scopes */}
        <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Isolated Conversation Scopes (In-RAM TTL)
            </h2>
            <span className="text-xs font-mono text-zinc-400">{scopes.length} active</span>
          </div>
          {scopes.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">
              No active rolling conversation scopes in memory yet.
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/80">
              {scopes.map((s: any) => (
                <div key={s.scopeKey} className="p-3.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-mono text-indigo-300">{s.scopeKey}</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      {s.messageCount} turns · Last active{' '}
                      {new Date(s.lastActivityAt).toLocaleTimeString()}
                    </div>
                  </div>
                  <button
                    onClick={() => handleClearScope(s.scopeKey)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-950 border border-zinc-800 hover:border-rose-500/50 text-zinc-400 hover:text-rose-300"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Reset Context</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* User Opt-Out & Voice Consent Controls */}
        <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Per-User Consent & Disengage Status
            </h2>
            <span className="text-xs font-mono text-zinc-400">{consents.length} record(s)</span>
          </div>
          {consents.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">
              No explicit opt-out, stop-replying, or voice consent entries recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/80">
              {consents.map((u: any) => {
                const isOptedOut = u.consentState === 'OPTED_OUT';
                return (
                  <div key={u.userId} className="p-3.5 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-mono text-zinc-200">{u.userId}</div>
                      <div className="flex items-center gap-2 mt-1">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${isOptedOut ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}
                        >
                          Chat: {u.consentState}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${u.voiceOptIn ? 'bg-indigo-500/20 text-indigo-300' : 'bg-zinc-800 text-zinc-400'}`}
                        >
                          Voice: {u.voiceOptIn ? 'OPTED_IN' : 'NONE'}
                        </span>
                        {u.chatStoppedUntil &&
                          new Date(u.chatStoppedUntil).getTime() > Date.now() && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">
                              STOPPED
                            </span>
                          )}
                      </div>
                    </div>
                    <button
                      onClick={() => handleToggleUserOptOut(u.userId, isOptedOut)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-950 border border-zinc-800 text-zinc-300 hover:border-indigo-500"
                    >
                      {isOptedOut ? (
                        <UserCheck className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <UserX className="w-3 h-3 text-rose-400" />
                      )}
                      <span>{isOptedOut ? 'Restore AI' : 'Opt Out'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Activity by Channel */}
      <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Channel Activity Breakdown</h2>
          <span className="text-xs text-zinc-400 font-mono">
            {activity.length} active channel(s)
          </span>
        </div>
        {activity.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            Activity metrics populate automatically as messages are routed.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {activity.map((ch: any) => (
              <div key={ch.channelId} className="p-3.5 flex items-center justify-between text-xs">
                <span className="font-mono text-zinc-200">{ch.channelId}</span>
                <div className="flex items-center gap-4 text-zinc-400">
                  <span className="font-mono">{ch.count} interaction(s)</span>
                  <span>Last: {new Date(ch.lastAt).toLocaleTimeString()}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
