import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BOT_OWNER_ID } from '@discord-ai/shared';
import { localStore } from '@discord-ai/db';
import {
  buildTicketChannelOverwrites,
  buildTicketTranscript,
  COMPONENT_IDS,
  createCloseConfirmButtons,
  createCloseRequestButtons,
  createRatingButtons,
  createSupportPanelComponents,
  createSupportPanelEmbed,
  createTicketControlButtons,
  createTicketControlRows,
  createTicketCreationModal,
  formatTicketChannelName,
  isTicketStaffMember,
} from '@discord-ai/discord';
import {
  canStaffModifyClaimedTicket,
  claimTicketAction,
  closeTicketAction,
  createTicketForUser,
  getPanelCategories,
  getPanelConfig,
  handleTicketPrefixCommand,
  isUserBlacklistedFromTickets,
  recordTicketRatingAction,
  renameTicketChannelAction,
  reopenTicketAction,
  sendCloseRequestAction,
  syncPublishedPanels,
  unclaimTicketAction,
  updateTicketMemberAccessAction,
  updateTicketPriorityAction,
} from '../apps/bot/src/services/ticketService.js';
import { buildApp } from '../apps/api/src/index.js';

describe('Real Ticket System Upgrade — Lifecycle, Transcripts, Permissions & API', () => {
  let storeBackupJson = '';

  beforeAll(() => {
    storeBackupJson = JSON.stringify(localStore.getData());
  });

  afterAll(() => {
    if (storeBackupJson) {
      const restored = JSON.parse(storeBackupJson);
      localStore.updateData((d) => {
        Object.assign(d, restored);
      });
    }
  });

  it('formats channel names, evaluates staff roles, and locks/unlocks channel overwrites', () => {
    expect(formatTicketChannelName('ticket-{num}', 7, 'ORDERS_BILLING', 'Alice')).toBe(
      'ticket-0007'
    );
    expect(formatTicketChannelName('{category}-{user}-{num}', 12, 'ORDERS_BILLING', 'Anu!123')).toBe(
      'orders-billing-anu-123-0012'
    );

    const staffMember = { roles: { cache: new Map([['role_staff_1', {}]]) } } as any;
    const regularMember = { roles: { cache: new Map([['role_member', {}]]) } } as any;
    expect(isTicketStaffMember(staffMember, '900000000000000050', ['role_staff_1'])).toBe(true);
    expect(isTicketStaffMember(regularMember, '900000000000000050', ['role_staff_1'])).toBe(false);
    expect(isTicketStaffMember(regularMember, BOT_OWNER_ID, [])).toBe(true);

    const unlocked = buildTicketChannelOverwrites(
      'guild_1',
      'user_1',
      'bot_1',
      ['role_staff_1'],
      { locked: false, addedUserIds: ['user_2'] }
    );
    const locked = buildTicketChannelOverwrites(
      'guild_1',
      'user_1',
      'bot_1',
      ['role_staff_1'],
      { locked: true, addedUserIds: ['user_2'] }
    );
    const unlockedOwner = unlocked.find((o: any) => o.id === 'user_1') as any;
    const ownerPerm = locked.find((o: any) => o.id === 'user_1') as any;
    const extraPerm = locked.find((o: any) => o.id === 'user_2') as any;
    expect(ownerPerm.deny).toContain(1n << 11n); // PermissionsBitField.Flags.SendMessages
    expect(unlockedOwner.allow.length).toBeGreaterThan(ownerPerm.allow.length);
    expect(extraPerm.allow.length).toBe(ownerPerm.allow.length);
  });

  it('builds safe HTML & plain-text transcripts and renders full ticket controls', () => {
    const built = buildTicketTranscript({
      guildName: 'Test <Guild>',
      ticket: {
        id: 'ticket_101',
        ticketNumber: 12,
        category: 'TECHNICAL_SUPPORT',
        priority: 'HIGH',
        status: 'CLOSED',
        ownerId: 'user_1',
        ownerUsername: 'User<script>',
        subject: 'Crash on launch',
        createdAt: '2026-11-27T10:00:00.000Z',
        closedAt: '2026-11-27T10:20:00.000Z',
        closedByUsername: 'ModTeam',
        closeReason: 'Resolved cleanly',
        notes: [
          {
            authorName: 'StaffA',
            content: 'SECRET_INTERNAL_NOTE',
            createdAt: '2026-11-27T10:10:00.000Z',
          },
        ],
      },
      messages: [
        {
          id: 'm1',
          authorId: 'user_1',
          authorName: 'User<script>',
          content: 'Hello <img src=x onerror=alert(1)>',
          attachments: ['https://cdn.example.com/error.png'],
          createdAt: '2026-11-27T10:01:00.000Z',
        },
        {
          id: 'm2',
          authorId: 'staff_1',
          authorName: 'ModTeam',
          isStaff: true,
          content: 'Fixed it for you!',
          createdAt: '2026-11-27T10:05:00.000Z',
        },
      ],
      includeInternalNotes: false,
    });

    expect(built.messageCount).toBe(2);
    expect(built.html).toContain('Ticket #0012');
    expect(built.html).not.toContain('<script>');
    expect(built.html).not.toContain('<img src=x');
    expect(built.html).not.toContain('SECRET_INTERNAL_NOTE');
    expect(built.text).toContain('ModTeam [STAFF]: Fixed it for you!');

    const openRows = createTicketControlRows('AI_ACTIVE', 'HIGH');
    expect(openRows).toHaveLength(3);
    const claimedRows = createTicketControlRows('STAFF_CLAIMED', 'NORMAL');
    const claimedIds = claimedRows[0]!.toJSON().components.map((c: any) => c.custom_id);
    expect(claimedIds).toContain(COMPONENT_IDS.TICKET_UNCLAIM);
    expect(claimedIds).not.toContain(COMPONENT_IDS.TICKET_CLAIM);

    const closedRows = createTicketControlRows('CLOSED');
    const closedIds = closedRows[0]!.toJSON().components.map((c: any) => c.custom_id);
    expect(closedIds).toEqual([
      COMPONENT_IDS.TICKET_REOPEN,
      COMPONENT_IDS.TICKET_TRANSCRIPT,
      COMPONENT_IDS.TICKET_DELETE,
    ]);

    expect(createCloseConfirmButtons().toJSON().components).toHaveLength(3);
    expect(createRatingButtons('t_1').toJSON().components).toHaveLength(5);

    const panelEmbed = createSupportPanelEmbed('My Community', {
      title: 'Help Desk',
      description: 'Open a ticket below',
      websiteUrl: null,
    });
    expect(panelEmbed.toJSON().title).toBe('Help Desk');
    const panelComponents = createSupportPanelComponents({ websiteUrl: null });
    expect(panelComponents).toHaveLength(2);
    expect(panelComponents[0]!.toJSON().components).toHaveLength(1);
  });

  it('executes full Discord ticket lifecycle: intake, claim, unclaim, member access, close+transcript+DM, rating, reopen', async () => {
    const guildId = 'guild_ticket_lifecycle_1';
    const userId = '900000000000000111';
    const staffId = '900000000000000222';
    const extraMemberId = '900000000000000333';

    localStore.updateData((d) => {
      d.tickets = [];
      d.guildConfig.guildId = guildId;
      d.guildConfig.enableTickets = true;
      d.guildConfig.maxOpenTicketsPerUser = 1;
      d.guildConfig.staffRoleIds = ['role_support_1'];
      d.guildConfig.transcriptsChannelId = 'chan_transcripts_1';
      d.guildConfig.aiKillSwitch = true; // Isolate from network AI calls during unit test
      d.guildConfig.ticketConfig = {
        ...d.guildConfig.ticketConfig!,
        confirmClose: true,
        dmTranscriptOnClose: true,
        requestFeedbackOnClose: true,
        deleteOnCloseSeconds: null,
      };
    });

    const sentChannelPayloads: any[] = [];
    const sentLogPayloads: any[] = [];
    const sentDmPayloads: any[] = [];
    const overwritesSet = vi.fn().mockResolvedValue(undefined);
    const setName = vi.fn(async (next: string) => {
      ticketChannel.name = next;
    });

    const welcomeMsg = {
      id: 'msg_welcome_1',
      editable: true,
      edit: vi.fn().mockResolvedValue(undefined),
    };

    const ticketChannel: any = {
      id: 'chan_ticket_1',
      name: 'ticket-0001',
      send: vi.fn(async (payload: any) => {
        sentChannelPayloads.push(payload);
        return sentChannelPayloads.length === 1 ? welcomeMsg : { id: `msg_${sentChannelPayloads.length}` };
      }),
      setTopic: vi.fn().mockResolvedValue(undefined),
      setName,
      permissionOverwrites: { set: overwritesSet },
      messages: {
        fetch: vi.fn(async (opts: any) => {
          if (typeof opts === 'string') return welcomeMsg;
          return new Map([
            [
              'msg_user_1',
              {
                id: 'msg_user_1',
                author: { id: userId, bot: false, tag: 'Member#0001', username: 'Member' },
                member: { displayName: 'Member', roles: { cache: new Map() } },
                content: 'I need help with billing.',
                attachments: new Map(),
                embeds: [],
                createdAt: new Date('2026-11-27T11:00:00.000Z'),
              },
            ],
          ]);
        }),
      },
    };

    const transcriptsChannel: any = {
      id: 'chan_transcripts_1',
      send: vi.fn(async (payload: any) => {
        sentLogPayloads.push(payload);
        return { id: 'msg_log_1' };
      }),
    };

    const guild: any = {
      id: guildId,
      name: 'Lifecycle Guild',
      channels: {
        cache: new Map<string, any>([
          ['chan_ticket_1', ticketChannel],
          ['chan_transcripts_1', transcriptsChannel],
        ]),
        fetch: vi.fn(async (id: string) =>
          id === 'chan_ticket_1'
            ? ticketChannel
            : id === 'chan_transcripts_1'
              ? transcriptsChannel
              : null
        ),
        create: vi.fn().mockResolvedValue(ticketChannel),
      },
      members: {
        fetch: vi.fn(async (id: string) => ({ id, displayName: `Member_${id.slice(-3)}` })),
      },
    };
    const client: any = {
      user: { id: 'bot_999', username: 'TicketBot' },
      users: {
        fetch: vi.fn(async () => ({
          id: userId,
          send: vi.fn(async (payload: any) => {
            sentDmPayloads.push(payload);
          }),
        })),
      },
    };
    guild.client = client;

    // 1. Create ticket via intake modal payload
    const created = await createTicketForUser({
      client,
      guild,
      user: { id: userId, username: 'Member', tag: 'Member#0001' } as any,
      category: 'ORDERS_BILLING',
      subject: 'Invoice missing',
      description: 'My order invoice did not arrive.',
    });
    expect(created.ok).toBe(true);
    expect(created.ticket.ticketNumber).toBe(1);
    expect(created.ticket.subject).toBe('Invoice missing');
    expect(sentChannelPayloads[0].components).toHaveLength(3);

    // Duplicate open ticket respects maxOpenTicketsPerUser = 1
    const dup = await createTicketForUser({
      client,
      guild,
      user: { id: userId, username: 'Member', tag: 'Member#0001' } as any,
      category: 'GENERAL_QUESTION',
    });
    expect(dup.ok).toBe(false);

    // 2. Claim -> Unclaim -> Priority -> Add Member -> Rename
    await claimTicketAction({
      guild,
      ticket: created.ticket,
      staffId,
      staffUsername: 'Staff#0001',
    });
    expect(
      localStore.getData().tickets.find((t: any) => t.id === created.ticket.id).status
    ).toBe('STAFF_CLAIMED');

    await unclaimTicketAction({
      guild,
      ticket: created.ticket,
      actorId: staffId,
      actorUsername: 'Staff#0001',
    });

    await updateTicketPriorityAction({
      guild,
      ticket: created.ticket,
      priority: 'URGENT',
      actorId: staffId,
    });
    expect(
      localStore.getData().tickets.find((t: any) => t.id === created.ticket.id).priority
    ).toBe('URGENT');

    const added = await updateTicketMemberAccessAction({
      guild,
      ticket: created.ticket,
      rawUserInput: `<@${extraMemberId}>`,
      mode: 'add',
      actorId: staffId,
    });
    expect(added.ok).toBe(true);
    expect(added.ticket.addedUserIds).toContain(extraMemberId);

    const renamed = await renameTicketChannelAction({
      guild,
      ticket: created.ticket,
      newName: 'vip billing 0001',
      actorId: staffId,
    });
    expect(renamed.ok).toBe(true);
    expect(renamed.channelName).toBe('vip-billing-0001');

    // 3. Close -> Locks channel, archives transcript, logs to transcriptsChannel, DMs owner + rating
    const closed = await closeTicketAction({
      client,
      guild,
      ticket: localStore.getData().tickets.find((t: any) => t.id === created.ticket.id),
      actorId: staffId,
      actorUsername: 'Staff#0001',
      reason: 'Sent invoice copy.',
    });
    expect(closed.messageCount).toBe(1);
    expect(overwritesSet).toHaveBeenCalled();
    expect(setName).toHaveBeenCalledWith('closed-vip-billing-0001', 'Ticket closed');
    expect(sentLogPayloads).toHaveLength(1);
    expect(sentLogPayloads[0].files).toHaveLength(1);
    expect(sentDmPayloads).toHaveLength(1);
    expect(sentDmPayloads[0].components).toHaveLength(1);

    // 4. CSAT Rating & Reopen
    const ratingRes = recordTicketRatingAction({
      ticketId: created.ticket.id,
      userId,
      rating: 5,
    });
    expect(ratingRes.ok).toBe(true);
    expect(ratingRes.ticket.rating).toBe(5);

    const reopened = await reopenTicketAction({
      client,
      guild,
      ticket: localStore.getData().tickets.find((t: any) => t.id === created.ticket.id),
      actorId: staffId,
      actorUsername: 'Staff#0001',
    });
    expect(reopened.status).toBe('REOPENED');
    expect(setName).toHaveBeenLastCalledWith('vip-billing-0001', 'Ticket reopened');
  });

  it('exposes ticket settings, summary KPIs, unclaim, priority patch, and transcript export via REST API', async () => {
    const app = await buildApp();
    await app.ready();
    const gid = localStore.getData().guildConfig.guildId || 'guild_api_ticket';

    const putSettings = await app.inject({
      method: 'PUT',
      url: `/api/v1/tickets/settings/${gid}`,
      payload: {
        panelTitle: 'Acme Support Desk',
        namingFormat: 'case-{num}',
        maxOpenTicketsPerUser: 2,
        autoCloseInactiveHours: 48,
      },
    });
    expect(putSettings.statusCode).toBe(200);
    expect(putSettings.json().ticketConfig.panelTitle).toBe('Acme Support Desk');
    expect(putSettings.json().maxOpenTicketsPerUser).toBe(2);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tickets',
      payload: {
        guildId: gid,
        ownerId: '900000000000000444',
        ownerUsername: 'ApiTester',
        category: 'TECHNICAL_SUPPORT',
        priority: 'HIGH',
        subject: 'API integration test',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdTicket = createRes.json();

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/tickets?guildId=${gid}`,
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().summary.open).toBeGreaterThanOrEqual(1);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/tickets/${createdTicket.id}`,
      payload: { priority: 'URGENT' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().priority).toBe('URGENT');

    const claimRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tickets/${createdTicket.id}/claim`,
      payload: { staffId: 'staff_api_1', staffUsername: 'AgentOne' },
    });
    expect(claimRes.statusCode).toBe(200);
    expect(claimRes.json().status).toBe('STAFF_CLAIMED');

    const unclaimRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tickets/${createdTicket.id}/unclaim`,
      payload: {},
    });
    expect(unclaimRes.statusCode).toBe(200);
    expect(unclaimRes.json().status).toBe('AI_ACTIVE');

    const transcriptHtmlRes = await app.inject({
      method: 'GET',
      url: `/api/v1/tickets/${createdTicket.id}/transcript?format=html`,
    });
    expect(transcriptHtmlRes.statusCode).toBe(200);
    expect(transcriptHtmlRes.headers['content-type']).toContain('text/html');
    expect(transcriptHtmlRes.payload).toContain('API integration test');

    await app.close();
  });

  it('supports Ticket Tool parity: multi-panels, custom forms, claim restriction, blacklist, threads, close-request & prefix commands', async () => {
    const gid = 'guild_parity_1';
    const userId = '900000000000000601';
    const blockedUserId = '900000000000000602';
    const claimingStaffId = '900000000000000701';
    const otherStaffId = '900000000000000702';

    const vipPanel = {
      id: 'vip',
      name: 'VIP Desk',
      title: 'VIP Support',
      description: 'Priority line for VIPs',
      color: 0x5865f2,
      buttonLabel: 'Open VIP Ticket',
      buttonEmoji: '💎',
      displayStyle: 'buttons_only' as const,
      websiteUrl: null,
      websiteButtonLabel: 'Visit Website',
      supportCategoryId: 'cat_vip',
      closedCategoryId: 'cat_closed',
      categoryIds: ['TECHNICAL_SUPPORT', 'ORDERS_BILLING'],
      publishedLocations: [
        { channelId: 'chan_panel_1', messageId: 'msg_panel_1', publishedAt: '2026-11-27T12:00:00.000Z' },
      ],
    };

    const formFields = [
      { id: 'order_id', label: 'Order ID', placeholder: '#1234', style: 'short' as const, required: true },
      { id: 'issue', label: 'Issue Details', placeholder: 'Describe issue', style: 'paragraph' as const, required: true },
      { id: 'f3', label: 'Field 3', style: 'short' as const, required: false },
      { id: 'f4', label: 'Field 4', style: 'short' as const, required: false },
      { id: 'f5', label: 'Field 5', style: 'short' as const, required: false },
      { id: 'f6_extra', label: 'Should Cap At 5', style: 'short' as const, required: false },
    ];

    localStore.updateData((d) => {
      d.guildConfig.guildId = gid;
      d.guildConfig.supportCategoryId = 'cat_open_default';
      d.guildConfig.staffRoleIds = ['role_staff_parity'];
      d.guildConfig.maxOpenTicketsPerUser = 3;
      const tCfg = d.guildConfig.ticketConfig!;
      tCfg.ticketMode = 'thread';
      tCfg.threadParentChannelId = 'chan_thread_parent';
      tCfg.closedCategoryId = 'cat_closed';
      tCfg.claimRestrictsOtherStaff = true;
      tCfg.blacklistedUserIds = [blockedUserId];
      tCfg.blacklistedRoleIds = ['role_banned'];
      tCfg.panels = [vipPanel];
      tCfg.categories = tCfg.categories.map((c: any) =>
        c.id === 'ORDERS_BILLING' ? { ...c, formFields } : c
      );
      d.tickets = d.tickets.filter((t: any) => t.guildId !== gid);
    });

    // 1. Multi-panel component styles & custom modal field cap
    const panel = getPanelConfig('vip');
    expect(panel.id).toBe('vip');
    const panelCats = getPanelCategories(panel);
    expect(panelCats.map((c: any) => c.id)).toEqual(['TECHNICAL_SUPPORT', 'ORDERS_BILLING']);

    const buttonsOnlyRows = createSupportPanelComponents({
      panelId: 'vip',
      displayStyle: 'buttons_only',
      categories: panelCats,
    });
    const btnsJson = (buttonsOnlyRows[0] as any).toJSON();
    expect(
      btnsJson.components.every((c: any) =>
        c.custom_id.startsWith(COMPONENT_IDS.PANEL_QUICK_CAT_PREFIX)
      )
    ).toBe(true);
    expect(btnsJson.components[0].custom_id).toContain(':vip:');

    const dropdownOnlyRows = createSupportPanelComponents({
      panelId: 'vip',
      displayStyle: 'dropdown_only',
      categories: panelCats,
    });
    expect(dropdownOnlyRows).toHaveLength(1);
    expect((dropdownOnlyRows[0] as any).toJSON().components[0].custom_id).toContain(':vip');

    const modal = createTicketCreationModal('ORDERS_BILLING', 'Orders', formFields, 'vip');
    const modalJson = modal.toJSON();
    expect(modalJson.custom_id).toBe(`${COMPONENT_IDS.MODAL_TICKET_CREATE}:ORDERS_BILLING:vip`);
    expect(modalJson.components).toHaveLength(5);

    const ctrlBtns = createTicketControlButtons('AI_ACTIVE').toJSON();
    expect(
      ctrlBtns.components.some((c: any) => c.custom_id === COMPONENT_IDS.TICKET_CLOSE_REQUEST)
    ).toBe(true);
    expect(createCloseRequestButtons().toJSON().components).toHaveLength(2);

    // 2. Claim restriction overwrites & guard + Blacklist check
    const restrictedOverwrites = buildTicketChannelOverwrites(
      gid,
      userId,
      'bot_1',
      ['role_staff_parity'],
      {
        claimedById: claimingStaffId,
        restrictOtherStaff: true,
      }
    );
    const roleOw = restrictedOverwrites.find((o: any) => o.id === 'role_staff_parity') as any;
    const claimerOw = restrictedOverwrites.find((o: any) => o.id === claimingStaffId) as any;
    expect(roleOw.deny).toContain(1n << 11n);
    expect(claimerOw.allow).toContain(1n << 11n);

    const claimedMockTicket = {
      status: 'STAFF_CLAIMED',
      assignments: [{ staffId: claimingStaffId, isActive: true }],
    };
    expect(canStaffModifyClaimedTicket(claimedMockTicket, claimingStaffId).allowed).toBe(true);
    expect(canStaffModifyClaimedTicket(claimedMockTicket, otherStaffId).allowed).toBe(false);
    expect(canStaffModifyClaimedTicket(claimedMockTicket, BOT_OWNER_ID).allowed).toBe(true);

    expect(isUserBlacklistedFromTickets(blockedUserId, null).blacklisted).toBe(true);
    expect(
      isUserBlacklistedFromTickets(userId, { roles: { cache: new Map([['role_banned', {}]]) } } as any)
        .blacklisted
    ).toBe(true);
    expect(isUserBlacklistedFromTickets(userId, null).blacklisted).toBe(false);

    // 3. Transcript renders formAnswers safely
    const formBuilt = buildTicketTranscript({
      guildName: 'Parity Guild',
      ticket: {
        id: 't_form',
        ticketNumber: 55,
        category: 'ORDERS_BILLING',
        priority: 'NORMAL',
        status: 'OPEN',
        ownerId: userId,
        ownerUsername: 'Buyer',
        subject: 'Order Question',
        createdAt: '2026-11-27T12:00:00.000Z',
        formAnswers: [{ fieldId: 'order_id', label: 'Order ID', value: '#9988 <test>' }],
      },
      messages: [],
    });
    expect(formBuilt.text).toContain('Order ID: #9988 <test>');
    expect(formBuilt.html).toContain('#9988 &lt;test&gt;');

    // 4. Thread mode ticket open -> close request -> close -> reopen -> prefix commands -> sync panels
    const threadMessages: any[] = [];
    const setLocked = vi.fn(async () => {});
    const setArchived = vi.fn(async () => {});
    const setThreadName = vi.fn(async () => {});
    const threadMembersAdd = vi.fn(async () => {});

    const mockThread: any = {
      id: 'thread_1',
      name: 'ticket-0001',
      isThread: () => true,
      send: vi.fn(async (p: any) => {
        threadMessages.push(p);
        return { id: `tmsg_${threadMessages.length}` };
      }),
      setLocked,
      setArchived,
      setName: setThreadName,
      members: { add: threadMembersAdd, remove: vi.fn(async () => {}) },
      messages: { fetch: vi.fn(async () => new Map()) },
    };

    const panelEditMock = vi.fn(async () => {});
    const panelChannel: any = {
      id: 'chan_panel_1',
      send: vi.fn(async () => ({ id: 'msg_p_new' })),
      messages: { fetch: vi.fn(async () => ({ editable: true, edit: panelEditMock })) },
    };
    const parentThreadChannel: any = {
      id: 'chan_thread_parent',
      isTextBased: () => true,
      threads: {
        create: vi.fn(async () => mockThread),
      },
    };
    const guild: any = {
      id: gid,
      name: 'Parity Guild',
      channels: {
        cache: new Map<string, any>([
          ['chan_panel_1', panelChannel],
          ['chan_thread_parent', parentThreadChannel],
          ['thread_1', mockThread],
        ]),
        fetch: vi.fn(async (id: string) =>
          id === 'chan_panel_1'
            ? panelChannel
            : id === 'chan_thread_parent'
              ? parentThreadChannel
              : id === 'thread_1'
                ? mockThread
                : null
        ),
        create: vi.fn(),
      },
      members: { fetch: vi.fn(async (id: string) => ({ id, roles: { cache: new Map() } })) },
    };
    const client: any = {
      user: { id: 'bot_1', username: 'Bot' },
      guilds: { cache: new Map([[gid, guild]]) },
      users: { fetch: vi.fn(async () => ({ id: userId, send: vi.fn(async () => {}) })) },
    };
    guild.client = client;

    // Blocked user cannot create ticket
    const denied = await createTicketForUser({
      client,
      guild,
      user: { id: blockedUserId, username: 'Blocked', tag: 'Blocked#0' } as any,
      category: 'ORDERS_BILLING',
    });
    expect(denied.ok).toBe(false);

    // Allowed user opens Private Thread ticket with custom formAnswers
    const threadCreated = await createTicketForUser({
      client,
      guild,
      user: { id: userId, username: 'VipUser', tag: 'VipUser#1' } as any,
      category: 'ORDERS_BILLING',
      panelId: 'vip',
      formAnswers: [{ fieldId: 'order_id', label: 'Order ID', value: '#7777' }],
    });
    expect(threadCreated.ok).toBe(true);
    expect(threadCreated.ticket.isThread).toBe(true);
    expect(threadCreated.ticket.panelId).toBe('vip');
    expect(threadMembersAdd).toHaveBeenCalledWith(userId);

    // Close Request button sends interactive confirm prompt
    await sendCloseRequestAction({
      guild,
      ticket: threadCreated.ticket,
      actorId: claimingStaffId,
      reason: 'Need confirmation?',
    });
    expect(threadMessages.some((m) => m.components?.[0])).toBe(true);

    // Close & Reopen thread archives/unarchives and locks/unlocks
    await closeTicketAction({
      client,
      guild,
      ticket: threadCreated.ticket,
      actorId: claimingStaffId,
      actorUsername: 'Agent#1',
      reason: 'Done',
    });
    expect(setLocked).toHaveBeenCalledWith(true, 'Ticket closed');
    expect(setArchived).toHaveBeenCalledWith(true, 'Ticket closed');

    await reopenTicketAction({
      client,
      guild,
      ticket: localStore.getData().tickets.find((t: any) => t.id === threadCreated.ticket.id),
      actorId: claimingStaffId,
      actorUsername: 'Agent#1',
    });
    expect(setArchived).toHaveBeenCalledWith(false, 'Ticket reopened');
    expect(setLocked).toHaveBeenCalledWith(false, 'Ticket reopened');

    // Sync published panel edits tracked Discord message
    const updatedPanelsCount = await syncPublishedPanels(client, gid);
    expect(updatedPanelsCount).toBe(1);
    expect(panelEditMock).toHaveBeenCalledTimes(1);

    // Prefix commands: !note deletes invoking message and saves note
    const deleteMsg = vi.fn(async () => {});
    const prefixNoteHandled = await handleTicketPrefixCommand(
      {
        guild,
        client,
        guildId: gid,
        channelId: 'thread_1',
        content: '!note Secret prefix note',
        author: { id: claimingStaffId, username: 'Agent', tag: 'Agent#1' },
        member: { roles: { cache: new Map([['role_staff_parity', {}]]) } },
        channel: mockThread,
        delete: deleteMsg,
      } as any,
      localStore.getData().tickets.find((t: any) => t.id === threadCreated.ticket.id),
      true
    );
    expect(prefixNoteHandled).toBe(true);
    expect(deleteMsg).toHaveBeenCalled();

    // Channel mode closedCategoryId archive & restore
    localStore.updateData((d) => {
      d.guildConfig.ticketConfig!.ticketMode = 'channel';
    });
    const setParent = vi.fn(async () => {});
    const chTicketObj = {
      id: 't_arch_chan',
      guildId: gid,
      channelId: 'chan_arch_1',
      ticketNumber: 9,
      category: 'ORDERS_BILLING',
      panelId: 'vip',
      status: 'AI_ACTIVE',
      isThread: false,
      ownerId: userId,
      ownerUsername: 'VipUser',
      addedUserIds: [],
    };
    const archChan: any = {
      id: 'chan_arch_1',
      name: 'ticket-0009',
      parentId: 'cat_vip',
      isThread: () => false,
      permissionOverwrites: { set: vi.fn(async () => {}) },
      setName: vi.fn(async () => {}),
      setParent,
      send: vi.fn(async () => ({})),
      messages: { fetch: vi.fn(async () => new Map()) },
    };
    guild.channels.cache.set('chan_arch_1', archChan);
    guild.channels.fetch = vi.fn(async (id: string) =>
      id === 'chan_arch_1' ? archChan : id === 'chan_panel_1' ? panelChannel : null
    );
    localStore.updateData((d) => {
      d.tickets.push(chTicketObj as any);
    });

    await closeTicketAction({
      client,
      guild,
      ticket: chTicketObj,
      actorId: claimingStaffId,
      actorUsername: 'Agent#1',
    });
    expect(setParent).toHaveBeenCalledWith('cat_closed', { lockPermissions: false });

    await reopenTicketAction({
      client,
      guild,
      ticket: localStore.getData().tickets.find((t: any) => t.id === 't_arch_chan'),
      actorId: claimingStaffId,
      actorUsername: 'Agent#1',
    });
    expect(setParent).toHaveBeenLastCalledWith('cat_vip', { lockPermissions: false });

    // 5. REST API routes for Ticket Tool parity
    const app = await buildApp();
    await app.ready();

    const settingsRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/tickets/settings/${gid}`,
      payload: {
        ticketMode: 'channel',
        closedCategoryId: 'cat_closed',
        claimRestrictsOtherStaff: true,
        blacklistedUserIds: [blockedUserId],
        blacklistedRoleIds: ['role_banned'],
        panels: [vipPanel],
      },
    });
    expect(settingsRes.statusCode).toBe(200);
    expect(settingsRes.json().ticketConfig.claimRestrictsOtherStaff).toBe(true);
    expect(settingsRes.json().ticketConfig.panels[0].displayStyle).toBe('buttons_only');

    const syncPanelsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tickets/sync-panels',
      payload: { guildId: gid },
    });
    expect(syncPanelsRes.statusCode).toBe(503);
    expect(syncPanelsRes.json().error).toContain('Bot control server is offline');

    const closeReqRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tickets/t_arch_chan/close-request`,
      payload: { reason: 'All sorted?' },
    });
    expect(closeReqRes.statusCode).toBe(503);
    expect(closeReqRes.json().error).toContain('Bot control server is offline');

    await app.close();
  });
});
