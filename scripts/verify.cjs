const { spawnSync } = require('node:child_process');

const pnpm = process.env.npm_execpath;
if (!pnpm) {
  console.error('Run verification with pnpm run verify.');
  process.exit(1);
}

for (const args of [
  // Unattended: never stop to ask before rebuilding node_modules.
  ['install', '--frozen-lockfile', '--config.confirmModulesPurge=false'],
  ['exec', 'turbo', 'lint', 'typecheck', 'test'],
]) {
  const result = spawnSync(process.execPath, [pnpm, ...args], { stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
