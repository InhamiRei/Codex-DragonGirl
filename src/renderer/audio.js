import { t } from '../shared/i18n.js';
import {
  AUDIO_FILES, AUDIO_GROUPS, audioUrl, eventAudioId, isCustomAudioId, RELEASE_LEAD_SECONDS,
} from '../shared/audio-library.js';

// 内置清单固定，布局更新时复用编号数组。
const originalIds = AUDIO_FILES.map((file) => file.id);

// 原声和自选片段共用播放路径，保留录音的速度与音量包络。
export class SoundEngine {
  // 音频设备和时钟可替换，便于验证同步起播、取消和音频线程排期。
  constructor({
    createContext = () => new AudioContext({ latencyHint: 'interactive' }),
    fetchFile = (url) => fetch(url),
    now = () => performance.now(),
  } = {}) {
    this.createContext = createContext;
    this.fetchFile = fetchFile;
    this.now = now;
    this.settings = {};
    this.buffers = new Map();
    this.pending = new Map();
    this.warmIds = originalIds;
    this.active = new Set();
    this.generation = 0;
    this.sequence = 0;
    this.played = 0;
    this.interaction = null;
  }

  // 更换事件分配时撤销旧排期，只常驻缓存仍被事件引用的自定义片段。
  configure(settings) {
    const signature = JSON.stringify([settings.soundTheme, settings.eventSounds]);
    if (this.signature !== signature) {
      if (this.signature !== undefined) this.stop();
      this.signature = signature;
      this.warming = null;
      // 按下和松开需要即时反馈；其余自定义提醒按需加载，避免同时解码多首长录音。
      this.clickClips = new Set(['press', 'release'].map((event) => eventAudioId(event, settings)).filter(isCustomAudioId));
      this.warmIds = [...originalIds, ...this.clickClips];
      for (const id of this.buffers.keys())
        if (isCustomAudioId(id) && !this.clickClips.has(id)) this.buffers.delete(id);
    }
    this.settings = settings;
    if (!settings.soundEnabled || settings.volume === 0) {
      this.stop();
      if (this.clickClips.size) this.warming = null;
      for (const id of this.buffers.keys()) if (isCustomAudioId(id)) this.buffers.delete(id);
      return Promise.resolve(false);
    }
    for (const voice of this.active) {
      voice.gain.gain.setTargetAtTime(this.volume(voice.event) * (voice.scale ?? 1), this.ctx.currentTime, 0.008);
    }
    return this.warm();
  }

  // 独立缓存加载中的承诺，连续点击或多个配置更新不会重复读取相同文件。
  load(id) {
    if (this.buffers.has(id)) return Promise.resolve(this.buffers.get(id));
    if (this.pending.has(id)) return this.pending.get(id);
    const url = audioUrl(id);
    if (!url) return Promise.reject(new Error(t('audio.audio-file-is-outside-the-sound-library')));
    const loading = this.fetchFile(url)
      .then((response) => {
        if (!response.ok) throw new Error(t('audio.local-audio-file-is-missing'));
        return response.arrayBuffer();
      })
      .then((bytes) => this.context(false).decodeAudioData(bytes))
      .then((buffer) => {
        if (!Number.isFinite(buffer.duration) || buffer.duration <= 0)
          throw new Error(t('audio.invalid-audio-clip-duration'));
        this.lastError = null;
        if (isCustomAudioId(id) && (!this.settings.soundEnabled || this.settings.volume === 0)) return buffer;
        if (isCustomAudioId(id) && !this.clickClips?.has(id)) {
          if (!Object.values(this.settings.eventSounds || {}).includes(id)) return buffer;
          // 提醒只复用最近一次解码的自定义声音，正在播放的节点自行持有其缓冲。
          for (const cached of this.buffers.keys())
            if (isCustomAudioId(cached) && !this.clickClips?.has(cached)) this.buffers.delete(cached);
        }
        this.buffers.set(id, buffer);
        return buffer;
      })
      .finally(() => this.pending.delete(id));
    this.pending.set(id, loading);
    return loading;
  }

