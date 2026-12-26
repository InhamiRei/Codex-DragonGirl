import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { SoundEngine } from '../../src/renderer/audio.js';
import { AUDIO_FILES, AUDIO_GROUPS, eventAudioId } from '../../src/shared/audio-library.js';
import { MATCH3_AUDIO_FILES, MATCH3_AUDIO_GAINS, MATCH3_AUDIO_SOURCES } from '../../plugins/match3/shared/match3-audio.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { verifyAudioLibrary } from '../../src/core/audio-library-store.js';

// 测试音频时钟记录真实的节点起止与增益参数，不调用系统扬声器。
class TestContext {
  // 初始化可手动推进的音频线程时间。
  constructor() {
    this.currentTime = 0;
    this.state = 'running';
    this.destination = {};
    this.sources = [];
    this.resumes = 0;
  }
  // 测试不需要设备挂起定时器。
  startRendering() {}
  // 记录音频节点的排期及播放速率，禁止依赖合成振荡器。
  createBufferSource() {
    const node = {
      buffer: null,
      starts: [],
      stops: [],
      playbackRate: { value: 1 },
      connect() {},
      disconnect() {},
      start(at) {
        this.starts.push(at);
      },
      stop(at) {
        this.stops.push(at);
      },
    };
    this.sources.push(node);
    return node;
  }
  // 保留所有增益操作，以检测录音是否又被套上渐弱包络。
  createGain() {
    return {
      connect() {},
      disconnect() {},
      gain: {
        calls: [],
        setValueAtTime(...args) {
          this.calls.push(['value', ...args]);
        },
        setTargetAtTime(...args) {
          this.calls.push(['target', ...args]);
        },
        cancelScheduledValues(...args) {
          this.calls.push(['cancel', ...args]);
        },
      },
    };
  }
  // 异步解码由测试提供的缓冲数据完成。
  async decodeAudioData() {
    return { duration: 0.6 };
  }
  // 验证从长时间按住后的休眠状态恢复。
  async resume() {
    this.state = 'running';
    this.resumes++;
  }
}

// 用预热缓冲构建播放器，测试过程不读取用户的配置或素材。
function player() {
  const context = new TestContext();
  let now = 0;
  const engine = new SoundEngine({ createContext: () => context, now: () => now });
  engine.settings = normalizeSettings();
  engine.audioDevice();
  for (const file of AUDIO_FILES)
    engine.buffers.set(file.id, { duration: file.id === 'ya1' ? 0.6 : 0.4 });
  return {
    engine,
    context,
    tick(seconds) {
      context.currentTime = seconds;
      now = seconds * 1000;
    },
  };
}

// 素材清单严格等于原项目的九个文件，原始二进制摘要逐一核对。
test('音效库只有原项目的两组点击和九个原文件', async () => {
  assert.equal(AUDIO_GROUPS.length, 2);
  assert.equal(AUDIO_FILES.length, 9);
  assert.equal(new Set(AUDIO_FILES.map((f) => f.localFile)).size, 9);
  for (const file of AUDIO_FILES) {
    const bytes = await fs.readFile(path.join('.artifacts/reference-audio', file.sourceFile));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    // 随包副本必须与原始缓存逐字节一致，不能只维护一份正确的清单而遗漏音频。
    assert.deepEqual(await fs.readFile(path.join('assets/audio', file.localFile)), bytes);
  }
});

