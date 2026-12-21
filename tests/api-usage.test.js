import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { normalizeApiUsage, readApiUsage } from '../src/core/api-usage.js';
import { ApiUsageSources } from '../src/core/api-usage-sources.js';
import { normalizeQuota } from '../src/core/quota.js';
import { apiMetricLabel, apiUsageBubbleText, apiUsageLabel } from '../src/shared/api-usage-display.js';
import { languageFor, languageOptions } from '../src/core/locales.js';
import { defaultCatalog, useLanguage } from '../src/shared/i18n.js';

const now = Date.UTC(2026, 11, 14, 7);

// 响应经真实的 JSON 流读取，测试不向模拟来源以外的地址发送请求。
function json(value) {
  return new Response(JSON.stringify(value));
}

// 中转站模板覆盖带 /v1 的地址、余额与额度上限，以及两种不同的授权方式。
test('Sub2API 和 New API 使用各自的查询协议并保留明确的零值', async () => {
  const relay = normalizeApiUsage({ type: 'sub2api', url: 'https://relay.example.test/gateway/v1/' });
  const a = await readApiUsage(relay, 'relay-access', { now, fetch: (url, request) => {
    assert.equal(url, 'https://relay.example.test/gateway/v1/usage');
    assert.equal(request.headers.Authorization, 'Bearer relay-access');
    assert.equal(request.redirect, 'error');
    assert.equal(request.credentials, 'omit');
    return json({ isValid: true, mode: 'balance', balance: 0, unit: 'usd' });
  } });
  assert.deepEqual(a.metrics, [{ kind: 'balance', value: 0, unit: 'usd', scope: 'account' }]);

  const b = await readApiUsage(relay, 'relay-access', { now, fetch: () => json({ quota: { used: 12, limit: 20, remaining: 8 } }) });
  assert.deepEqual(b.metrics.map(({ kind, value }) => [kind, value]), [['remaining', 8], ['used', 12], ['limit', 20]]);
  assert.ok(b.metrics.every(({ scope }) => scope === 'key'));
  const subscription = await readApiUsage(relay, 'relay-access', { now, fetch: () => json({ remaining: 5,
    subscription: { daily_limit_usd: 10, daily_usage_usd: 5, weekly_limit_usd: 60, weekly_usage_usd: 9 },
    rate_limits: [{ window: '5h', remaining: 4, limit: 10 }], usage: { today: { total_tokens: 80, requests: 10 } } }) });
  assert.deepEqual(subscription.metrics.map(({ kind, value, window }) => [kind, value, window]), [
    ['remaining', 5, 'subscription'], ['used', 5, '1d'], ['limit', 10, '1d'], ['used', 9, '7d'], ['limit', 60, '7d'],
    ['remaining', 4, '5h'], ['limit', 10, '5h'], ['tokens', 80, 'today'], ['requests', 10, 'today'],
  ]);

  const newApi = normalizeApiUsage({ type: 'new-api', url: 'https://new.example.test/v1', userId: '42', divisor: '1000', unit: 'CNY' });
  const c = await readApiUsage(newApi, 'account-access', { now, fetch: (url, request) => {
    assert.equal(url, 'https://new.example.test/api/user/self');
    assert.equal(request.headers.Authorization, 'Bearer account-access');
    assert.equal(request.headers['New-Api-User'], '42');
    return json({ success: true, data: { quota: 1500, used_quota: 250 } });
  } });
  assert.deepEqual(c.metrics, [{ kind: 'balance', value: 1.5, unit: 'CNY', scope: 'account' },
    { kind: 'used', value: 0.25, unit: 'CNY', scope: 'account' }]);
});

