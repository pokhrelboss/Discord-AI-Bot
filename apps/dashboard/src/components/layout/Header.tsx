'use client';

import { useEffect, useState, RefObject } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, Search, Command, KeyRound, Loader2, ChevronDown } from 'lucide-react';
import {
  fetchActiveGuild,
  fetchCurrentAuth,
  loginWithToken,
  setAdminSessionToken,
  getAdminSessionToken,
} from '@/lib/api';
import { Modal } from '@/components/ui/Modal';
import { allNavigation } from './navigation';

export function Header({
  menuOpen,
  onMenuToggle,
  menuButtonRef,
}: {
  menuOpen: boolean;
  onMenuToggle: () => void;
  menuButtonRef: RefObject<HTMLButtonElement>;
}) {
  const pathname = usePathname();
  const page = allNavigation.find((item) => item.href === pathname);
  const [status, setStatus] = useState<any>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [authUser, setAuthUser] = useState<any>(null);
  const [modal, setModal] = useState<'auth' | 'search' | null>(null);
  const [search, setSearch] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  async function refresh() {
    try {
      setStatus(await fetchActiveGuild());
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    }
  }
  useEffect(() => {
    void refresh();
    setHasToken(!!getAdminSessionToken());
    fetchCurrentAuth()
      .then((res) => setAuthUser(res?.user || null))
      .catch(() => setAuthUser(null));
    const id = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 30000);
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setModal((value) => (value === 'search' ? null : 'search'));
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => {
      clearInterval(id);
      window.removeEventListener('keydown', shortcut);
    };
  }, []);
  function closeModal() {
    setModal(null);
    setTokenInput('');
    setAuthErr(null);
    setSearch('');
  }
  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    if (!tokenInput.trim() || signingIn) return;
    setSigningIn(true);
    setAuthErr(null);
    try {
      await loginWithToken(tokenInput.trim());
      setAdminSessionToken(tokenInput.trim());
      setTokenInput('');
      window.location.reload();
    } catch (error: any) {
      setAuthErr(
        error?.response?.data?.error || 'Unable to verify this token. Check it and try again.'
      );
    } finally {
      setSigningIn(false);
    }
  }
  return (
    <>
      <header className="workspace-header">
        <div className="flex items-center gap-3 min-w-0">
          <button
            ref={menuButtonRef}
            className="icon-button mobile-only"
            aria-label="Open navigation"
            aria-expanded={menuOpen}
            aria-controls="dashboard-navigation"
            onClick={onMenuToggle}
          >
            <Menu size={21} />
          </button>
          <div className="breadcrumbs">
            <span className="hidden sm:inline">Workspace</span>
            <span className="hidden sm:inline text-zinc-600">/</span>
            <strong>{page?.name || 'Dashboard'}</strong>
          </div>
        </div>
        <div className="flex items-center gap-3 sm:gap-5">
          <button
            className="search-trigger"
            onClick={() => setModal('search')}
            aria-label="Search dashboard pages"
          >
            <Search size={17} />
            <span className="hidden lg:inline">Find a page…</span>
            <kbd className="hidden lg:inline">Ctrl K</kbd>
          </button>
          <div className="header-status hidden sm:flex">
            <span
              className={`status-dot ${!unavailable && status?.botOnline ? 'online' : 'offline'}`}
            />
            <span>
              {unavailable
                ? 'API unavailable'
                : status
                  ? status.botOnline
                    ? 'Connected'
                    : 'Bot offline'
                  : 'Connecting…'}
            </span>
            {!unavailable &&
              status?.botOnline &&
              typeof status.pingMs === 'number' &&
              status.pingMs >= 0 && (
                <span className="text-zinc-500 hidden xl:inline">{status.pingMs} ms</span>
              )}
          </div>
          <button
            className="operator-button"
            onClick={() => setModal('auth')}
            aria-label="Manage operator session"
          >
            <span className="operator-avatar">
              {(authUser?.username || 'D').slice(0, 1).toUpperCase()}
            </span>
            <span className="hidden md:block text-left">
              <strong className="block text-sm">{authUser?.username || 'Sign in'}</strong>
              <small className="text-zinc-500 capitalize">
                {authUser?.role?.toLowerCase().replaceAll('_', ' ') || 'Operator session'}
              </small>
            </span>
            <ChevronDown size={14} className="hidden md:block text-zinc-500" />
          </button>
        </div>
      </header>
      {modal === 'search' && (
        <Modal title="Go to a page" onClose={closeModal}>
          <div className="relative">
            <Search size={18} className="absolute left-3 top-3.5 text-zinc-500" />
            <input
              aria-label="Search pages"
              className="form-input pl-10"
              placeholder="Search channels, voice, settings…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="command-results">
            {allNavigation
              .filter((item) => item.name.toLowerCase().includes(search.toLowerCase()))
              .map(({ name, href, icon: Icon }) => (
                <Link key={href} href={href} className="command-result" onClick={closeModal}>
                  <Icon size={18} />
                  {name}
                </Link>
              ))}
            {!allNavigation.some((item) =>
              item.name.toLowerCase().includes(search.toLowerCase())
            ) && (
              <p className="text-zinc-400 p-5 text-center">No pages found. Try another search.</p>
            )}
          </div>
          <p className="text-xs text-zinc-500 mt-4 flex gap-2 items-center">
            <Command size={13} />
            Ctrl K to open · Esc to close
          </p>
        </Modal>
      )}
      {modal === 'auth' && (
        <Modal title="Operator session" onClose={closeModal}>
          <p className="text-sm text-zinc-400 mb-5">
            Use an operator token from Settings to sign in with your assigned role.
          </p>
          <form onSubmit={signIn}>
            <label htmlFor="operator-token" className="block text-sm font-medium mb-2">
              API token
            </label>
            <input
              id="operator-token"
              type="password"
              autoComplete="off"
              className="form-input"
              placeholder="bot_…"
              value={tokenInput}
              onChange={(event) => setTokenInput(event.target.value)}
              aria-invalid={!!authErr}
              aria-describedby={authErr ? 'auth-error' : undefined}
            />
            {authErr && (
              <p id="auth-error" role="alert" className="text-sm text-rose-300 mt-3">
                {authErr}
              </p>
            )}
            <div className="flex justify-between items-center gap-3 mt-6">
              {hasToken ? (
                <button
                  type="button"
                  className="text-sm text-zinc-400 hover:text-white"
                  onClick={() => {
                    setAdminSessionToken(null);
                    window.location.reload();
                  }}
                >
                  Sign out
                </button>
              ) : (
                <span />
              )}
              <button className="button-primary" disabled={!tokenInput.trim() || signingIn}>
                {signingIn ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <KeyRound size={16} />
                )}
                Verify token
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
