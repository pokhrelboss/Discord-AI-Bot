import axios from 'axios';
import { notify } from './notifications';

const API_BASE_URL = process.env['NEXT_PUBLIC_API_URL'] || 'http://localhost:3000';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 12000,
});

apiClient.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = getAdminSessionToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers['x-admin-token'] = token;
      config.headers['Authorization'] = `Bearer ${token}`;
    }
  }
  return config;
});

const recentFailures = new Map<string, number>();
apiClient.interceptors.response.use(
  (response) => {
    if (response.config.method && ['put', 'patch', 'delete'].includes(response.config.method)) {
      notify('Changes applied successfully.');
    }
    return response;
  },
  (error) => {
    if (typeof window !== 'undefined' && !axios.isCancel(error)) {
      const status = error.response?.status;
      // Authentication is handled by the operator dialog, including its inline errors.
      const authCheck = /\/auth\/(me|login|token)/.test(error.config?.url || '');
      const key = `${error.config?.url || 'api'}:${status || 'network'}`;
      if (!authCheck && Date.now() - (recentFailures.get(key) || 0) > 30000) {
        recentFailures.set(key, Date.now());
        if (recentFailures.size > 100) recentFailures.delete(recentFailures.keys().next().value!);
        const detail = error.response?.data?.error;
        const message =
          status === 401
            ? 'Your operator session is required. Sign in from the top right.'
            : status === 403
              ? 'Your role does not have permission for this action.'
              : status === 429
                ? 'Too many requests. Wait a moment, then try again.'
                : !error.response
                  ? 'Couldn’t reach the API. Check that the API service is running.'
                  : typeof detail === 'string'
                    ? detail.slice(0, 240)
                    : 'The request failed. Please try again.';
        notify(message, 'error', key);
      }
    }
    return Promise.reject(error);
  }
);

export function setAdminSessionToken(token: string | null) {
  if (typeof window !== 'undefined') {
    try {
      if (token) window.localStorage.setItem('bot_admin_token', token);
      else window.localStorage.removeItem('bot_admin_token');
    } catch {
      throw new Error(
        'Browser storage is unavailable. Allow site storage to save your operator session.'
      );
    }
  }
}

export function getAdminSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem('bot_admin_token');
  } catch {
    return null;
  }
}

export const DEFAULT_GUILD_ID = '';

let cachedActiveGuildId: string | null = null;
let cachedActiveGuildAt = 0;
const ACTIVE_GUILD_CACHE_TTL_MS = 5000;
let activeGuildRequest: Promise<string> | null = null;

export function clearActiveGuildCache() {
  cachedActiveGuildId = null;
  cachedActiveGuildAt = 0;
}

export async function getActiveGuildId(): Promise<string> {
  if (cachedActiveGuildId && Date.now() - cachedActiveGuildAt < ACTIVE_GUILD_CACHE_TTL_MS) {
    return cachedActiveGuildId;
  }
  if (!activeGuildRequest) {
    activeGuildRequest = fetchActiveGuild()
      .then((data) => {
        if (!data?.guildId)
          throw new Error('No active Discord server. Select a connected server first.');
        return data.guildId as string;
      })
      .finally(() => {
        activeGuildRequest = null;
      });
  }
  return activeGuildRequest;
}

export async function fetchActiveGuild() {
  const res = await apiClient.get('/api/v1/guilds/active');
  if (res.data?.guildId) {
    cachedActiveGuildId = res.data.guildId;
    cachedActiveGuildAt = Date.now();
  }
  return res.data;
}

export async function fetchAvailableGuilds() {
  const res = await apiClient.get('/api/v1/guilds/available');
  if (res.data?.activeGuildId) {
    cachedActiveGuildId = res.data.activeGuildId;
    cachedActiveGuildAt = Date.now();
  }
  return res.data;
}

export async function switchActiveGuild(guildId: string, deployCommands = true) {
  const res = await apiClient.post('/api/v1/guilds/switch', { guildId, deployCommands });
  cachedActiveGuildId = res.data?.guildId || guildId;
  cachedActiveGuildAt = Date.now();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('bot:guild-changed', { detail: { guildId: cachedActiveGuildId } })
    );
  }
  return res.data;
}

