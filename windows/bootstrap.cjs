/* Portable runtime entry point. No dependency on an installed Node.js or pnpm. */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const packageRoot = path.resolve(__dirname, '..');
const appRoot = path.join(__dirname, 'app');
const dataRoot = path.resolve(process.env.BOT_SERVER_DATA_DIR || path.join(packageRoot, 'Data'));
const appRequire = createRequire(path.join(appRoot, 'package.json'));
fs.mkdirSync(dataRoot, { recursive: true });
appRequire('dotenv').config({ path: path.join(dataRoot, 'config.env'), quiet: true });
Object.assign(process.env, {
  NODE_ENV: 'production',
  HOST: '127.0.0.1',
  PORT: process.env.BOT_API_PORT || '3000',
  BOT_CONTROL_PORT: process.env.BOT_BOT_PORT || '3002',
  LOCAL_STORE_PATH: path.join(dataRoot, 'local_store.json'),
  NEXT_TELEMETRY_DISABLED: '1',
});
process.env.API_URL = `http://localhost:${process.env.PORT}`;
process.chdir(appRoot);
const mode = process.argv[2];
let activeModule;
let shuttingDown = false;
if (['api', 'bot', 'dashboard'].includes(mode)) {
  process.stdin.setEncoding('utf8');
  let input = '';
  process.stdin.on('data', async (chunk) => {
    input += chunk;
    if (!input.includes('\n') || shuttingDown) return;
    const command = input.trim();
    input = '';
    if (command !== 'shutdown') return;
    shuttingDown = true;
    try {
      const db = appRequire('@discord-ai/db');
      if (mode === 'bot') {
        appRequire('./apps/bot/dist/voice/voiceSessionManager.js').voiceSessionManager.leaveChannel(
          'manual'
        );
      }
      db.localStore.updateData(() => {}); // Flush deferred changes before process teardown.
      if (mode === 'bot') await activeModule?.client?.destroy();
      await db.prisma.$disconnect();
    } catch {
      /* The launcher's job object is the final cleanup fallback. */
    }
    process.exit(0);
  });
}

async function verify(requireCredentials) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('This package requires 64-bit Windows 10/11 or Windows Server 2016+.');
  for (const file of [
    'apps/api/dist/index.js',
    'apps/bot/dist/index.js',
    'apps/dashboard/.next/BUILD_ID',
  ]) {
    if (!fs.existsSync(path.join(appRoot, file)))
      throw new Error(`Missing packaged file: ${file}. Extract the entire ZIP first.`);
  }
  if (requireCredentials) {
    const invalid = [];
    if (!process.env.DISCORD_TOKEN || /your_.*token|placeholder/i.test(process.env.DISCORD_TOKEN))
      invalid.push('DISCORD_TOKEN');
    if (!/^\d{15,22}$/.test(process.env.DISCORD_CLIENT_ID || '')) invalid.push('DISCORD_CLIENT_ID');
    if (!/^[a-f\d]{64}$/i.test(process.env.ENCRYPTION_KEY || ''))
      invalid.push('ENCRYPTION_KEY (64 hexadecimal characters)');
    if ((process.env.JWT_SECRET || '').length < 16) invalid.push('JWT_SECRET');
    if (invalid.length)
      throw new Error(`Complete these settings in Data\\config.env: ${invalid.join(', ')}`);
  }
  const { OpusEncoder } = appRequire('@discordjs/opus');
  const codec = new OpusEncoder(48000, 2);
  if (codec.decode(codec.encode(Buffer.alloc(3840))).length !== 3840)
    throw new Error('Voice codec self-test failed.');
  const { generateDependencyReport } = appRequire('@discordjs/voice');
  if (!generateDependencyReport().includes('@discordjs/opus:'))
    throw new Error('Native voice codec is unavailable.');
  const prisma = new (appRequire('@prisma/client').PrismaClient)();
  await prisma.$disconnect();
  appRequire('next/package.json');
  appRequire('@discord-ai/ai');
  appRequire('@discord-ai/integrations');
  console.log(
    'Portable runtime verified: Node, API, dashboard, Prisma, native Opus, and Discord voice.'
  );
}

(async () => {
  if (mode === 'verify' || mode === 'validate') return verify(mode === 'validate');
  if (mode === 'api')
    return import(pathToFileURL(path.join(appRoot, 'apps/api/dist/index.js')).href);
  if (mode === 'bot') {
    activeModule = appRequire('./apps/bot/dist/index.js');
    return;
  }
  if (mode === 'dashboard') {
    process.chdir(path.join(appRoot, 'apps/dashboard'));
    process.argv = [
      process.execPath,
      appRequire.resolve('next/dist/bin/next'),
      'start',
      '-H',
      '127.0.0.1',
      '-p',
      process.env.BOT_DASHBOARD_PORT || '3001',
    ];
    return appRequire('next/dist/bin/next');
  }
  throw new Error('Unknown portable service.');
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
