import type { FastifyPluginAsync } from 'fastify';
import crypto from 'node:crypto';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  hashToken,
  maskSecret,
  getEffectivePermissions,
} from '@discord-ai/security';
import { resolveActor, requirePermission, recordAuditMutation } from '../utils/adminContext.js';

const authRoute: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/auth/me - Current session / RBAC identity & effective permissions
  fastify.get('/me', async (request, reply) => {
    const store = localStore.getData();
    const authMode = store.guildConfig.rbacSettings?.authMode || 'hybrid_local_or_token';
    const actor = await resolveActor(request);

    if (!actor) {
      return reply.status(401).send({
        authenticated: false,
        authMode,
        error: 'Session token required or invalid',
      });
    }

    return reply.send({
      authenticated: true,
      authMode,
      user: {
        id: actor.userId,
        username: actor.username,
        role: actor.role,
        roles: actor.roles,
        viaToken: actor.viaToken,
        permissions:
          actor.role === 'OWNER'
            ? ['admin:all', ...getEffectivePermissions(['OWNER'])]
            : getEffectivePermissions(actor.roles),
      },
    });
  });

  // POST /api/v1/auth/login-token - Verify RBAC token cleanly (zero DB block)
  fastify.post('/login-token', async (request, reply) => {
    const body = (request.body || {}) as { token?: string };
    const rawToken = body.token?.trim();
    if (!rawToken) {
      return reply.status(400).send({ error: 'Token is required' });
    }

    const hashed = hashToken(rawToken);
    const store = localStore.getData();
    const user = (store.guildConfig.rbacSettings?.users || []).find(
      (u) => u.active && u.tokenHash === hashed
    );

    if (!user) {
      recordAuditMutation({
        actor: {
          userId: 'anonymous',
          username: 'Anonymous',
          role: 'MEMBER',
          roles: ['MEMBER'],
          authenticated: false,
          viaToken: false,
        },
        action: 'LOGIN_FAILURE',
        resourceType: 'RbacAuth',
        details: { reason: 'invalid_token' },
        ip: request.ip,
      });
      return reply.status(401).send({ error: 'Invalid or revoked API token' });
    }

    localStore.updateDataDeferred((d) => {
      const target = d.guildConfig.rbacSettings?.users.find((x) => x.id === user.id);
      if (target) target.lastUsedAt = new Date().toISOString();
    });

    recordAuditMutation({
      actor: {
        userId: user.id,
        username: user.username,
        role: user.role,
        roles: [user.role],
        authenticated: true,
        viaToken: true,
      },
      action: 'LOGIN_SUCCESS',
      resourceType: 'RbacAuth',
      ip: request.ip,
    });

    return reply.send({
      authenticated: true,
      token: rawToken,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        permissions: getEffectivePermissions([user.role]),
      },
    });
  });

  // POST /api/v1/auth/login-dev - Quick dev session (DB-fallback safe)
  fastify.post('/login-dev', async (_request, reply) => {
    const store = localStore.getData();
    const sessionToken = `bot_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await withDbFallback(
      () =>
        prisma.staffSession.create({
          data: {
            userId: 'admin_dev_1',
            guildId: store.guildConfig.guildId,
            username: 'Discord AI Bot Administrator',
            sessionToken,
            roles: ['ADMIN'],
            permissions: ['admin:all'],
            expiresAt,
          },
        }),
      () => undefined
    );

    return reply.send({
      token: sessionToken,
      user: {
        id: 'admin_dev_1',
        username: 'Discord AI Bot Administrator',
        role: 'ADMIN',
      },
    });
  });

  // POST /api/v1/auth/logout
  fastify.post('/logout', async (request, reply) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (token) {
      await withDbFallback(
        () => prisma.staffSession.deleteMany({ where: { sessionToken: token } }),
        () => undefined
      );
    }
    return reply.send({ success: true });
  });

  // GET /api/v1/auth/rbac/:guildId - View RBAC users (token hashes omitted!) & permission matrix
  fastify.get('/rbac/:guildId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.CONFIG_READ);
    if (!actor) return;

    const rbac = localStore.getData().guildConfig.rbacSettings || {
      authMode: 'hybrid_local_or_token',
      users: [],
    };

    return reply.send({
      authMode: rbac.authMode,
      users: (rbac.users || []).map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        tokenHint: u.tokenHint || (u.tokenHash ? 'Configured' : 'No token'),
        hasToken: Boolean(u.tokenHash),
        active: u.active,
        discordUserId: u.discordUserId || null,
        createdAt: u.createdAt,
        lastUsedAt: u.lastUsedAt || null,
      })),
      roleMatrix: ROLE_PERMISSIONS,
    });
  });

  // PUT /api/v1/auth/rbac/:guildId/mode - Toggle hybrid vs strict token auth mode
  fastify.put('/rbac/:guildId/mode', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.RBAC_MANAGE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as { authMode: 'hybrid_local_or_token' | 'strict_token' };
    if (!['hybrid_local_or_token', 'strict_token'].includes(body?.authMode)) {
      return reply.status(400).send({ error: 'Invalid authMode' });
    }

    const prevMode =
      localStore.getData().guildConfig.rbacSettings?.authMode || 'hybrid_local_or_token';

    // Safety guard: require at least one active OWNER/ADMIN token before turning on strict_token
    if (body.authMode === 'strict_token') {
      const users = localStore.getData().guildConfig.rbacSettings?.users || [];
      const hasAdminWithToken = users.some(
        (u) => u.active && ['OWNER', 'ADMIN'].includes(u.role) && Boolean(u.tokenHash)
      );
      if (!hasAdminWithToken) {
        return reply.status(400).send({
          error:
            'Create or issue at least one active OWNER/ADMIN token first before enabling Strict Token Mode so you do not lock yourself out.',
        });
      }
    }

    localStore.updateData((d) => {
      if (!d.guildConfig.rbacSettings) {
        d.guildConfig.rbacSettings = { authMode: body.authMode, users: [] };
      } else {
        d.guildConfig.rbacSettings.authMode = body.authMode;
      }
    });

    recordAuditMutation({
      guildId,
      actor,
      action: 'ROLE_MAP_CHANGE',
      resourceType: 'RbacAuthMode',
      resourceId: guildId,
      before: { authMode: prevMode },
      after: { authMode: body.authMode },
      ip: request.ip,
    });

    return reply.send({ authMode: body.authMode });
  });

  // POST /api/v1/auth/rbac/:guildId/users - Create staff RBAC user and issue personal API token once
  fastify.post('/rbac/:guildId/users', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.RBAC_MANAGE);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const body = request.body as {
      username: string;
      role: 'OWNER' | 'ADMIN' | 'MANAGER' | 'MODERATOR' | 'SUPPORT_STAFF' | 'VIEWER';
      discordUserId?: string;
      issueToken?: boolean;
    };

    if (!body?.username?.trim() || !body?.role) {
      return reply.status(400).send({ error: 'username and role are required' });
    }

    const rawToken =
      body.issueToken !== false ? `bot_${crypto.randomBytes(20).toString('hex')}` : null;
    const entry = {
      id: `rbac_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      username: body.username.trim(),
      role: body.role,
      tokenHash: rawToken ? hashToken(rawToken) : null,
      tokenHint: rawToken ? maskSecret(rawToken) : null,
      active: true,
      discordUserId: body.discordUserId || null,
      createdAt: new Date().toISOString(),
    };

    localStore.updateData((d) => {
      if (!d.guildConfig.rbacSettings) {
        d.guildConfig.rbacSettings = { authMode: 'hybrid_local_or_token', users: [] };
      }
      d.guildConfig.rbacSettings.users.push(entry);
    });

    recordAuditMutation({
      guildId,
      actor,
      action: 'ROLE_MAP_CHANGE',
      resourceType: 'RbacUser',
      resourceId: entry.id,
      after: { username: entry.username, role: entry.role, active: true },
      ip: request.ip,
    });

    return reply.status(201).send({
      user: {
        id: entry.id,
        username: entry.username,
        role: entry.role,
        tokenHint: entry.tokenHint,
        hasToken: Boolean(entry.tokenHash),
        active: entry.active,
        discordUserId: entry.discordUserId,
        createdAt: entry.createdAt,
      },
      issuedTokenOnce: rawToken,
    });
  });

  // PUT /api/v1/auth/rbac/:guildId/users/:userId - Update role, toggle active, or rotate token
  fastify.put('/rbac/:guildId/users/:userId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.RBAC_MANAGE);
    if (!actor) return;

    const { guildId, userId } = request.params as { guildId: string; userId: string };
    const body = request.body as {
      role?: 'OWNER' | 'ADMIN' | 'MANAGER' | 'MODERATOR' | 'SUPPORT_STAFF' | 'VIEWER';
      active?: boolean;
      rotateToken?: boolean;
      revokeToken?: boolean;
      discordUserId?: string | null;
    };

    let beforeSnap: any = null;
    let updatedSnap: any = null;
    let issuedTokenOnce: string | null = null;

    localStore.updateData((d) => {
      const u = d.guildConfig.rbacSettings?.users.find((x) => x.id === userId);
      if (!u) return;
      beforeSnap = {
        username: u.username,
        role: u.role,
        active: u.active,
        hasToken: Boolean(u.tokenHash),
      };
      if (body.role) u.role = body.role;
      if (body.active !== undefined) u.active = body.active;
      if (body.discordUserId !== undefined) u.discordUserId = body.discordUserId;
      if (body.revokeToken) {
        u.tokenHash = null;
        u.tokenHint = null;
      } else if (body.rotateToken) {
        issuedTokenOnce = `bot_${crypto.randomBytes(20).toString('hex')}`;
        u.tokenHash = hashToken(issuedTokenOnce);
        u.tokenHint = maskSecret(issuedTokenOnce);
      }
      updatedSnap = u;
    });

    if (!updatedSnap) return reply.status(404).send({ error: 'RBAC user not found' });

    recordAuditMutation({
      guildId,
      actor,
      action: body.rotateToken || body.revokeToken ? 'SECRET_ROTATE' : 'ROLE_MAP_CHANGE',
      resourceType: 'RbacUser',
      resourceId: userId,
      before: beforeSnap,
      after: {
        username: updatedSnap.username,
        role: updatedSnap.role,
        active: updatedSnap.active,
        hasToken: Boolean(updatedSnap.tokenHash),
      },
      ip: request.ip,
    });

    return reply.send({
      user: {
        id: updatedSnap.id,
        username: updatedSnap.username,
        role: updatedSnap.role,
        tokenHint: updatedSnap.tokenHint,
        hasToken: Boolean(updatedSnap.tokenHash),
        active: updatedSnap.active,
        discordUserId: updatedSnap.discordUserId,
        createdAt: updatedSnap.createdAt,
        lastUsedAt: updatedSnap.lastUsedAt,
      },
      issuedTokenOnce,
    });
  });

  // DELETE /api/v1/auth/rbac/:guildId/users/:userId
  fastify.delete('/rbac/:guildId/users/:userId', async (request, reply) => {
    const actor = await requirePermission(request, reply, PERMISSIONS.RBAC_MANAGE);
    if (!actor) return;

    const { guildId, userId } = request.params as { guildId: string; userId: string };
    const users = localStore.getData().guildConfig.rbacSettings?.users || [];
    const target = users.find((u) => u.id === userId);
    if (!target) return reply.status(404).send({ error: 'User not found' });

    const remainingOwners = users.filter((u) => u.id !== userId && u.role === 'OWNER' && u.active);
    if (target.role === 'OWNER' && remainingOwners.length === 0) {
      return reply.status(400).send({ error: 'Cannot delete the last active OWNER account.' });
    }

    localStore.updateData((d) => {
      if (d.guildConfig.rbacSettings) {
        d.guildConfig.rbacSettings.users = d.guildConfig.rbacSettings.users.filter(
          (u) => u.id !== userId
        );
      }
    });

    recordAuditMutation({
      guildId,
      actor,
      action: 'ROLE_MAP_CHANGE',
      resourceType: 'RbacUser',
      resourceId: userId,
      before: { username: target.username, role: target.role },
      after: { deleted: true },
      ip: request.ip,
    });

    return reply.send({ success: true, deletedId: userId });
  });
};

export default authRoute;