export async function deploySlashCommands(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/guilds/${gid}/deploy-commands`, {});
  return res.data;
}

export async function fetchInviteUrl(guildId?: string) {
  const res = await apiClient.get('/api/v1/guilds/invite-url', {
    params: guildId ? { guildId } : undefined,
  });
  return res.data;
}

export async function fetchOverview(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/analytics/overview', { params: { guildId: gid } });
  return res.data;
}

export async function fetchPerformanceAnalytics() {
  const guildId = await getActiveGuildId();
  const res = await apiClient.get('/api/v1/analytics/performance', { params: { guildId } });
  return res.data;
}

export async function fetchTickets(params?: {
  guildId?: string | undefined;
  status?: string | undefined;
  category?: string | undefined;
  priority?: string | undefined;
  search?: string | undefined;
}) {
  const gid = params?.guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/tickets', {
    params: { ...params, guildId: gid },
  });
  return res.data;
}

export async function fetchTicketDetail(id: string) {
  const res = await apiClient.get(`/api/v1/tickets/${id}`);
  return res.data;
}

export async function claimTicket(
  id: string,
  staffId = 'admin_dev',
  staffUsername = 'Administrator'
) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/claim`, { staffId, staffUsername });
  return res.data;
}

export async function unclaimTicket(id: string) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/unclaim`, {});
  return res.data;
}

export async function resolveTicket(id: string) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/resolve`, {});
  return res.data;
}

export async function closeTicket(id: string, reason?: string) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/close`, { reason });
  return res.data;
}

export async function reopenTicket(id: string) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/reopen`, {});
  return res.data;
}

export async function deleteTicketChannel(id: string) {
  const res = await apiClient.delete(`/api/v1/tickets/${id}`);
  return res.data;
}

export async function updateTicketMeta(
  id: string,
  data: { priority?: string; subject?: string; category?: string }
) {
  const res = await apiClient.patch(`/api/v1/tickets/${id}`, data);
  return res.data;
}

export async function replyToTicket(
  id: string,
  content: string,
  markWaitingCustomer = false
) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/reply`, {
    content,
    markWaitingCustomer,
  });
  return res.data;
}

export async function updateTicketMember(
  id: string,
  action: 'add' | 'remove',
  targetUserId: string
) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/members`, { action, targetUserId });
  return res.data;
}

export async function renameTicketChannel(id: string, channelName: string) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/rename`, { channelName });
  return res.data;
}

export async function fetchTicketTranscript(id: string, refresh = false) {
  const res = await apiClient.get(`/api/v1/tickets/${id}/transcript`, {
    params: { format: 'json', ...(refresh ? { refresh: '1' } : {}) },
  });
  return res.data;
}

export async function downloadTicketTranscript(
  id: string,
  ticketNumber: number,
  format: 'html' | 'text' = 'html'
) {
  const res = await apiClient.get(`/api/v1/tickets/${id}/transcript`, {
    params: { format, refresh: '1' },
    responseType: 'blob',
  });
  const blob = new Blob([res.data], {
    type: format === 'html' ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ticket-${String(ticketNumber || 0).padStart(4, '0')}-transcript.${format === 'html' ? 'html' : 'txt'}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchTicketSettings(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/tickets/settings/${gid}`);
  return res.data;
}

export async function updateTicketSettings(data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/tickets/settings/${gid}`, data);
  return res.data;
}

export async function publishTicketPanel(
  channelId: string,
  panelId?: string,
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/tickets/publish-panel', {
    guildId: gid,
    channelId,
    ...(panelId ? { panelId } : {}),
  });
  return res.data;
}

export async function syncPublishedTicketPanels(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/tickets/sync-panels', { guildId: gid });
  return res.data;
}

export async function sendTicketCloseRequest(id: string, reason?: string) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/close-request`, { reason });
  return res.data;
}

export async function addTicketNote(id: string, content: string) {
  const res = await apiClient.post(`/api/v1/tickets/${id}/notes`, {
    authorId: 'admin_dev',
    authorName: 'Administrator',
    content,
  });
  return res.data;
}

export async function fetchGuildConfig(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/guilds/${gid}/config`);
  return res.data;
}

export async function updateGuildConfig(guildId: string | undefined, data: any) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/guilds/${gid}/config`, data);
  return res.data;
}

