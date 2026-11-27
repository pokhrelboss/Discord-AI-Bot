'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Ticket,
  Search,
  RefreshCw,
  User,
  Lock,
  Send,
  Download,
  Settings2,
  Inbox,
  Star,
  UserPlus,
  UserMinus,
  Pencil,
  RotateCcw,
  Trash2,
  Check,
  MessageSquare,
  Sliders,
  Plus,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import {
  fetchTickets,
  fetchTicketDetail,
  claimTicket,
  unclaimTicket,
  resolveTicket,
  closeTicket,
  reopenTicket,
  deleteTicketChannel,
  updateTicketMeta,
  replyToTicket,
  updateTicketMember,
  renameTicketChannel,
  fetchTicketTranscript,
  downloadTicketTranscript,
  addTicketNote,
  fetchTicketSettings,
  updateTicketSettings,
  publishTicketPanel,
  syncPublishedTicketPanels,
  sendTicketCloseRequest,
  fetchChannels,
} from '@/lib/api';

const PRIORITY_BADGE: Record<string, string> = {
  LOW: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
  NORMAL: 'bg-zinc-800 text-zinc-300 border border-zinc-700',
  HIGH: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
  URGENT: 'bg-rose-500/20 text-rose-300 border border-rose-500/40',
};

const STATUS_BADGE: Record<string, string> = {
  ESCALATION_REQUESTED: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
  STAFF_CLAIMED: 'bg-blue-500/20 text-blue-300 border border-blue-500/40',
  WAITING_CUSTOMER: 'bg-orange-500/20 text-orange-300 border border-orange-500/40',
  RESOLVED: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40',
  CLOSED: 'bg-zinc-800 text-zinc-400 border border-zinc-700',
  AI_ACTIVE: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40',
  NEW: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40',
  REOPENED: 'bg-purple-500/20 text-purple-300 border border-purple-500/40',
};