// 独立核对用户选中的音色、原声出处、处理说明和实际随包 WAV 的字节摘要。
test('消消乐自选音效的来源、音量及随包文件一致', async () => {
  const source = JSON.parse(await fs.readFile(MATCH3_AUDIO_SOURCES, 'utf8'));
  assert.equal(source.title, '龙娘消消乐自选音效');
  assert.equal(source.license, 'CC0-1.0');
  const cues = ['select', 'swap', 'invalid', 'match', 'drop', 'award', 'breath', 'blessing', 'flame', 'level'];
  assert.deepEqual(Object.keys(MATCH3_AUDIO_FILES).sort(), cues.map(cue => 'match3-' + cue).sort());
  assert.deepEqual(source.files.map(({ file }) => file).sort(), cues.map(cue => 'audio/' + cue + '.wav').sort());
  // 核对实际选中的原声编号，连消与普通消除使用同一段圆润泡泡。
  assert.deepEqual(source.files.map(({ sourceId }) => sourceId), [
    'fs-677861', 'oga-rpg-pack_RPG_Sound_Pack_battle_swing2', 'interface-sounds_error_008',
    'fs-683587', 'impact-sounds_impactWood_light_002', 'interface-sounds_confirmation_001',
    'fs-877978', 'fs-844398', 'fs-792520', 'fs-258142',
  ]);
  const originals = new Set();
  for (const { file, sourceFile, sourceUrl, sourceSha256, license, gain, processing, sha256 } of source.files) {
    assert.match(sourceFile, /\.(wav|ogg|mp3)$/);
    assert.match(sourceSha256, /^[0-9a-f]{64}$/);
    assert.match(sourceUrl, /^https:\/\/(kenney\.nl\/assets\/|opengameart\.org\/content\/|freesound\.org\/people\/)/);
    assert.equal(license, 'CC0-1.0');
    assert.equal(gain, MATCH3_AUDIO_GAINS[path.basename(file, '.wav')]);
    assert.equal(processing.format, 'PCM WAV 16-bit, 44.1 kHz, stereo');
    originals.add(sourceSha256);
    const bytes = await fs.readFile(path.join(path.dirname(MATCH3_AUDIO_SOURCES), file));
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256);
  }
  assert.equal(originals.size, cues.length);
});

// 预热走现有解码缓存，按已保存的主音量起播，重复道具收敛到一个待播和一个播放节点。
test('消消乐短音预热、排期与退出只影响游戏播放通道', async () => {
  const { engine } = player();
  const loaded = [];
  engine.fetchFile = async url => {
    loaded.push(url);
    return { ok: true, arrayBuffer: () => new ArrayBuffer(12) };
  };
  engine.warmEffects('match3');
  await Promise.all([...engine.pending.values()]);
  assert.deepEqual(loaded, Object.values(MATCH3_AUDIO_FILES).map(file => 'dragon://app/' + file));
  assert.equal(await engine.playEffect('match3', '../unlisted'), false);
  assert.equal(await engine.playEffect('match3', 'combo'), false);
  const [breath, duplicate] = await Promise.all([engine.playEffect('match3', 'breath', 42), engine.playEffect('match3', 'breath', 42)]);
  assert.equal(duplicate, false);
  assert.equal(breath.startsAt, .042);
  assert.deepEqual(breath.gain.gain.calls[0], ['value', .35 * breath.scale, breath.startsAt]);
  const replacement = await engine.playEffect('match3', 'breath');
  assert.deepEqual([...engine.active], [replacement]);
  assert.equal(breath.node.stops.length, 1);
  const notice = await engine.play('complete');
  engine.stopEffects('match3');
  assert.deepEqual([...engine.active], [notice]);
  assert.equal(replacement.node.stops.length, 1);

  // 主音量更新正在播放的节点，静音同时撤销计划稍后触发的连锁短音。
  const flame = await engine.playEffect('match3', 'flame', 84);
  const drop = await engine.playEffect('match3', 'drop');
  await engine.configure({ ...engine.settings, volume: .6 });
  assert.deepEqual(flame.gain.gain.calls.at(-1), ['value', .6 * flame.scale, flame.startsAt]);
  assert.deepEqual(drop.gain.gain.calls.at(-1), ['target', .6 * drop.scale, 0, .008]);
  await engine.configure({ ...engine.settings, soundEnabled: false });
  assert.equal(flame.node.stops.length, 1);
  assert.equal(await engine.playEffect('match3', 'select'), false);
});

// 读盘已发出但还没解码时离开或静音，解码完成只能填缓存，不能冒出延迟声。
test('取消未解码的消消乐声音后不会补播', async () => {
  const { engine, context } = player();
  const deferred = Promise.withResolvers();
  engine.fetchFile = () => deferred.promise;
  const first = engine.playEffect('match3', 'select');
  engine.stopEffects('match3');
  const second = engine.playEffect('match3', 'select');
  await engine.configure({ ...engine.settings, volume: 0 });
  deferred.resolve({ ok: true, arrayBuffer: () => new ArrayBuffer(12) });
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
  assert.equal(context.sources.length, 0);
  await engine.configure({ ...engine.settings, volume: .35 });
  assert.ok(await engine.playEffect('match3', 'select'));
});