export async function updateAiProvider(guildId: string | undefined, data: any) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/guilds/${gid}/ai-provider`, data);
  return res.data;
}

export async function testAiModel(
  guildId: string | undefined,
  testMessage: string,
  forceTier?: 'fast' | 'strong'
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/ai/test', {
    guildId: gid,
    testMessage,
    ...(forceTier ? { forceTier } : {}),
  });
  return res.data;
}

export async function discoverAiModels(data: {
  providerName?: string;
  apiKey?: string;
  baseUrl?: string;
}) {
  const res = await apiClient.post('/api/v1/ai/discover-models', data);
  return res.data;
}

export async function toggleKillSwitch(
  guildId: string | undefined,
  switches: Record<string, boolean>
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/guilds/${gid}/kill-switch`, switches);
  return res.data;
}

export async function fetchKnowledge(
  guildId?: string,
  filters?: { status?: string; visibility?: string; search?: string }
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/knowledge', { params: { guildId: gid, ...filters } });
  return res.data;
}

export async function fetchKnowledgeDetail(id: string) {
  const res = await apiClient.get(`/api/v1/knowledge/${id}`);
  return res.data;
}

export async function createKnowledgeDoc(data: any) {
  const gid = data.guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/knowledge', {
    ...data,
    guildId: gid,
  });
  return res.data;
}

export async function updateKnowledgeDoc(id: string, data: any) {
  const res = await apiClient.put(`/api/v1/knowledge/${id}`, data);
  return res.data;
}

export async function publishKnowledgeDoc(id: string, status: string, isStale?: boolean) {
  const res = await apiClient.patch(`/api/v1/knowledge/${id}/publish`, { status, isStale });
  return res.data;
}

export async function rollbackKnowledgeRevision(id: string, revisionId: string) {
  const res = await apiClient.post(`/api/v1/knowledge/${id}/rollback`, { revisionId });
  return res.data;
}

export async function reseedKnowledgeV2() {
  const res = await apiClient.post('/api/v1/knowledge/reseed-v2', {});
  return res.data;
}

export async function seedKnifeBabyKnowledge(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/knowledge/seed-knife-baby', { guildId: gid });
  return res.data;
}

export async function debugKnowledgeQuery(
  query: string,
  includeStaffOnly = false,
  generatePreview = true
) {
  const gid = await getActiveGuildId();
  const res = await apiClient.post('/api/v1/knowledge/debug-query', {
    guildId: gid,
    query,
    includeStaffOnly,
    generatePreview,
  });
  return res.data;
}

export async function fetchModerationRules(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/moderation/rules', { params: { guildId: gid } });
  return res.data;
}

export async function createModerationRule(data: any) {
  const gid = data.guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/moderation/rules', {
    ...data,
    guildId: gid,
  });
  return res.data;
}

export async function testModerationText(text: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/moderation/test', { guildId: gid, text });
  return res.data;
}

export async function fetchModerationEvents(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/moderation/events', { params: { guildId: gid } });
  return res.data;
}

export async function fetchCatalog(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/catalog', { params: { guildId: gid } });
  return res.data;
}

export async function approveCatalogItem(
  id: string,
  isApproved: boolean,
  isDiscordEligible: boolean
) {
  const res = await apiClient.post(`/api/v1/catalog/${id}/approve`, {
    isApproved,
    isDiscordEligible,
  });
  return res.data;
}

export async function syncCatalog(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/catalog/sync', { guildId: gid });
  return res.data;
}

export async function fetchChannels(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/guilds/${gid}/channels`);
  return res.data;
}

export async function updateChannelConfig(
  guildId: string | undefined,
  channelId: string,
  data: any
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/guilds/${gid}/channels/${channelId}`, data);
  return res.data;
}

export async function deleteChannelConfig(guildId: string | undefined, channelId: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.delete(`/api/v1/guilds/${gid}/channels/${channelId}`);
  return res.data;
}

export async function fetchVoiceSettings(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/voice/${gid}`);
  return res.data;
}

export async function updateVoiceSettings(data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/voice/${gid}`, data);
  return res.data;
}

export async function triggerVoiceAction(
  action: 'join' | 'leave' | 'mute' | 'unmute' | 'deafen' | 'undeafen',
  channelId?: string,
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/voice/${gid}/action`, { action, channelId });
  return res.data;
}

export async function fetchConversations(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/guilds/${gid}/conversations`);
  return res.data;
}

