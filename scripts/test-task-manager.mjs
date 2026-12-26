import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const tempRoot = resolve(tmpdir());
const directory = await mkdtemp(join(tempRoot, 'medianest-task-manager-test-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await build({
    absWorkingDir: root,
    entryPoints: ['electron/taskManager.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: join(directory, 'taskManager.mjs'),
  });

  const tm = await import(pathToFileURL(join(directory, 'taskManager.mjs')));
  let shutdownCount = 0;
  tm.setShutdownExecutor(() => { shutdownCount += 1; }, 2, 0);

  // 1) Arming while idle waits for tasks and never shuts down immediately
  let state = tm.setAutoShutdownEnabled(true);
  assert.equal(state.armed, true);
  assert.equal(state.waitingForTasks, true);
  assert.equal(state.countdownSec, null);
  assert.equal(shutdownCount, 0);

  // 2) Starting a duplicate scan task marks it active & heavy
  tm.upsertBackgroundTask({ id: 'duplicate-scan', kind: 'duplicate', title: '重复视频查重', status: 'running', progress: 0.2 }, true);
  assert.equal(tm.hasActiveHeavyBackgroundTask(), true);
  assert.deepEqual(tm.getActiveBackgroundTaskTitles(), ['重复视频查重']);

  // 3) Canceling the only running task disarms auto-shutdown safely (no accidental shutdown)
  tm.upsertBackgroundTask({ id: 'duplicate-scan', kind: 'duplicate', title: '重复视频查重', status: 'canceled', progress: null }, true);
  state = tm.getAutoShutdownState();
  assert.equal(state.armed, false);
  assert.equal(state.countdownSec, null);
  assert.equal(shutdownCount, 0);

  // 4) Re-arm while running -> finish -> starts countdown -> new task cancels countdown -> finishes -> executes shutdown
  tm.upsertBackgroundTask({ id: 'duplicate-scan', kind: 'duplicate', title: '重复视频查重', status: 'running', progress: 0.5 }, true);
  state = tm.setAutoShutdownEnabled(true);
  assert.equal(state.armed, true);
  assert.equal(state.waitingForTasks, false);

  tm.upsertBackgroundTask({ id: 'duplicate-scan', kind: 'duplicate', title: '重复视频查重', status: 'completed', progress: 1 }, true);
  state = tm.getAutoShutdownState();
  assert.equal(state.countdownSec, 2, 'completing last task should start countdown');

  // New task arrives during countdown -> pauses countdown, stays armed
  tm.upsertBackgroundTask({ id: 'video-compress', kind: 'compress', title: '视频高画质压缩', status: 'running', progress: 0.1 }, true);
  state = tm.getAutoShutdownState();
  assert.equal(state.countdownSec, null, 'new task should pause active shutdown countdown');
  assert.equal(state.armed, true);

  // Cancel manually clears everything
  state = tm.cancelAutoShutdown();
  assert.equal(state.armed, false);
  assert.equal(state.countdownSec, null);

  // Arm and let 1s countdown expire -> executor called once
  tm.setShutdownExecutor(() => { shutdownCount += 1; }, 1, 0);
  tm.setAutoShutdownEnabled(true);
  tm.upsertBackgroundTask({ id: 'video-compress', kind: 'compress', title: '视频高画质压缩', status: 'completed', progress: 1 }, true);
  await sleep(1250);
  assert.equal(shutdownCount, 1, 'shutdown executor should fire after countdown expires');
  assert.equal(tm.getAutoShutdownState().armed, false);

  console.log('PASS task manager heavy-task tracking, duplicate kind, and auto-shutdown countdown state machine');
} finally {
  const target = relative(tempRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-task-manager-test-')) {
    throw new Error('Unexpected cleanup target');
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