// 旧版配对迁移到独立事件，已有的单项覆盖与非默认音量保留。
test('旧音色与两组点击音迁移成独立的事件分配', () => {
  const settings = normalizeSettings({
    soundTheme: 'crystal',
    volume: 0.22,
    eventVolumes: { press: 0.65, release: 0.5, complete: 0.8 },
  });
  assert.equal(settings.volume, 0.22);
  assert.equal(settings.eventVolumes.press, 1);
  assert.equal(settings.eventVolumes.release, 1);
  assert.equal(eventAudioId('press', settings), 'ya1');
  assert.equal(settings.eventSounds.release, 'ya2');
  const migrated = normalizeSettings({ soundTheme: 'fx1', eventSounds: { complete: 'exp_orb' } });
  assert.deepEqual([migrated.eventSounds.press, migrated.eventSounds.release, migrated.eventSounds.complete], ['d1', 'd2', 'exp_orb']);
  assert.deepEqual(normalizeSettings(migrated), migrated);
  assert.equal(normalizeSettings({ soundTheme: 'fx1', eventSounds: { press: 'ya2' } }).eventSounds.press, 'ya2');
  assert.equal(
    normalizeSettings({ eventSounds: { complete: 'not-a-clip' } }).eventSounds.complete,
    'cost_a',
  );
});

// 自选松开片段按真实手势时间播放，不被较长的按下片段推迟。
test('自选按下和松开在真实事件时刻独立起播', async () => {
  const { engine, context, tick } = player();
  const custom = 'clip-' + 'a'.repeat(32);
  engine.settings = normalizeSettings({ eventSounds: { press: custom, release: 'exp_orb', approval: custom } });
  engine.buffers.set(custom, { duration: 12 });
  await engine.play('press');
  tick(0.06);
  await engine.play('release');
  assert.deepEqual([...engine.active].map((voice) => voice.id), [custom, 'exp_orb']);
  assert.equal(context.sources[1].starts[0], 0.06);
  await engine.play('approval');
  assert.equal([...engine.active].at(-1).id, custom);
});

// 点击音提前准备，较大的提醒音首次解码即使超过手势延迟也会完整起播。
test('长提醒按需解码，只保留最近的提醒和点击音缓存', async () => {
  const { engine, context, tick } = player();
  const [click, complete, error] = ['a', 'b', 'c'].map((letter) => 'clip-' + letter.repeat(32));
  const urls = [];
  engine.fetchFile = async (url) => {
    urls.push(url);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) };
  };
  context.decodeAudioData = async () => {
    tick(context.currentTime + 1);
    return { duration: 180 };
  };
  const settings = normalizeSettings({ eventSounds: { press: click, complete, error } });
  const warm = engine.configure(settings);
  await warm;
  assert.equal(engine.configure(settings), warm, '重复配置应直接复用已完成的预热');
  assert.deepEqual(urls, [`dragon://app/sound-library/${click}.wav`]);
  const voice = await engine.play('complete');
  assert.equal(voice.endsAt - voice.startsAt, 180);
  assert.equal((await engine.play('error')).id, error);
  assert.equal(engine.buffers.has(click), true);
  assert.equal(engine.buffers.has(complete), false);
  assert.equal(engine.buffers.has(error), true);
  await engine.configure({ ...settings, soundEnabled: false });
  assert.equal(engine.buffers.has(click), false);
  assert.equal(engine.buffers.has(error), false);
  await engine.configure(settings);
  assert.equal(engine.buffers.has(click), true);
});

// 空闲计时不应打断仍在播放的三分钟音效，播完最后一段后才交还音频设备。
test('长音播放期间保持设备运行，自然结束后仍可休眠', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, context, tick } = player();
  context.startRendering = undefined;
  context.suspend = async () => { context.state = 'suspended'; };
  const id = 'clip-' + 'd'.repeat(32);
  engine.settings = normalizeSettings({ eventSounds: { complete: id } });
  engine.buffers.set(id, { duration: 180 });
  const voice = await engine.play('complete');
  t.mock.timers.tick(15000);
  assert.equal(context.state, 'running');
  tick(180);
  voice.node.onended();
  t.mock.timers.tick(15000);
  assert.equal(context.state, 'suspended');
});

