'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Ticket,
  Search,
  Filter,
  RefreshCw,
  User,
  Clock,
  CheckCircle,
  AlertCircle,
  Send,
  Lock,
  MessageSquare,
  ShieldAlert,
} from 'lucide-react';
import {
  fetchTickets,
  fetchTicketDetail,
  claimTicket,
  resolveTicket,
  closeTicket,
  addTicketNote,
} from '@/lib/api';

export default function TicketsPage() {
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const mutationPending = useRef(false);

  async function loadTickets() {
    const request = ++listRequest.current;
    setLoading(true);
    try {
      const res = await fetchTickets({
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        search: search || undefined,
      });
      if (request === listRequest.current) setTickets(res.tickets || []);
    } catch (err) {
      console.error('Failed to load tickets', err);
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void loadTickets(), 250);
    return () => {
      clearTimeout(timer);
      listRequest.current++;
    };
  }, [statusFilter, categoryFilter, search]);

  async function openDetail(id: string) {
    const request = ++detailRequest.current;
    setDetailLoading(true);
    setNoteContent('');
    try {
      const res = await fetchTicketDetail(id);
      if (request === detailRequest.current) setSelectedTicket(res);
    } catch (err) {
      console.error('Failed to load ticket detail', err);
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  }

  async function runAction(action: () => Promise<unknown>, id: string) {
    if (mutationPending.current) return;
    mutationPending.current = true;
    setActionBusy(true);
    try {
      await action();
      await Promise.all([openDetail(id), loadTickets()]);
    } catch {
      /* API feedback displays the failure without losing the selected ticket. */
    } finally {
      mutationPending.current = false;
      setActionBusy(false);
    }
  }
  async function handleClaim(id: string) {
    await runAction(() => claimTicket(id), id);
  }
  async function handleResolve(id: string) {
    await runAction(() => resolveTicket(id), id);
  }
  async function handleClose(id: string) {
    await runAction(() => closeTicket(id), id);
  }

  async function handleAddNote() {
    if (!noteContent.trim() || !selectedTicket || mutationPending.current) return;
    mutationPending.current = true;
    setSavingNote(true);
    try {
      await addTicketNote(selectedTicket.id, noteContent);
      setNoteContent('');
      await openDetail(selectedTicket.id);
    } catch (err) {
      console.error('Failed to add note', err);
    } finally {
      setSavingNote(false);
      mutationPending.current = false;
    }
  }

  return (
    <fieldset
      disabled={actionBusy || savingNote}
      className="space-y-6 max-w-7xl mx-auto min-w-0"
      aria-busy={actionBusy || savingNote}
    >
      {/* Page Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Ticket className="w-6 h-6 text-indigo-400" />
            Support inbox
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Manage customer support inquiries, AI triage, staff handoffs, and private internal
            notes.
          </p>
        </div>
        <button
          onClick={loadTickets}
          disabled={loading}
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3 bg-zinc-900/60 p-3.5 rounded-xl border border-zinc-800">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-zinc-500" />
          <input
            type="text"
            placeholder="Search by subject or customer tag..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadTickets()}
            className="w-full pl-9 pr-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-3 py-1.5 focus:outline-none focus:border-indigo-500"
        >
          <option value="">All Statuses</option>
          <option value="AI_ACTIVE">AI Active</option>
          <option value="ESCALATION_REQUESTED">Escalation Requested</option>
          <option value="STAFF_CLAIMED">Staff Claimed</option>
          <option value="WAITING_CUSTOMER">Waiting Customer</option>
          <option value="RESOLVED">Resolved</option>
          <option value="CLOSED">Closed</option>
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-3 py-1.5 focus:outline-none focus:border-indigo-500"
        >
          <option value="">All Categories</option>
          <option value="TECHNICAL_SUPPORT">Technical Support</option>
          <option value="ACCOUNT_LICENSE">Account & License</option>
          <option value="ORDERS_BILLING">Orders & Billing</option>
          <option value="SALES_INQUIRY">Sales Inquiry</option>
          <option value="GENERAL_QUESTION">General Question</option>
          <option value="REPORT_APPEAL">Report or Appeal</option>
        </select>
      </div>

      {/* Main Split: Ticket List + Detail Pane */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Ticket List */}
        <div className="lg:col-span-2 space-y-3">
          {loading && tickets.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500 bg-zinc-900/20 rounded-xl border border-zinc-800">
              Loading tickets...
            </div>
          ) : tickets.length === 0 ? (
            <div className="p-12 text-center bg-zinc-900/20 rounded-xl border border-zinc-800">
              <Ticket className="w-8 h-8 text-zinc-600 mx-auto mb-2" />
              <div className="text-sm font-medium text-zinc-300">No tickets found</div>
              <div className="text-xs text-zinc-500 mt-1">
                Tickets created in Discord via /ticket open or the support panel will appear here.
              </div>
            </div>
          ) : (
            tickets.map((t) => {
              const isSelected = selectedTicket?.id === t.id;
              return (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (!mutationPending.current) void openDetail(t.id);
                  }}
                  onKeyDown={(event) => {
                    if ((event.key === 'Enter' || event.key === ' ') && !mutationPending.current) {
                      event.preventDefault();
                      void openDetail(t.id);
                    }
                  }}
                  className={`p-4 rounded-xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-zinc-900 border-indigo-500/60 shadow-lg shadow-indigo-500/5'
                      : 'bg-zinc-900/40 border-zinc-800/80 hover:border-zinc-700 hover:bg-zinc-900/70'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-bold text-indigo-400">
                        #{t.ticketNumber}
                      </span>
                      <span className="text-xs font-semibold text-zinc-200">
                        {t.subject || 'Support Request'}
                      </span>
                    </div>
                    {/* Status Badge */}
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                        t.status === 'ESCALATION_REQUESTED'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          : t.status === 'STAFF_CLAIMED'
                            ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                            : t.status === 'RESOLVED'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : t.status === 'CLOSED'
                                ? 'bg-zinc-800 text-zinc-400'
                                : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                      }`}
                    >
                      {t.status.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between text-xs text-zinc-400">
                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-zinc-500" />
                        {t.ownerUsername || 'User'}
                      </span>
                      <span className="text-zinc-600">•</span>
                      <span>{t.category.replace('_', ' ')}</span>
                    </div>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {new Date(t.lastActivityAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Ticket Detail Sidebar */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 h-fit sticky top-24">
          {detailLoading ? (
            <div className="text-center py-16 text-zinc-500 text-xs" role="status">
              Loading ticket…
            </div>
          ) : !selectedTicket ? (
            <div className="text-center py-16 text-zinc-500 text-xs">
              Select a ticket from the queue to view details, timeline, and staff controls.
            </div>
          ) : (
            <div className="space-y-6">
              {/* Detail Header */}
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-bold text-indigo-400">
                    Ticket #{selectedTicket.ticketNumber}
                  </span>
                  <span className="text-xs font-mono text-zinc-400">
                    Channel: {selectedTicket.channelId ? `<#${selectedTicket.channelId}>` : 'None'}
                  </span>
                </div>
                <h2 className="text-base font-semibold text-white mt-1">
                  {selectedTicket.subject || 'Support Request'}
                </h2>
                <div className="text-xs text-zinc-400 mt-1">
                  Created by {selectedTicket.ownerUsername} ({selectedTicket.ownerId})
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-800">
                {selectedTicket.status !== 'STAFF_CLAIMED' && (
                  <button
                    onClick={() => handleClaim(selectedTicket.id)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
                  >
                    Claim Ticket
                  </button>
                )}
                {selectedTicket.status !== 'RESOLVED' && selectedTicket.status !== 'CLOSED' && (
                  <button
                    onClick={() => handleResolve(selectedTicket.id)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors"
                  >
                    Mark Resolved
                  </button>
                )}
                {selectedTicket.status !== 'CLOSED' && (
                  <button
                    onClick={() => handleClose(selectedTicket.id)}
                    className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-medium transition-colors"
                  >
                    Close
                  </button>
                )}
              </div>

              {/* Internal Notes Section (Staff Only) */}
              <div className="space-y-3 pt-4 border-t border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                    Internal Notes (Staff Eyes Only)
                  </span>
                  <span className="text-[10px] text-zinc-500 font-mono">
                    {selectedTicket.notes?.length || 0} notes
                  </span>
                </div>

                {/* Notes List */}
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {selectedTicket.notes?.length === 0 ? (
                    <div className="text-[11px] text-zinc-500 italic">No staff notes yet.</div>
                  ) : (
                    selectedTicket.notes?.map((n: any) => (
                      <div
                        key={n.id}
                        className="p-2.5 rounded bg-zinc-950 border border-zinc-800 text-xs"
                      >
                        <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
                          <span className="font-semibold text-zinc-300">
                            {n.authorName || 'Staff'}
                          </span>
                          <span>{new Date(n.createdAt).toLocaleTimeString()}</span>
                        </div>
                        <div className="text-zinc-300 whitespace-pre-wrap">{n.content}</div>
                      </div>
                    ))
                  )}
                </div>

                {/* Add Note Form */}
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add private staff note..."
                    value={noteContent}
                    onChange={(e) => setNoteContent(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddNote()}
                    className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    onClick={handleAddNote}
                    disabled={savingNote || !noteContent.trim()}
                    className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg text-xs font-medium transition-colors"
                  >
                    Post
                  </button>
                </div>
              </div>

              {/* Event Timeline */}
              <div className="space-y-2 pt-4 border-t border-zinc-800">
                <span className="text-xs font-semibold text-zinc-300">Event History</span>
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                  {selectedTicket.events?.map((e: any) => (
                    <div
                      key={e.id}
                      className="text-[11px] text-zinc-400 flex items-center justify-between"
                    >
                      <span className="font-mono text-zinc-300">{e.eventType}</span>
                      <span className="text-zinc-500">
                        {new Date(e.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </fieldset>
  );
}