export async function clearConversationScope(scopeKey: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/guilds/${gid}/conversations/clear`, { scopeKey });
  return res.data;
}

export async function updateUserConsent(userId: string, payload: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/guilds/${gid}/consents/${userId}`, payload);
  return res.data;
}

export async function fetchAuditLogs(params?: {
  guildId?: string | undefined;
  action?: string | undefined;
  search?: string | undefined;
  limit?: number | undefined;
}) {
  const gid = params?.guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/analytics/audit', {
    params: { ...params, guildId: gid },
  });
  return res.data;
}

export async function fetchErrorLogs(params?: {
  source?: string | undefined;
  level?: string | undefined;
  search?: string | undefined;
  limit?: number | undefined;
}) {
  const res = await apiClient.get('/api/v1/analytics/errors', { params });
  return res.data;
}

export async function clearErrorLogs() {
  const res = await apiClient.delete('/api/v1/analytics/errors');
  return res.data;
}

// === Server Statistics & Role Counters ===
export async function fetchServerStats(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/stats/${gid}`);
  return res.data;
}

export async function updateServerStatsConfig(data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/stats/${gid}`, data);
  return res.data;
}

export async function refreshServerStats(syncChannels = false, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/stats/${gid}/refresh`, { syncChannels });
  return res.data;
}

// === Server KB Auto-Sync ===
export async function syncServerKnowledge(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/knowledge/sync-server', { guildId: gid });
  return res.data;
}

// === AI Credential Vault & Prompts ===
export async function fetchAiCredentials(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/ai/credentials/${gid}`);
  return res.data;
}

export async function addAiCredential(
  data: {
    label: string;
    provider: 'gemini' | 'openai' | 'openrouter' | 'custom';
    baseUrl?: string;
    apiKey: string;
    setDefault?: boolean;
  },
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/ai/credentials/${gid}`, data);
  return res.data;
}

export async function testAiCredential(credId: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/ai/credentials/${gid}/${credId}/test`, {});
  return res.data;
}

export async function activateAiCredential(credId: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/ai/credentials/${gid}/${credId}/activate`, {});
  return res.data;
}

export async function rotateAiCredential(
  credId: string,
  apiKey: string,
  baseUrl?: string,
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/ai/credentials/${gid}/${credId}/rotate`, {
    apiKey,
    baseUrl,
  });
  return res.data;
}

export async function revokeAiCredential(credId: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/ai/credentials/${gid}/${credId}/revoke`, {});
  return res.data;
}

export async function fetchAiPrompts(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/ai/prompts/${gid}`);
  return res.data;
}

// === Moderation Edit / Delete ===
export async function updateModerationRule(id: string, data: any) {
  const res = await apiClient.put(`/api/v1/moderation/rules/${id}`, data);
  return res.data;
}

export async function deleteModerationRule(id: string) {
  const res = await apiClient.delete(`/api/v1/moderation/rules/${id}`);
  return res.data;
}

// === Catalog & Website Integration CRUD ===
export async function createCatalogItem(data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post('/api/v1/catalog', { ...data, guildId: gid });
  return res.data;
}

export async function updateCatalogItem(id: string, data: any) {
  const res = await apiClient.put(`/api/v1/catalog/${id}`, data);
  return res.data;
}

export async function deleteCatalogItem(id: string) {
  const res = await apiClient.delete(`/api/v1/catalog/${id}`);
  return res.data;
}

export async function fetchIntegrationConfig(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/catalog/integration/${gid}`);
  return res.data;
}

export async function updateIntegrationConfig(data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/catalog/integration/${gid}`, data);
  return res.data;
}

// === Auth & RBAC Management ===
export async function fetchCurrentAuth() {
  const res = await apiClient.get('/api/v1/auth/me');
  return res.data;
}

export async function loginWithToken(token: string) {
  const res = await apiClient.post('/api/v1/auth/login-token', { token });
  return res.data;
}

export async function fetchRbacSettings(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/auth/rbac/${gid}`);
  return res.data;
}

export async function updateRbacMode(
  authMode: 'hybrid_local_or_token' | 'strict_token',
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/auth/rbac/${gid}/mode`, { authMode });
  return res.data;
}

export async function createRbacUser(data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/auth/rbac/${gid}/users`, data);
  return res.data;
}

export async function updateRbacUser(userId: string, data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/auth/rbac/${gid}/users/${userId}`, data);
  return res.data;
}