  // 九段内置原声与自选点击音提前解码，切换分配后立即预热新的点击音。
  warm() {
    if (this.warming) return this.warming;
    const missing = this.warmIds.filter((id) => !this.buffers.has(id));
    // 已预热的结果一直复用到配置或缓存失效，后台刷新不再逐个查询音效。
    if (!missing.length) return this.warming = Promise.resolve(true);
    const warming = Promise.allSettled(missing.map((id) => this.load(id)))
      .then((results) => {
        const ready = results.every((result) => result.status === 'fulfilled');
        if (!ready && this.warming === warming) {
          this.warming = null;
          this.lastError = t('audio.some-sounds-are-unavailable-check-the-local');
        }
        return ready;
      });
    this.warming = warming;
    return warming;
  }

  // 磁盘原声修复后等旧预热结束，再按当前设置补全缺失缓存。
  async recheckLibrary() {
    await this.warming;
    this.warming = null;
    return this.configure(this.settings);
  }

  // 只有播放时恢复设备，空闲时主动交还系统音频资源。
  context(activate = true) {
    this.ctx ??= this.createContext();
    if (activate && this.ctx.state === 'suspended' && typeof this.ctx.startRendering !== 'function')
      void this.ctx.resume().catch(() => {});
    clearTimeout(this.idle);
    if (typeof this.ctx.startRendering !== 'function') {
      this.idle = setTimeout(() => {
        if (this.active.size === 0) void this.ctx.suspend().catch(() => {});
      }, 15000);
      this.idle.unref?.();
    }
    return this.ctx;
  }

  // 保留用户的总音量和事件音量，录音内的强弱变化不再被渐弱包络覆盖。
  volume(event) {
    return (
      Math.max(0, Math.min(1, this.settings.volume ?? 0.35)) *
      Math.max(0, Math.min(1, this.settings.eventVolumes?.[event] ?? 1))
    );
  }

  // 已预热的音频同步开始，未预热时只接受仍有效且未过时的请求。
  readyBuffer(id, requestedAt, valid, start) {
    if (this.buffers.has(id)) {
      if (valid()) return Promise.resolve(start(this.buffers.get(id)));
      return Promise.resolve(false);
    }
    return this.load(id)
      .then((buffer) => {
        if (!valid() || (requestedAt !== null && !isCustomAudioId(id) && this.now() - requestedAt > 250)) return false;
        return start(buffer);
      })
      .catch(() => {
        if (valid()) this.lastError = t('audio.couldn-t-play-sound-check-the-local');
        return false;
      });
  }

  // 新的按压锁定本次手势的两个选择，只有原来配套的短音保留提前衔接。
  beginPress() {
    this.cancelInteraction();
    const session = {
      generation: this.generation,
      press: eventAudioId('press', this.settings),
      release: eventAudioId('release', this.settings),
      requestedAt: this.now(),
      released: false,
      releaseScheduled: false,
      ready: false,
    };
    this.interaction = session;
    session.paired = AUDIO_GROUPS.some((group) => group.press === session.press && group.release === session.release);
    this.context();
    const valid = () =>
      this.interaction === session &&
      (session.paired || !session.released) &&
      this.generation === session.generation &&
      !!this.settings.soundEnabled;
    return this.readyBuffer(session.press, session.requestedAt, valid, (buffer) => {
      session.ready = true;
      if (this.volume('press') > 0)
        session.voice = this.startBuffer(
          session.press,
          buffer,
          'press',
          this.ctx.currentTime,
          'interaction',
        );
      if (session.released) void this.scheduleRelease(session);
      return true;
    }).then((played) => {
      // 按下音缺失时仍允许这次手势的松开音独立起播。
      if (!played && this.interaction === session) {
        session.ready = true;
        if (session.released) void this.scheduleRelease(session);
      }
      return played;
    });
  }

  // 原版配对按时间轴衔接，自选组合在实际松开时播放，即使按下片段很长也能及时反馈。
  scheduleRelease(session) {
    if ((session.paired && !session.ready) || session.releaseScheduled || this.interaction !== session)
      return Promise.resolve(false);
    session.releaseScheduled = true;
    if (this.volume('release') === 0) return Promise.resolve(false);
    const requestedAt = this.now();
    const startAt = Math.max(
      this.ctx.currentTime,
      session.paired ? (session.voice?.endsAt ?? this.ctx.currentTime) - RELEASE_LEAD_SECONDS : 0,
    );
    const valid = () =>
      this.interaction === session &&
      this.generation === session.generation &&
      !!this.settings.soundEnabled;
    return this.readyBuffer(session.release, requestedAt, valid, (buffer) =>
      this.startBuffer(
        session.release,
        buffer,
        'release',
        Math.max(this.ctx.currentTime, startAt),
        'interaction',
      ),
    );
  }

