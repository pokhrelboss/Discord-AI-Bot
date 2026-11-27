import http from 'node:http';
import { Client } from 'discord.js';
import { localStore } from '@discord-ai/db';
import {
  conversationMemory,
  invalidateKnowledgeCache,
  invalidateMemoryCache,
} from '@discord-ai/ai';
import { voiceSessionManager } from './voice/voiceSessionManager.js';
import { serverKnowledgeService } from './services/serverKnowledgeService.js';
import { serverStatsService } from './services/serverStatsService.js';
import {
  quarantineUser,
  setPanicModeAction,
  snapshotGuildStructure,
  unquarantineUser,
} from './services/securityService.js';
import {
  claimTicketAction,
  closeTicketAction,
  deleteTicketChannelAction,
  findTicketById,
  generateAndSaveTranscript,
  publishSupportPanelToChannel,
  recordTicketAssistantOrStaffMessage,
  renameTicketChannelAction,
  reopenTicketAction,
  resolveTicketAction,
  sendCloseRequestAction,
  syncPublishedPanels,
  unclaimTicketAction,
  updateTicketMemberAccessAction,
  updateTicketPriorityAction,
} from './services/ticketService.js';
import { applyBotPresence } from './events/ready.js';
import {
  bindActiveGuild,
  deployCommandsToGuild,
  fetchLiveGuildChannelsAndRoles,
  resolvePreferredGuild,
} from './services/guildService.js';

