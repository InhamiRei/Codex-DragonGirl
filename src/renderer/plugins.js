import { PluginPanel, previewPanel, simulateRecords, previewMetrics } from './plugin-panel.js';
import { dayKey } from '../shared/time.js';
import { t, locale } from '../shared/i18n.js';
import { pluginText, pluginMessage } from '../shared/plugins.js';
import { BUBBLE_FRAME, BUBBLE_SIZE } from '../shared/geometry.js';
import { drawBubbleOutline } from './bubble-outline.js';
// 旧版源码联调保留原页面。签名包在宿主的独立沙箱内运行。
const officialPages = new Map();
if (window.dragonGirl.bundledPlugins) {
  const { match3Page } = await import('../../plugins/match3/renderer/entry.js');
  officialPages.set(match3Page.id, match3Page);
}
for (const page of officialPages.values()) page.mount();

// 所有第三方名称、选项和提示都写到纯文本节点。
function el(tag, cls = '', text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 插件页只调用管理窗口允许的命令，异步操作期间避免重复点击。
function button(label, fn, cls = '') {
  const node = el('button', cls, label);
  node.type = 'button';
  node.onclick = async () => {
    node.disabled = true;
    try {
      await fn();
    } catch (error) {
      console.warn(error.message);
    } finally {
      node.disabled = false;
    }
  };
  return node;
}

// 启停和开关字段沿用原生键盘语义。
function toggle(checked, label) {
  const input = el('input', 'switch');
  input.type = 'checkbox';
  input.role = 'switch';
  input.checked = checked;
  input.setAttribute('aria-label', label);
  return input;
}

// 表单只支持固定控件，不把文件内容当 HTML、选择器或代码。
function setting(form, key, field, value) {
  const label = pluginText(field.label);
  const row = el('div', 'plug-field');
  const caption = el('label', '', label);
  const read = [];
  row.append(caption);
  if (field.type === 'days') {
    const week = el('div', 'plug-week');
    week.role = 'group';
    week.setAttribute('aria-label', label);
    const format = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
    for (const d of [1, 2, 3, 4, 5, 6, 0]) {
      const day = el('label'),
        box = el('input');
      box.type = 'checkbox';
      box.checked = value.includes(d);
      box.value = String(d);
      read.push(box);
      day.append(box, el('span', '', format.format(Date.UTC(2024, 0, 7 + d))));
      week.append(day);
    }
    row.append(week);
    form.append(row);
    return () => read.filter((n) => n.checked).map((n) => Number(n.value));
  }
  const input = field.type === 'boolean' ? toggle(value, label) : el(field.type === 'select' ? 'select' : 'input');
  input.id = 'plug-' + key;
  caption.htmlFor = input.id;
  if (field.type === 'select') {
    for (const option of field.options) input.append(new Option(option, option));
  } else if (field.type !== 'boolean') {
    input.type = field.type;
    if (field.type === 'text') input.maxLength = 120;
    if (field.type === 'time' || field.type === 'number') input.required = true;
    if (field.max !== undefined) {
      input.min = field.min;
      input.max = field.max;
    }
  }
  if (field.type !== 'boolean') input.value = value;
  if (field.type === 'range') {
    const group = el('div', 'plug-range'),
      output = el('output', '', input.value);
    input.oninput = () => {
      output.value = input.value;
    };
    group.append(input, output);
    row.append(group);
  } else row.append(input);
  form.append(row);
  return () =>
    field.type === 'boolean'
      ? input.checked
      : ['range', 'number'].includes(field.type)
        ? input.valueAsNumber
        : input.value;
}

// 插件列表与独立设置表单不参与系统设置的保存、重置或导入。
export class PluginsView {
  // 每次离开后重新获取最新状态，打开的表单不因后台刷新丢失。
  constructor(root, { call, command, toast, renderHeader, visible, sound, settings }) {
    this.root = root;
    this.call = (action, params = {}) => call('plugins', { action, ...params });
    this.toast = toast;
    this.renderHeader = renderHeader;
    this.visible = visible;
    this.sound = sound;
    this.settings = settings;
    this.generation = 0;
    this.command = command;
    this.views = new Map();
    for (const page of officialPages.values()) {
      // 返回时恢复原插件卡片的键盘焦点。
      page.back().onclick = async () => {
        this.showPage(null);
        await this.load();
        this.root.querySelector('[data-plugin="' + page.id + '"] .plug-play')?.focus({ preventScroll: true });
      };
    }
    document.getElementById('plugin-import').onclick = () => this.choose();
  }

  // 离开插件页时停止预览和回放，再次进入时读取最新列表。
  activate(active) {
    if (!active && this.online) void this.call('close-view');
    this.preview?.close();
    this.panel?.close();
    this.panel = null;
    this.active = active;
    this.generation++;
    this.editing = this.detailId = this.detailTab = null;
    this.showPage(null);
    if (active) {
      this.root.replaceChildren();
      document.getElementById('content-scroll').scrollTop = 0;
      void this.load();
    }
  }

  // 退出专属页面时丢弃会话，仍可复用其已挂载的控件。
  showPage(page, session = null) {
    if (this.page === page && session === this.session) return;
    this.view?.leave?.();
    this.view?.setSession(null);
    this.page?.display(false);
    this.page = page;
    this.session = session;
    this.generation++;
    this.root.hidden = !!session;
    if (session) {
      this.root.replaceChildren();
      page.display(true);
      // 固定插件身份，命令参数不得改变路由。
      const command = (action, params) => this.command('plugins', { ...params, action, id: page.id });
      if (!this.views.has(page.id)) this.views.set(page.id, page.create(command, this.sound));
    }
    this.view = this.views.get(page?.id);
    this.setVisible(this.visible);
    this.renderHeader();
    page?.back().focus({ preventScroll: true });
    document.getElementById('content-scroll').scrollTop = 0;
  }

  // 最小化时取消回放，恢复后取回已经结算的棋局。
  setVisible(visible) {
    this.visible = visible;
    if (this.panel) {
      this.panel.hidden = !visible;
      this.panel.tick();
    }
    const session = visible ? this.session : null;
    if (session && this.view?.session !== session) this.updatePageSound();
    this.view?.setSession(session);
  }

  // 设置页试听可能用过草稿，棋盘进入或收到更新时只使用已保存的总开关和音量。
  updatePageSound() {
    if (!this.visible || !this.session) return;
    void this.sound.configure(this.settings());
    this.page.warm?.(this.sound);
  }

  // 与管理页的语言切换同步，打开的棋盘只重绘标签。
  translate() {
    if (this.session) this.view?.translate();
    else if (this.active) this.activate(true);
  }

  // 仅在用户主动选择 ZIP 后校验。预览窗口关闭会释放对应临时资源。
  async choose() {
    const opener = document.getElementById('plugin-import');
    opener.disabled = true;
    try {
      const data = await this.call('choose');
      if (!data) return;
      if (!this.active) return await this.call('discard', { token: data.token });
      await this.previewPackage(data);
    } catch (error) {
      console.warn(error.message);
    } finally {
      opener.disabled = false;
    }
  }

  // 逐个试解码，限制图片尺寸、声音时长，验收过程中不连接扬声器。
  async validateMedia(data, dialog) {
    for (const [name, url] of Object.entries(data.assets)) {
      if (!dialog.open) return;
      try {
        const response = await fetch(url);
        if (!response.ok) throw Error();
        if (/\.(png|webp)$/i.test(name)) {
          const image = await createImageBitmap(await response.blob());
          let valid = image.width <= 2048 && image.height <= 2048;
          // 对待机图做实际透明度检查，避免导入后变成不可见窗口或实心矩形。
          if (valid && name === data.manifest.character?.portrait.idle) {
            const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
            ctx.drawImage(image, 0, 0);
            const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
            let opaque = false, clear = false;
            for (let i = 3; i < pixels.length && !(opaque && clear); i += 4) {
              opaque ||= pixels[i] > 24;
              clear ||= pixels[i] === 0;
            }
            valid = opaque && clear;
          }
          image.close();
          if (!valid) throw Error();
        } else {
          const ctx = new OfflineAudioContext(1, 1, 24000);
          const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
          if (!buffer.duration || buffer.duration > 30) throw Error();
        }
      } catch {
        throw Error(t('plugins.mediaError') + ' · ' + name);
      }
    }
  }

  // 预览按钮仅修改示例计数，不注册定时器，也不向主进程发动作请求。
  example(data) {
    const pane = el('div', 'plug-demo bubble-frame');
    pane.style.width = `${BUBBLE_SIZE.width}px`;
    pane.style.height = `${BUBBLE_SIZE.height}px`;
    const outline = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    outline.setAttribute('class', 'outline');
    outline.setAttribute('aria-hidden', 'true');
    const outlinePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    outline.append(outlinePath);
    const tail = el('div', 'tail');
    tail.setAttribute('aria-hidden', 'true');
    const content = el('div', 'plugin-bubble-content plug-demo-content');
    const message = el('div', 'plugin-message');
    const bar = el('div', 'plugin-buttons');
    content.style.top = `${BUBBLE_FRAME.inset + (BUBBLE_SIZE.height - BUBBLE_FRAME.height) / 2}px`;
    content.append(message, bar);
    pane.append(outline, content, tail);
    // 导入预览使用正式气泡共享的轮廓、固定画布和垂直内容布局。
    drawBubbleOutline(pane, outlinePath, tail, { scale: 1, tailX: BUBBLE_SIZE.width / 2, side: 'above', horizontal: 'center' });
    const { rules, commands = {} } = data.spec;
    const examples = [...rules, ...Object.values(commands)]
      .map(entry => entry.actions)
      .filter(actions => actions.some(a => a.type === 'bubble'));
    const sampleRecords = [];
    // 每轮演示只重新建立文本和按钮，原版外框尺寸保持固定。
    const display = (actions) => {
      simulateRecords(actions, sampleRecords, data.settings);
      const action = actions.find(a => a.type === 'bubble');
      bar.replaceChildren();
      message.textContent = '';
      bar.hidden = true;
      pane.hidden = !action;
      if (!action) return;
      const line = pluginMessage(
        action.text,
        { ...previewMetrics(sampleRecords), unit: data.manifest.unit ?? '' },
        Math.random,
        data.settings
      );
      message.textContent = line;
      message.scrollTop = 0;
      for (const key of action.buttons ?? []) {
        const c = commands[key];
        const label = pluginText(c.label);
        const control = button(label, () => {
          display(c.actions);
        }, 'plugin-action');
        control.title = label;
        bar.append(control);
      }
      bar.hidden = !bar.childElementCount;
    };
    let index = 0;
    const demo = el('div', 'plug-demo-box');
    if (examples.length) {
      display(examples[0]);
      demo.append(
        pane,
        button(
          t('plugins.demo'),
          () => {
            sampleRecords.length = 0;
            display(examples[++index % examples.length]);
          },
          'text-button'
        )
      );
    }
    return demo;
  }

  // 来源和行为由宿主展示，作者的自述不能隐藏菜单、计数或覆盖旧版本的事实。
  async previewPackage(data) {
    const dialog = (this.preview = el('dialog', 'plug-dialog plug-preview'));
    const top = el('div', 'plug-bar');
    top.append(
      el('h2', '', t('plugins.preview')),
      button(t('plugins.close'), () => dialog.close(), 'text-button')
    );
    dialog.append(top, this.heading(data));
    const info = el('dl', 'plug-info');
    const line = (name, value) =>
      info.append(el('dt', '', t('plugins.' + name)), el('dd', '', value || t('plugins.none')));
    const labels = (keys) => keys.map((k) => t('plugins.' + k)).join(' · ');
    if (data.previous) {
      line(
        'changed',
        data.previousAuthor + ' ' + data.previous + ' → ' + data.manifest.author + ' ' + data.manifest.version
      );
      dialog.append(el('p', 'index-state', t('plugins.verifySource')));
    } else if (data.retainedVersion) {
      line('changed', data.retainedAuthor + ' ' + data.retainedVersion + ' → ' + data.manifest.author + ' ' + data.manifest.version);
      dialog.append(el('p', 'index-state', t('plugins.retained') + ' · ' + t('plugins.verifySource')));
    }
    line('author', data.manifest.author);
    line('events', labels(data.events));
    line('actions', labels(data.actions));
    line('menus', data.menus.join(' · '));
    // 导入前准确说明将保存的记录，纯待办和计时面板也必须列出。
    const local = data.actions.includes('record') ? [t('plugins.time'), t('plugins.count'), data.manifest.unit] : [];
    if (data.spec.panel?.some(c => c.type === 'timer')) local.push(t('panel.timerData'));
    if (data.spec.panel?.some(c => c.type === 'list')) local.push(t('panel.listData'));
    line('local', local.filter(Boolean).join(' · '));
    const status = el('p', 'plug-meta', t('plugins.checking')),
      controls = el('div', 'plug-controls');
    const cancel = button(t('plugins.cancel'), () => dialog.close());
    controls.append(cancel);
    dialog.append(info, status, controls);
    let audio, panel;
    dialog.onclose = () => {
      panel?.close();
      audio?.pause();
      if (this.preview === dialog) this.preview = null;
      void this.call('discard', { token: data.token }).catch(() => {});
      dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    try {
      await this.validateMedia(data, dialog);
      if (!dialog.open) return;
      status.textContent = t('plugins.previewHint');
      // 面板预览只读默认设置，关闭后所有试用数据均丢弃。
      if (data.warnings?.length) dialog.insertBefore(el('p', 'plug-error', t('panel.warning') + ' · ' + data.warnings.join(' · ')), status);
      if (data.spec.panel) {
        panel = previewPanel(data);
        dialog.insertBefore(panel.root, status);
      }
      const stage = this.example(data);
      // 预览使用主进程校验过的临时图片地址。
      if (data.manifest.character) {
        const portrait = el('img', 'plug-character-preview');
        portrait.alt = pluginText(data.manifest.name);
        portrait.src = data.assets[data.manifest.character.portrait.idle];
        stage.append(portrait);
      }
      const tracks = Object.values(data.assets).filter((url) => /\.(wav|mp3)$/.test(url));
      if (tracks.length) {
        let index = 0;
        stage.append(
          button(
            t('plugins.media'),
            async () => {
              audio?.pause();
              audio = new Audio(tracks[index++ % tracks.length]);
              audio.volume = 0.45;
              await audio.play();
            },
            'text-button'
          )
        );
      }
      if (stage.childElementCount) dialog.insertBefore(stage, status);
      if (!data.newer) throw Error(t('plugins.versionError'));
      // 只提交当前预览编号与用户选择，禁止让界面把包路径或规则发送回来。
      const accept = async (enabled) => {
        for (const b of controls.children) b.disabled = true;
        try {
          await this.call('accept', { id: data.manifest.id, token: data.token, previous: data.previous, enabled });
          dialog.close();
          this.activate(true);
          this.toast(t(data.previous ? 'plugins.updated' : 'plugins.success'));
        } catch (error) {
          for (const b of controls.children) b.disabled = false;
          status.textContent = error.message;
          status.className = 'plug-error';
        }
      };
      if (!data.previous) controls.append(button(t('plugins.accept'), () => accept(false), 'plug-only'));
      controls.append(
        button(t(data.previous ? 'plugins.update' : 'plugins.install'), () => accept(true), 'primary plug-accept')
      );
    } catch (error) {
      status.textContent = error.message;
      status.className = 'plug-error';
    }
  }

  // 菜单默认打开记录页。游戏启停立即使旧视图失效，其他插件的刷新不打断棋局。
  changed(id, sessions) {
    if (!this.active || this.editing) return;
    if (this.session) {
      if (!id && (!sessions || sessions[this.page.id] === this.session)) return;
      this.showPage(null);
    }
    if (id && id !== '*') {
      this.detailId = id;
      this.detailTab = null;
    }
    void this.load(this.detailId);
  }

  // 避免迟到的状态响应覆盖用户新打开的配置。
  async load(detailId) {
    const generation = ++this.generation;
    try {
      const data = await this.call('list');
      if (!this.active || this.editing || generation !== this.generation) return;
      const item = data.items.find((i) => i.installed && i.manifest.id === detailId);
      if (item) return await this.detail(item, this.detailTab);
      this.detailId = this.detailTab = null;
      this.render(data);
    } catch (error) {
      if (this.active && generation === this.generation) this.root.textContent = error.message;
    }
  }

  // 显示来源和当前状态，已安装的项目集中在上方。
  render({ items, warnings, online, checking, offline }) {
    this.panel?.close();
    this.panel = null;
    this.root.replaceChildren();
    this.online = online;
    // 模板和两份制作指南直接随包提供，离线也能复制。
    const kit = button(
      t('plugins.authorKit'),
      async () => {
        if (await this.call('kit')) this.toast(t('plugins.exported'));
      },
      'plug-kit'
    );
    for (const warning of warnings) this.root.append(el('div', 'index-state', warning));
    if (online) {
      const tools = el('div', 'plug-bar plug-catalog');
      tools.append(el('span', 'plug-meta', t(offline ? 'plugins.offline' : 'plugins.autoUpdate')));
      const retry = button(t(checking ? 'plugins.checking' : 'plugins.checkUpdates'), () => this.call('check'), 'plug-refresh');
      retry.disabled = checking;
      tools.append(retry);
      this.root.append(tools);
    }
    for (const installed of [true, false]) {
      const group = items.filter((item) => item.installed === installed);
      if (!group.length) continue;
      const section = el('section', 'plug-group');
      const bar = el('div', 'plug-bar');
      bar.append(
        el('h2', '', t(installed ? 'plugins.installed' : 'plugins.available')),
        el('span', 'plug-count', group.length)
      );
      if (!kit.parentElement) bar.append(kit);
      section.append(bar);
      for (const item of group) section.append(this.card(item));
      this.root.append(section);
    }
  }

  // 标题后依次展示版本和来源，作者信息在导入确认时展示。
  heading(item) {
    const { manifest: m } = item;
    const header = el('div', 'plug-head');
    const icon = el('div', 'plug-icon');
    if (item.icon) {
      const img = el('img');
      img.src = item.icon;
      img.alt = '';
      icon.append(img);
    } else icon.textContent = pluginText(m.name).slice(0, 1);
    const copy = el('div', 'plug-copy');
    const title = el('div', 'plug-title');
    title.append(
      el('h2', '', pluginText(m.name)),
      el('span', 'plug-version', 'v' + m.version),
      el('span', 'plug-badge', t(item.official ? 'plugins.official' : 'plugins.community'))
    );
    if (item.retained) title.append(el('span', 'plug-badge', t('plugins.retained')));
    copy.append(title, el('p', '', pluginText(m.description)));
    if (item.downloadSize && !item.installed)
      copy.append(el('small', 'plug-meta', (item.downloadSize / 1048576).toFixed(1) + ' MiB'));
    if (item.progress !== undefined) {
      const progress = el('progress', 'plug-transfer');
      progress.max = 100;
      progress.value = item.progress;
      progress.setAttribute('aria-label', pluginText(m.name));
      copy.append(progress);
    }
    if (item.downloadError) copy.append(el('div', 'plug-error', item.downloadError));
    header.append(icon, copy);
    return header;
  }

  // 已启用的官方游戏从卡片进入棋盘，规则插件继续沿用详情页。
  card(item) {
    const id = item.manifest.id;
    const card = el('article', 'plug-card plug-list-card');
    card.dataset.plugin = id;
    const head = this.heading(item);
    card.append(head);
    const actions = el('div', 'plug-list-actions');
    card.append(actions);
    if (!item.installed) {
      const install = button(t(item.downloadError ? 'plugins.retryDownload' : item.retained ? 'plugins.restoreInstall' : 'plugins.install'),
        () => this.call('install', { id }), 'primary plug-install');
      install.disabled = item.progress !== undefined;
      actions.append(install);
      return card;
    }
    const enabled = toggle(item.enabled, t('plugins.enable') + ' ' + pluginText(item.manifest.name));
    enabled.onchange = async () => {
      enabled.disabled = true;
      try {
        await this.call('toggle', { id, enabled: enabled.checked });
      } catch {
        enabled.checked = item.enabled;
      } finally {
        enabled.disabled = false;
      }
    };
    const enable = el('label', 'plug-enable');
    enable.append(el('span', '', t('plugins.enable')), enabled);
    if (item.downloadError) actions.append(button(t('plugins.retryDownload'), () => this.call('retry', { id }), 'plug-retry'));
    const page = item.official && officialPages.get(id);
    const action = page && page.entry(item);
    // 独立页面仅提交标识和可用区域，加载脚本和决定访问范围均由主进程负责。
    const entry = item.view ? button(t(id === 'official.match3' ? item.hasSave ? 'match3.continue' : 'match3.start' : 'plugins.openView'),
      () => {
        const { x, y } = document.querySelector('.page-header').getBoundingClientRect();
        return this.call('open-view', { id, bounds: { x, y } });
      }, 'primary plug-play') : item.roleId ? button(t('plugins.useCharacter'),
      () => this.command('select-character', item.roleId), 'primary plug-use') : action
      ? button(t(action.label), () => this.showPage(page, action.session), 'primary plug-play')
      : button(t('plugins.detail'), () => this.detail(item), 'plug-detail');
    if (action) entry.disabled = !action.session;
    if (item.view || item.roleId) entry.disabled = !item.enabled;
    actions.append(
      enable,
      entry,
      button(t('plugins.remove'), () => this.confirmRemoval(item), 'plug-remove')
    );
    return card;
  }

  // 详情共用标题、返回按钮与固定切换栏，打卡独立执行当前插件的记录命令。
  async detail(item, tab = null) {
    const id = item.manifest.id;
    const generation = ++this.generation;
    const pages = [...(item.panel ? ['panel'] : []), ...(item.records ? ['stats'] : []), 'settings'];
    const selected = pages.includes(tab) ? tab : pages[0];
    const changed = this.detailId !== id || this.detailTab !== selected;
    // 同一页的倒计时或统计推送只更新数值，保留输入框与滚动位置。
    if (!changed && selected === 'panel' && this.panel?.item.panel.token === item.panel.token) {
      this.panel.update(item);
      return;
    }
    this.panel?.close();
    this.panel = null;
    this.detailId = id;
    this.detailTab = selected;
    this.editing = null;
    const data = this.detailTab === 'stats' ? await this.call('history', { id }) : null;
    if (generation !== this.generation || !this.active) return;
    if (data) item = data.item;
    const nav = el('div', 'plug-bar plug-back-bar');
    nav.append(button(t('plugins.back'), () => this.activate(true), 'plug-back'));
    const card = el('section', 'plug-card plug-detail-card');
    const toolbar = el('div', 'plug-detail-toolbar');
    const tabs = el('nav', 'test-tabs plug-tabs');
    tabs.setAttribute('aria-label', t('plugins.detail'));
    for (const key of pages) {
      const current = this.detailTab === key;
      const pick = button(t('plugins.' + key), () => this.detail(item, key), key === 'panel' ? 'plug-panel-tab' : key === 'stats' ? 'plug-stats' : 'plug-config');
      pick.classList.toggle('selected', current);
      pick.setAttribute('aria-pressed', String(current));
      tabs.append(pick);
    }
    toolbar.append(tabs);
    const record = item.menu.find((c) => c.actions.includes('record'));
    if (record) toolbar.append(button(record.label, () => this.call('command', { id, key: record.key }), 'primary plug-record'));
    card.append(this.heading(item), toolbar);
    if (item.changes.length)
      card.append(el('p', 'index-state', t('plugins.adjusted') + ' · ' + item.changes.join('，')));
    if (selected === 'panel') {
      this.panel = new PluginPanel(item, (_, request) =>
        this.call('panel', { ...request, id, token: item.panel.token }));
      card.append(this.panel.root);
    } else card.append(data ? this.history(data) : this.edit(item));
    this.root.replaceChildren(nav, card);
    if (changed) document.getElementById('content-scroll').scrollTop = 0;
  }

  // 显示真实记录与下一次到期时间；不同单位不混合累计。
  summary(item) {
    const box = el('div', 'plug-summary');
    const { unit, count, total } = item.metrics;
    const clock = new Intl.DateTimeFormat(locale, {
      timeZone: item.zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const values = [['today', count]];
    if (unit) values.push([item.official ? 'estimate' : 'total', total.toLocaleString(locale) + ' ' + unit]);
    values.push(
      ['last', item.last ? clock.format(item.last) : '—'],
      ['next', item.next ? clock.format(item.next) : '—']
    );
    for (const [name, value] of values) {
      const group = el('div');
      group.append(el('span', 'plug-meta', t('plugins.' + name)), el('strong', '', value));
      box.append(group);
    }
    return box;
  }

  // 按当前统计时区显示历史，切换范围和指标仅在本地重绘。
  history(data) {
    const { item, zone, rows, metrics } = data;
    const card = el('section', 'plug-history');
    card.append(this.summary(item));
    const bar = el('div', 'plug-bar history-switches'),
      plot = el('div', 'plug-plot');
    this.span ??= 7;
    // 统一按日统计，未打卡的日期也保留横坐标。
    const paint = () => {
      bar.replaceChildren();
      plot.replaceChildren();
      const amountMode = !!this.byAmount && !!metrics.unit;
      const range = el('div', 'plug-segments');
      for (const n of [7, 30]) {
        const pick = button(t('plugins.days', { n }), () => {
          this.span = n;
          paint();
        });
        pick.setAttribute('aria-pressed', String(this.span === n));
        range.append(pick);
      }
      bar.append(range);
      if (metrics.unit) {
        const mode = el('div', 'plug-segments');
        // 累计量直接显示单位，毫升按界面语言翻译，其他插件使用声明的单位。
        const unitLabel = metrics.unit === 'mL' ? t('plugins.milliliters') : metrics.unit;
        for (const amount of [false, true]) {
          const pick = button(amount ? unitLabel : t('plugins.count'), () => {
            this.byAmount = amount;
            paint();
          });
          pick.setAttribute('aria-pressed', String(amount === amountMode));
          mode.append(pick);
        }
        bar.append(mode);
      }
      const values = new Map();
      for (const row of rows)
        if (row.unit === metrics.unit) values.set(row.day, (values.get(row.day) || 0) + (amountMode ? row.amount : 1));
      const days = Array.from({ length: this.span }, (_, i) =>
        dayKey(Date.parse(metrics.day + 'T12:00:00Z') - (this.span - 1 - i) * 86400000, 'UTC')
      );
      const peak = Math.max(1, ...days.map((day) => values.get(day) || 0));
      for (const [i, date] of days.entries()) {
        const v = values.get(date) || 0;
        const column = el('div', 'plug-column'),
          fill = el('i');
        column.title = date + ' · ' + v + ' ' + (amountMode ? metrics.unit : t('plugins.count'));
        fill.style.height = (100 * v) / peak + '%';
        column.append(fill);
        if (this.span === 7 || i === 0 || i === this.span - 1 || (i % 7 === 0 && i < 25))
          column.append(el('span', '', date.slice(5).replace('-', '/')));
        if (this.span === 7) column.append(el('b', '', v.toLocaleString(locale)));
        plot.append(column);
      }
    };
    paint();
    const title = el('div', 'plug-bar plug-log-title');
    title.append(
      el('h2', '', t('plugins.records')),
      button(t('plugins.add'), () => this.entryEditor(item), 'plug-add')
    );
    const list = el('div', 'plug-log');
    const format = new Intl.DateTimeFormat(locale, {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    let offset = rows.length;
    // 逐页追加记录，不为长历史一次构造大量控件。
    const appendRows = () => {
      const stop = Math.max(0, offset - 20);
      while (offset > stop) {
        const row = rows[--offset],
          group = el('div', 'plug-log-row');
        const controls = el('div', 'plug-log-actions');
        controls.append(
          button(t('plugins.edit'), () => this.entryEditor(item, row), 'text-button plug-edit'),
          button(t('plugins.deleteRecord'), () => this.confirmRecordDeletion(item, row, format), 'plug-remove plug-delete')
        );
        group.append(
          el('span', '', format.format(row.time)),
          el('strong', '', row.amount + ' ' + row.unit),
          controls
        );
        list.append(group);
      }
      if (offset) {
        const more = button(t('plugins.more'), () => {
          more.remove();
          appendRows();
        });
        list.append(more);
      }
    };
    card.append(bar, plot, title);
    // 没有记录时只保留补记入口，避免显示空列表和多余占位。
    if (rows.length) {
      appendRows();
      card.append(list);
    }
    return card;
  }

  // 补记和修改均使用记录所属时刻的本机时间，保存时一并提交水量与时间。
  entryEditor(item, row) {
    const dialog = el('dialog', 'plug-dialog');
    const form = el('form', 'plug-entry');
    const now = new Date();
    const when = el('input'),
      amount = el('input');
    when.type = 'datetime-local';
    when.step = '1';
    const localTime = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
    when.max = localTime(now);
    when.value = localTime(row ? new Date(row.time) : now);
    const originalTime = when.value;
    when.required = true;
    amount.type = 'number';
    amount.min = 0;
    amount.max = 1000000;
    amount.step = 'any';
    amount.value = row?.amount ?? item.settings.cup ?? 1;
    amount.required = true;
    const unit = row?.unit ?? item.metrics.unit;
    const heading = t(row ? 'plugins.edit' : 'plugins.add');
    form.append(el('h2', '', heading));
    for (const [field, label] of [
      [when, t('plugins.time') + ' · ' + Intl.DateTimeFormat().resolvedOptions().timeZone],
      [amount, t('plugins.amount') + ' ' + unit],
    ]) {
      const control = el('label', '', label);
      control.append(field);
      form.append(control);
    }
    const controls = el('div', 'plug-controls'),
      submit = el('button', 'primary', heading);
    controls.append(
      button(t('plugins.cancel'), () => dialog.close()),
      submit
    );
    const error = el('div', 'plug-error');
    form.append(error, controls);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        await this.call(row ? 'edit' : 'backfill', {
          id: item.manifest.id,
          recordId: row?.id,
          amount: amount.valueAsNumber,
          time: row && when.value === originalTime ? row.time : new Date(when.value).getTime(),
        });
        dialog.close();
      } catch (err) {
        error.textContent = err.message;
        submit.disabled = false;
      }
    };
    dialog.append(form);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  // 确认具体记录后才删除，失败时保留窗口并允许重试。
  confirmRecordDeletion(item, row, format) {
    const dialog = el('dialog', 'plug-dialog');
    const controls = el('div', 'plug-controls');
    const error = el('p', 'plug-error');
    const cancel = button(t('plugins.cancel'), () => dialog.close());
    controls.append(cancel, button(t('plugins.deleteRecord'), async () => {
      try {
        await this.call('delete', { id: item.manifest.id, recordId: row.id });
        dialog.close();
      } catch (err) {
        error.textContent = err.message;
      }
    }, 'plug-remove confirm'));
    dialog.append(el('h2', '', t('plugins.deleteRecord')), el('p', '', t('plugins.deleteRecordConfirm')),
      el('p', 'plug-meta', [format.format(row.time), row.amount + ' ' + row.unit].join(' · ')), error, controls);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  }

  // 卸载时由用户明确选择保留实例数据或永久删除，默认焦点为取消。
  confirmRemoval(item) {
    const dialog = el('dialog', 'plug-dialog');
    const actions = el('div', 'plug-controls');
    const cancel = button(t('plugins.cancel'), () => dialog.close());
    const error = el('p', 'plug-error');
    error.hidden = true;
    // 一次确认只发送一个卸载意图，失败时保留对话框和用户选择。
    const remove = async keepData => {
      for (const control of actions.children) control.disabled = true;
      try {
        await this.call('remove', { id: item.manifest.id, keepData });
        dialog.close();
      } catch (failure) {
        error.textContent = failure.message;
        error.hidden = false;
        for (const control of actions.children) control.disabled = false;
      }
    };
    actions.append(
      cancel,
      button(t('plugins.removeKeep'), () => remove(true), 'primary plug-keep-data'),
      button(t('plugins.removeDelete'), () => remove(false), 'plug-remove plug-delete-data confirm')
    );
    const message = item.official && item.manifest.id === 'official.match3' ? 'match3.remove' : 'plugins.confirm';
    dialog.append(
      el('h2', '', t('plugins.remove')),
      el('p', '', t(message, { name: pluginText(item.manifest.name) })),
      error,
      actions
    );
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  }

  // 基础设置与插件自定义字段分开收集，保存后仍然停留在详情设置页。
  edit(item) {
    this.editing = item;
    const form = el('form', 'plug-form'),
      fields = [];
    for (const [key, field] of Object.entries(item.manifest.settings ?? {}))
      fields.push([key, setting(form, 'field-' + key, field, item.settings[key])]);
    const sound = item.hasSound
      ? setting(form, 'sound', { type: 'boolean', label: t('plugins.sound') }, item.sound)
      : null;
    const volume = item.hasSound
      ? setting(form, 'volume', { type: 'range', label: t('plugins.volume'), min: 0, max: 100 }, item.volume)
      : null;
    const notify = setting(form, 'notify', { type: 'boolean', label: t('plugins.notify') }, item.notify);
    form.append(el('p', 'plug-meta', t('plugins.follows')));
    const actions = el('div', 'plug-controls');
    const submit = el('button', 'primary', t('plugins.save'));
    actions.append(
      button(t('plugins.cancel'), () => this.detail(item, 'settings')),
      submit
    );
    form.append(actions);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        await this.call('settings', {
          id: item.manifest.id,
          settings: Object.fromEntries(fields.map(([k, get]) => [k, get()])),
          sound: !!sound?.(),
          volume: volume?.(),
          notify: notify(),
        });
        this.toast(t('plugins.saved'));
        if (this.editing === item) {
          this.editing = null;
          await this.load(item.manifest.id);
        }
      } catch {
        submit.disabled = false;
      }
    };
    return form;
  }
}