export async function deleteRbacUser(userId: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.delete(`/api/v1/auth/rbac/${gid}/users/${userId}`);
  return res.data;
}

// === Persistent AI Memory & Streaming Controls ===
export async function fetchMemories(params?: {
  guildId?: string;
  type?: string;
  userId?: string;
  search?: string;
  limit?: number;
}) {
  const gid = params?.guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/memory/${gid}`, {
    params: {
      ...(params?.type ? { type: params.type } : {}),
      ...(params?.userId ? { userId: params.userId } : {}),
      ...(params?.search ? { search: params.search } : {}),
      ...(params?.limit ? { limit: params.limit } : {}),
    },
  });
  return res.data;
}

export async function createMemoryEntry(
  data: {
    memoryType:
      'user_fact' | 'owner_knowledge' | 'server_knowledge' | 'ticket_summary' | 'voice_context';
    category?: string;
    userId?: string | null;
    content: string;
    isApproved?: boolean;
  },
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/memory/${gid}`, data);
  return res.data;
}

export async function updateMemoryEntry(
  id: string,
  data: { content?: string; category?: string; isApproved?: boolean },
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/memory/${gid}/${id}`, data);
  return res.data;
}

export async function deleteMemoryEntry(id: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.delete(`/api/v1/memory/${gid}/${id}`);
  return res.data;
}

export async function wipeUserMemories(userId: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.delete(`/api/v1/memory/${gid}/user/${userId}`);
  return res.data;
}

export async function toggleUserMemoryConsent(
  userId: string,
  memoryOptIn: boolean,
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/memory/${gid}/user/${userId}/consent`, { memoryOptIn });
  return res.data;
}

export async function pruneExpiredMemories(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/memory/${gid}/prune`, {});
  return res.data;
}

export async function updateMemoryAndStreamingSettings(
  data: {
    ownerDiscordId?: string | null;
    memoryEnabled?: boolean;
    memoryDefaultOptIn?: boolean;
    memoryRetentionDays?: number;
    memoryMaxItemsPerUser?: number;
    memorySemanticTopK?: number;
    shortTermContextTurns?: number;
    shortTermTtlMinutes?: number;
    voiceMemoryEnabled?: boolean;
    streamUpdateIntervalMs?: number;
    streamInitialDelayMs?: number;
    streamMinChunkChars?: number;
  },
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/memory/${gid}/settings`, data);
  return res.data;
}

// === Flantic Security & Anti-Nuke Shield ===
export async function fetchSecuritySettings(guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.get(`/api/v1/security/settings/${gid}`);
  return res.data;
}

export async function updateSecuritySettings(data: any, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.put(`/api/v1/security/settings/${gid}`, data);
  return res.data;
}

export async function fetchSecurityEvents(params?: {
  guildId?: string;
  module?: string;
  severity?: string;
  limit?: number;
}) {
  const gid = params?.guildId || (await getActiveGuildId());
  const res = await apiClient.get('/api/v1/security/events', {
    params: {
      guildId: gid,
      ...(params?.module ? { module: params.module } : {}),
      ...(params?.severity ? { severity: params.severity } : {}),
      ...(params?.limit ? { limit: params.limit } : {}),
    },
  });
  return res.data;
}

export async function toggleSecurityPanic(enabled: boolean, reason?: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/security/panic/${gid}`, { enabled, reason });
  return res.data;
}

export async function quarantineSecurityUser(userId: string, reason?: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/security/quarantine/${gid}`, { userId, reason });
  return res.data;
}

export async function unquarantineSecurityUser(userId: string, guildId?: string) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/security/unquarantine/${gid}/${userId}`, {});
  return res.data;
}

export async function updateSecurityWhitelist(
  payload: {
    action: 'add' | 'remove';
    targetId: string;
    targetType?: 'user' | 'role';
    permissions?: string[];
    label?: string;
  },
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/security/whitelist/${gid}`, payload);
  return res.data;
}

export async function updateSecurityExtraOwner(
  action: 'add' | 'remove',
  userId: string,
  guildId?: string
) {
  const gid = guildId || (await getActiveGuildId());
  const res = await apiClient.post(`/api/v1/security/extraowner/${gid}`, { action, userId });
  return res.data;
}