export function startBotControlServer(client: Client, port = 3002): http.Server {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');

    const url = req.url || '/';
    const method = req.method || 'GET';

    try {
      if (method === 'GET' && url === '/status') {
        const activeGuild = resolvePreferredGuild(client);
        let channels: any[] = [];
        let roles: any[] = [];
        if (activeGuild) {
          const snap = await fetchLiveGuildChannelsAndRoles(activeGuild, { refreshRest: false });
          channels = snap.channels;
          roles = snap.roles;
        }
        return res.end(
          JSON.stringify({
            online: client.isReady(),
            tag: client.user?.tag || null,
            clientId: client.user?.id || process.env['DISCORD_CLIENT_ID'] || null,
            pingMs: client.ws.ping,
            activeGuildId: activeGuild?.id || null,
            activeGuildName: activeGuild?.name || null,
            guilds: client.guilds.cache.map((g) => ({
              id: g.id,
              name: g.name,
              memberCount: g.memberCount,
              iconUrl: g.iconURL({ size: 64 }) || null,
            })),
            channels,
            roles,
            serverStats: localStore.getData().serverStatsSnapshot || null,
            voiceRuntime: voiceSessionManager.getStatus(),
            activeConversationScopes: conversationMemory.getActiveScopeStats(),
          })
        );
      }

      if (
        method === 'GET' &&
        url.startsWith('/guilds/') &&
        (url.includes('/channels') || url.includes('/metadata'))
      ) {
        const cleanPath = url.split('?')[0] || url;
        const refreshRest = url.includes('refresh=1');
        const guildId = cleanPath.split('/')[2];
        const guild = guildId ? client.guilds.cache.get(guildId) : resolvePreferredGuild(client);
        if (!guild) {
          res.statusCode = 404;
          return res.end(
            JSON.stringify({
              error: 'Guild not found',
              availableGuildIds: Array.from(client.guilds.cache.keys()),
              channels: [],
              roles: [],
            })
          );
        }

        const { channels, roles } = await fetchLiveGuildChannelsAndRoles(guild, { refreshRest });
        return res.end(
          JSON.stringify({
            guildId: guild.id,
            guildName: guild.name,
            channels,
            roles,
          })
        );
      }

      // Read JSON body for POST endpoints
      if (method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};

        if (url === '/reload') {
          localStore.getData(); // force mtime check / reload
          invalidateKnowledgeCache();
          invalidateMemoryCache();
          applyBotPresence(client);
          serverStatsService.armPeriodicTimer();
          if (body.scope === 'voice' || body.scope === 'all') {
            await voiceSessionManager.applyConfigChanges();
          }
          if (body.scope === 'server_kb') {
            const gId = body.guildId || localStore.getData().guildConfig.guildId;
            await serverKnowledgeService.syncGuildNow(gId);
          }
          if (body.scope === 'tickets' || body.scope === 'all') {
            const gId = body.guildId || localStore.getData().guildConfig.guildId;
            void syncPublishedPanels(client, gId).catch(() => {});
          }
          if (body.scope === 'security' || body.scope === 'all') {
            const gId = body.guildId || localStore.getData().guildConfig.guildId;
            const guild = gId ? client.guilds.cache.get(gId) : resolvePreferredGuild(client);
            if (guild) snapshotGuildStructure(guild);
          }
          return res.end(JSON.stringify({ ok: true, reloadedAt: new Date().toISOString() }));
        }

        if (url === '/security/panic') {
          const gId = body.guildId || localStore.getData().guildConfig.guildId;
          const guild = gId ? client.guilds.cache.get(gId) : resolvePreferredGuild(client);
          if (!guild) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ ok: false, error: 'Discord guild unavailable' }));
          }
          const result = await setPanicModeAction(
            guild,
            Boolean(body.enabled),
            body.actorId || 'dashboard',
            body.reason || 'Dashboard Emergency Panic Toggle'
          );
          return res.end(JSON.stringify({ ok: true, ...result }));
        }

        if (url === '/security/quarantine') {
          const gId = body.guildId || localStore.getData().guildConfig.guildId;
          const guild = gId ? client.guilds.cache.get(gId) : resolvePreferredGuild(client);
          if (!guild || !body.userId) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ ok: false, error: 'guild and userId are required' }));
          }
          const resQ = await quarantineUser({
            guild,
            targetId: body.userId,
            actorId: body.actorId || 'dashboard',
            reason: body.reason || 'Quarantined via Dashboard',
          });
          if (!resQ.ok) res.statusCode = 400;
          return res.end(JSON.stringify(resQ));
        }

        if (url === '/security/unquarantine') {
          const gId = body.guildId || localStore.getData().guildConfig.guildId;
          const guild = gId ? client.guilds.cache.get(gId) : resolvePreferredGuild(client);
          if (!guild || !body.userId) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ ok: false, error: 'guild and userId are required' }));
          }
          const resU = await unquarantineUser({
            guild,
            targetId: body.userId,
            actorId: body.actorId || 'dashboard',
            reason: body.reason || 'Released via Dashboard',
          });
          return res.end(JSON.stringify(resU));
        }

        if (url === '/guilds/switch') {
          const targetGuildId = body.guildId;
          const guild = targetGuildId
            ? await client.guilds
                .fetch(targetGuildId)
                .catch(() => client.guilds.cache.get(targetGuildId) || null)
            : resolvePreferredGuild(client);

          if (!guild) {
            res.statusCode = 404;
            return res.end(
              JSON.stringify({
                ok: false,
                error:
                  'Target Discord server not found. Make sure the bot has been invited to that server.',
              })
            );
          }

          const result = await bindActiveGuild(client, guild, {
            deployCommands: body.deployCommands !== false,
            reason: 'control_switch',
          });
          applyBotPresence(client);
          await voiceSessionManager.applyConfigChanges().catch(() => {});
          return res.end(JSON.stringify(result));
        }

        if (url === '/deploy-commands') {
          const targetGuildId =
            body.guildId ||
            localStore.getData().guildConfig.guildId ||
            resolvePreferredGuild(client)?.id;
          if (!targetGuildId) {
            res.statusCode = 400;
            return res.end(
              JSON.stringify({ ok: false, error: 'No Discord server ID specified or active.' })
            );
          }
          const result = await deployCommandsToGuild(client, targetGuildId);
          if (!result.ok) res.statusCode = 500;
          return res.end(JSON.stringify(result));
        }

        if (url === '/voice/join') {
          const store = localStore.getData();
          const guildId = body.guildId || store.guildConfig.guildId;
          const channelId = body.channelId || store.guildConfig.voiceChannelId;
          if (!channelId) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ ok: false, error: 'channelId is required' }));
          }
          localStore.updateData((d) => {
            d.guildConfig.voiceEnabled = true;
            d.guildConfig.voiceGuildId = guildId;
            d.guildConfig.voiceChannelId = channelId;
          });
          const result = await voiceSessionManager.joinChannel(guildId, channelId);
          return res.end(JSON.stringify({ ...result, status: voiceSessionManager.getStatus() }));
        }

        if (url === '/voice/leave') {
          voiceSessionManager.leaveChannel('manual');
          return res.end(JSON.stringify({ ok: true, status: voiceSessionManager.getStatus() }));
        }

        if (url === '/voice/mute') {
          voiceSessionManager.setMuted(Boolean(body.muted));
          return res.end(JSON.stringify({ ok: true, status: voiceSessionManager.getStatus() }));
        }

        if (url === '/voice/deafen') {
          voiceSessionManager.setDeafened(Boolean(body.deafened));
          return res.end(JSON.stringify({ ok: true, status: voiceSessionManager.getStatus() }));
        }

        if (url === '/stats/refresh') {
          const store = localStore.getData();
          const guildId = body.guildId || store.guildConfig.guildId;
          const result = await serverStatsService.refreshSnapshot(
            guildId,
            Boolean(body.syncChannels)
          );
          return res.end(JSON.stringify({ ok: true, ...result }));
        }

        if (url === '/knowledge/sync-server') {
          const store = localStore.getData();
          const guildId = body.guildId || store.guildConfig.guildId;
          const resSync = await serverKnowledgeService.syncGuildNow(guildId);
          return res.end(JSON.stringify(resSync));
        }

        if (url === '/conversations/clear') {
          if (body.scopeKey) {
            conversationMemory.clearScope(body.scopeKey);
          }
          return res.end(JSON.stringify({ ok: true }));
        }

        if (url === '/tickets/publish-panel') {
          const store = localStore.getData();
          const guildId = body.guildId || store.guildConfig.guildId;
          const guild = guildId ? client.guilds.cache.get(guildId) : resolvePreferredGuild(client);
          if (!guild || !body.channelId) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ ok: false, error: 'guild and channelId are required' }));
          }
          const ch =
            guild.channels.cache.get(body.channelId) ||
            (await guild.channels.fetch(body.channelId).catch(() => null));
          if (!ch || !('send' in ch)) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ ok: false, error: 'Target text channel not found' }));
          }
          const published = await publishSupportPanelToChannel(guild, ch as any, body.panelId);
          if (!published.ok) res.statusCode = 500;
          return res.end(JSON.stringify(published));
        }

        if (url === '/tickets/sync-panels') {
          const gId = body.guildId || localStore.getData().guildConfig.guildId;
          const updated = await syncPublishedPanels(client, gId);
          return res.end(JSON.stringify({ ok: true, updated }));
        }

        if (url.startsWith('/tickets/') && url.endsWith('/reply')) {
          const ticketId = url.split('/')[2];
          const ticket = ticketId ? await findTicketById(ticketId) : null;
          if (!ticket || !ticket.channelId) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ ok: false, error: 'Ticket or channel not found' }));
          }
          const guild = client.guilds.cache.get(ticket.guildId) || resolvePreferredGuild(client);
          const ch = guild
            ? guild.channels.cache.get(ticket.channelId) ||
              (await guild.channels.fetch(ticket.channelId).catch(() => null))
            : null;
          if (!ch || !('send' in ch)) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ ok: false, error: 'Discord ticket channel missing' }));
          }

          const content = String(body.content || '').trim();
          if (!content) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ ok: false, error: 'content is required' }));
          }

          const staffLabel = body.staffUsername || 'Staff';
          const sent = await (ch as any).send({
            content: `**${staffLabel} (Staff):** ${content}`.slice(0, 1950),
            allowedMentions: { parse: [] },
          });

          recordTicketAssistantOrStaffMessage({
            ticketId: ticket.id,
            authorId: body.staffId || 'staff_dashboard',
            authorName: `${staffLabel} (Dashboard)`,
            isBot: false,
            isStaff: true,
            content,
            messageId: sent.id,
          });

          if (body.markWaitingCustomer) {
            localStore.updateData((d) => {
              const t = (d.tickets || []).find((x: any) => x.id === ticket.id);
              if (t && t.status !== 'CLOSED') {
                t.status = 'WAITING_CUSTOMER';
              }
            });
          }

          return res.end(JSON.stringify({ ok: true, messageId: sent.id }));
        }

        if (url.startsWith('/tickets/') && url.endsWith('/sync')) {
          const ticketId = url.split('/')[2];
          const ticket = ticketId ? await findTicketById(ticketId) : null;
          if (!ticket) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ ok: false, error: 'Ticket not found' }));
          }
          const guild = client.guilds.cache.get(ticket.guildId) || resolvePreferredGuild(client);
          if (!guild) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ ok: false, error: 'Discord guild unavailable' }));
          }

          const action = String(body.action || '');
          const actorId = body.actorId || 'dashboard_staff';
          const actorUsername = body.actorUsername || 'Dashboard Staff';

          if (action === 'claim') {
            const updated = await claimTicketAction({
              guild,
              ticket,
              staffId: actorId,
              staffUsername: actorUsername,
            });
            return res.end(JSON.stringify({ ok: true, ticket: updated }));
          }
          if (action === 'unclaim') {
            const updated = await unclaimTicketAction({ guild, ticket, actorId, actorUsername });
            return res.end(JSON.stringify({ ok: true, ticket: updated }));
          }
          if (action === 'close_request') {
            await sendCloseRequestAction({ guild, ticket, actorId, reason: body.reason });
            return res.end(JSON.stringify({ ok: true }));
          }
          if (action === 'resolve') {
            const updated = await resolveTicketAction({ guild, ticket, actorId });
            return res.end(JSON.stringify({ ok: true, ticket: updated }));
          }
          if (action === 'close') {
            const closed = await closeTicketAction({
              client,
              guild,
              ticket,
              actorId,
              actorUsername,
              reason: body.reason,
              deleteImmediately: Boolean(body.deleteImmediately),
            });
            return res.end(JSON.stringify({ ok: true, ...closed }));
          }
          if (action === 'reopen') {
            const updated = await reopenTicketAction({
              client,
              guild,
              ticket,
              actorId,
              actorUsername,
            });
            return res.end(JSON.stringify({ ok: true, ticket: updated }));
          }
          if (action === 'delete') {
            await deleteTicketChannelAction({ guild, ticket, actorId, actorUsername });
            return res.end(JSON.stringify({ ok: true }));
          }
          if (action === 'priority' && body.priority) {
            const updated = await updateTicketPriorityAction({
              guild,
              ticket,
              priority: body.priority,
              actorId,
            });
            return res.end(JSON.stringify({ ok: true, ticket: updated }));
          }
          if (action === 'transcript') {
            const transcript = await generateAndSaveTranscript(guild, ticket, true);
            return res.end(JSON.stringify({ ok: true, messageCount: transcript.messageCount }));
          }
          if (action === 'rename' && body.channelName) {
            const renamed = await renameTicketChannelAction({
              guild,
              ticket,
              newName: body.channelName,
              actorId,
            });
            return res.end(JSON.stringify(renamed));
          }
          if ((action === 'add_user' || action === 'remove_user') && body.targetUserId) {
            const memRes = await updateTicketMemberAccessAction({
              guild,
              ticket,
              rawUserInput: body.targetUserId,
              mode: action === 'add_user' ? 'add' : 'remove',
              actorId,
            });
            return res.end(JSON.stringify(memRes));
          }

          return res.end(JSON.stringify({ ok: true }));
        }
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Not found' }));
    } catch (err: any) {
      localStore.appendErrorLog({
        source: 'bot',
        level: 'error',
        code: 'BOT_CONTROL_SERVER_ERROR',
        message: err?.message || 'Control server error',
        context: { url, method },
      });
      res.statusCode = 500;
      res.end(JSON.stringify({ error: err?.message || 'Control server error' }));
    }
  });

  server.on('error', (err: any) => {
    console.warn(
      `[BotControl] Control server warning on 127.0.0.1:${port}:`,
      err?.code || err?.message
    );
  });

  server.listen(port, '127.0.0.1');
  return server;
}
