import type { LocalKnowledgeDoc, LocalProduct } from './localStore.js';
// New installations contain no knowledge base, product catalog, or customer records.
export const KB_V2_DOCUMENTS: LocalKnowledgeDoc[] = [];
export const KB_V2_PRODUCTS: LocalProduct[] = [];
export function migrateKnowledgeToV2(existingDocs: LocalKnowledgeDoc[] = []): LocalKnowledgeDoc[] {
  return existingDocs.map((doc) => ({ ...doc }));
}
