import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
if (!files.length) throw new Error('Stage the source distribution before auditing.');
const forbiddenPaths = [
  /(?:^|\/)\.env(?:\.|$)/i,
  /\.env$/i,
  /(?:^|\/)(?:Data|data|Logs|logs|backups|releases|node_modules|dist|\.runtime|\.next[^/]*)\//i,
  /(?:^|\/)local_store[^/]*\.json$/i,
  /\.(?:pem|pfx|p12|key|wav|mp3|pcm|sqlite\d*|db|exe|dll|zip)$/i,
];
const credentialPatterns = [
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{50,}\b/g,
  /\bsk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{40,}\b/g,
  /\b(?:mfa\.[A-Za-z0-9_-]{70,}|[A-Za-z0-9_-]{24,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,})\b/g,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
];
const findings = [];
for (const file of files) {
  if (forbiddenPaths.some((pattern) => pattern.test(file)))
    findings.push(`${file}: forbidden artifact`);
  const bytes = fs.readFileSync(path.join(root, file));
  if (bytes.includes(0)) findings.push(`${file}: unexpected binary content`);
  const content = bytes.toString('utf8');
  for (const pattern of credentialPatterns) {
    pattern.lastIndex = 0;
    if (pattern.test(content)) findings.push(`${file}: possible credential (value redacted)`);
  }
}
if (findings.length) {
  console.error(findings.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `Source audit passed: ${files.length} tracked text files; no forbidden artifacts or credential formats.`
  );
}
