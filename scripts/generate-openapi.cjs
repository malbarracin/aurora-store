// Regenerates apps/api/openapi.json from the current code: the API writes it on startup.
// Needs `pnpm build` first, the variables of `.env.example` and PostgreSQL and Redis running.
// Fails if the API stops before writing the document or does not write it in time.
const { spawn } = require('node:child_process');
const { existsSync, readFileSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');

const apiDir = resolve(__dirname, '../apps/api');
const entry = resolve(apiDir, 'dist/main.js');
const target = resolve(apiDir, 'openapi.json');
const timeoutMs = 60_000;
const pollMs = 500;

if (!existsSync(entry)) {
  console.error('apps/api/dist/main.js not found: run pnpm build first.');
  process.exit(1);
}

// Without this, a stale versioned file would pass for a generated one.
rmSync(target, { force: true });

const api = spawn(process.execPath, [entry], { cwd: apiDir, stdio: ['ignore', 'inherit', 'inherit'] });
const startedAt = Date.now();
let finished = false;

function finish(code, message) {
  if (finished) return;
  finished = true;
  clearInterval(timer);
  api.kill();
  (code === 0 ? console.log : console.error)(message);
  process.exitCode = code;
}

// Returns the OpenAPI version once the file is complete; undefined while it is missing or half written.
function readVersion() {
  if (!existsSync(target)) return undefined;
  try {
    const version = JSON.parse(readFileSync(target, 'utf8')).openapi;
    return typeof version === 'string' ? version : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

const timer = setInterval(() => {
  const version = readVersion();
  if (version !== undefined) {
    if (version.startsWith('3.')) finish(0, `apps/api/openapi.json generated (OpenAPI ${version}).`);
    else finish(1, `apps/api/openapi.json has an unexpected OpenAPI version: ${version}.`);
  } else if (Date.now() - startedAt > timeoutMs) {
    finish(1, `The API did not write apps/api/openapi.json in ${timeoutMs / 1000} s.`);
  }
}, pollMs);

api.on('error', (error) => finish(1, `Could not start the API: ${error.message}`));
api.on('exit', (code) => finish(1, `The API stopped (exit code ${code}) before writing apps/api/openapi.json.`));
