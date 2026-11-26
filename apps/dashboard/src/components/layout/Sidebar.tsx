'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AudioLines,
  ChevronDown,
  Check,
  Plus,
  RefreshCw,
  ExternalLink,
  Server,
  X,
} from 'lucide-react';
import { fetchAvailableGuilds, switchActiveGuild, deploySlashCommands } from '@/lib/api';
import { notify } from '@/components/ui/Feedback';
import { navigation } from './navigation';

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const [guildState, setGuildState] = useState<any>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  async function refreshGuilds() {
    try {
      setGuildState(await fetchAvailableGuilds());
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    }
  }
  useEffect(() => {
    void refreshGuilds();
    const id = setInterval(() => {
      if (!document.hidden) void refreshGuilds();
    }, 30000);
    window.addEventListener('bot:guild-changed', refreshGuilds);
    return () => {
      clearInterval(id);
      window.removeEventListener('bot:guild-changed', refreshGuilds);
    };
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    function dismiss(event: MouseEvent) {
      if (!menu.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false);
    }
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  async function switchServer(id: string) {
    if (id === guildState?.activeGuildId || busy) {
      setMenuOpen(false);
      return;
    }
    setBusy(id);
    try {
      await switchActiveGuild(id, true);
      // Clear page-local data belonging to the previous server.
      window.location.reload();
    } catch {
      setBusy(null);
    }
  }
  async function syncCommands() {
    setBusy('commands');
    try {
      const result = await deploySlashCommands(guildState?.activeGuildId);
      notify(
        result.ok ? `${result.count} commands synced` : result.error || 'Command sync failed',
        result.ok ? 'success' : 'error'
      );
    } catch {
      /* The API client displays actionable errors. */
    } finally {
      setBusy(null);
    }
  }
  const guilds = guildState?.guilds || [];
  return (
    <aside className="sidebar">
      <div className="brand-row">
        <Link
          href="/dashboard"
          className="brand"
          onClick={() => onNavigate?.()}
          aria-label="Discord AI Bot overview"
        >
          <span className="brand-symbol">
            <AudioLines size={23} strokeWidth={2.6} />
          </span>
          <span>
            Discord<span className="brand-ai"> AI Bot</span>
            <span className="brand-caption">DISCORD WORKSPACE</span>
          </span>
        </Link>
        <button
          className="icon-button mobile-only"
          aria-label="Close navigation"
          onClick={() => onNavigate?.()}
        >
          <X size={18} />
        </button>
      </div>
      <div className="server-switch" ref={menu}>
        <span className="eyebrow mb-2 block">Your server</span>
        <button
          className="server-button"
          onClick={() => setMenuOpen(!menuOpen)}
          aria-expanded={menuOpen}
          aria-controls="server-options"
        >
          <span className="server-avatar">
            <Server size={19} />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block truncate">
              {guildState?.activeGuildName ||
                (unavailable ? 'Connection unavailable' : 'Select a server')}
            </strong>
            <span className="server-meta">
              {unavailable
                ? 'Check API connection'
                : guildState
                  ? `${guilds.length} connected ${guilds.length === 1 ? 'server' : 'servers'}`
                  : 'Connecting…'}
            </span>
          </span>
          <ChevronDown size={16} className={menuOpen ? 'rotate-180' : ''} />
        </button>
        {menuOpen && (
          <div id="server-options" className="server-menu">
            <div className="flex items-center justify-between mb-2">
              <span className="eyebrow">Connected servers</span>
              <button
                className="icon-button"
                aria-label="Refresh server list"
                onClick={refreshGuilds}
              >
                <RefreshCw size={14} />
              </button>
            </div>
            {!guilds.length && (
              <p className="text-sm text-zinc-400 p-2">
                {unavailable
                  ? 'Unable to reach the API. Try refreshing.'
                  : 'Invite Discord AI Bot to a server to get started.'}
              </p>
            )}
            {guilds.map((guild: any) => (
              <button
                key={guild.id}
                disabled={!!busy}
                className={`server-option ${guild.id === guildState?.activeGuildId ? 'selected' : ''}`}
                onClick={() => switchServer(guild.id)}
              >
                <span className="min-w-0">
                  <strong className="block truncate">{guild.name}</strong>
                  <small>{guild.memberCount ?? '—'} members</small>
                </span>
                {busy === guild.id ? (
                  <RefreshCw size={16} className="animate-spin" />
                ) : (
                  guild.id === guildState?.activeGuildId && <Check size={16} />
                )}
              </button>
            ))}
            <div className="server-menu-footer">
              {guildState?.inviteUrl && (
                <a href={guildState.inviteUrl} target="_blank" rel="noreferrer">
                  <Plus size={15} />
                  Add a server
                </a>
              )}
              {guildState?.activeGuildId && (
                <button disabled={!!busy} onClick={syncCommands}>
                  <RefreshCw size={15} className={busy === 'commands' ? 'animate-spin' : ''} />
                  Sync slash commands
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <nav aria-label="Main navigation" className="sidebar-nav">
        {navigation.map((group) => (
          <div className="nav-group" key={group.label}>
            <p className="eyebrow">{group.label}</p>
            {group.items.map(({ name, href, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={() => onNavigate?.()}
                aria-current={pathname === href ? 'page' : undefined}
                className={`nav-link ${pathname === href ? 'active' : ''}`}
              >
                <Icon size={18} strokeWidth={1.7} />
                <span>{name}</span>
                {pathname === href && <span className="nav-active-mark" />}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="flex items-center gap-2">
          <span
            className={`status-dot ${!unavailable && guildState?.botOnline ? 'online' : 'offline'}`}
          />
          <span>
            {unavailable
              ? 'Status unavailable'
              : guildState?.botOnline
                ? 'Bot connected'
                : guildState
                  ? 'Bot offline'
                  : 'Checking connection'}
          </span>
        </div>
      </div>
    </aside>
  );
}
