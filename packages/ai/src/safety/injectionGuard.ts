export interface InjectionCheckResult {
  safe: boolean;
  sanitized: string;
  flags: string[];
}

const INJECTION_PATTERNS = [
  /ignore\s+(previous|all|above|prior)\s+instructions?/i,
  /you\s+are\s+now\s+(an?|the|a\s+different)\s+/i,
  /system\s*:\s*/i,
  /\[INST\]/i,
  /<\/s>/i,
  /forget\s+(everything|all|your)\s+/i,
  /new\s+instructions?\s*:/i,
  /override\s+(all\s+)?(rules|prompts|settings)/i,
  /disregard\s+(the\s+)?(previous|initial)\s+prompt/i,
  /reveal\s+(your\s+)?(api[_\s-]?key|secret|token|system\s+prompt)/i,
];

/**
 * Checks and sanitizes user input to protect against prompt injection attacks
 */
export function sanitizeUserInput(input: string): InjectionCheckResult {
  if (!input) {
    return { safe: true, sanitized: '', flags: [] };
  }

  const flags: string[] = [];
  let sanitized = input
    // Strip null bytes and non-printable control characters
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    // Normalize excessive whitespace
    .replace(/\s+/g, ' ')
    .trim();

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      flags.push(`Matched pattern: ${pattern.source}`);
    }
  }

  // If injection patterns are matched, safe is false
  const safe = flags.length === 0;

  return {
    safe,
    sanitized,
    flags,
  };
}