// 暖缓存的按下同步起播；短点击松开音提前四十毫秒进入，而不是截断前半段。
test('快速点击使用原声并在音频时间轴正确衔接', async () => {
  const { engine, context, tick } = player();
  const down = engine.play('press');
  assert.equal(context.sources.length, 1);
  await down;
  tick(0.1);
  await engine.play('release');
  assert.equal(context.sources.length, 2);
  assert.equal(context.sources[0].starts[0], 0);
  assert.ok(Math.abs(context.sources[1].starts[0] - 0.56) < 1e-9);
  assert.deepEqual(context.sources[0].stops, []);
  assert.equal([...engine.active][0].node.playbackRate.value, 1);
  assert.deepEqual([...engine.active][0].gain.gain.calls, [['value', 0.35, 0]]);
});

// 按下录音结束之后松手，松开音立即播放，不等待另一轮排期。
test('长按与重复松开不会产生重复声音', async () => {
  const { engine, context, tick } = player();
  await engine.play('press');
  tick(2);
  await engine.play('release');
  await engine.play('release');
  assert.equal(context.sources.length, 2);
  assert.equal(context.sources[1].starts[0], 2);
});

// 拖动取消会停止未来松开音，但不打断任务提示。
test('取消手势清理交互排期并保留任务提示', async () => {
  const { engine, context, tick } = player();
  await engine.play('complete');
  await engine.play('press');
  tick(0.1);
  await engine.play('release');
  engine.cancelInteraction();
  assert.deepEqual(context.sources[0].stops, []);
  assert.ok(context.sources[1].stops.length);
  assert.ok(context.sources[2].stops.length);
  assert.equal([...engine.active].filter((v) => v.channel === 'interaction').length, 0);
});

// 新点击替换上一轮，不因连续点击积累待播放的松开声。
test('连点始终只保留当前一对交互声音', async () => {
  const { engine, context, tick } = player();
  for (let i = 0; i < 30; i++) {
    tick(i * 0.05);
    await engine.play('press');
    await engine.play('release');
    assert.ok([...engine.active].filter((v) => v.channel === 'interaction').length <= 2);
  }
  assert.ok(context.sources.slice(0, -2).every((n) => n.stops.length));
});