export default function TicketsPage() {
  const [activeTab, setActiveTab] = useState<'inbox' | 'settings'>('inbox');
  const [tickets, setTickets] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [search, setSearch] = useState('');

  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<'chat' | 'notes' | 'tools' | 'events'>('chat');
  const [replyText, setReplyText] = useState('');
  const [markWaitingCustomer, setMarkWaitingCustomer] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [showCloseBox, setShowCloseBox] = useState(false);
  const [noteContent, setNoteContent] = useState('');
  const [memberInput, setMemberInput] = useState('');
  const [renameInput, setRenameInput] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  // Panel & Ticket Settings State
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [discordChannels, setDiscordChannels] = useState<any[]>([]);
  const [discordRoles, setDiscordRoles] = useState<any[]>([]);
  const [publishChannelId, setPublishChannelId] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [syncingPanels, setSyncingPanels] = useState(false);
  const [selectedPanelId, setSelectedPanelId] = useState('default');
  const [blacklistUserInput, setBlacklistUserInput] = useState('');

  const [supportCategoryId, setSupportCategoryId] = useState('');
  const [transcriptsChannelId, setTranscriptsChannelId] = useState('');
  const [maxOpenTicketsPerUser, setMaxOpenTicketsPerUser] = useState(3);
  const [staffRoleIds, setStaffRoleIds] = useState<string[]>([]);
  const [ticketConfig, setTicketConfig] = useState<any>(null);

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
        priority: priorityFilter || undefined,
        search: search || undefined,
      });
      if (request === listRequest.current) {
        setTickets(res.tickets || []);
        setSummary(res.summary || null);
      }
    } catch (err) {
      console.error('Failed to load tickets', err);
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }

  async function loadSettings() {
    setSettingsLoading(true);
    try {
      const [cfgRes, chRes] = await Promise.all([
        fetchTicketSettings(),
        fetchChannels().catch(() => null),
      ]);
      setSupportCategoryId(cfgRes.supportCategoryId || '');
      setTranscriptsChannelId(cfgRes.transcriptsChannelId || '');
      setMaxOpenTicketsPerUser(cfgRes.maxOpenTicketsPerUser ?? 3);
      setStaffRoleIds(cfgRes.staffRoleIds || []);
      setTicketConfig(cfgRes.ticketConfig || null);
      const panels = cfgRes.ticketConfig?.panels;
      if (Array.isArray(panels) && panels.length > 0 && panels[0]?.id) {
        setSelectedPanelId((prev) =>
          panels.some((p: any) => p.id === prev) ? prev : panels[0].id
        );
      }
      if (chRes) {
        setDiscordChannels(chRes.discordChannels || []);
        setDiscordRoles(chRes.discordRoles || []);
      }
    } catch (err) {
      console.error('Failed to load ticket settings', err);
    } finally {
      setSettingsLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void loadTickets(), 250);
    return () => {
      clearTimeout(timer);
      listRequest.current++;
    };
  }, [statusFilter, categoryFilter, priorityFilter, search]);

  useEffect(() => {
    if (activeTab === 'settings') {
      void loadSettings();
    }
  }, [activeTab]);

  async function openDetail(id: string) {
    const request = ++detailRequest.current;
    setDetailLoading(true);
    setNoteContent('');
    setShowCloseBox(false);
    setCloseReason('');
    try {
      const res = await fetchTicketDetail(id);
      if (request === detailRequest.current) {
        setSelectedTicket(res);
      }
    } catch (err) {
      console.error('Failed to load ticket detail', err);
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  }

  async function runAction(action: () => Promise<unknown>, id: string, msg?: string) {
    if (mutationPending.current) return;
    mutationPending.current = true;
    setActionBusy(true);
    try {
      await action();
      if (msg) setBanner(msg);
      await Promise.all([openDetail(id), loadTickets()]);
    } catch {
      /* API error toast notifies user */
    } finally {
      mutationPending.current = false;
      setActionBusy(false);
    }
  }

  async function handleReply() {
    if (!replyText.trim() || !selectedTicket) return;
    await runAction(async () => {
      await replyToTicket(selectedTicket.id, replyText.trim(), markWaitingCustomer);
      setReplyText('');
    }, selectedTicket.id, 'Reply sent to Discord ticket channel.');
  }

  async function handleAddNote() {
    if (!noteContent.trim() || !selectedTicket || mutationPending.current) return;
    mutationPending.current = true;
    setSavingNote(true);
    try {
      await addTicketNote(selectedTicket.id, noteContent);
      setNoteContent('');
      await openDetail(selectedTicket.id);
    } finally {
      setSavingNote(false);
      mutationPending.current = false;
    }
  }

  async function handleSaveSettings() {
    if (!ticketConfig) return;
    setSavingSettings(true);
    setBanner(null);
    try {
      await updateTicketSettings({
        ...ticketConfig,
        supportCategoryId: supportCategoryId || null,
        transcriptsChannelId: transcriptsChannelId || null,
        maxOpenTicketsPerUser: Number(maxOpenTicketsPerUser) || 3,
        staffRoleIds,
      });
      setBanner('Ticket settings saved and synced to live Discord bot.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handlePublishPanel() {
    if (!publishChannelId) return;
    setPublishing(true);
    setBanner(null);
    try {
      await publishTicketPanel(publishChannelId, selectedPanelId || undefined);
      setBanner(`Ticket panel "${selectedPanelId}" published to Discord channel!`);
      await loadSettings();
    } finally {
      setPublishing(false);
    }
  }

  async function handleSyncPanels() {
    setSyncingPanels(true);
    setBanner(null);
    try {
      const res = await syncPublishedTicketPanels();
      setBanner(`Synced ${res.updated} published panel message(s) on Discord.`);
    } finally {
      setSyncingPanels(false);
    }
  }

  return (
    <fieldset
      disabled={actionBusy || savingNote}
      className="space-y-6 max-w-7xl mx-auto min-w-0"
      aria-busy={actionBusy || savingNote}
    >
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Ticket className="w-6 h-6 text-indigo-400" />
            Ticket System &amp; Support Inbox
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Full ticket lifecycle with intake forms, claim/unclaim, live replies, HTML transcripts,
            CSAT ratings, and panel builder.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('inbox')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors ${
                activeTab === 'inbox'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Inbox className="w-3.5 h-3.5" />
              <span>Inbox</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors ${
                activeTab === 'settings'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Panel &amp; Settings</span>
            </button>
          </div>
          {activeTab === 'inbox' && (
            <button
              type="button"
              onClick={loadTickets}
              disabled={loading}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      {banner && (
        <div className="p-3 rounded-lg bg-zinc-900 border border-indigo-500/40 text-xs text-indigo-200 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            {banner}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-zinc-400 hover:text-white text-[11px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {activeTab === 'inbox' ? (
        <>
          {/* Summary KPI Strip */}
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
                <div className="text-[11px] text-zinc-400">Open Tickets</div>
                <div className="text-xl font-bold text-white mt-0.5">{summary.open}</div>
              </div>
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
                <div className="text-[11px] text-amber-300">Needs Human</div>
                <div className="text-xl font-bold text-amber-300 mt-0.5">{summary.escalated}</div>
              </div>
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
                <div className="text-[11px] text-blue-300">Staff Claimed</div>
                <div className="text-xl font-bold text-blue-300 mt-0.5">{summary.claimed}</div>
              </div>
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
                <div className="text-[11px] text-zinc-400">Closed / Resolved</div>
                <div className="text-xl font-bold text-zinc-200 mt-0.5">
                  {summary.closed + summary.resolved}
                </div>
              </div>
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
                <div className="text-[11px] text-emerald-300">Avg CSAT Rating</div>
                <div className="text-xl font-bold text-emerald-300 mt-0.5 flex items-center gap-1">
                  {summary.avgRating !== null ? (
                    <>
                      <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                      <span>{summary.avgRating}</span>
                      <span className="text-xs font-normal text-zinc-500">
                        ({summary.ratedCount})
                      </span>
                    </>
                  ) : (
                    <span className="text-sm text-zinc-500">No ratings yet</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-3 bg-zinc-900/60 p-3.5 rounded-xl border border-zinc-800">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-zinc-500" />
              <input
                type="text"
                placeholder="Search by #number, subject, or user..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadTickets()}
                className="w-full pl-9 pr-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-3 py-1.5"
            >
              <option value="">All Statuses</option>
              <option value="AI_ACTIVE">AI Active</option>
              <option value="ESCALATION_REQUESTED">Escalation Requested</option>
              <option value="STAFF_CLAIMED">Staff Claimed</option>
              <option value="WAITING_CUSTOMER">Waiting Member</option>
              <option value="RESOLVED">Resolved</option>
              <option value="CLOSED">Closed</option>
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-3 py-1.5"
            >
              <option value="">All Priorities</option>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="NORMAL">Normal</option>
              <option value="LOW">Low</option>
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-zinc-300 px-3 py-1.5"
            >
              <option value="">All Categories</option>
              <option value="TECHNICAL_SUPPORT">Technical Support</option>
              <option value="ACCOUNT_LICENSE">Account &amp; License</option>
              <option value="ORDERS_BILLING">Orders &amp; Billing</option>
              <option value="SALES_INQUIRY">Sales Inquiry</option>
              <option value="GENERAL_QUESTION">General Question</option>
              <option value="REPORT_APPEAL">Report or Appeal</option>
            </select>
          </div>

          {/* Main Split: Ticket List + Detail Pane */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Ticket List */}
            <div className="lg:col-span-5 space-y-3">
              {loading && tickets.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500 bg-zinc-900/20 rounded-xl border border-zinc-800">
                  Loading tickets...
                </div>
              ) : tickets.length === 0 ? (
                <div className="p-12 text-center bg-zinc-900/20 rounded-xl border border-zinc-800">
                  <Ticket className="w-8 h-8 text-zinc-600 mx-auto mb-2" />
                  <div className="text-sm font-medium text-zinc-300">No tickets found</div>
                  <div className="text-xs text-zinc-500 mt-1">
                    Publish a Support Panel or use /ticket open in Discord.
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
                        if (
                          (event.key === 'Enter' || event.key === ' ') &&
                          !mutationPending.current
                        ) {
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
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-indigo-400">
                              #{String(t.ticketNumber).padStart(4, '0')}
                            </span>
                            <span className="text-xs font-semibold text-zinc-200 truncate">
                              {t.subject || 'Support Request'}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                              PRIORITY_BADGE[t.priority || 'NORMAL'] || PRIORITY_BADGE.NORMAL
                            }`}
                          >
                            {t.priority || 'NORMAL'}
                          </span>
                          <span
                            className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                              STATUS_BADGE[t.status] || STATUS_BADGE.AI_ACTIVE
                            }`}
                          >
                            {t.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between text-xs text-zinc-400">
                        <div className="flex items-center gap-2.5 truncate">
                          <span className="flex items-center gap-1 truncate">
                            <User className="w-3.5 h-3.5 text-zinc-500" />
                            {t.ownerUsername || t.ownerId}
                          </span>
                          <span className="text-zinc-600">•</span>
                          <span className="truncate">{t.category.replace(/_/g, ' ')}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {typeof t.rating === 'number' && (
                            <span className="text-[11px] text-amber-300 flex items-center gap-0.5">
                              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                              {t.rating}
                            </span>
                          )}
                          <span className="text-[11px] font-mono text-zinc-500">
                            {new Date(t.lastActivityAt || t.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Ticket Detail Workspace */}
            <div className="lg:col-span-7 bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 h-fit sticky top-24">
              {detailLoading ? (
                <div className="text-center py-20 text-zinc-500 text-xs" role="status">
                  Loading ticket…
                </div>
              ) : !selectedTicket ? (
                <div className="text-center py-20 text-zinc-500 text-xs">
                  Select a ticket from the queue to view messages, reply live, export HTML
                  transcripts, or manage staff actions.
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Detail Header */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-indigo-400">
                          Ticket #{String(selectedTicket.ticketNumber).padStart(4, '0')}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                            STATUS_BADGE[selectedTicket.status] || STATUS_BADGE.AI_ACTIVE
                          }`}
                        >
                          {selectedTicket.status.replace(/_/g, ' ')}
                        </span>
                        {typeof selectedTicket.rating === 'number' && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                            {selectedTicket.rating}/5
                          </span>
                        )}
                      </div>

                      <select
                        value={selectedTicket.priority || 'NORMAL'}
                        onChange={(e) =>
                          runAction(
                            () => updateTicketMeta(selectedTicket.id, { priority: e.target.value }),
                            selectedTicket.id,
                            `Priority updated to ${e.target.value}.`
                          )
                        }
                        className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200"
                      >
                        <option value="LOW">🟢 Priority: Low</option>
                        <option value="NORMAL">🟡 Priority: Normal</option>
                        <option value="HIGH">🟠 Priority: High</option>
                        <option value="URGENT">🔴 Priority: Urgent</option>
                      </select>
                    </div>

                    <h2 className="text-base font-semibold text-white">
                      {selectedTicket.subject || 'Support Request'}
                    </h2>
                    <div className="text-xs text-zinc-400 flex flex-wrap gap-x-3 gap-y-1">
                      <span>
                        Member: <strong className="text-zinc-200">{selectedTicket.ownerUsername || selectedTicket.ownerId}</strong>
                      </span>
                      <span>Category: {selectedTicket.category}</span>
                      <span>Mode: {selectedTicket.isThread ? 'Private Thread' : 'Text Channel'}</span>
                      {selectedTicket.panelId && <span>Panel: {selectedTicket.panelId}</span>}
                      {selectedTicket.channelId && (
                        <span className="font-mono">Channel ID: {selectedTicket.channelId}</span>
                      )}
                    </div>
                    {Array.isArray(selectedTicket.formAnswers) && selectedTicket.formAnswers.length > 0 && (
                      <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 space-y-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-300">
                          Custom Intake Answers
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {selectedTicket.formAnswers.map((ans: any, idx: number) => (
                            <div key={`${ans.fieldId || idx}`} className="text-xs">
                              <div className="text-zinc-500">{ans.label}</div>
                              <div className="text-zinc-200 whitespace-pre-wrap break-words">
                                {ans.value}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {selectedTicket.closeReason && (
                      <div className="text-xs bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-300">
                        <strong className="text-zinc-400">Close Reason:</strong>{' '}
                        {selectedTicket.closeReason}
                      </div>
                    )}
                  </div>

                  {/* Primary Action Bar */}
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-800">
                    {selectedTicket.status !== 'CLOSED' &&
                      (selectedTicket.status === 'STAFF_CLAIMED' ? (
                        <button
                          type="button"
                          onClick={() =>
                            runAction(() => unclaimTicket(selectedTicket.id), selectedTicket.id)
                          }
                          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium"
                        >
                          Unclaim
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            runAction(() => claimTicket(selectedTicket.id), selectedTicket.id)
                          }
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                        >
                          Claim Ticket
                        </button>
                      ))}

                    {selectedTicket.status !== 'RESOLVED' && selectedTicket.status !== 'CLOSED' && (
                      <button
                        type="button"
                        onClick={() =>
                          runAction(() => resolveTicket(selectedTicket.id), selectedTicket.id)
                        }
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                      >
                        Mark Resolved
                      </button>
                    )}

                    {selectedTicket.status !== 'CLOSED' ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              () =>
                                sendTicketCloseRequest(
                                  selectedTicket.id,
                                  closeReason.trim() || undefined
                                ),
                              selectedTicket.id,
                              'Close request confirmation sent to ticket channel.'
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-amber-600/80 hover:bg-amber-600 text-white text-xs font-medium"
                        >
                          Request Close
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCloseBox((v) => !v)}
                          className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-medium"
                        >
                          Close Ticket
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              () => reopenTicket(selectedTicket.id),
                              selectedTicket.id,
                              'Ticket reopened.'
                            )
                          }
                          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Reopen
                        </button>
                        {!selectedTicket.channelDeletedAt && (
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                () => deleteTicketChannel(selectedTicket.id),
                                selectedTicket.id,
                                'Discord ticket channel deletion requested.'
                              )
                            }
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-medium"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete Channel
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        void downloadTicketTranscript(
                          selectedTicket.id,
                          selectedTicket.ticketNumber,
                          'html'
                        )
                      }
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 hover:bg-zinc-800 text-zinc-200 text-xs font-medium ml-auto"
                    >
                      <Download className="w-3.5 h-3.5" /> HTML Transcript
                    </button>
                  </div>

                  {showCloseBox && selectedTicket.status !== 'CLOSED' && (
                    <div className="p-3 rounded-lg bg-zinc-950 border border-rose-500/40 space-y-2">
                      <input
                        type="text"
                        placeholder="Optional close reason / resolution summary..."
                        value={closeReason}
                        onChange={(e) => setCloseReason(e.target.value)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowCloseBox(false)}
                          className="px-3 py-1 rounded bg-zinc-800 text-zinc-300 text-xs"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              () => closeTicket(selectedTicket.id, closeReason || undefined),
                              selectedTicket.id,
                              'Ticket closed and transcript saved.'
                            )
                          }
                          className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium"
                        >
                          Confirm Close &amp; Save Transcript
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Detail Tabs */}
                  <div className="flex border-b border-zinc-800 text-xs gap-4">
                    {(
                      [
                        ['chat', `Messages (${selectedTicket.messages?.length || 0})`],
                        ['notes', `Staff Notes (${selectedTicket.notes?.length || 0})`],
                        ['tools', 'Channel Tools'],
                        ['events', `Timeline (${selectedTicket.events?.length || 0})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        type="button"
                        key={key}
                        onClick={() => setDetailTab(key)}
                        className={`pb-2 font-medium border-b-2 transition-colors ${
                          detailTab === key
                            ? 'border-indigo-500 text-white'
                            : 'border-transparent text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Tab 1: Live Messages & Reply */}
                  {detailTab === 'chat' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-zinc-400">
                          Live Discord conversation &amp; saved transcript
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              () => fetchTicketTranscript(selectedTicket.id, true),
                              selectedTicket.id,
                              'Transcript synced from Discord.'
                            )
                          }
                          className="text-[11px] text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                        >
                          <RefreshCw className="w-3 h-3" /> Sync from Discord
                        </button>
                      </div>

                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1 bg-zinc-950/60 border border-zinc-800 rounded-lg p-3">
                        {!selectedTicket.messages || selectedTicket.messages.length === 0 ? (
                          <div className="text-xs text-zinc-500 italic text-center py-6">
                            No messages recorded yet. Messages sent in Discord appear here.
                          </div>
                        ) : (
                          selectedTicket.messages.map((m: any) => (
                            <div
                              key={m.id}
                              className="p-2.5 rounded-lg bg-zinc-900/80 border border-zinc-800/80 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-white">{m.authorName}</span>
                                  {m.isBot && (
                                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-600 text-white font-bold">
                                      BOT
                                    </span>
                                  )}
                                  {m.isStaff && !m.isBot && (
                                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold">
                                      STAFF
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-zinc-500">
                                  {new Date(m.createdAt).toLocaleTimeString()}
                                </span>
                              </div>
                              <div className="text-zinc-300 whitespace-pre-wrap break-words">
                                {m.content || '[Embed / Attachment]'}
                              </div>
                            </div>
                          ))
                        )}
                      </div>

                      {selectedTicket.status !== 'CLOSED' && (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={2}
                            placeholder="Reply directly to this Discord ticket channel as staff..."
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500 resize-none"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={markWaitingCustomer}
                                onChange={(e) => setMarkWaitingCustomer(e.target.checked)}
                              />
                              <span>Set status to Waiting for Member</span>
                            </label>
                            <button
                              type="button"
                              onClick={handleReply}
                              disabled={!replyText.trim()}
                              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium disabled:opacity-50"
                            >
                              <Send className="w-3.5 h-3.5" /> Send to Discord
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 2: Internal Staff Notes */}
                  {detailTab === 'notes' && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-1.5 text-xs text-amber-300">
                        <Lock className="w-3.5 h-3.5" />
                        <span>Private Staff Notes (never shown to members)</span>
                      </div>
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {selectedTicket.notes?.length === 0 ? (
                          <div className="text-xs text-zinc-500 italic">No staff notes yet.</div>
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
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Add private staff note..."
                          value={noteContent}
                          onChange={(e) => setNoteContent(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleAddNote()}
                          className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-500"
                        />
                        <button
                          type="button"
                          onClick={handleAddNote}
                          disabled={savingNote || !noteContent.trim()}
                          className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg text-xs font-medium"
                        >
                          Post
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Tab 3: Discord Channel Tools */}
                  {detailTab === 'tools' && (
                    <div className="space-y-4 text-xs">
                      <div className="space-y-2">
                        <div className="font-medium text-zinc-300">
                          Add or Remove Discord Participant
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="Discord User ID (e.g. 123456789012345678)"
                            value={memberInput}
                            onChange={(e) => setMemberInput(e.target.value)}
                            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 font-mono text-zinc-200"
                          />
                          <button
                            type="button"
                            disabled={!memberInput.trim()}
                            onClick={() =>
                              runAction(
                                async () => {
                                  await updateTicketMember(
                                    selectedTicket.id,
                                    'add',
                                    memberInput.trim()
                                  );
                                  setMemberInput('');
                                },
                                selectedTicket.id,
                                'Member added to ticket channel.'
                              )
                            }
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600/80 hover:bg-emerald-600 text-white"
                          >
                            <UserPlus className="w-3.5 h-3.5" /> Add
                          </button>
                          <button
                            type="button"
                            disabled={!memberInput.trim()}
                            onClick={() =>
                              runAction(
                                async () => {
                                  await updateTicketMember(
                                    selectedTicket.id,
                                    'remove',
                                    memberInput.trim()
                                  );
                                  setMemberInput('');
                                },
                                selectedTicket.id,
                                'Member removed from ticket channel.'
                              )
                            }
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                          >
                            <UserMinus className="w-3.5 h-3.5" /> Remove
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="font-medium text-zinc-300">Rename Discord Channel</div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="New channel name (e.g. billing-vip-0004)"
                            value={renameInput}
                            onChange={(e) => setRenameInput(e.target.value)}
                            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 font-mono text-zinc-200"
                          />
                          <button
                            type="button"
                            disabled={!renameInput.trim()}
                            onClick={() =>
                              runAction(
                                async () => {
                                  await renameTicketChannel(selectedTicket.id, renameInput.trim());
                                  setRenameInput('');
                                },
                                selectedTicket.id,
                                'Ticket channel renamed.'
                              )
                            }
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Rename
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Tab 4: Audit Event Timeline */}
                  {detailTab === 'events' && (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                      {selectedTicket.events?.map((e: any) => (
                        <div
                          key={e.id}
                          className="text-[11px] text-zinc-400 flex items-center justify-between p-2 rounded bg-zinc-950/60 border border-zinc-800/60"
                        >
                          <span className="font-mono text-zinc-300">{e.eventType}</span>
                          <span className="text-zinc-500">
                            {new Date(e.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        /* Panel & Ticket Settings Studio */
        <div className="space-y-6">
          {settingsLoading || !ticketConfig ? (
            <div className="p-12 text-center text-xs text-zinc-500 bg-zinc-900/40 rounded-xl border border-zinc-800">
              Loading ticket configuration...
            </div>
          ) : (
            <>
              {/* Publish Support Panel & Multi-Panel Studio */}
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-white flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-indigo-400" />
                      Publish &amp; Sync Support Panels
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Post any configured panel into Discord channels and push live edits to all
                      already-posted panel messages.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedPanelId}
                      onChange={(e) => setSelectedPanelId(e.target.value)}
                      className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200"
                    >
                      {(ticketConfig.panels?.length
                        ? ticketConfig.panels
                        : [{ id: 'default', name: 'Main Support Panel' }]
                      ).map((p: any) => (
                        <option key={p.id} value={p.id}>
                          Panel: {p.name || p.id}
                        </option>
                      ))}
                    </select>
                    <select
                      value={publishChannelId}
                      onChange={(e) => setPublishChannelId(e.target.value)}
                      className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200 min-w-[200px]"
                    >
                      <option value="">-- Select target channel --</option>
                      {discordChannels
                        .filter((c) => !c.isVoice && !c.isCategory)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            #{c.name}
                            {c.parentName ? ` [${c.parentName}]` : ''}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!publishChannelId || publishing}
                      onClick={handlePublishPanel}
                      className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {publishing ? 'Publishing...' : 'Publish Panel'}
                    </button>
                    <button
                      type="button"
                      disabled={syncingPanels}
                      onClick={handleSyncPanels}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingPanels ? 'animate-spin' : ''}`} />
                      {syncingPanels ? 'Syncing...' : 'Sync Posted Panels'}
                    </button>
                  </div>
                </div>

                {/* Multi-Panel Builder */}
                {(() => {
                  const panels: any[] =
                    Array.isArray(ticketConfig.panels) && ticketConfig.panels.length > 0
                      ? ticketConfig.panels
                      : [
                          {
                            id: 'default',
                            name: 'Main Support Panel',
                            title: ticketConfig.panelTitle || 'Support Ticket Center',
                            description: ticketConfig.panelDescription || '',
                            color: ticketConfig.panelColor || 0x5865f2,
                            buttonLabel: 'Open Support Ticket',
                            buttonEmoji: '🎫',
                            displayStyle: 'dropdown_and_button',
                            websiteUrl: ticketConfig.websiteUrl || null,
                            websiteButtonLabel: ticketConfig.websiteButtonLabel || 'Visit Website',
                            supportCategoryId: supportCategoryId || null,
                            closedCategoryId: ticketConfig.closedCategoryId || null,
                            categoryIds: [],
                            publishedLocations: [],
                          },
                        ];
                  const activeIndex = Math.max(
                    0,
                    panels.findIndex((p) => p.id === selectedPanelId)
                  );
                  const activePanel = panels[activeIndex] || panels[0];

                  const updatePanelField = (patch: Record<string, any>) => {
                    const nextPanels = panels.map((p, i) =>
                      i === activeIndex ? { ...p, ...patch } : p
                    );
                    const nextConfig: any = { ...ticketConfig, panels: nextPanels };
                    if (activeIndex === 0) {
                      if (patch.title !== undefined) nextConfig.panelTitle = patch.title;
                      if (patch.description !== undefined) {
                        nextConfig.panelDescription = patch.description;
                      }
                    }
                    setTicketConfig(nextConfig);
                  };

                  return (
                    <div className="pt-4 border-t border-zinc-800 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-zinc-400 mr-1 flex items-center gap-1">
                            <Layers className="w-3.5 h-3.5 text-indigo-400" /> Panels:
                          </span>
                          {panels.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setSelectedPanelId(p.id)}
                              className={`px-2.5 py-1 rounded-lg text-xs border ${
                                activePanel.id === p.id
                                  ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/40 font-semibold'
                                  : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                              }`}
                            >
                              {p.name || p.id}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              const newId = `panel-${panels.length + 1}`;
                              const created = {
                                id: newId,
                                name: `Panel ${panels.length + 1}`,
                                title: `Support Panel ${panels.length + 1}`,
                                description: 'Select a category or click below to open a ticket.',
                                color: ticketConfig.panelColor || 0x5865f2,
                                buttonLabel: 'Create Ticket',
                                buttonEmoji: '🎫',
                                displayStyle: 'dropdown_and_button',
                                websiteUrl: ticketConfig.websiteUrl || null,
                                websiteButtonLabel: ticketConfig.websiteButtonLabel || 'Visit Website',
                                supportCategoryId: null,
                                closedCategoryId: null,
                                categoryIds: [],
                                publishedLocations: [],
                              };
                              setTicketConfig({ ...ticketConfig, panels: [...panels, created] });
                              setSelectedPanelId(newId);
                            }}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                          >
                            <Plus className="w-3 h-3" /> New Panel
                          </button>
                        </div>

                        {panels.length > 1 && activePanel.id !== 'default' && (
                          <button
                            type="button"
                            onClick={() => {
                              const filtered = panels.filter((p) => p.id !== activePanel.id);
                              setTicketConfig({ ...ticketConfig, panels: filtered });
                              setSelectedPanelId(filtered[0]?.id || 'default');
                            }}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-rose-600/20 text-rose-300 hover:bg-rose-600/30"
                          >
                            <Trash2 className="w-3 h-3" /> Delete Panel
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-4">
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">Panel Name</label>
                          <input
                            type="text"
                            value={activePanel.name || ''}
                            onChange={(e) => updatePanelField({ name: e.target.value })}
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Display Style
                          </label>
                          <select
                            value={activePanel.displayStyle || 'dropdown_and_button'}
                            onChange={(e) => updatePanelField({ displayStyle: e.target.value })}
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                          >
                            <option value="dropdown_and_button">Dropdown + Open Button</option>
                            <option value="buttons_only">Category Buttons Only</option>
                            <option value="dropdown_only">Category Dropdown Only</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Button Label
                          </label>
                          <input
                            type="text"
                            value={activePanel.buttonLabel || 'Open Ticket'}
                            onChange={(e) => updatePanelField({ buttonLabel: e.target.value })}
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Button Emoji
                          </label>
                          <input
                            type="text"
                            value={activePanel.buttonEmoji || '🎫'}
                            onChange={(e) => updatePanelField({ buttonEmoji: e.target.value })}
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 text-center"
                          />
                        </div>

                        <div className="md:col-span-2">
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Panel Embed Title
                          </label>
                          <input
                            type="text"
                            value={activePanel.title || ''}
                            onChange={(e) => updatePanelField({ title: e.target.value })}
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Open Category Override
                          </label>
                          <select
                            value={activePanel.supportCategoryId || ''}
                            onChange={(e) =>
                              updatePanelField({ supportCategoryId: e.target.value || null })
                            }
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                          >
                            <option value="">(Use Server Default)</option>
                            {discordChannels
                              .filter((c) => c.isCategory || c.type === 4)
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  📁 {c.name}
                                </option>
                              ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Closed Archive Override
                          </label>
                          <select
                            value={activePanel.closedCategoryId || ''}
                            onChange={(e) =>
                              updatePanelField({ closedCategoryId: e.target.value || null })
                            }
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                          >
                            <option value="">(Use Server Default)</option>
                            {discordChannels
                              .filter((c) => c.isCategory || c.type === 4)
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  📁 {c.name}
                                </option>
                              ))}
                          </select>
                        </div>

                        <div className="md:col-span-4">
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Panel Embed Description
                          </label>
                          <textarea
                            rows={2}
                            value={activePanel.description || ''}
                            onChange={(e) => updatePanelField({ description: e.target.value })}
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
                          />
                        </div>

                        <div className="md:col-span-4 space-y-1.5">
                          <div className="text-[11px] text-zinc-400">
                            Categories Included on This Panel (leave all unchecked to include all
                            enabled categories):
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(ticketConfig.categories || []).map((cat: any) => {
                              const selected =
                                Array.isArray(activePanel.categoryIds) &&
                                activePanel.categoryIds.includes(cat.id);
                              return (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => {
                                    const current: string[] = Array.isArray(activePanel.categoryIds)
                                      ? activePanel.categoryIds
                                      : [];
                                    const next = selected
                                      ? current.filter((id) => id !== cat.id)
                                      : [...current, cat.id];
                                    updatePanelField({ categoryIds: next });
                                  }}
                                  className={`px-2.5 py-1 rounded text-xs border ${
                                    selected
                                      ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/40 font-medium'
                                      : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                                  }`}
                                >
                                  {cat.emoji ? `${cat.emoji} ` : ''}
                                  {cat.label}
                                </button>
                              );
                            })}
                          </div>
                          {Array.isArray(activePanel.publishedLocations) &&
                            activePanel.publishedLocations.length > 0 && (
                              <div className="text-[11px] text-emerald-400/90 pt-1">
                                Active in {activePanel.publishedLocations.length} Discord message(s) —
                                click &ldquo;Save Ticket Settings&rdquo; then &ldquo;Sync Posted Panels&rdquo; to
                                update them live.
                              </div>
                            )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Panel Appearance & Routing */}
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Settings2 className="w-4 h-4 text-indigo-400" />
                  Channels, Thread Mode, Archive &amp; Automation
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Ticket Creation Mode
                    </label>
                    <select
                      value={ticketConfig.ticketMode || 'channel'}
                      onChange={(e) =>
                        setTicketConfig({ ...ticketConfig, ticketMode: e.target.value })
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                    >
                      <option value="channel">Private Text Channels (Recommended)</option>
                      <option value="thread">Private Threads (Zero Channel Clutter)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Channel Naming Format
                    </label>
                    <input
                      type="text"
                      value={ticketConfig.namingFormat || 'ticket-{num}'}
                      onChange={(e) =>
                        setTicketConfig({ ...ticketConfig, namingFormat: e.target.value })
                      }
                      placeholder="ticket-{num} or {category}-{num}"
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
                    />
                  </div>
                  {ticketConfig.ticketMode === 'thread' && (
                    <div>
                      <label className="text-xs text-zinc-400 block mb-1">
                        Thread Parent Text Channel (falls back to panel channel if unset)
                      </label>
                      <select
                        value={ticketConfig.threadParentChannelId || ''}
                        onChange={(e) =>
                          setTicketConfig({
                            ...ticketConfig,
                            threadParentChannelId: e.target.value || null,
                          })
                        }
                        className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                      >
                        <option value="">-- Panel Channel (Auto) --</option>
                        {discordChannels
                          .filter((c) => !c.isVoice && !c.isCategory)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              #{c.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Open Tickets Discord Category
                    </label>
                    <select
                      value={supportCategoryId}
                      onChange={(e) => setSupportCategoryId(e.target.value)}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                    >
                      <option value="">-- Optional Discord Category --</option>
                      {discordChannels
                        .filter((c) => c.isCategory || c.type === 4)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            📁 {c.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Closed Tickets Archive Category
                    </label>
                    <select
                      value={ticketConfig.closedCategoryId || ''}
                      onChange={(e) =>
                        setTicketConfig({
                          ...ticketConfig,
                          closedCategoryId: e.target.value || null,
                        })
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                    >
                      <option value="">-- Keep in Same Category --</option>
                      {discordChannels
                        .filter((c) => c.isCategory || c.type === 4)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            📁 {c.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Transcripts Log Channel
                    </label>
                    <select
                      value={transcriptsChannelId}
                      onChange={(e) => setTranscriptsChannelId(e.target.value)}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                    >
                      <option value="">-- Select transcripts channel --</option>
                      {discordChannels
                        .filter((c) => !c.isVoice && !c.isCategory)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            #{c.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Max Open Tickets / User
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={maxOpenTicketsPerUser}
                      onChange={(e) => setMaxOpenTicketsPerUser(Number(e.target.value))}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Auto-Close Inactive Hours (0 = disabled)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={720}
                      value={ticketConfig.autoCloseInactiveHours ?? 0}
                      onChange={(e) =>
                        setTicketConfig({
                          ...ticketConfig,
                          autoCloseInactiveHours: Number(e.target.value),
                        })
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs font-mono text-zinc-200"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Optional Panel Website URL
                    </label>
                    <input
                      type="text"
                      placeholder="https://your-site.com (leave blank to hide button)"
                      value={ticketConfig.websiteUrl || ''}
                      onChange={(e) =>
                        setTicketConfig({
                          ...ticketConfig,
                          websiteUrl: e.target.value || null,
                        })
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Website Button Label
                    </label>
                    <input
                      type="text"
                      value={ticketConfig.websiteButtonLabel || 'Visit Website'}
                      onChange={(e) =>
                        setTicketConfig({ ...ticketConfig, websiteButtonLabel: e.target.value })
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200"
                    />
                  </div>
                </div>

                {/* Behavior Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-3 border-t border-zinc-800 text-xs text-zinc-300">
                  {(
                    [
                      ['requireIntakeModal', 'Ask intake modal questions on open'],
                      ['aiEnabledInTickets', 'Allow AI support assistant in tickets'],
                      ['aiAutoRespondOnOpen', 'AI auto-replies to initial ticket form'],
                      ['pingStaffOnCreate', 'Ping staff roles when ticket opens'],
                      ['pingStaffOnEscalate', 'Ping staff roles on Request Human'],
                      ['claimRestrictsOtherStaff', 'Claim locks ticket to claiming staff only'],
                      ['confirmClose', 'Ask confirmation before closing ticket'],
                      ['dmTranscriptOnClose', 'DM HTML transcript on close'],
                      ['requestFeedbackOnClose', 'Include 1-5 ⭐ feedback buttons on close'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(ticketConfig[key])}
                        onChange={(e) =>
                          setTicketConfig({ ...ticketConfig, [key]: e.target.checked })
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                {/* Staff Roles */}
                {discordRoles.length > 0 && (
                  <div className="space-y-1.5 pt-3 border-t border-zinc-800">
                    <div className="text-xs font-medium text-zinc-300">
                      Support Staff Roles (Can Claim, Close, Reopen, Manage Members &amp; View
                      Tickets):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {discordRoles.map((r) => {
                        const selected = staffRoleIds.includes(r.id);
                        return (
                          <button
                            type="button"
                            key={r.id}
                            onClick={() =>
                              setStaffRoleIds((prev) =>
                                selected ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                              )
                            }
                            className={`px-2.5 py-1 rounded text-xs border ${
                              selected
                                ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/40 font-medium'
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

                {/* Ticket Blacklist */}
                <div className="space-y-3 pt-3 border-t border-zinc-800">
                  <div className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                    Ticket Blacklist (Blocked Users &amp; Roles)
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <input
                      type="text"
                      value={blacklistUserInput}
                      onChange={(e) => setBlacklistUserInput(e.target.value)}
                      placeholder="Discord User ID to block (e.g. 123456789012345678)"
                      className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-zinc-200 min-w-[260px]"
                    />
                    <button
                      type="button"
                      disabled={!blacklistUserInput.trim()}
                      onClick={() => {
                        const cleanId = blacklistUserInput.trim().replace(/[<@!>]/g, '');
                        if (!cleanId) return;
                        const existing: string[] = Array.isArray(ticketConfig.blacklistedUserIds)
                          ? ticketConfig.blacklistedUserIds
                          : [];
                        if (!existing.includes(cleanId)) {
                          setTicketConfig({
                            ...ticketConfig,
                            blacklistedUserIds: [...existing, cleanId],
                          });
                        }
                        setBlacklistUserInput('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-medium disabled:opacity-40"
                    >
                      Block User ID
                    </button>
                    {(ticketConfig.blacklistedUserIds || []).map((uid: string) => (
                      <button
                        key={uid}
                        type="button"
                        onClick={() =>
                          setTicketConfig({
                            ...ticketConfig,
                            blacklistedUserIds: (ticketConfig.blacklistedUserIds || []).filter(
                              (id: string) => id !== uid
                            ),
                          })
                        }
                        className="px-2 py-1 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-mono hover:bg-rose-500/25"
                        title="Click to remove from blacklist"
                      >
                        {uid} ✕
                      </button>
                    ))}
                  </div>
                  {discordRoles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {discordRoles.map((r) => {
                        const blockedRoles: string[] = Array.isArray(
                          ticketConfig.blacklistedRoleIds
                        )
                          ? ticketConfig.blacklistedRoleIds
                          : [];
                        const blocked = blockedRoles.includes(r.id);
                        return (
                          <button
                            type="button"
                            key={`bl-${r.id}`}
                            onClick={() =>
                              setTicketConfig({
                                ...ticketConfig,
                                blacklistedRoleIds: blocked
                                  ? blockedRoles.filter((id) => id !== r.id)
                                  : [...blockedRoles, r.id],
                              })
                            }
                            className={`px-2 py-0.5 rounded text-[11px] border ${
                              blocked
                                ? 'bg-rose-600/20 text-rose-300 border-rose-500/40 font-medium'
                                : 'bg-zinc-950 text-zinc-500 border-zinc-800 hover:text-zinc-300'
                            }`}
                          >
                            {blocked ? '🚫 ' : ''}@{r.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Ticket Categories Customizer */}
                <div className="space-y-3 pt-3 border-t border-zinc-800">
                  <div className="text-xs font-semibold text-zinc-300">
                    Ticket Categories &amp; Custom Modal Forms (Max 5 Questions / Category)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(ticketConfig.categories || []).map((cat: any, idx: number) => (
                      <div
                        key={cat.id}
                        className="p-3.5 rounded-lg bg-zinc-950 border border-zinc-800 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] text-indigo-400">{cat.id}</span>
                          <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={cat.enabled !== false}
                              onChange={(e) => {
                                const next = [...ticketConfig.categories];
                                next[idx] = { ...cat, enabled: e.target.checked };
                                setTicketConfig({ ...ticketConfig, categories: next });
                              }}
                            />
                            <span>Enabled</span>
                          </label>
                        </div>
                        <div className="grid grid-cols-4 gap-2">
                          <input
                            type="text"
                            value={cat.emoji || ''}
                            onChange={(e) => {
                              const next = [...ticketConfig.categories];
                              next[idx] = { ...cat, emoji: e.target.value };
                              setTicketConfig({ ...ticketConfig, categories: next });
                            }}
                            placeholder="Emoji"
                            className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-center"
                          />
                          <input
                            type="text"
                            value={cat.label || ''}
                            onChange={(e) => {
                              const next = [...ticketConfig.categories];
                              next[idx] = { ...cat, label: e.target.value };
                              setTicketConfig({ ...ticketConfig, categories: next });
                            }}
                            placeholder="Label"
                            className="col-span-2 bg-zinc-900 border border-zinc-800 rounded px-2 py-1"
                          />
                          <select
                            value={cat.defaultPriority || 'NORMAL'}
                            onChange={(e) => {
                              const next = [...ticketConfig.categories];
                              next[idx] = { ...cat, defaultPriority: e.target.value };
                              setTicketConfig({ ...ticketConfig, categories: next });
                            }}
                            className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1"
                          >
                            <option value="LOW">Low</option>
                            <option value="NORMAL">Normal</option>
                            <option value="HIGH">High</option>
                            <option value="URGENT">Urgent</option>
                          </select>
                        </div>
                        <input
                          type="text"
                          value={cat.description || ''}
                          onChange={(e) => {
                            const next = [...ticketConfig.categories];
                            next[idx] = { ...cat, description: e.target.value };
                            setTicketConfig({ ...ticketConfig, categories: next });
                          }}
                          placeholder="Short description shown in dropdown"
                          className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-300"
                        />
                        <input
                          type="text"
                          value={cat.welcomeMessage || ''}
                          onChange={(e) => {
                            const next = [...ticketConfig.categories];
                            next[idx] = { ...cat, welcomeMessage: e.target.value || null };
                            setTicketConfig({ ...ticketConfig, categories: next });
                          }}
                          placeholder="Optional custom welcome message for this category..."
                          className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-400"
                        />

                        {/* Custom Modal Questions (Max 5) */}
                        <div className="pt-2 border-t border-zinc-800/80 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-zinc-400">
                            <span>Modal Form Questions ({(cat.formFields || []).length}/5)</span>
                            {(cat.formFields || []).length < 5 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const fields = Array.isArray(cat.formFields)
                                    ? [...cat.formFields]
                                    : [];
                                  fields.push({
                                    id: `q_${fields.length + 1}`,
                                    label: 'Question Label',
                                    placeholder: 'Enter answer...',
                                    style: 'short',
                                    required: true,
                                  });
                                  const next = [...ticketConfig.categories];
                                  next[idx] = { ...cat, formFields: fields };
                                  setTicketConfig({ ...ticketConfig, categories: next });
                                }}
                                className="flex items-center gap-0.5 text-indigo-400 hover:text-indigo-300"
                              >
                                <Plus className="w-3 h-3" /> Add Question
                              </button>
                            )}
                          </div>
                          {(cat.formFields || []).map((field: any, fIdx: number) => (
                            <div
                              key={`${cat.id}-${field.id || fIdx}`}
                              className="grid grid-cols-12 gap-1.5 items-center bg-zinc-900/70 p-1.5 rounded border border-zinc-800/70"
                            >
                              <input
                                type="text"
                                value={field.label || ''}
                                onChange={(e) => {
                                  const fields = [...(cat.formFields || [])];
                                  fields[fIdx] = { ...field, label: e.target.value };
                                  const next = [...ticketConfig.categories];
                                  next[idx] = { ...cat, formFields: fields };
                                  setTicketConfig({ ...ticketConfig, categories: next });
                                }}
                                placeholder="Question label"
                                className="col-span-5 bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-[11px]"
                              />
                              <select
                                value={field.style || 'short'}
                                onChange={(e) => {
                                  const fields = [...(cat.formFields || [])];
                                  fields[fIdx] = { ...field, style: e.target.value };
                                  const next = [...ticketConfig.categories];
                                  next[idx] = { ...cat, formFields: fields };
                                  setTicketConfig({ ...ticketConfig, categories: next });
                                }}
                                className="col-span-3 bg-zinc-950 border border-zinc-800 rounded px-1 py-1 text-[11px]"
                              >
                                <option value="short">Short</option>
                                <option value="paragraph">Paragraph</option>
                              </select>
                              <label className="col-span-3 flex items-center gap-1 text-[11px] text-zinc-400 justify-center">
                                <input
                                  type="checkbox"
                                  checked={field.required !== false}
                                  onChange={(e) => {
                                    const fields = [...(cat.formFields || [])];
                                    fields[fIdx] = { ...field, required: e.target.checked };
                                    const next = [...ticketConfig.categories];
                                    next[idx] = { ...cat, formFields: fields };
                                    setTicketConfig({ ...ticketConfig, categories: next });
                                  }}
                                />
                                Req
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const fields = (cat.formFields || []).filter(
                                    (_: any, i: number) => i !== fIdx
                                  );
                                  const next = [...ticketConfig.categories];
                                  next[idx] = { ...cat, formFields: fields };
                                  setTicketConfig({ ...ticketConfig, categories: next });
                                }}
                                className="col-span-1 text-rose-400 hover:text-rose-300 flex justify-center"
                                title="Remove question"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-zinc-800 flex justify-end">
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={handleSaveSettings}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold"
                  >
                    {savingSettings ? 'Saving...' : 'Save Ticket Settings & Sync Bot'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}
