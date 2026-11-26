import { describe, it, expect } from 'vitest';
import {
  formatKnowledgeContext,
  RetrievedDocument,
  retrieveRelevantKnowledge,
  invalidateKnowledgeCache,
} from '@discord-ai/ai';
import { localStore } from '@discord-ai/db';

describe('Knowledge Retrieval & Context Injection', () => {
  it('never retrieves another server’s data or unapproved content', async () => {
    const original = localStore.getData().knowledgeDocuments;
    const doc = original[0]!;
    try {
      localStore.updateData((store) => {
        store.knowledgeDocuments = [
          {
            ...doc,
            id: 'private-other-server',
            guildId: 'other-server',
            title: 'Unique boundary example',
            content: 'Unique boundary example',
            status: 'PUBLISHED',
            visibility: 'public',
            approvalStatus: 'APPROVED',
          },
          {
            ...doc,
            id: 'pending-local',
            guildId: 'local-server',
            title: 'Unique boundary example',
            content: 'Unique boundary example',
            status: 'PUBLISHED',
            visibility: 'public',
            approvalStatus: 'PENDING',
          },
        ];
      });
      invalidateKnowledgeCache();
      expect(await retrieveRelevantKnowledge('local-server', 'Unique boundary example')).toEqual(
        []
      );
    } finally {
      localStore.updateData((store) => {
        store.knowledgeDocuments = original;
      });
      invalidateKnowledgeCache();
    }
  });
  it('formats retrieved knowledge documents into clean prompt context', () => {
    const docs: RetrievedDocument[] = [
      {
        id: 'doc_1',
        title: 'Billing & Refund Policy',
        content:
          'Subscriptions can be cancelled at any time from the account portal on example.com.',
        sourceUrl: 'https://example.com/refunds',
        score: 10,
      },
    ];

    const formatted = formatKnowledgeContext(docs);
    expect(formatted).toContain('Billing & Refund Policy');
    expect(formatted).toContain('https://example.com/refunds');
    expect(formatted).toContain('DOCUMENT 1');
  });

  it('handles empty knowledge retrieval gracefully without inventing facts', () => {
    const emptyDocs: RetrievedDocument[] = [];
    const formatted = formatKnowledgeContext(emptyDocs);
    expect(formatted).toContain('NO APPROVED KNOWLEDGE BASE ARTICLES MATCHED THIS QUERY');
  });
});