  // 点击交互、提示和试听使用独立通道，拖动不会打断正在播放的任务提示。
  play(event, preview = false, id = eventAudioId(event, this.settings)) {
    if (!this.settings.soundEnabled && !preview) return Promise.resolve(false);
    if (!id) return Promise.resolve(false);
    if (!preview && event === 'press') return this.beginPress();
    if (!preview && event === 'release') {
      this.context();
      if (!this.interaction || this.interaction.released) return Promise.resolve(false);
      this.interaction.released = true;
      return this.scheduleRelease(this.interaction);
    }
    if (this.volume(event) === 0) return Promise.resolve(false);
    const channel = preview ? 'preview' : 'notice';
    this.stopChannel(channel);
    const generation = this.generation,
      request = ++this.sequence,
      at = preview ? null : this.now();
    this[channel + 'Request'] = request;
    this.context();
    return this.readyBuffer(
      id,
      at,
      () => generation === this.generation && this[channel + 'Request'] === request,
      (buffer) => this.startBuffer(id, buffer, event, this.ctx.currentTime, channel),
    );
  }

  // 插件用受控地址按需解码，不挤掉任务提示，也不长期缓存第三方录音。
  async playPlugin({url,volume}) {
    if (!this.settings.soundEnabled || !/^dragon:\/\/app\/plugin-assets\/[a-f0-9-]+\/\d+\.(wav|mp3)$/.test(url)) return;
    const stamp = this.sequence;
    const ctx = this.context();
    try {
      const response = await this.fetchFile(url);
      if (!response.ok) return;
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (buffer.duration>30 || !this.settings.soundEnabled || this.sequence!==stamp ||
          [...this.active].some(voice=>voice.channel==='notice')) return;
      this.startBuffer(url,buffer,'plugin',ctx.currentTime,'notice',volume);
    } catch { /* 过期素材或不可用设备不影响已完成的操作。 */ }
  }

  // 原录音按正常速率和完整长度播放，仅施加用户选择的线性音量。
  startBuffer(id, buffer, event, startAt, channel, scale = 1) {
    const node = this.ctx.createBufferSource(),
      gain = this.ctx.createGain();
    node.buffer = buffer;
    gain.gain.setValueAtTime(this.volume(event) * scale, startAt);
    node.connect(gain);
    gain.connect(this.ctx.destination);
    const voice = {
      scale,
      id,
      node,
      gain,
      event,
      channel,
      startsAt: startAt,
      endsAt: startAt + buffer.duration,
    };
    this.active.add(voice);
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      this.active.delete(voice);
      // 长音频可能播过原来的空闲计时点，最后一段结束后重新安排设备休眠。
      if (!this.active.size) this.context(false);
    };
    node.start(startAt);
    this.played++;
    return voice;
  }

  // 取消时短淡出避免爆音，同时停止尚未到时间的声音，禁止松手后补播。
  stopChannel(channel) {
    if (!this.ctx) return;
    for (const voice of this.active)
      if (voice.channel === channel) {
        try {
          const now = this.ctx.currentTime;
          voice.gain.gain.cancelScheduledValues(now);
          voice.gain.gain.setTargetAtTime(0, now, 0.003);
          voice.node.stop(now + 0.008);
        } catch {}
        this.active.delete(voice);
      }
  }

  // 只取消当前手势的排期，任务结束音与试听不受拖动干扰。
  cancelInteraction() {
    this.interaction = null;
    this.stopChannel('interaction');
  }

  // 静音、切换音效或退出时废弃全部异步请求和已排期节点。
  stop() {
    this.generation++;
    this.interaction = null;
    for (const channel of ['interaction', 'notice', 'preview']) this.stopChannel(channel);
  }
}