// 普通调用密钥无需站点用户 ID，额度与可选钱包各自保留原始点数。
test('New API 调用 Key 通过专用地址查询，明确区分 Key 用量、上限和账户余额', async () => {
  const config = normalizeApiUsage({ type: 'new-api-key', url: 'https://example.test/team/v1/', userId: '999' });
  assert.equal(config.userId, undefined);
  const data = { object: 'token_usage', unlimited_quota: false, total_available: 0, total_used: '2500', total_granted: 2500,
    user_quota: { total_available: 6000, total_used: 13000 } };
  const reading = await readApiUsage(config, 'sk-test', { now, fetch: (url, request) => {
    assert.equal(url, 'https://example.test/team/api/usage/token/');
    assert.equal(request.headers.Authorization, 'Bearer sk-test');
    assert.equal(request.headers['New-Api-User'], undefined);
    assert.equal(request.redirect, 'error');
    return json({ code: true, data });
  } });
  assert.deepEqual(reading.metrics.map(({ scope, kind, value, unit }) => [scope, kind, value, unit]), [
    ['key', 'remaining', 0, 'points'], ['key', 'used', 2500, 'points'], ['key', 'limit', 2500, 'points'],
    ['account', 'balance', 6000, 'points'], ['account', 'used', 13000, 'points'],
  ]);
  assert.match(apiUsageBubbleText({ reading }), /Key.*0 点.*账户.*6,000 点/);
  const converted = normalizeApiUsage({ ...config, divisor: '1000', unit: 'JPY' });
  const limited = await readApiUsage(converted, 'sk-test', { now, fetch: () => json({ success: true,
    data: { ...data, user_quota: undefined, total_available: 3000, total_granted: 5500 } }) });
  assert.deepEqual(limited.metrics.map(({ value, unit }) => [value, unit]), [[3, 'JPY'], [2.5, 'JPY'], [5.5, 'JPY']]);
  for (const invalid of [{ divisor: '500' }, { unit: 'GBP' }, { divisor: '-1', unit: 'EUR' }, { divisor: '0x10', unit: 'GBP' }])
    assert.throws(() => normalizeApiUsage({ ...config, ...invalid }), { kind: 'conversion' });
});

// 无限 Key 的总量和剩余量可能含占位零值，不能据此推断钱包有多少钱或已耗尽。
test('New API 无上限 Key 不展示占位零值，权限不足和接口未开放时不猜余额', async () => {
  const config = normalizeApiUsage({ type: 'new-api-key', url: 'https://example.test' });
  const data = { object: 'token_usage', unlimited_quota: true, total_granted: 0, total_available: 0, total_used: 42 };
  const read = (response) => readApiUsage(config, 'sk-test', { now, fetch: () => response });
  const result = await read(json({ code: true, data }));
  assert.deepEqual(result.metrics, [{ scope: 'key', kind: 'unlimited' }, { scope: 'key', kind: 'used', value: 42, unit: 'points' }]);
  const placeholder = await read(json({ success: true, data: { object: 'credit_summary', unlimited_quota: true, total_used: 0 } }));
  assert.deepEqual(placeholder.metrics, [{ scope: 'key', kind: 'unlimited' }]);
  const wallet = await read(json({ code: true, data: { ...data, user_quota: { total_available: -7 } } }));
  assert.match(apiUsageBubbleText({ reading: wallet }), /无限制.*账户.*-7 点/);
  for (const response of [{ code: false, data }, { success: false, data }, { code: true, data: {} },
    { code: true, data: { unlimited_quota: 'false', total_available: 0 } }])
    await assert.rejects(read(json(response)), { kind: 'data' });
  for (const [status, kind] of [[401, 'permissions'], [403, 'permissions'], [404, 'key-endpoint'],
    [405, 'key-endpoint'], [429, 'rate-limit'], [503, 'server']])
    await assert.rejects(read(new Response('private error text', { status })), { kind });
});

// 通用来源可选择站方实际支持的请求方法、认证位置与嵌套字段。
test('通用查询支持 JSON 路径和自定义认证，缺少字段时报告未知', async () => {
  const config = normalizeApiUsage({
    type: 'custom', url: 'https://site.example.test/my/usage?period=day&access=obsolete', method: 'POST', body: '{"detail":true}',
    balance: 'data.0.balance', used: 'data.0.spent', tokens: 'data.0.tokens', auth: 'query', authName: 'access', unit: 'CNY',
  });
  assert.equal(config.url, 'https://site.example.test/my/usage?period=day');
  const loaded = await readApiUsage(config, 'x+/=', { now, fetch: (url, request) => {
    assert.equal(new URL(url).searchParams.get('access'), 'x+/=');
    assert.equal(new URL(url).searchParams.get('period'), 'day');
    assert.equal(request.method, 'POST');
    assert.equal(request.body, '{"detail":true}');
    assert.equal(request.headers.Authorization, undefined);
    return json({ data: [{ balance: '-0.32', spent: '1.23', tokens: 12 }] });
  } });
  assert.deepEqual(loaded.metrics.map(({ kind, value }) => [kind, value]), [['balance', -0.32], ['used', 1.23], ['tokens', 12]]);
  await assert.rejects(readApiUsage(config, 'X', { now, fetch: () => json({ data: [{ balance: null, spent: '' }] }) }), { kind: 'data' });
  await assert.rejects(readApiUsage(config, 'X-secret', { now, fetch: () => { throw new Error('secret X-secret'); } }), (error) => {
    assert.equal(error.kind, 'connection');
    assert.doesNotMatch(error.message, /X-secret/);
    return true;
  });
  for (const url of ['file:///tmp/file', 'http://site.example.test', 'https://credential@site.example.test'])
    assert.throws(() => normalizeApiUsage({ ...config, url }), { kind: 'endpoint' });
});

