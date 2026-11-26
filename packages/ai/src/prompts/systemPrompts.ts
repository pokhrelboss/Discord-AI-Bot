// Prompt content is supplied by the operator at runtime; no bundled persona or system prompts.
export type HumorLevel = 'neutral' | 'balanced' | 'playful';
export type ReplyLength = 'short' | 'balanced' | 'detailed';
export const PROMPTS = {
  CASUAL_COMPANION: '',
  COMMUNITY_RESPONDER: '',
  SUPPORT_ASSISTANT: '',
  CATALOG_ASSISTANT: '',
  STAFF_COPILOT: '',
  VOICE_COMPANION: '',
  MODERATION_CLASSIFIER: '',
};
export type EditablePromptKey = keyof typeof PROMPTS;
export function getPromptWithOverride(
  key: EditablePromptKey,
  overrides?: Record<string, string> | null
): string {
  return overrides?.[key]?.trim() || '';
}
export function buildStyleInstruction(
  _humorLevel?: HumorLevel,
  _replyLength?: ReplyLength
): string {
  return '';
}
export const BOT_PERSONA = '';
export function buildPersonaInstruction(_userId?: string | null): string {
  return '';
}