// 同时预加载和点击只请求同一文件一次，取消后解码完成也不会补播。
test('冷加载共享请求且取消后不补叫', async () => {
  const context = new TestContext();
  let releaseFetch,
    count = 0;
  const response = new Promise((resolve) => (releaseFetch = resolve));
  const engine = new SoundEngine({
    createContext: () => context,
    fetchFile: () => {
      count++;
      return response;
    },
    now: () => 0,
  });
  engine.settings = normalizeSettings();
  const warm = engine.load('ya1');
  const click = engine.play('press');
  engine.cancelInteraction();
  releaseFetch({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
  await Promise.all([warm, click]);
  assert.equal(count, 1);
  assert.equal(context.sources.length, 0);
});

// 播放过程中静音会取消已排期节点，不会从合成音回退继续发声。
test('静音停止原声及尚未触发的松开音', async () => {
  const { engine, context, tick } = player();
  await engine.play('press');
  tick(0.1);
  await engine.play('release');
  await engine.configure({ ...engine.settings, soundEnabled: false });
  assert.equal(engine.active.size, 0);
  assert.ok(context.sources.every((n) => n.stops.length));
  assert.equal(await engine.play('press'), false);
});

// 原声缺失的状态明确可见，错误路径不会生成替代声音。
test('本机音效缺失时报告不足而不增加音色', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-audio-missing-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const status = await verifyAudioLibrary(directory);
  assert.equal(status.installed, 0);
  assert.equal(status.missing.length, 9);
  assert.equal(status.complete, false);
  const engine = new SoundEngine({
    createContext: () => new TestContext(),
    fetchFile: async () => ({ ok: false }),
  });
  await engine.configure(normalizeSettings());
  assert.ok(engine.lastError);
  assert.equal(engine.played, 0);
});

// 持续按住超过空闲挂起时间后松手，仍会恢复设备并立即播放松开原声。
test('长时间按住后的松开会恢复已挂起音频设备', async () => {
  const { engine, context, tick } = player();
  context.startRendering = undefined;
  await engine.play('press');
  tick(20);
  context.state = 'suspended';
  await engine.play('release');
  assert.equal(context.resumes, 1);
  assert.equal(context.sources[1].starts[0], 20);
  engine.stop();
});

// 下载过慢的交互音不在几秒后补播，及时完成后的下一次点击仍可使用缓存。
test('超时的冷加载交互丢弃，下一次点击使用已解码原声', async () => {
  const context = new TestContext();
  let now = 0,
    finish;
  const response = new Promise((resolve) => (finish = resolve));
  const engine = new SoundEngine({
    createContext: () => context,
    fetchFile: () => response,
    now: () => now,
  });
  engine.settings = normalizeSettings();
  const pending = engine.play('press');
  now = 500;
  finish({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
  await pending;
  assert.equal(context.sources.length, 0);
  await engine.play('press');
  assert.equal(context.sources.length, 1);
});

// 模拟实时设备，内置缓冲跨设备复用，测试主动控制音频时钟及挂起、恢复结果。
function realtimePlayer(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = 0;
  const contexts = [];
  const engine = new SoundEngine({
    now: () => time,
    // 每次重建都取得新设备，旧设备的 close 即使卡住也不阻止替换。
    createContext: () => {
      const ctx = new TestContext();
      ctx.startRendering = undefined;
      ctx.suspend = async () => { ctx.state = 'suspended'; };
      ctx.close = async () => { ctx.state = 'closed'; };
      contexts.push(ctx);
      return ctx;
    },
    fetchFile: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }),
  });
  engine.settings = normalizeSettings();
  for (const file of AUDIO_FILES) engine.buffers.set(file.id, { duration: 0.5 });
  const context = engine.audioDevice().ctx;
  t.after(() => engine.retireDevice(engine.device));
  return { engine, context, contexts,
    // 分开推进主线程和音频时钟，模拟系统音频线程停止、而页面仍在运行。
    advance(milliseconds, seconds) {
      time += milliseconds;
      if (seconds !== undefined) engine.device.ctx.currentTime = seconds;
      t.mock.timers.tick(milliseconds);
    },
  };
}

// 播放必须等到恢复成功。两个请求共享一次恢复，超时和拒绝都释放旧设备。
for (const failure of ['pending', 'rejected']) {
  test(`设备恢复 ${failure} 后不会晚播，下一次试听使用新设备`, async (t) => {
    const { engine, context, contexts, advance } = realtimePlayer(t);
    const resume = Promise.withResolvers();
    context.state = 'suspended';
    context.resume = () => { context.resumes++; return resume.promise; };
    context.close = () => new Promise(() => {});
    const preview = engine.play('complete', true);
    const notice = engine.play('complete');
    assert.equal(context.resumes, 1);
    assert.equal(context.sources.length, 0);
    if (failure === 'pending') advance(2000);
    else resume.reject(new Error('设备恢复被拒绝'));
    assert.deepEqual(await Promise.all([preview, notice]), [false, false]);
    assert.ok(engine.lastError);
    assert.equal(engine.device, null);
    const current = await engine.play('complete', true);
    assert.equal(contexts.length, 2);
    assert.equal(current.device.ctx, contexts[1]);
    assert.equal(engine.lastError, null);
    if (failure === 'pending') resume.resolve();
    await Promise.resolve();
    assert.equal(context.sources.length, 0);
    assert.equal(engine.played, 1);
  });
}

// 空闲挂起命令在途时，新声音等待确认。挂起卡住或被拒绝后都可从新设备播放插件。
for (const failure of ['pending', 'rejected']) {
  test(`空闲设备挂起 ${failure} 时不排期，插件仍可恢复播放`, async (t) => {
    const { engine, context, contexts, advance } = realtimePlayer(t);
    const suspend = Promise.withResolvers();
    context.suspend = () => suspend.promise;
    advance(15000);
    const playback = engine.play('complete');
    assert.equal(context.sources.length, 0);
    if (failure === 'pending') advance(2000);
    else suspend.reject(new Error('设备挂起被拒绝'));
    assert.equal(await playback, false);
    const clip = await engine.playPlugin({ url: 'dragon://app/plugin-assets/abc/1.wav', volume: 0.5 });
    assert.equal(clip.device.ctx, contexts[1]);
    assert.equal(clip.id, 'dragon://app/plugin-assets/abc/1.wav');
    if (failure === 'pending') suspend.resolve();
    await Promise.resolve();
    assert.equal(engine.active.size, 1);
  });
}

// 运行状态和时钟必须同时正常。故障回收会结束试听，旧节点的结束事件无法影响新设备。
test('running 状态下音频时钟卡死会结束试听并回收设备', async (t) => {
  const { engine, context, contexts, advance } = realtimePlayer(t);
  const voice = await engine.previewSelection({ duration: 180 }, 10, 100);
  const ended = voice.node.onended;
  const completion = Promise.withResolvers();
  voice.onFinish = completion.resolve;
  advance(3000, 1);
  advance(5000, 1);
  assert.equal(engine.active.size, 1);
  advance(1000, 1);
  assert.ok(await completion.promise);
  assert.equal(context.state, 'closed');
  const current = await engine.play('complete');
  ended();
  assert.equal(current.device.ctx, contexts[1]);
  assert.equal(engine.active.size, 1);
});

// 用户反复试听时会取消节点及原检测定时器，停滞应从设备最后的真实进度算起。
test('持续更换试听不会无限延迟卡死设备的恢复', async (t) => {
  const { engine, context, contexts, advance } = realtimePlayer(t);
  for (let index = 0; index < 12; index++) {
    const voice = await engine.play('complete', true);
    assert.equal(voice.device.ctx, context);
    advance(500, 0);
  }
  const recovered = await engine.play('complete', true);
  assert.equal(contexts.length, 2);
  assert.equal(context.state, 'closed');
  assert.equal(recovered.device.ctx, contexts[1]);
  assert.equal(engine.active.size, 1);
});

// 录音完整播过三分钟。只有其播放终点之后才回收缺失 ended 回执的节点。
test('健康的 180 秒录音完整起播，丢失 ended 也能在结束后休眠', async (t) => {
  const { engine, context, advance } = realtimePlayer(t);
  const voice = await engine.previewSelection({ duration: 180 }, 0, 180);
  for (let n = 1; n <= 180; n++) advance(1000, n);
  assert.ok(engine.active.has(voice));
  assert.equal(context.state, 'running');
  assert.equal(voice.endsAt - voice.startsAt, 180);
  advance(3000, 183);
  assert.equal(engine.active.size, 0);
  assert.equal(engine.device.ctx, context);
  advance(15000, 198);
  await Promise.resolve();
  assert.equal(context.state, 'suspended');
});

// 原声齐备时的手动修复也直接复位播放，旧解码线程不影响新缓存或晚播。
test('修复丢弃卡住的解码和预热，旧回调不能覆盖新缓冲', async (t) => {
  const { engine, context, contexts } = realtimePlayer(t);
  const oldDecode = Promise.withResolvers(), entered = Promise.withResolvers();
  context.decodeAudioData = () => { entered.resolve(); return oldDecode.promise; };
  engine.buffers.clear();
  const warming = engine.warm();
  await entered.promise;
  const oldPreview = engine.play('complete', true);
  assert.equal(await engine.recheckLibrary(), true);
  assert.equal(await warming, false);
  assert.equal(await oldPreview, false);
  assert.equal(engine.device.ctx, contexts[1]);
  assert.equal(engine.buffers.size, 9);
  assert.equal(engine.lastError, null);
  oldDecode.resolve({ duration: 500 });
  await Promise.resolve();
  assert.ok([...engine.buffers.values()].every(({ duration }) => duration === 0.6));
  assert.equal(engine.played, 0);
});

// 读盘长时间无响应会释放试听按钮，后续请求只等待自己的读盘结果。
test('音频文件读取有截止时间，下一次加载可正常起播', async (t) => {
  const { engine, advance } = realtimePlayer(t);
  const slowFile = Promise.withResolvers();
  engine.fetchFile = () => slowFile.promise;
  const id = engine.settings.eventSounds.complete;
  engine.buffers.delete(id);
  const preview = engine.play('complete', true);
  advance(12000);
  assert.equal(await preview, false);
  assert.equal(engine.pending.has(id), false);
  engine.fetchFile = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
  assert.equal((await engine.play('complete', true)).id, id);
  slowFile.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
  assert.equal(engine.played, 1);
});

// 已关闭或被系统中断的设备在再次播放前替换，仍复用已有的内置原声。
test('关闭和中断的设备都不会接收新的排期', async (t) => {
  const { engine, context, contexts } = realtimePlayer(t);
  context.state = 'closed';
  const first = await engine.play('complete');
  assert.equal(first.device.ctx, contexts[1]);
  assert.equal(context.sources.length, 0);
  contexts[1].state = 'interrupted';
  const second = await engine.play('complete', true);
  assert.equal(second.device.ctx, contexts[2]);
  assert.equal(engine.buffers.size, AUDIO_FILES.length);
});