// 官方管理员 Key 只发送给 OpenAI；两条报表共用项目和 UTC 计费范围，分页保留过滤条件。
test('OpenAI 报表汇总本月实际支出、Tokens 和请求，权限部分不足时保留另一项', async () => {
  const config = normalizeApiUsage({ type: 'openai', projectId: 'proj_demo', url: 'https://relay.example.test' });
  const called = [];
  const data = await readApiUsage(config, 'sk-admin-fixture', { now, fetch: (href, request) => {
    const url = new URL(href);
    called.push(url.pathname);
    assert.equal(url.origin, 'https://api.openai.com');
    assert.equal(url.searchParams.get('start_time'), String(Date.UTC(2026, 11, 1) / 1000));
    assert.equal(url.searchParams.get('project_ids'), 'proj_demo');
    assert.equal(request.headers.Authorization, 'Bearer sk-admin-fixture');
    if (url.pathname.endsWith('/completions'))
      return json({ data: [{ results: [{ input_tokens: 150, input_cached_tokens: 50, output_tokens: 50, num_model_requests: 2 }] }] });
    if (url.searchParams.get('page') === 'next')
      return json({ data: [{ results: [{ amount: { currency: 'usd', value: 0.02 } }] }], has_more: false });
    return json({ data: [{ results: [{ amount: { currency: 'usd', value: 0.1 } }] }], has_more: true, next_page: 'next' });
  } });
  assert.equal(data.period, '2026-12');
  assert.equal(data.partial, false);
  assert.equal(called.length, 3);
  assert.ok(Math.abs(data.metrics[0].value - 0.12) < 1e-12);
  assert.deepEqual(data.metrics.slice(1).map(({ kind, value }) => [kind, value]), [['tokens', 200], ['requests', 2]]);

  const partial = await readApiUsage(config, 'sk-admin-fixture', { now, fetch: (url) => url.includes('/costs')
    ? new Response('denied', { status: 403 }) : json({ data: [] }) });
  assert.equal(partial.partial, true);
  assert.deepEqual(partial.metrics.map(({ kind, value }) => [kind, value]), [['tokens', 0], ['requests', 0]]);

  // 异常行即使加总后为正也不能显示伪造的正常统计，费用报表仍可独立使用。
  const invalid = await readApiUsage(config, 'sk-admin-fixture', { now, fetch: (url) => url.includes('/costs')
    ? json({ data: [{ results: [{ amount: { value: '0.001', currency: 'usd' } }] }] })
    : json({ data: [{ results: [{ input_tokens: -1, output_tokens: 12, num_model_requests: 2.5 }] }] }) });
  assert.equal(invalid.partial, true);
  assert.deepEqual(invalid.metrics, [{ kind: 'cost', value: 0.001, unit: 'USD' }]);
});

// 原生 Codex 网关的月度金额可展示，滚动时间窗口和无限上限保持各自含义。
test('Codex 网关月消费与上限不会变成订阅百分比', () => {
  const quota = normalizeQuota({ rateLimits: { limitId: 'gateway', primary: null, secondary: null,
    individualLimit: { unit: 'usd', used: '5.25', limit: 'unlimited', resetsAt: 1800000000 }, spendControlReached: true } }, 'fixture', now);
  assert.deepEqual(quota.buckets[0].windows, []);
  assert.deepEqual(quota.gatewayUsage, { capturedAt: now, resetsAt: 1800000000000, reached: true,
    metrics: [{ kind: 'used', value: 5.25, unit: 'USD' }, { kind: 'unlimited' }] });
});

