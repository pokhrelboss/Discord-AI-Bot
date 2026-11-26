import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform !== 'win32' || process.arch !== 'x64')
  throw new Error(
    'Build on Windows x64 with the same runtime used to compile native voice modules.'
  );
const tag = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
const release = path.join(root, 'releases', `Discord-AI-Bot-Server-win-x64-${tag}`);
fs.mkdirSync(path.join(root, '.runtime'), { recursive: true });
fs.writeFileSync(path.join(root, '.runtime', 'latest-windows-release.txt'), release);
const app = path.join(release, 'Server', 'app');
const runtime = path.join(release, 'Server', 'runtime');
const data = path.join(release, 'Data');
fs.mkdirSync(app, { recursive: true });
fs.mkdirSync(runtime, { recursive: true });
fs.mkdirSync(data, { recursive: true });
fs.mkdirSync(path.join(release, 'Logs'), { recursive: true });
const units = [
  'apps/api',
  'apps/bot',
  'apps/dashboard',
  ...fs.readdirSync(path.join(root, 'packages')).map((name) => `packages/${name}`),
];
const dependencies = {};
const resolvedPackages = new Map();

function locatePackage(req, name) {
  let current = path.dirname(fs.realpathSync(req.resolve(name)));
  for (;;) {
    const manifestPath = path.join(current, 'package.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (manifest.name === name) return { directory: current, manifest };
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`Cannot resolve package metadata for ${name}`);
    current = parent;
  }
}

for (const unit of units) {
  const manifestPath = path.join(root, unit, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const req = createRequire(manifestPath);
  for (const [name, requested] of Object.entries(manifest.dependencies || {})) {
    if (requested.startsWith('workspace:')) continue;
    const resolved = locatePackage(req, name);
    if (dependencies[name] && dependencies[name] !== resolved.manifest.version)
      throw new Error(`Conflicting runtime versions for ${name}`);
    dependencies[name] = resolved.manifest.version;
    resolvedPackages.set(name, resolved.directory);
  }
}
fs.writeFileSync(
  path.join(app, 'package.json'),
  JSON.stringify(
    { name: 'discord-ai-bot-portable-runtime', private: true, version: '1.0.0', dependencies },
    null,
    2
  )
);
console.log(
  `Installing ${Object.keys(dependencies).length} pinned production dependencies into a portable, physical node_modules tree...`
);
const npm = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
execFileSync(
  process.execPath,
  [npm, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
  { cwd: app, stdio: 'inherit', windowsHide: true }
);

for (const unit of units) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, unit, 'package.json'), 'utf8'));
  const destination = unit.startsWith('packages/')
    ? path.join(app, 'node_modules', ...manifest.name.split('/'))
    : path.join(app, unit);
  fs.mkdirSync(destination, { recursive: true });
  fs.copyFileSync(path.join(root, unit, 'package.json'), path.join(destination, 'package.json'));
  if (unit === 'apps/dashboard') {
    const build = path.join(root, unit, '.next');
    if (!fs.existsSync(path.join(build, 'BUILD_ID'))) throw new Error('Run pnpm build first.');
    fs.cpSync(build, path.join(destination, '.next'), {
      recursive: true,
      dereference: true,
      filter: (source) =>
        !path
          .relative(build, source)
          .split(path.sep)
          .some((part) => ['cache', 'trace', 'types'].includes(part)),
    });
    for (const file of ['next.config.mjs', 'public']) {
      if (fs.existsSync(path.join(root, unit, file)))
        fs.cpSync(path.join(root, unit, file), path.join(destination, file), {
          recursive: true,
          dereference: true,
        });
    }
  } else {
    fs.cpSync(path.join(root, unit, 'dist'), path.join(destination, 'dist'), {
      recursive: true,
      dereference: true,
    });
  }
}

// Prisma's generated client and the Opus addon are built for this exact Windows runtime.
const generated = path.resolve(resolvedPackages.get('@prisma/client'), '../../.prisma/client');
fs.cpSync(generated, path.join(app, 'node_modules', '.prisma', 'client'), {
  recursive: true,
  dereference: true,
});
fs.cpSync(
  path.join(resolvedPackages.get('@discordjs/opus'), 'prebuild'),
  path.join(app, 'node_modules', '@discordjs', 'opus', 'prebuild'),
  { recursive: true, dereference: true }
);
fs.copyFileSync(process.execPath, path.join(runtime, 'node.exe'));
const licenseUrl = `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`;
const licenseResponse = await fetch(licenseUrl);
if (!licenseResponse.ok)
  throw new Error(`Cannot download the bundled Node.js license (${licenseResponse.status}).`);
fs.writeFileSync(path.join(runtime, 'LICENSE.txt'), await licenseResponse.text());
fs.copyFileSync(
  path.join(root, 'windows', 'bootstrap.cjs'),
  path.join(release, 'Server', 'bootstrap.cjs')
);
fs.copyFileSync(path.join(root, 'windows', 'README.txt'), path.join(release, 'START HERE.txt'));

// New release packages contain no local credentials or database snapshots.
const csc = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe';
execFileSync(
  csc,
  [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.Net.Http.dll',
    `/out:${path.join(release, 'Discord AI Bot Server.exe')}`,
    path.join(root, 'windows', 'Launcher.cs'),
  ],
  { stdio: 'inherit', windowsHide: true }
);
execFileSync(
  path.join(runtime, 'node.exe'),
  [path.join(release, 'Server', 'bootstrap.cjs'), 'verify'],
  { cwd: release, stdio: 'inherit', windowsHide: true }
);
const links = [];
function inspect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) links.push(target);
    else if (entry.isDirectory()) inspect(target);
  }
}
inspect(release);
if (links.length) throw new Error(`Package contains ${links.length} nonportable filesystem links.`);
fs.writeFileSync(
  path.join(release, 'BUILD.json'),
  JSON.stringify(
    {
      builtAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      privateConfigurationIncluded: false,
      nodeSha256: crypto
        .createHash('sha256')
        .update(fs.readFileSync(process.execPath))
        .digest('hex'),
    },
    null,
    2
  )
);
console.log(`WINDOWS_RELEASE=${release}`);
const zip = `${release}.zip`;
const modernPowerShell = path.join(
  process.env.ProgramFiles || 'C:/Program Files',
  'PowerShell',
  '7',
  'pwsh.exe'
);
let archiveShell = fs.existsSync(modernPowerShell) ? modernPowerShell : 'powershell.exe';
if (!fs.existsSync(modernPowerShell)) {
  try {
    archiveShell = execFileSync('where.exe', ['pwsh.exe'], { encoding: 'utf8', windowsHide: true })
      .trim()
      .split(/\r?\n/)[0];
  } catch {
    /* Windows PowerShell remains the fallback. */
  }
}
execFileSync(
  archiveShell,
  [
    '-NoProfile',
    '-Command',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:BOT_ARCHIVE_SOURCE, $env:BOT_ARCHIVE_TARGET, [System.IO.Compression.CompressionLevel]::Fastest, $true)',
  ],
  {
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, BOT_ARCHIVE_SOURCE: release, BOT_ARCHIVE_TARGET: zip },
  }
);
fs.writeFileSync(
  `${zip}.sha256`,
  crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex') +
    '  ' +
    path.basename(zip) +
    '\n'
);
console.log(`WINDOWS_ZIP=${zip}`);
