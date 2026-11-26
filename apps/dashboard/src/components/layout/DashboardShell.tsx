'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { Feedback } from '@/components/ui/Feedback';

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  const content = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setMenuOpen(false);
    content.current?.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(
        drawer.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') || []
      );
    focusables()[0]?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false);
      const elements = focusables();
      if (event.key === 'Tab' && event.shiftKey && document.activeElement === elements[0]) {
        event.preventDefault();
        elements.at(-1)?.focus();
      } else if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        document.activeElement === elements.at(-1)
      ) {
        event.preventDefault();
        elements[0]?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [menuOpen]);
  return (
    <div className="dashboard-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      {menuOpen && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <div
        ref={drawer}
        id="dashboard-navigation"
        className={`sidebar-wrap ${menuOpen ? 'is-open' : ''}`}
      >
        <Sidebar onNavigate={() => setMenuOpen(false)} />
      </div>
      <div className="workspace">
        <Header
          menuButtonRef={menuButton}
          menuOpen={menuOpen}
          onMenuToggle={() => setMenuOpen(!menuOpen)}
        />
        <main ref={content} id="main-content" tabIndex={-1} className="workspace-content">
          {children}
        </main>
      </div>
      <Feedback />
    </div>
  );
}