// 用隔离的替代密钥库验收来源的写入、重启恢复、隐私边界和迟到请求处理。
test('API 来源隔离凭据，换站点需重输密钥，删除时丢弃在途结果', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-api-usage-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const seal = async (text) => Buffer.from(text).toString('base64');
  const unseal = async (text) => Buffer.from(text, 'base64').toString('utf8');
  const id = 'a'.repeat(20), second = 'b'.repeat(20);
  const seen = [];
  const gate = Promise.withResolvers();
  const options = { seal, unseal, clock: () => now, fetch: (url, request) => {
    seen.push([url, request.headers.Authorization]);
    return url.includes('pending') ? gate.promise : json({ balance: 2.5 });
  } };
  const first = new ApiUsageSources(directory, options);
  await first.load();
  await Promise.all([
    first.save(id, { type: 'sub2api', url: 'https://relay.example.test/v1', secret: 'private-a' }),
    first.save(second, { type: 'sub2api', url: 'https://pending.example.test', secret: 'private-b' }),
  ]);
  assert.doesNotMatch(await fs.readFile(first.file, 'utf8'), /private-|example\.test/);
  await first.stop();

  const restored = new ApiUsageSources(directory, options);
  t.after(() => restored.stop());
  await restored.load();
  const editor = await restored.editor(id);
  assert.equal(editor.hasCredential, true);
  assert.equal(editor.config.url, 'https://relay.example.test/v1');
  assert.doesNotMatch(JSON.stringify(editor), /private-a/);
  await assert.rejects(restored.save(id, { type: 'sub2api', url: 'https://different.example.test' }), { kind: 'credential' });
  await assert.rejects(restored.save(id, { ...editor.config, url: 'https://relay.example.test/other/v1' }), { kind: 'credential' });
  await assert.rejects(restored.save(id, { ...editor.config, type: 'new-api-key' }), { kind: 'credential' });
  await restored.save(id, editor.config);
  await restored.refreshOne(id);
  assert.equal(restored.snapshot(id).reading.metrics[0].value, 2.5);
  assert.deepEqual(seen, [['https://relay.example.test/v1/usage', 'Bearer private-a']]);
  const inflight = restored.refreshOne(second);
  assert.equal(restored.refreshOne(second, true), inflight);
  await restored.remove(second);
  gate.resolve(json({ balance: 100 }));
  await inflight;
  assert.equal(restored.snapshot(second), null);
});

// 系统密钥库不可用时必须拒绝写入，现有密文可以由用户手动移除。
test('密钥库不可用时不降级存储或发起请求，不将系统错误详情传给界面', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-vault-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const id = 'c'.repeat(20);
  const fail = async () => { throw new Error('private vault detail'); };
  const fetch = t.mock.fn();
  const api = new ApiUsageSources(directory, { seal: fail, unseal: fail, fetch });
  t.after(() => api.stop());
  await assert.rejects(api.save(id, { type: 'new-api-key', url: 'https://new.example.test', secret: 'private-key' }),
    (error) => !error.message.includes('private') && error.message.includes('密钥库'));
  assert.deepEqual(await fs.readdir(directory), []);
  await fs.writeFile(api.file, JSON.stringify({ version: 1, sources: { [id]: { type: 'new-api-key', sealed: 'ciphertext' } } }));
  await api.load();
  await api.refreshOne(id);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(api.snapshot(id).error, 'storage');
  assert.deepEqual(await api.editor(id), { config: { type: 'new-api-key' }, hasCredential: false, locked: true });
  await api.remove(id);
  assert.deepEqual(JSON.parse(await fs.readFile(api.file, 'utf8')).sources, {});
});

