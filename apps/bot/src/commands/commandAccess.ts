// Publish only member-facing commands. Internal handlers remain gated for cached interactions.
export const PUBLIC_SLASH_COMMANDS = [
  'ask',
  'help',
  'support',
  'products',
  'privacy',
  'ticket',
  'voice',
] as const;
const PUBLIC_SUBCOMMANDS: Record<string, readonly string[]> = {
  privacy: ['status', 'opt-in', 'opt-out', 'memory-opt-in', 'memory-opt-out', 'delete-data'],
  ticket: ['open', 'close', 'human'],
  voice: ['privacy', 'opt-in', 'opt-out'],
};

export function isPublicSlashCommand(name: string, subcommand?: string | null): boolean {
  if (!(PUBLIC_SLASH_COMMANDS as readonly string[]).includes(name)) return false;
  const allowed = PUBLIC_SUBCOMMANDS[name];
  return allowed ? Boolean(subcommand && allowed.includes(subcommand)) : !subcommand;
}

export const PRIVATE_BOT_INFORMATION_REPLY =
  'Bot configuration, runtime status, and AI model details are owner-only. Owner can check them in the dashboard. I can help you with Discord AI Bot products or support instead.';

export function isPrivateBotInformationRequest(text: string): boolean {
  return (
    /\/(?:config|models?|status)\b/i.test(text) ||
    /\b(?:your|bot(?:'s)?|bot(?:\s+ai)?(?:'s)?|server(?:'s)?)\s+(?:(?:current|internal|runtime|ai|live)\s+)*(?:config(?:uration)?|settings|status|models?|providers?|api\s*keys?|system\s*prompts?)\b/i.test(
      text
    ) ||
    /\b(?:what|which)\s+(?:(?:ai|live|language|llm)\s+)?(?:model|provider)\b.{0,50}\b(?:you|bot|bot)\b/i.test(
      text
    ) ||
    /\b(?:show|list|reveal|display|dump|check|see)\b.{0,30}\b(?:config(?:uration)?|system\s*prompt|(?:ai|language)\s+models?|runtime\s+status)\b/i.test(
      text
    )
  );
}
