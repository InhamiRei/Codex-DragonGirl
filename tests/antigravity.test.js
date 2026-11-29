import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readAntigravitySnapshot } from '../src/core/antigravity.js';
import { Monitor } from '../src/main/monitor.js';
import { antigravityPrice } from '../src/shared/pricing.js';
import { dayKey } from '../src/shared/time.js';

test('Antigravity 费率按日期与实际型号匹配', () => {
  assert.equal(antigravityPrice('Gemini 4 Carbon (High)', '2026-11-30').input, 2);
  assert.equal(antigravityPrice('gemini-4-carbon-high', '2026-12-01').input, 4);
  assert.equal(antigravityPrice('Claude Opus 5.5 (Thinking)', '2026-11-29').cached, 0.20);
  assert.equal(antigravityPrice('MODEL_PLACEHOLDER_M530', '2026-11-29').output, 7.50);
  assert.equal(antigravityPrice('gemini-3.8-flash-medium', '2027-01-01').output, 7.50);
  assert.equal(antigravityPrice('Gemini 4 Neon', '2026-11-17'), null);
  assert.equal(antigravityPrice('Orchestrator (Neon)', '2026-11-29'), null);
});

test('Windows Antigravity 快照驱动额度、账本与通知，关闭后撤下汇总', {
  skip: process.platform !== 'win32',
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-antigravity-'));
  let codexReads = 0;
  const monitor = new Monitor(directory, { testMode: true, accountReader: () => { codexReads++; } });
  const file = path.join(monitor.antigravityHome, 'sidecar_data/gemini-companion/bridge/data/snapshot.json');
  const notices = [];
  monitor.on('notice', (notice) => notices.push(notice.event));
  const today = dayKey();
  const usage = [{ day: today, model: 'Claude Opus 4.6 (Thinking)', input: 1800, cache: 400, output: 250 }];
  const quota = [{ group: 'Gemini', window: '5 小时', remaining: 0.75, resetAt: Date.now() + 3600000 }];
  let stamp = Date.now() - 1;
  let currentRows = usage;
  async function publish({ active, rows = currentRows, updatedAt = Math.max(Date.now(), stamp + 1) }) {
    stamp = updatedAt;
    currentRows = rows;
    await fs.writeFile(file + '.tmp', JSON.stringify({ updatedAt, quota, usage: rows, active }));
    await fs.rename(file + '.tmp', file);
  }
  const running = { id: 'cascade-1', status: 'CASCADE_RUN_STATUS_RUNNING' };
  const complete = { id: running.id, terminationReason: 'TERMINAL_STEP_TYPE' };
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await publish({ active: complete });
    await monitor.start();
    assert.ok(!monitor.snapshot().instances.some((instance) => instance.provider === 'antigravity'));
    await monitor.saveSettings({ ...monitor.settings, antigravityEnabled: true, lowQuota: 0 });
    assert.equal((await monitor.refreshAll()).success, 1);
    const instance = () => monitor.snapshot().instances.find((item) => item.provider === 'antigravity');
    assert.equal(instance().taskState, 'complete');
    assert.equal(instance().quota.buckets[0].windows[0].remaining, 75);
    assert.equal(instance().quota.buckets[0].windows[0].resetsAt, quota[0].resetAt);
    const filter = { home: instance().id };
    const report = () => monitor.request('report', { filter });
    assert.equal((await report()).total, 2450);
    assert.equal(monitor.snapshot().today.homes[filter.home], 2450);
    assert.equal((await report()).requests, 0);
    assert.equal((await report()).aggregateRows, 1);
    assert.ok((await report()).cost > 0);
    assert.deepEqual(notices, []);

    await publish({ active: running });
    await monitor.refreshAll();
    assert.equal(instance().taskState, 'working');
    await publish({ active: { ...running, waitingForUser: true } });
    await monitor.refreshAll();
    assert.equal(instance().taskState, 'waiting');
    await publish({ active: complete, rows: [{ ...usage[0], output: 350 }] });
    await monitor.refreshAll();
    assert.equal(instance().taskState, 'complete');
    await monitor.refreshAll();
    assert.deepEqual(notices, ['approval', 'complete']);
    assert.equal((await report()).total, 2550);
    const rows = await monitor.request('rows', { filter });
    assert.equal(rows[0].input_tokens, 2200);
    assert.equal(rows[0].cached_input_tokens, 400);

    await publish({ active: running });
    await monitor.refreshAll();
    await publish({ active: { id: running.id, terminationReason: 'ERROR' } });
    await monitor.refreshAll();
    assert.equal(instance().taskState, 'error');
    for (let attempt = 0; notices.length < 3 && attempt < 30; attempt++) await delay(100);
    assert.deepEqual(notices, ['approval', 'complete', 'error']);
    assert.equal(codexReads, 0);

    await publish({ active: running, rows: [], updatedAt: Date.now() - 26000 });
    await assert.rejects(readAntigravitySnapshot(monitor.antigravityHome), /已过期/);
    assert.equal((await monitor.refreshAll()).failed, 1);
    assert.equal((await report()).total, 2550);
    await monitor.saveSettings({ ...monitor.settings, antigravityEnabled: false });
    assert.equal(instance(), undefined);
    assert.equal((await report()).total, 0);
  } finally {
    await monitor.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
