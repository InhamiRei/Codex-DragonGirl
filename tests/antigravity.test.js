import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { antigravityUsageRows, readAntigravitySnapshot } from '../src/core/antigravity.js';
import { Ledger } from '../src/core/ledger.js';
import { Monitor } from '../src/main/monitor.js';
import { antigravityPrice } from '../src/shared/pricing.js';
import { dayKey, midnight } from '../src/shared/time.js';

test('Antigravity 费率按日期与实际型号匹配', () => {
  assert.equal(antigravityPrice('Gemini 4 Carbon (High)', '2026-11-30').input, 2);
  assert.equal(antigravityPrice('gemini-4-carbon-high', '2026-12-01').input, 4);
  assert.equal(antigravityPrice('Claude Opus 5.5 (Thinking)', '2026-11-29').cached, 0.20);
  assert.equal(antigravityPrice('MODEL_PLACEHOLDER_M530', '2026-11-29').output, 7.50);
  assert.equal(antigravityPrice('gemini-3.8-flash-medium', '2027-01-01').output, 7.50);
  assert.equal(antigravityPrice('Gemini 4 Neon', '2026-11-17'), null);
  assert.equal(antigravityPrice('Orchestrator (Neon)', '2026-11-29'), null);
});

test('Antigravity 日汇总按账本日界换价，并在未估算明细中说明原因', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-antigravity-pricing-'));
  const ledger = new Ledger(path.join(directory, 'usage.db'));
  const settings = { timezone: 'Asia/Shanghai' };
  const carbon = 'Gemini 4 Carbon (High)';
  const unknown = 'Orchestrator (Neon)';
  const usage = [
    { model: carbon, time: Date.parse('2026-11-09T12:00:00Z'), input: 60 },
    { model: carbon, time: Date.parse('2026-11-30T15:59:00Z'), input: 100 },
    { model: carbon, time: Date.parse('2026-11-30T16:00:00Z'), input: 250 },
    { model: unknown, time: Date.parse('2026-12-01T12:00:00Z'), input: 40 },
  ].map((row) => ({ ...row, cache: 0, output: 0 }));
  try {
    ledger.replaceAggregateRows(antigravityUsageRows('Antigravity', usage, settings));
    const report = ledger.report({}, settings);
    assert.equal(report.requests, 0);
    assert.equal(report.aggregateRows, 4);
    assert.equal(report.pricedTokens, 350);
    assert.deepEqual(report.unpriced, [
      { model: carbon, reason: 'price-period', tokens: 60, firstDay: '2026-11-09', lastDay: '2026-11-09' },
      { model: unknown, reason: 'missing-price', tokens: 40, firstDay: '2026-12-01', lastDay: '2026-12-01' },
    ]);
    const before = midnight('2026-11-30', settings.timezone);
    const after = midnight('2026-12-01', settings.timezone);
    assert.equal(ledger.report({ from: before, to: after }, settings).cost, 0.0002);
    assert.equal(ledger.report({ from: after }, settings).cost, 0.001);
  } finally {
    ledger.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Antigravity 按账本时区分日，切换时区后离线汇总和导出仍一致', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-antigravity-time-'));
  const ledger = new Ledger(path.join(directory, 'usage.db'));
  try {
    const model = 'Gemini 4 Carbon (High)';
    const rows = [
      { time: Date.parse('2026-11-29T15:55:00Z'), model, input: 100, cache: 0, output: 0 },
      { time: Date.parse('2026-11-29T16:05:00Z'), model, input: 250, cache: 0, output: 0 },
    ];
    ledger.replaceAggregateRows(antigravityUsageRows('Antigravity', rows, { timezone: 'UTC' }));
    assert.deepEqual(ledger.report({}, { timezone: 'UTC' }).daily, { '2026-11-29': 350 });
    const settings = { timezone: 'Asia/Shanghai' };
    assert.deepEqual(ledger.report({}, settings).daily, { '2026-11-29': 100, '2026-11-30': 250 });
    const from = midnight('2026-11-30', settings.timezone);
    const to = midnight('2026-12-01', settings.timezone);
    assert.equal(ledger.report({ from, to }, settings).total, 250);
    const exported = ledger.rows({ from, to }, settings);
    assert.equal(exported.length, 1);
    assert.equal(exported[0].thread, '2026-11-30');
    assert.equal(exported[0].time, from);
    assert.equal(exported[0].total_tokens, 250);
    assert.equal(ledger.rows({ thread: '2026-11-30' }, settings).length, 1);
  } finally {
    ledger.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Antigravity sidecar 标记预热和失效缓存，完整快照保留 UTC 时间', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-antigravity-bridge-'));
  const dataDir = path.join(directory, 'sidecar_data/gemini-companion/bridge/data');
  const summaries = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [
    String(index), { stepCount: 1, lastModifiedTime: '2026-11-29T22:00:00.000Z' },
  ]));
  const times = ['2026-11-29T15:55:26.000Z', '2026-11-29T16:05:12.000Z'];
  let remainingAvailable = false;
  const server = createServer(async (request, response) => {
    let value = {};
    if (request.url.endsWith('/GetAllCascadeTrajectories')) {
      value = { trajectorySummaries: summaries };
    } else if (request.url.endsWith('/GetCascadeTrajectory')) {
      let body = '';
      for await (const chunk of request) body += chunk;
      const { cascadeId } = JSON.parse(body);
      if (!remainingAvailable && Number(cascadeId) >= 6) {
        response.writeHead(503).end();
        return;
      }
      const metadata = {
        createdAt: times[Number(cascadeId) % 2],
        modelUsage: { model: 'MODEL_TEST', inputTokens: 100, cacheReadTokens: 20, outputTokens: 10 },
      };
      value = { trajectory: summaries[cascadeId].stepCount === 1 ? { steps: [{ metadata }] } : {} };
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  });
  const ready = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await ready;
  const entry = fileURLToPath(new URL('../integrations/antigravity/gemini-companion/sidecars/bridge/main.mjs', import.meta.url));
  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${server.address().port}`,
      ANTIGRAVITY_CSRF_TOKEN: 'fixture',
      ANTIGRAVITY_EXECUTABLE_DATA_DIR: dataDir,
    },
    stdio: 'ignore',
    windowsHide: true,
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  });

  async function waitForSnapshot(predicate) {
    const file = path.join(dataDir, 'snapshot.json');
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const content = await fs.readFile(file, 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      const snapshot = JSON.parse(content);
      if (snapshot && predicate(snapshot)) return snapshot;
      await delay(50);
    }
    assert.fail('sidecar 未生成预期快照');
  }

  await waitForSnapshot((snapshot) => snapshot.usageComplete === false && snapshot.usageSessions === 6);
  assert.equal((await readAntigravitySnapshot(directory)).usage, null);
  remainingAvailable = true;
  const complete = await waitForSnapshot((snapshot) => snapshot.usageComplete === true);
  const { usage } = await readAntigravitySnapshot(directory);
  assert.deepEqual(usage.map(({ time }) => time).sort(), times.map((time) => Math.floor(Date.parse(time) / 60000) * 60000));
  assert.equal(usage.reduce((sum, row) => sum + row.input, 0), 1200);

  summaries['0'].stepCount = 2;
  await waitForSnapshot((snapshot) => snapshot.updatedAt > complete.updatedAt && snapshot.usageComplete === false
    && snapshot.usageSessions === snapshot.recentSessions);
  assert.equal((await readAntigravitySnapshot(directory)).usage, null);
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
  const time = Date.now();
  const model = 'Claude Opus 4.6 (Thinking)';
  const usage = (output = 250, at = time) => {
    const counts = { input: 1800, cache: 400, output };
    return [{ day: dayKey(at), model, ...counts, buckets: [{ time: at, ...counts }] }];
  };
  const quota = [{ group: 'Gemini', window: '5 小时', remaining: 0.75, resetAt: Date.now() + 3600000 }];
  const completeUsage = { usageComplete: true, usageSessions: 1, recentSessions: 1 };
  let stamp = Date.now() - 1;
  let currentRows = usage();
  async function publish({
    active, rows = currentRows, coverage = completeUsage, updatedAt = Math.max(Date.now(), stamp + 1),
  }) {
    stamp = updatedAt;
    currentRows = rows;
    await fs.writeFile(file + '.tmp', JSON.stringify({ updatedAt, quota, usage: rows, active, ...coverage }));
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

    quota[0].remaining = 0.7;
    await publish({ active: running, rows: usage(1), coverage: { usageSessions: 6, recentSessions: 12 } });
    assert.equal((await monitor.refreshAll()).success, 1);
    assert.equal(instance().taskState, 'working');
    assert.equal(instance().quota.buckets[0].windows[0].remaining, 70);
    assert.equal((await report()).total, 2450);
    await publish({
      active: { ...running, waitingForUser: true }, rows: [],
      coverage: { usageComplete: false, usageSessions: 12, recentSessions: 12 },
    });
    await monitor.refreshAll();
    assert.equal(instance().taskState, 'waiting');
    assert.equal((await report()).total, 2450);
    await publish({ active: complete, rows: usage(350) });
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

    await publish({ active: null, rows: [], coverage: { usageComplete: true, usageSessions: 0, recentSessions: 0 } });
    await monitor.refreshAll();
    assert.equal((await report()).total, 0);

    const fourDaysAgo = time - 4 * 86400000;
    await publish({ active: null, rows: [...usage(350), ...usage(250, fourDaysAgo)] });
    await monitor.refreshAll();
    assert.equal((await report()).total, 5000);
    await publish({ active: running, rows: [], updatedAt: Date.now() - 26000 });
    await assert.rejects(readAntigravitySnapshot(monitor.antigravityHome), /已过期/);
    assert.equal((await monitor.refreshAll()).failed, 1);
    assert.equal((await report()).total, 5000);
    await monitor.saveSettings({ ...monitor.settings, retentionDays: 1 });
    assert.equal((await report()).total, 2550);
    assert.equal((await monitor.request('rows', { filter })).length, 1);
    await monitor.saveSettings({ ...monitor.settings, antigravityEnabled: false });
    assert.equal(instance(), undefined);
    assert.equal((await report()).total, 0);
  } finally {
    await monitor.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
