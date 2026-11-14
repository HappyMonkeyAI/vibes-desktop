/**
 * Useful qwenr role-matrix dogfood against prompt-os-desktop.
 *
 *   node scripts/live-qwenr-promptos-restore.mjs
 *   # or: npx electron scripts/live-qwenr-promptos-restore.mjs
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const env = {
  ...process.env,
  VIBES_LIVE: '1',
  VIBES_LIVE_QWENR_PROMPTOS: '1',
  VIBES_LIVE_QWENR_URL: process.env.VIBES_LIVE_QWENR_URL || 'http://127.0.0.1:8787',
  VIBES_LIVE_PROMPTOS_PATH:
    process.env.VIBES_LIVE_PROMPTOS_PATH
    || 'C:/Users/steph/Documents/development/prompt-os-desktop',
  VIBES_PATH: process.env.VIBES_PATH || 'C:/Users/steph/Documents/development/vibes',
};

console.log(`qwenr=${env.VIBES_LIVE_QWENR_URL}`);
console.log(`workspace=${env.VIBES_LIVE_PROMPTOS_PATH}`);
console.log(`vibes=${env.VIBES_PATH}`);

const result = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['test', '--', 'tests/live-qwenr-promptos.e2e.test.ts'],
  { cwd: repoRoot, env, encoding: 'utf-8', shell: true },
);
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(result.status === null ? 1 : result.status);
