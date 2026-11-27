export interface TranscriptMessageInput {
  id: string;
  authorId: string;
  authorName: string;
  isBot?: boolean | undefined;
  isStaff?: boolean | undefined;
  content: string;
  attachments?: string[] | undefined;
  embeds?: Array<{ title?: string | null; description?: string | null }> | undefined;
  createdAt: string;
}

export interface BuildTranscriptParams {
  guildName: string;
  ticket: {
    id: string;
    ticketNumber: number;
    category: string;
    priority?: string | undefined;
    status: string;
    ownerId: string;
    ownerUsername?: string | null | undefined;
    subject?: string | null | undefined;
    description?: string | null | undefined;
    formAnswers?: Array<{ label: string; value: string }> | undefined;
    createdAt: string;
    closedAt?: string | null | undefined;
    closedByUsername?: string | null | undefined;
    closeReason?: string | null | undefined;
    rating?: number | null | undefined;
    ratingFeedback?: string | null | undefined;
    notes?: Array<{
      authorName?: string | null;
      content: string;
      createdAt: string;
    }>;
  };
  messages: TranscriptMessageInput[];
  includeInternalNotes?: boolean;
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTs(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function formatTicketNum(num: number): string {
  return String(num).padStart(4, '0');
}

/**
 * Generates both a self-contained Discord-styled HTML transcript and a clean plain-text transcript.
 */
export function buildTicketTranscript(params: BuildTranscriptParams): {
  html: string;
  text: string;
  messageCount: number;
} {
  const { ticket, guildName, messages } = params;
  const numStr = formatTicketNum(ticket.ticketNumber || 0);
  const sortedMessages = [...messages].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  const textLines: string[] = [
    `============================================================`,
    `${guildName || 'Discord'} — Ticket #${numStr} Transcript`,
    `============================================================`,
    `Ticket ID   : ${ticket.id}`,
    `Owner       : ${ticket.ownerUsername || ticket.ownerId} (${ticket.ownerId})`,
    `Category    : ${ticket.category}`,
    `Priority    : ${ticket.priority || 'NORMAL'}`,
    `Status      : ${ticket.status}`,
    `Subject     : ${ticket.subject || 'Support Request'}`,
    `Created     : ${formatTs(ticket.createdAt)}`,
    `Closed      : ${formatTs(ticket.closedAt)}`,
    ...(ticket.closedByUsername ? [`Closed By   : ${ticket.closedByUsername}`] : []),
    ...(ticket.closeReason ? [`Close Reason: ${ticket.closeReason}`] : []),
    ...(ticket.rating
      ? [`CSAT Rating : ${'★'.repeat(ticket.rating)}${'☆'.repeat(5 - ticket.rating)} (${ticket.rating}/5)`]
      : []),
    `Messages    : ${sortedMessages.length}`,
    ...(ticket.formAnswers?.length
      ? [
          `--- INTAKE FORM RESPONSES ---`,
          ...ticket.formAnswers.map((a) => `${a.label}: ${a.value}`),
        ]
      : []),
    `------------------------------------------------------------`,
    ``,
  ];

  for (const m of sortedMessages) {
    const tag = m.isBot ? ' [BOT]' : m.isStaff ? ' [STAFF]' : '';
    const body = m.content?.trim() || (m.embeds?.length ? '[Embed]' : '[No text]');
    textLines.push(`[${formatTs(m.createdAt)}] ${m.authorName}${tag}: ${body}`);
    if (m.embeds?.length) {
      for (const e of m.embeds) {
        const parts = [e.title, e.description].filter(Boolean).join(' — ');
        if (parts) textLines.push(`  > Embed: ${parts}`);
      }
    }
    if (m.attachments?.length) {
      for (const url of m.attachments) {
        textLines.push(`  > Attachment: ${url}`);
      }
    }
  }

  if (params.includeInternalNotes && ticket.notes?.length) {
    textLines.push('', '--- INTERNAL STAFF NOTES ---');
    for (const n of ticket.notes) {
      textLines.push(`[${formatTs(n.createdAt)}] ${n.authorName || 'Staff'}: ${n.content}`);
    }
  }

  const messageBlocks = sortedMessages
    .map((m) => {
      const badge = m.isBot
        ? '<span class="badge bot">BOT</span>'
        : m.isStaff
          ? '<span class="badge staff">STAFF</span>'
          : '';
      const contentHtml = m.content
        ? `<div class="msg-text">${escapeHtml(m.content).replace(/\n/g, '<br/>')}</div>`
        : '';
      const embedsHtml = (m.embeds || [])
        .map((e) => {
          const t = e.title ? `<div class="embed-title">${escapeHtml(e.title)}</div>` : '';
          const d = e.description
            ? `<div class="embed-desc">${escapeHtml(e.description).replace(/\n/g, '<br/>')}</div>`
            : '';
          return t || d ? `<div class="embed">${t}${d}</div>` : '';
        })
        .join('');
      const attachmentsHtml = (m.attachments || [])
        .map(
          (url) =>
            `<div class="attachment"><a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(url)}</a></div>`
        )
        .join('');

      return `<div class="msg">
        <div class="avatar">${escapeHtml((m.authorName || '?').slice(0, 2).toUpperCase())}</div>
        <div class="msg-body">
          <div class="msg-meta">
            <span class="author">${escapeHtml(m.authorName || 'User')}</span>
            ${badge}
            <span class="ts">${escapeHtml(formatTs(m.createdAt))}</span>
          </div>
          ${contentHtml}
          ${embedsHtml}
          ${attachmentsHtml}
        </div>
      </div>`;
    })
    .join('\n');

  const notesHtml =
    params.includeInternalNotes && ticket.notes?.length
      ? `<section class="notes">
          <h2>Internal Staff Notes (${ticket.notes.length})</h2>
          ${ticket.notes
            .map(
              (n) => `<div class="note">
                <div class="note-meta"><strong>${escapeHtml(n.authorName || 'Staff')}</strong> · ${escapeHtml(formatTs(n.createdAt))}</div>
                <div>${escapeHtml(n.content).replace(/\n/g, '<br/>')}</div>
              </div>`
            )
            .join('')}
        </section>`
      : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(guildName || 'Discord')} — Ticket #${numStr} Transcript</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #1e1f22; color: #dbdee1; line-height: 1.45; }
  .wrap { max-width: 920px; margin: 0 auto; padding: 24px 16px 48px; }
  .header { background: #2b2d31; border: 1px solid #3f4147; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
  .title { margin: 0 0 6px; font-size: 20px; color: #fff; }
  .subtitle { color: #949ba4; font-size: 13px; margin-bottom: 14px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; font-size: 12px; }
  .cell { background: #1e1f22; border-radius: 8px; padding: 10px 12px; border: 1px solid #35373c; }
  .cell-label { color: #949ba4; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 3px; }
  .cell-val { color: #f2f3f5; font-weight: 600; word-break: break-word; }
  .messages { background: #313338; border: 1px solid #3f4147; border-radius: 12px; padding: 12px 16px; }
  .msg { display: flex; gap: 12px; padding: 10px 4px; border-bottom: 1px solid #3a3c42; }
  .msg:last-child { border-bottom: none; }
  .avatar { width: 36px; height: 36px; border-radius: 50%; background: #5865f2; color: #fff; font-weight: 700; font-size: 13px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .msg-body { min-width: 0; flex: 1; }
  .msg-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 3px; flex-wrap: wrap; }
  .author { font-weight: 600; color: #fff; font-size: 14px; }
  .ts { color: #949ba4; font-size: 11px; }
  .badge { font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 4px; letter-spacing: .03em; }
  .badge.bot { background: #5865f2; color: #fff; }
  .badge.staff { background: #23a559; color: #fff; }
  .msg-text { font-size: 14px; color: #dbdee1; word-wrap: break-word; }
  .embed { margin-top: 6px; border-left: 4px solid #5865f2; background: #2b2d31; padding: 8px 12px; border-radius: 6px; font-size: 13px; }
  .embed-title { font-weight: 600; color: #fff; margin-bottom: 4px; }
  .embed-desc { color: #b5bac1; }
  .attachment { margin-top: 6px; font-size: 12px; }
  .attachment a { color: #00a8fc; text-decoration: none; }
  .notes { margin-top: 20px; background: #2b2d31; border: 1px solid #f59e0b55; border-radius: 12px; padding: 16px; }
  .notes h2 { margin: 0 0 10px; font-size: 14px; color: #fbbf24; }
  .note { background: #1e1f22; border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; font-size: 13px; }
  .note-meta { color: #949ba4; font-size: 11px; margin-bottom: 4px; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <h1 class="title">${escapeHtml(guildName || 'Discord')} — Ticket #${numStr}</h1>
      <div class="subtitle">${escapeHtml(ticket.subject || 'Support Request')}</div>
      <div class="grid">
        <div class="cell"><div class="cell-label">Opened By</div><div class="cell-val">${escapeHtml(ticket.ownerUsername || ticket.ownerId)}</div></div>
        <div class="cell"><div class="cell-label">Category</div><div class="cell-val">${escapeHtml(ticket.category)}</div></div>
        <div class="cell"><div class="cell-label">Priority</div><div class="cell-val">${escapeHtml(ticket.priority || 'NORMAL')}</div></div>
        <div class="cell"><div class="cell-label">Status</div><div class="cell-val">${escapeHtml(ticket.status)}</div></div>
        <div class="cell"><div class="cell-label">Created</div><div class="cell-val">${escapeHtml(formatTs(ticket.createdAt))}</div></div>
        <div class="cell"><div class="cell-label">Closed</div><div class="cell-val">${escapeHtml(formatTs(ticket.closedAt))}</div></div>
        ${ticket.closedByUsername ? `<div class="cell"><div class="cell-label">Closed By</div><div class="cell-val">${escapeHtml(ticket.closedByUsername)}</div></div>` : ''}
        ${ticket.closeReason ? `<div class="cell"><div class="cell-label">Close Reason</div><div class="cell-val">${escapeHtml(ticket.closeReason)}</div></div>` : ''}
      </div>
      ${
        ticket.formAnswers?.length
          ? `<div style="margin-top:12px;display:grid;gap:8px;">
              ${ticket.formAnswers
                .map(
                  (a) =>
                    `<div class="cell"><div class="cell-label">${escapeHtml(a.label)}</div><div class="cell-val">${escapeHtml(a.value).replace(/\n/g, '<br/>')}</div></div>`
                )
                .join('')}
            </div>`
          : ''
      }
    </div>
    <div class="messages">
      ${messageBlocks || '<div style="color:#949ba4;padding:12px;">No messages recorded in this ticket.</div>'}
    </div>
    ${notesHtml}
  </div>
</body>
</html>`;

  return {
    html,
    text: textLines.join('\n'),
    messageCount: sortedMessages.length,
  };
}
