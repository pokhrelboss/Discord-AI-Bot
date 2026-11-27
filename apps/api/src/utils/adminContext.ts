import { FastifyRequest, FastifyReply } from 'fastify';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import {
  Permission,
  hasPermission,
  hashToken,
  computeSafeDiff,
  redactSensitiveData,
} from '@discord-ai/security';

export const BOT_CONTROL_URL = `http://127.0.0.1:${process.env['BOT_CONTROL_PORT'] || 3002}`;

export interface ResolvedActor {
  userId: string;
  username: string;
  role: string;
  roles: string[];
  authenticated: boolean;
  viaToken: boolean;
}

let inFlightGuildSync: Promise<void> | null = null;

/**
 * Builds an OAuth2 bot + slash-commands invite link for adding Discord AI Bot to any Discord server.
 */
export function buildBotInviteUrl(
  clientId?: string | null,
  guildId?: string | null
): string | null {
  const cid = (clientId || process.env['DISCORD_CLIENT_ID'] || '').trim();
  if (!cid) return null;
  const params = new URLSearchParams({
    client_id: cid,
    permissions: '8',
    scope: 'bot applications.commands',
  });
  if (guildId && /^\d{15,22}$/.test(guildId)) {
    params.set('guild_id', guildId);
  }
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

export async function fetchBotControl<T = any>(
  routePath: string,
  timeoutMs = 2200,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null }> {
  try {
    const res = await fetch(`${BOT_CONTROL_URL}${routePath}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let parsed: T | null = null;
    try {
      parsed = text ? (JSON.parse(text) as T) : null;
    } catch {
      parsed = null;
    }
    return { ok: res.ok, status: res.status, data: parsed };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

/**
 * Self-heals stale localStore guildId when the bot has moved to a new Discord server
 * while keeping manual selection when the configured guild is still connected.
 */
export async function syncGuildConfigIfMoved(botStatus: any): Promise<boolean> {
  const guilds = Array.isArray(botStatus?.guilds) ? botStatus.guilds : [];
  if (!botStatus?.online || guilds.length === 0) return false;

  const store = localStore.getData();
  const currentId = store.guildConfig.guildId;
  const stillConnected = Boolean(currentId && guilds.some((g: any) => g.id === currentId));
  if (stillConnected) return false;

  const targetId: string | undefined = botStatus.activeGuildId || guilds[0]?.id;
  if (!targetId) return false;

  if (!inFlightGuildSync) {
    inFlightGuildSync = (async () => {
      try {
        await fetchBotControl('/guilds/switch', 4500, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ guildId: targetId, deployCommands: true }),
        });
        localStore.getData();
      } finally {
        inFlightGuildSync = null;
      }
    })();
  }
  await inFlightGuildSync;
  return true;
}

function extractRequestToken(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const headerToken = request.headers['x-admin-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return null;
}

export async function resolveActor(request: FastifyRequest): Promise<ResolvedActor | null> {
  const token = extractRequestToken(request);
  const store = localStore.getData();
  const rbac = store.guildConfig.rbacSettings || { authMode: 'hybrid_local_or_token', users: [] };

  if (token) {
    const hashed = hashToken(token);
    const localUser = (rbac.users || []).find((u) => u.active && u.tokenHash === hashed);
    if (localUser) {
      localStore.updateDataDeferred((d) => {
        const u = d.guildConfig.rbacSettings?.users.find((x) => x.id === localUser.id);
        if (u) u.lastUsedAt = new Date().toISOString();
      });
      return {
        userId: localUser.id,
        username: localUser.username,
        role: localUser.role,
        roles: [localUser.role],
        authenticated: true,
        viaToken: true,
      };
    }

    const dbSession = await withDbFallback<any>(
      () => prisma.staffSession.findUnique({ where: { sessionToken: token } }),
      () => null
    );
    if (dbSession && dbSession.expiresAt > new Date()) {
      return {
        userId: dbSession.userId,
        username: dbSession.username || 'Staff',
        role: dbSession.roles?.[0] || 'ADMIN',
        roles: dbSession.roles || ['ADMIN'],
        authenticated: true,
        viaToken: true,
      };
    }

    return null;
  }

  // No token provided: strict mode blocks anonymous access, hybrid mode permits local console admin
  if (rbac.authMode === 'strict_token') {
    return null;
  }

  return {
    userId: 'admin_dev',
    username: 'Discord AI Bot Administrator',
    role: 'ADMIN',
    roles: ['ADMIN'],
    authenticated: true,
    viaToken: false,
  };
}

export async function requirePermission(
  request: FastifyRequest,
  reply: FastifyReply,
  permission: Permission
): Promise<ResolvedActor | null> {
  const actor = await resolveActor(request);
  if (!actor) {
    reply.status(401).send({ error: 'Unauthorized: valid admin session or API token required' });
    return null;
  }
  if (!hasPermission(actor.roles, permission)) {
    reply.status(403).send({
      error: `Forbidden: role '${actor.role}' lacks permission '${permission}'`,
    });
    return null;
  }
  return actor;
}

export function recordAuditMutation(params: {
  guildId?: string;
  actor?: ResolvedActor | null;
  action: string;
  resourceType: string;
  resourceId?: string;
  before?: Record<string, any> | null;
  after?: Record<string, any> | null;
  details?: Record<string, unknown>;
  ip?: string;
}): void {
  const diff =
    params.before || params.after
      ? computeSafeDiff(params.before || {}, params.after || {})
      : undefined;

  const detailsPayload = redactSensitiveData({
    ...(params.details || {}),
    ...(diff && Object.keys(diff).length > 0 ? { changes: diff } : {}),
  });

  localStore.appendAuditLog({
    ...(params.guildId ? { guildId: params.guildId } : {}),
    actorId: params.actor?.userId || 'console_admin',
    actorName: params.actor?.username || 'Console Admin',
    actorRole: params.actor?.role || 'ADMIN',
    actorType: params.actor?.viaToken ? 'api' : 'user',
    action: params.action,
    resourceType: params.resourceType,
    ...(params.resourceId ? { resourceId: params.resourceId } : {}),
    details: detailsPayload,
    ...(params.ip ? { ipAddress: params.ip } : {}),
  });

  void withDbFallback(
    () =>
      prisma.auditLog.create({
        data: {
          guildId: params.guildId || localStore.getData().guildConfig.guildId,
          actorId: params.actor?.userId || 'console_admin',
          actorType: params.actor?.viaToken ? 'api' : 'user',
          action: params.action as any,
          resourceType: params.resourceType,
          resourceId: params.resourceId ?? null,
          details: detailsPayload as any,
          ipAddress: params.ip ?? null,
        },
      }),
    () => undefined
  );
}

export async function notifyBotReload(
  scope: 'all' | 'voice' | 'server_kb' | 'stats' | 'memory' | 'tickets' | 'security' = 'all',
  guildId?: string
): Promise<boolean> {
  try {
    const res = await fetch(`${BOT_CONTROL_URL}/reload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, guildId }),
      signal: AbortSignal.timeout(800),
    });
    return res.ok;
  } catch {
    return false;
  }
}
