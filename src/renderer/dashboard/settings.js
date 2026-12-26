import { t } from '../../shared/i18n.js';
import { eventAudioId } from '../../shared/audio-library.js';
import { enhanceSelects, destroySelects } from '../select.js';
import { instanceLabel } from '../../shared/presentation.js';
import { $, node } from './elements.js';

// 实例、价格和音效编辑器只修改当前草稿，提交入口仍由管理窗口持有。
export function createSettingsViews({
  getState, getDraft, getLibrary, sound, call, markDirty, updateRange, updateSelect, toast,
}) {
  let audioRepair;
  const names = {
    press: 'dashboard.press',
    release: 'dashboard.release',
    complete: 'dashboard.task-completed',
    error: 'dashboard.task-failed',
    question: 'dashboard.waiting-for-reply',
    approval: 'dashboard.waiting-for-approval',
    quota: 'dashboard.quota-alert',
  };
  // 所有事件分别选择库中的任意音效，暂时缺失的片段也保留其原编号。
  function renderSoundSettings() {
    const draft = getDraft(), soundLibrary = getLibrary();
    const box = $('#sound-rows');
    if (soundLibrary.previewSession && box.contains(soundLibrary.previewSession.button)) soundLibrary.stopPreview();
    const files = soundLibrary.files, ids = new Set(files.map((file) => file.id));
    destroySelects(box);
    box.replaceChildren();
    for (const [key, labelKey] of Object.entries(names)) {
      const label = t(labelKey);
      const row = node('div', 'sound-row'),
        slider = node('input'),
        value = node('output', 'sound-value');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '1';
      slider.step = '.05';
      slider.value = draft.eventVolumes[key];
      slider.setAttribute('aria-label', t('dashboard.volume', { 0: label }));
      value.textContent = `${Math.round(Number(slider.value) * 100)}%`;
      slider.oninput = () => {
        draft.eventVolumes[key] = Number(slider.value);
        value.textContent = `${Math.round(Number(slider.value) * 100)}%`;
      };
      updateRange(slider);
      const selection = node('select'), selectedId = eventAudioId(key, draft);
      selection.id = `event-audio-${key}`;
      selection.setAttribute('aria-label', t('dashboard.sound', { 0: label }));
      for (const file of files) {
        const option = new Option(file.label, file.id);
        option.disabled = file.available === false;
        selection.add(option);
      }
      if (!ids.has(selectedId))
        selection.add(new Option(t('dashboard.imported-clip-missing'), selectedId));
      selection.value = selectedId;
      selection.onchange = () => {
        draft.eventSounds[key] = selection.value;
        markDirty();
      };
      const preview = node('button', '', t('dashboard.preview'));
      preview.type = 'button';
      preview.setAttribute('aria-label', t('dashboard.preview-sound', { 0: label }));
      preview.setAttribute('aria-pressed', 'false');
      preview.onclick = () => void soundLibrary.preview(preview, key);
      row.append(node('span', '', label), selection, slider, value, preview);
      box.append(row);
    }
    enhanceSelects(box);
  }

  // 检查结果同时用于首次进入和离线修复完成后的界面反馈。
  function showAudioStatus(status) {
    $('#audio-library-status').textContent = status.complete
      ? t('dashboard.all-clips-are-available-offline', { 0: status.bundled ? t('dashboard.built-in-sounds-included') : t('dashboard.local-built-in-sounds-ready'), 1: status.total })
      : t('dashboard.clips-ready-repair-to-restore-the-missing', { 0: status.installed, 1: status.total });
  }

  // 推送和按钮确认共用一次设备重建，试听结束后重新检查原声解码是否可用。
  function receiveAudioRepair(status) {
    const soundLibrary = getLibrary();
    if (status?.repairId && audioRepair?.id >= status.repairId) return audioRepair.ready;
    soundLibrary.stopPreview();
    soundLibrary.editor.stopPreview();
    const ready = sound.recheckLibrary();
    audioRepair = { id: status?.repairId, ready };
    if (status) showAudioStatus(status);
    return ready;
  }

  // 首次或重新打开声音页时核对磁盘上的原声。
  async function refreshAudioStatus() {
    try {
      showAudioStatus(await call('audio-status'));
    } catch { $('#audio-library-status').textContent = t('dashboard.couldn-t-read-the-built-in-sound'); }
  }
  // 只刷新实例名单和别名，保留其它设置项的表单输入。
  function renderInstanceSettings() {
    const draft = getDraft(), state = getState();
    const visible = state.instances.filter(i => !draft.hiddenHomes.includes(i.home));
    updateSelect(
      '#selected-home',
      visible.map((i) => [i.home, instanceLabel(i, state.settings)]),
      state.nativeDesktop ? t('ui.follow-the-active-instance') : t('dashboard.select-instance-automatically'),
    );
    // 统一管理入口也覆盖尚未识别登录方式的实例，避免根据账户状态限制手动配置。
    $('#settings-api-instance').disabled = visible.length === 0;
    updateSelect('#settings-api-instance', visible.map((i) => [i.id, instanceLabel(i, state.settings)]), t('select.select-an-option'));
    $('#settings-api-configure').disabled = !$('#settings-api-instance').value;
    const box = $('#instance-settings');
    box.replaceChildren();
    for (const i of visible) {
      const row = node('div', 'instance-setting'),
        label = node('div', '', instanceLabel(i, state.settings)),
        input = node('input'),
        hide = node('button', '', t('dashboard.hide'));
      label.append(node('small', '', i.home));
      input.value = draft.aliases[i.home] || '';
      input.placeholder = t('dashboard.custom-alias');
      input.setAttribute('aria-label', t('dashboard.alias-for', { 0: instanceLabel(i, state.settings) }));
      input.oninput = () => {
        draft.aliases[i.home] = input.value;
        markDirty();
      };
      hide.type = 'button';
      hide.onclick = () => {
        draft.hiddenHomes = [...new Set([...draft.hiddenHomes, i.home])];
        renderInstanceSettings();
        markDirty();
      };
      row.append(label, input, hide);
      box.append(row);
    }
    if (draft.hiddenHomes.length) {
      const reset = node('button', '', t('dashboard.restore-hidden-instances'));
      reset.type = 'button';
      reset.onclick = () => {
        draft.hiddenHomes = [];
        renderInstanceSettings();
        markDirty();
        toast(t('dashboard.hidden-instances-will-appear-after-saving'));
      };
      // 恢复操作与标题里的「添加目录」共用偏好设置的操作列。
      const actions = node('div', 'setting-control');
      actions.append(reset);
      box.append(actions);
    }
  }
  // 价格只按明确填写的模型匹配，不将未知内部模型猜成其他公开模型。
  function renderPrices() {
    const draft = getDraft();
    const box = $('#price-list');
    box.replaceChildren();
    for (const [model, p] of Object.entries(draft.prices)) {
      const row = node('div', 'price-item'),
        remove = node('button', '', t('dashboard.remove'));
      remove.type = 'button';
      remove.onclick = () => {
        delete draft.prices[model];
        markDirty();
        renderPrices();
      };
      // 价格列表的操作与上方提交按钮从同一列开始。
      const actions = node('div', 'setting-control');
      actions.append(remove);
      row.append(
        node('span', '', t('dashboard.input-cache-output', { 0: model, 1: p.input, 2: p.cached, 3: p.output })),
        actions,
      );
      box.append(row);
    }
  }

  return { renderInstanceSettings, renderPrices, renderSoundSettings, receiveAudioRepair, refreshAudioStatus };
}
