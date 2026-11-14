import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LedgerStore } from '../src/main/ledger/store';
import { createMissionService, type MissionService } from '../src/main/mission/service';
import { writeVibesConfig } from '../src/main/roles/config-writer';
import type { RolesConfigInput } from '@shared/channels';

/**
 * Useful qwenr role-matrix dogfood: write PromptOS restore notes into the real
 * prompt-os-desktop workspace (does not delete the workspace afterward).
 *
 *   VIBES_LIVE=1 VIBES_LIVE_QWENR_PROMPTOS=1 npm test -- tests/live-qwenr-promptos.e2e.test.ts
 */

const ENABLED = process.env.VIBES_LIVE === '1' && process.env.VIBES_LIVE_QWENR_PROMPTOS === '1';
const QWENR_ORIGIN = (process.env.VIBES_LIVE_QWENR_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const WORKSPACE =
  process.env.VIBES_LIVE_PROMPTOS_PATH
  || 'C:/Users/steph/Documents/development/prompt-os-desktop';
const VIBES_CHECKOUT = process.env.VIBES_PATH || 'C:/Users/steph/Documents/development/vibes';
const OUT_REL = 'docs/RESTORE-FROM-215.md';
const MISSION_TIMEOUT_MS = 12 * 60_000;

const REQUEST = [
  'Create ONLY the file docs/RESTORE-FROM-215.md in this workspace.',
  'Document how to restore PromptOS onto DevHost 192.168.5.215 from',
  '/mnt/sda5/server_backup/projects/prompt-os (Go binary tree) and',
  '/mnt/sda5/server_backup/projects/prompt-os-desktop (Python/uv desktop tree).',
  'Note that the local Windows desktop checkout may have no git commits yet,',
  'and that live /home/stephen/projects/ may not currently contain prompt-os.',
  'List SoT candidates (server_backup vs GitHub remote vs local desktop) and a short',
  'verify checklist (health/typecheck/tests as applicable).',
  'Do not SSH, do not modify any other files, keep the mission to at most 3 tasks.',
].join(' ');

function qwenrRoles(): RolesConfigInput {
  const key = (process.env.VIBES_LIVE_API_KEY ?? '').trim();
  const role = (model: string) => ({
    baseUrl: QWENR_ORIGIN,
    model,
    contextWindow: '65536',
    apiKey: key,
  });
  // Executor pins qwen3.8-max: auto:coder often lands on kimi-k3.1-pro free lane,
  // which 400'd on the vibes tool/agent chat loop in the first dogfood pass.
  return {
    default: role('qwen3.8-max'),
    planner: role('auto:coord'),
    executor: role('qwen3.8-max'),
    reviewer: role('auto:qa'),
    triage: role('auto:ops'),
  };
}

function prepareWorkspace(input: RolesConfigInput): void {
  writeVibesConfig(WORKSPACE, input);
  const configPath = path.join(WORKSPACE, '.vibes', 'config.json');
  const current = JSON.parse(readFileSync(configPath, 'utf-8')) as Record<string, string>;
  Object.assign(current, {
    MEMORY_ENABLED: 'false',
    CODEX_ENABLED: 'false',
    AGENT_HOOKS: 'false',
    THINKING_MODE: 'enabled',
    MAX_STEPS: '16',
    MAX_CONCURRENT_TASKS: '1',
    ENABLE_REVIEWER: 'true',
    ENABLE_ADVERSARIAL_AUDIT: 'false',
    ENABLE_DOUBLE_CHECK_COMPLETION: 'true',
    YOLO_MODE: 'true',
  });
  writeFileSync(configPath, JSON.stringify(current, null, 2) + '\n', 'utf-8');
  mkdirSync(path.join(WORKSPACE, 'docs'), { recursive: true });
}

async function waitForMissionRow(
  store: LedgerStore,
  request: string,
  timeoutMs: number,
  afterMs: number,
): Promise<{ status: string; detail?: string }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const snap = await store.snapshot();
    const rows = snap.entries
      .filter((e) => e.title === request && e.kind === 'mission' && (e.updatedAt ?? 0) >= afterMs)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const row = rows[0];
    if (row && (row.status === 'done' || row.status === 'failed')) return row;
    if (Date.now() > deadline) {
      throw new Error(`mission row never reached a terminal status (last: ${row?.status ?? 'absent'})`);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

describe.runIf(ENABLED)('live qwenr → prompt-os restore doc', () => {
  beforeAll(async () => {
    expect(existsSync(WORKSPACE), `workspace missing: ${WORKSPACE}`).toBe(true);
    expect(existsSync(VIBES_CHECKOUT), `vibes checkout missing: ${VIBES_CHECKOUT}`).toBe(true);
    const res = await fetch(`${QWENR_ORIGIN}/v1/models`, { signal: AbortSignal.timeout(8000) }).catch((e: Error) => {
      throw new Error(`qwenr unreachable: ${QWENR_ORIGIN} — ${e.message}`);
    });
    expect(res.ok, `qwenr /v1/models → ${res.status}`).toBe(true);
  }, 20_000);

  it(
    'writes docs/RESTORE-FROM-215.md via planner/executor/reviewer on qwenr',
    async () => {
      prepareWorkspace(qwenrRoles());
      const userData = path.join(WORKSPACE, '.vibes', `live-qwenr-userdata-${Date.now()}`);
      mkdirSync(userData, { recursive: true });
      const store = new LedgerStore(userData);
      let service: MissionService | null = null;
      try {
        service = createMissionService({
          store,
          vibesPath: () => VIBES_CHECKOUT,
          userDataPath: userData,
        });
        const startedAt = Date.now();
        const result = await service.startMission({ request: REQUEST, workspaceRoot: WORKSPACE });
        expect(result.error, result.error).toBeUndefined();
        expect(result.started).toBe(true);

        const row = await waitForMissionRow(store, REQUEST, MISSION_TIMEOUT_MS, startedAt);
        expect(row.detail, `mission failed: ${row.detail}`).toContain('Mission completed');
        expect(row.status).toBe('done');

        const out = path.join(WORKSPACE, OUT_REL);
        expect(existsSync(out), `${OUT_REL} must exist`).toBe(true);
        const body = readFileSync(out, 'utf-8');
        expect(body.toLowerCase()).toMatch(/server_backup|192\.168\.5\.215|prompt-os/);
        expect(body.length).toBeGreaterThan(200);
      } finally {
        await service?.stopMission().catch(() => undefined);
      }
    },
    MISSION_TIMEOUT_MS + 60_000,
  );
});