// 旧版后台令牌和普通 Key 各自跨重启恢复，不会在模板切换时透传另一种凭据。
test('New API 两种配置跨重启独立恢复并隔离密钥', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-new-api-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const settings = {
    seal: async (data) => Buffer.from(data).toString('base64'),
    unseal: async (data) => Buffer.from(data, 'base64').toString(),
    fetch: async (url, request) => {
      const key = url.endsWith('/api/usage/token/');
      assert.equal(request.headers.Authorization, key ? 'Bearer sk-private' : 'Bearer user-private');
      return key ? json({ code: true, data: { unlimited_quota: true } }) : json({ success: true, data: { quota: 500000 } });
    },
  };
  const one = 'a'.repeat(20), two = 'b'.repeat(20), url = 'https://new.example.test/v1';
  const before = new ApiUsageSources(directory, settings);
  await before.save(one, { type: 'new-api-key', url, secret: 'sk-private' });
  // 旧版已经写入密文的默认换算必须按原值恢复。
  await before.save(two, { type: 'new-api', url, userId: '1', secret: 'user-private', divisor: 500000, unit: 'USD' });
  await before.stop();
  const after = new ApiUsageSources(directory, settings);
  t.after(() => after.stop());
  await after.load();
  await after.refresh([one, two]);
  assert.equal(after.snapshot(one).reading.metrics[0].kind, 'unlimited');
  assert.deepEqual(after.snapshot(two).reading.metrics[0], { kind: 'balance', value: 1, unit: 'USD', scope: 'account' });
  assert.doesNotMatch(JSON.stringify([await after.editor(one), await after.editor(two), after.snapshot(one)]), /-private/);
  await assert.rejects(after.save(one, { type: 'new-api', url, userId: '1' }), { kind: 'credential' });
  await assert.rejects(after.save(two, { type: 'new-api-key', url }), { kind: 'credential' });
});

// 用可控时钟跨越 UTC 月初，旧账单保留月份并标明缓存，失败不能导致无限重试。
test('OpenAI 账期跨年立即重查，旧数据标记缓存，失败后退避', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-api-month-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let clock = Date.UTC(2026, 11, 31, 23, 59, 45), offline = false;
  const starts = [];
  const api = new ApiUsageSources(directory, {
    seal: async () => 'encrypted', clock: () => clock,
    fetch: async (url) => {
      starts.push(Number(new URL(url).searchParams.get('start_time')));
      return offline ? new Response(null, { status: 503 }) : json({ data: [] });
    },
  });
  t.after(() => api.stop());
  const id = 'c'.repeat(20);
  await api.save(id, { type: 'openai', secret: 'sk-admin-test' });
  await api.refreshOne(id);
  assert.equal(api.snapshot(id).stale, false);
  clock += 30000;
  offline = true;
  assert.equal(api.snapshot(id).stale, true);
  await api.refreshOne(id);
  assert.equal(api.snapshot(id).error, 'server');
  assert.match(apiUsageBubbleText(api.snapshot(id)), /2026-12 UTC.*上次可用读数/);
  await api.refreshOne(id);
  assert.equal(starts.length, 4);
  assert.equal(starts.at(-1), Date.UTC(2027, 0, 1) / 1000);
  offline = false;
  clock += 300000;
  await api.refreshOne(id);
  assert.equal(api.snapshot(id).reading.period, '2027-01');
  assert.equal(api.snapshot(id).stale, false);
});

// 验证六套语言在没有中文回退的情况下都包含新增字段，保留本地币种精度和微小支出。
test('API 用量文案、币种和计量单位随语言切换', () => {
  const keys = Object.keys(defaultCatalog.messages).filter((key) => key.startsWith('api-usage.'));
  try {
    for (const { locale } of languageOptions()) {
      const language = languageFor(locale), messages = language.catalog.messages;
      useLanguage(language);
      for (const key of keys) {
        assert.ok(messages[key]?.trim(), locale + ' ' + key);
        assert.deepEqual(messages[key].match(/\{\d+\}/g), defaultCatalog.messages[key].match(/\{\d+\}/g));
      }
      assert.equal(apiUsageLabel({ type: 'new-api-key' }), messages['api-usage.source-new-api-key']);
      const label = apiMetricLabel({ kind: 'unlimited', scope: 'key' });
      assert.equal(label.value, messages['bubble.unlimited']);
      assert.ok(label.name.includes(messages['api-usage.scope-key']));
      assert.ok(apiMetricLabel({ kind: 'used', value: 20, unit: 'points' }).value.endsWith(messages['api-usage.points']));
      for (const unit of ['JPY', 'KRW', 'USD', 'KWD']) {
        const expected = new Intl.NumberFormat(locale, { style: 'currency', currency: unit, currencyDisplay: 'code' });
        assert.equal(apiMetricLabel({ kind: 'balance', value: 3, unit }).value, expected.format(3));
        assert.notEqual(apiMetricLabel({ kind: 'cost', value: 1e-9, unit }).value, expected.format(0));
      }
    }
  } finally {
    useLanguage(languageFor('zh-CN'));
  }
});
