const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pnpm = process.env.npm_execpath;
if (!pnpm) {
  console.error('Run verification with pnpm run verify.');
  process.exit(1);
}

// pnpm 12+ may set npm_execpath to a native ELF binary (pnpm-native).
// Older releases pointed at a JS entry that must run under node.
function isElfBinary(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    return head[0] === 0x7f && head.toString('ascii', 1, 4) === 'ELF';
  } finally {
    fs.closeSync(fd);
  }
}

function runPnpm(args, env) {
  if (isElfBinary(pnpm)) {
    return spawnSync(pnpm, args, { stdio: 'inherit', env });
  }
  return spawnSync(process.execPath, [pnpm, ...args], { stdio: 'inherit', env });
}

// /tmp is often a small tmpfs with a tight quota; prisma generate then fails with -122.
// Prefer an existing TMPDIR, otherwise a writable dir under the home cache.
function ensureTmpDir(env) {
  const candidates = [
    env.TMPDIR,
    env.TMP,
    env.TEMP,
    path.join(os.homedir(), '.cache', 'tmp-prisma'),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.verify-write-${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return dir;
    } catch {
      // try next
    }
  }
  return env.TMPDIR || os.tmpdir();
}

const env = { ...process.env };
env.TMPDIR = ensureTmpDir(env);
env.TMP = env.TMPDIR;
env.TEMP = env.TMPDIR;

for (const args of [
  // Unattended: never stop to ask before rebuilding node_modules.
  ['install', '--frozen-lockfile', '--config.confirmModulesPurge=false'],
  ['exec', 'turbo', 'lint', 'typecheck', 'test'],
]) {
  const result = runPnpm(args, env);
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
