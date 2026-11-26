import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import crypto from 'node:crypto';

const release = path.resolve(
  process.argv[2] || fs.readFileSync('.runtime/latest-windows-release.txt', 'utf8').trim()
);
const runtime = path.join(release, 'Server/runtime/node.exe');
const bootstrap = path.join(release, 'Server/bootstrap.cjs');
const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-package-smoke-'));
fs.writeFileSync(
  path.join(isolated, 'config.env'),
  `DATABASE_URL=postgresql://test:test@127.0.0.1:1/test\nJWT_SECRET=${crypto.randomBytes(32).toString('hex')}\nENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}\n`
);
const req = createRequire(path.join(release, 'Server/app/package.json'));
req('@snazzah/davey'); // Load the native Discord encryption binding, not just its metadata.
for (const name of [
  '@discord-ai/ai',
  '@discord-ai/db',
  'next',
  '@discordjs/voice',
  '@discordjs/opus',
  '@prisma/client',
]) {
  const resolved = fs.realpathSync(req.resolve(name));
  if (path.relative(release, resolved).startsWith('..'))
    throw new Error(`Nonportable module: ${name}`);
}
console.log('All checked modules resolve inside the package.');
execFileSync(path.join(release, 'Discord AI Bot Server.exe'), ['--self-test'], {
  cwd: release,
  windowsHide: true,
});
console.log(fs.readFileSync(path.join(release, 'self-test.txt'), 'utf8').trim());

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return String(port);
}
const apiPort = await freePort(),
  dashboardPort = await freePort(),
  botPort = await freePort();
const children = [];
const env = {
  ...process.env,
  BOT_SERVER_DATA_DIR: isolated,
  BOT_API_PORT: apiPort,
  BOT_DASHBOARD_PORT: dashboardPort,
  BOT_BOT_PORT: botPort,
  GEMINI_API_KEY: '',
  GOOGLE_AI_API_KEY: '',
  OPENAI_API_KEY: '',
  DISCORD_TOKEN: '',
};
try {
  for (const mode of ['api', 'dashboard']) {
    const child = spawn(runtime, [bootstrap, mode], {
      cwd: release,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.output = '';
    child.stdout.on('data', (chunk) => {
      child.output += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      child.output += chunk.toString();
    });
    children.push(child);
  }
  for (const [index, url] of [
    [0, `http://127.0.0.1:${apiPort}/health`],
    [1, `http://127.0.0.1:${dashboardPort}/dashboard`],
  ]) {
    let response;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (children[index].exitCode !== null)
        throw new Error(`Packaged process exited: ${children[index].output.slice(-3000)}`);
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(1500) });
        if (response.ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!response?.ok)
      throw new Error(`Package health failed: ${url}\n${children[index].output.slice(-3000)}`);
    console.log(`Packaged ${index ? 'dashboard' : 'API'} healthy: HTTP ${response.status}.`);
  }
} finally {
  for (const child of children) {
    if (child.exitCode !== null) continue;
    const exited = once(child, 'exit');
    child.stdin.write('shutdown\n');
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
    if (child.exitCode === null) {
      child.kill();
      await exited;
    }
  }
}
console.log('Portable smoke test passed; no Discord login or real member actions were performed.');
