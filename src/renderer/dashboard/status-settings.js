import { BASIC_EXPRESSIONS, statusKey, supportsBasicSettings } from '../../shared/status-expressions.js';
import { ACTION_CHOICES, isWorkAction, actionKey } from '../../shared/work-actions.js';
import { HAPPY_DURATION } from '../../shared/expression.js';
import { SAD_DURATION } from '../../shared/sad.js';
import { workTilt } from '../dragon-work.js';
import { syncSelects } from '../select.js';
import { EyeTracker } from '../eyes.js';
import { dragonLook } from '../../shared/dragon-gear.js';
import { loadDragonPortrait, tintedDragonPortrait } from '../dragon-portrait.js';
import { paintStatus, paintCodeRain } from '../status-art.js';
import { summonArt, paintSummon, SUMMON_TOP, SUMMON_WIDTH } from '../status-summon.js';
import { prepareReadingFonts } from '../reading-fonts.js';
import { DURATIONS, canCloseEyes } from '../../shared/status-cycle.js';
import { t } from '../../shared/i18n.js';
import { FEMME, FEMME_DANCES, FEMME_FACES, FEMME_IDLE, isFemme } from '../../shared/femme-actions.js';
import { LEAVE_MS } from '../../shared/work-transition.js';
import { paintFemme } from '../femme/paint.js';
import { TIMING } from '../femme/pose.js';
import { previewPerformance } from '../femme/timeline.js';
import { ActionDrafts } from './action-drafts.js';

// 为运行时创建的控件保留翻译键，切换语言时与静态表单一起刷新。
const element = (type, key, className) => {
  const node = document.createElement(type);
  if (className) node.className = className;
  if (key) node.dataset.i18n = 'status.' + key;
  return node;
};

// 原画只有没有独立眼睑的服饰需要旧图集。其他画风与桌宠共享当前发型的眼睑、手和服装。
let original;
// 缓存原版眼部与双手图集，所有服饰共享同一次解码。
function originalActions() {
  return original ??= Promise.all(['-prayer-eyes.webp','-prayer-hands.png','-expressions.png'].map(async suffix => {
    const img = new Image();
    img.src = new URL('../../../assets/characters/codex-dragon-girl' + suffix, import.meta.url);
    await img.decode();
    return img;
  })).catch(error => {
    // 素材加载失败后允许用户重试，不能永久缓存失败的 Promise。
    original = undefined;
    throw error;
  });
}

// 读取当前角色草稿对应的发型、服饰、画风和眼部图集。
export async function previewArt(settings = {}) {
  const { hairstyle: hair, outfit, tone, artStyle } = dragonLook(settings);
  const asset = new URL('../../../' + hair.image, import.meta.url).href;
  const image = await loadDragonPortrait(asset, outfit, artStyle, { tone });
  const portrait = tintedDragonPortrait(image,tone);
  portrait.dataset.outfit = outfit.id;
  const [eyes, hands, eyeAtlas] = image.actions ? [] : await originalActions();
  return { portrait, asset, closed:image.whiteBlink ?? eyes, clean:image.whiteBlinkClean,
    hands:image.actions?.hands ?? hands, eyeShapes:image.whiteBlinkShape, eyeAtlas,
    atlas:!image.whiteBlink, eyeRow:hair.shortForelock ? 1 : 0 };
}

// 设置预览使用独立时间轴，不向任务线程发送伪造的状态。
export function previewFrame(name, time, closed = true) {
  const start = 0;
  if (name === 'sweat') return { sweat:start, sweatIntensity:Math.min(1,time/2200) };
  if (name === 'think' && time >= DURATIONS.think) return { pose: { name:'idea', start:DURATIONS.think } };
  return { pose: { name, start, closed: closed && canCloseEyes(name) } };
}

// 右侧画布只有在动作页可见时播放。所有动作使用一个帧循环，异步素材失效后不再触碰新画面。
function makePreview(panel, getSettings) {
  const stage = panel.querySelector('.status-stage'), canvas = stage.querySelector('canvas');
  const title = panel.querySelector('#action-title'), description = panel.querySelector('#action-description');
  const badge = stage.querySelector('.preview-badge');
  const layer = document.createElement('canvas');
  const c = canvas.getContext('2d'), eyes = new EyeTracker(stage);
  let sequence = 0, frame, replay, prepared, cached, artKey;

  // 取消渲染和重播，页面隐藏时释放预览单独占用的素材。
  function cancel(release = false) {
    sequence++;
    cancelAnimationFrame(frame);
    clearTimeout(replay);
    eyes.reset();
    stage.style.transform = '';
    badge.style.display = 'none';
    delete panel.dataset.action;
    if (release) {
      cached = null;
      artKey = null;
      layer.width = 0;
      canvas.width = 0;
    }
  }

  // 仅在实际穿搭或画风变化时重取立绘。切换动作沿用相同眼区与材质。
  async function show(scene, choice, enabled) {
    cancel();
    const request = sequence;
    const settings = getSettings();
    const exclusive = isFemme(settings) && scene !== 'circles';
    const key = JSON.stringify([settings.dragonHairstyleId, settings.dragonOutfitId, settings.dragonCosplayId,
      settings.whiteArtStyle, settings.dragonEyeId, settings.dragonEyeColor]);
    const name = exclusive ? scene : choice === 'random' ? ACTION_CHOICES[scene][1] : choice;
    title.textContent = exclusive ? t('femme.' + scene) : actionTitle(name);
    const detail = isWorkAction(name) || name === 'badge' ? 'actions.' + name + '-help' : 'status.' + scene + '-help';
    description.textContent = t(exclusive ? 'femme.' + scene + '-help' : detail);
    panel.querySelector('#action-disabled').hidden = enabled;
    let art, helpers;
    try {
      if (!cached || key !== artKey) {
        artKey = key;
        cached = previewArt(settings);
      }
      art = await cached;
      if (request !== sequence) return;
      if (!exclusive) {
        if (name === 'skill') await prepareReadingFonts();
        if (name === 'summon') helpers = await summonArt(art.portrait.dataset.artStyle || 'original');
        if (BASIC_EXPRESSIONS.includes(scene)) await (prepared ??= eyes.prepareSad());
      }
    } catch {
      if (request !== sequence) return;
      cached = prepared = null;
      stage.hidden = true;
      description.textContent = t('companion-config.unavailable-preview', { name: title.textContent });
      return;
    }
    if (request !== sequence) return;
    stage.hidden = false;
    // 压缩法阵和分身在头顶留白，切换回普通手势时恢复原始比例。
    const expanded = !exclusive && (helpers || name === 'compact');
    stage.classList.toggle('summoning', !!expanded);
    const width = expanded ? Math.round(SUMMON_WIDTH * .6) : 600;
    const height = expanded ? Math.round((SUMMON_TOP + 889) * .6) : 533;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (exclusive) {
      // 使用与真实挂件相同的画布和动作，无额外翻转、发光、代码雨或分身留白。
      const still = settings.motion === false;
      const span = TIMING[name] + (name === 'think' ? TIMING.idea + LEAVE_MS : 0) + LEAVE_MS;
      panel.dataset.action = 'femme-' + name;
      let start = performance.now();
      // 悬停和键盘预览只推进浏览器自身的表演，不发送任何任务或交互消息。
      function playFemme() {
        if (request !== sequence) return;
        const age = Math.min(performance.now() - start, span);
        paintFemme(canvas, art.portrait, previewPerformance(name,age,still));
        if (still) return;
        if (age < span) frame = requestAnimationFrame(playFemme);
        else replay = setTimeout(() => {
          start = performance.now();
          playFemme();
        }, 650);
      }
      playFemme();
      return;
    }
    layer.width = canvas.width;
    layer.height = canvas.height;
    let round = 0;
    // 随机选项交替展示两个候选，经典思考与敲命令轮流展示睁眼和闭眼。
    function play() {
      if (request !== sequence) return;
      const current = choice === 'random' ? ACTION_CHOICES[scene][1 - round % 2] : name;
      const closed = round % 2 === 0;
      round++;
      panel.dataset.action = current;
      title.textContent = actionTitle(current);
      description.textContent = t(isWorkAction(current) || current === 'badge'
        ? 'actions.' + current + '-help' : 'status.' + scene + '-help');
      const started = performance.now();
      const face = BASIC_EXPRESSIONS.includes(current) || current === 'celebrate';
      // 基础表情按桌宠实际时长播完再循环，保留眼泪落下和恢复睁眼的收尾。
      const duration = current === 'think' ? DURATIONS.think + DURATIONS.idea :
        current === 'failure' ? SAD_DURATION : face ? HAPPY_DURATION : DURATIONS[current] ?? 4000;
      eyes.reset();
      if (face) {
        eyes.configure(art.portrait, {
          rect: stage.getBoundingClientRect(), asset: art.asset,
          appearance: { settings: { blinkEnabled: false, eyeTracking: false } },
        }, { scaleX: 1, scaleY: 1, angle: 0, translateX: 0, translateY: 0 });
        eyes.showExpression(current === 'failure' ? 'sad' : 'happy', { source: 'preview' });
      }
      badge.style.display = current === 'badge' ? 'block' : 'none';
      // 设置页与桌宠共用画笔；信封角标和额度预览不需要持续刷新。
      function draw() {
        if (request !== sequence) return;
        const elapsed = Math.min(performance.now() - started, duration - 1);
        const still = settings.motion === false;
        const sample = isWorkAction(current) ? { pose: { name: current, start: 0, end: duration } }
          : current === 'circles' ? { darkness: .9 } : previewFrame(current, elapsed, closed);
        if (helpers) paintSummon(canvas, helpers, elapsed, { portrait: art.portrait, still });
        else if (current === 'compact') {
          c.clearRect(0, 0, canvas.width, canvas.height);
          c.drawImage(art.portrait, (canvas.width - 600) / 2, SUMMON_TOP * .6, 600, 889 * .6);
          paintStatus(layer, sample, elapsed, { ...art, still, compactRoom: SUMMON_TOP });
          c.drawImage(layer, 0, 0);
        } else {
          const material = { ...art, still };
          if (current === 'command') paintCodeRain(canvas, sample.pose, elapsed, material);
          else c.clearRect(0, 0, canvas.width, canvas.height);
          c.drawImage(art.portrait, 0, 0, canvas.width, canvas.height);
          if (!BASIC_EXPRESSIONS.includes(current) && current !== 'badge') {
            paintStatus(layer, sample, elapsed, material);
            c.drawImage(layer, 0, 0);
          }
          const tilt = workTilt(sample.pose, elapsed, still);
          stage.style.transform = tilt ? 'rotate(' + tilt + 'deg)' : '';
        }
        if (current === 'circles' || current === 'badge') return;
        if (!still && !BASIC_EXPRESSIONS.includes(current) && elapsed < duration - 1) {
          frame = requestAnimationFrame(draw);
        } else if (!still || choice === 'random') {
          replay = setTimeout(play, (BASIC_EXPRESSIONS.includes(current) || still ? duration : 0) + 650);
        }
      }
      draw();
    }
    play();
  }
  return { show, cancel };
}

// 场景和动作名称分开翻译，例如「执行命令」可以选「代码雨」或「敲键盘」。
function actionTitle(name) {
  return t(actionLabel(name));
}

// 分开任务状态和动作名称，避免把工作读文件和待机魔法书混为一项。
function actionLabel(name) {
  if (isWorkAction(name)) return 'companion.' + name;
  return (['think', 'wink', 'command', 'computer', 'search', 'read', 'write', 'paint', 'compact', 'skill', 'success', 'badge', 'random'].includes(name)
    ? 'actions.' : 'status.') + name;
}

// 动作页和所有设置共用草稿。预设改变映射，单项变更只影响对应场景。
export function bindStatusSettings(form, getSettings = () => ({ characterId: 'dragon' })) {
  const drafts = new ActionDrafts(form);
  const pane = form.querySelector('[data-settings-pane="actions"]');
  const panel = pane.querySelector('#action-preview');
  const preview = makePreview(panel, () => {
    const current = getSettings();
    return { ...current, characterId:form.elements.characterId?.value || current.characterId,
      motion:form.elements.motion?.checked ?? true };
  });
  const list = form.querySelector('#status-options'), master = form.elements.expressionsEnabled;
  const circles = form.querySelector('#quota-circles-row'), preset = form.elements.actionPreset;
  const extras = form.querySelector('#status-dragon'), basic = form.querySelector('#status-basic');
  const group = form.querySelector('#task-actions');
  const choices = new Map();
  let selected = 'wink', dragon = false, active = false, painted;

  // 根据当前表单选择即时播放，不改动开关、不产生通知和真实任务。
  function select(scene, force = false) {
    if (!dragon || !active || document.hidden) return;
    const row = pane.querySelector('[data-scene="' + scene + '"]');
    if (!row) return;
    const choice = drafts.wearing ? scene : choices.get(scene)?.value || scene;
    const key = FEMME_IDLE.includes(scene) ? 'idleActionCycle' : FEMME_FACES.includes(scene) ? 'idleFaceCycle' : statusKey(scene);
    const enabled = (scene === 'circles' || master.checked) && (form.elements[key]?.checked ?? true);
    if (!force && painted === choice && selected === scene && panel.dataset.action) return;
    pane.querySelector('[data-current]')?.removeAttribute('data-current');
    row.setAttribute('data-current', '');
    selected = scene;
    painted = choice;
    void preview.show(scene, choice, enabled);
  }

  // 标题提示真实触发条件。预览随鼠标停留、键盘聚焦和选择变化自动切换。
  function wire(row, scene) {
    row.dataset.scene = scene;
    // 下拉菜单收起时底下的行会收到 pointerenter，只有真实移动才能切走刚选中的预览。
    row.addEventListener('pointermove', () => select(scene));
    row.addEventListener('focusin', () => select(scene));
    row.addEventListener('change', () => select(scene, true));
  }
  wire(circles, 'circles');

  // 每个场景沿用原来的布尔开关。等待确认始终保留可点击的信封，只选择是否额外举信。
  function addScene(container, scene) {
    const row = element('div', null, 'status-option');
    const label = element('label', scene, 'setting-copy setting-label');
    label.id = statusKey(scene) + '-label';
    if (['command', 'computer', 'waiting'].includes(scene)) label.dataset.i18n = 'actions.scene-' + scene;
    row.append(label);
    const options = ACTION_CHOICES[scene];
    if (options) {
      const picker = element('div', null, 'action-choice');
      const select = element('select');
      select.name = select.id = actionKey(scene);
      select.setAttribute('aria-labelledby', label.id);
      for (const name of options) {
        const option = element('option');
        option.value = name;
        // 预览标题与下拉选项复用同一套六语动作名称。
        option.dataset.i18n = actionLabel(name);
        select.append(option);
      }
      // 主动选择一个动作时同步启用该项，原来关闭的其它场景不受影响。
      select.addEventListener('change', () => {
        if (drafts.wearing) return;
        preset.value = 'custom';
        const control = form.elements[statusKey(scene)];
        if (control) control.checked = true;
        syncSelects(list);
      });
      picker.append(select);
      row.append(picker);
      choices.set(scene, select);
      label.htmlFor = select.id;
    }
    // 专属项为固定表演，只显示名称；原有选择控件留在表单内保留未保存的自定义映射。
    // 点击专属动作名只重播预览。即使自动流汗等分项已关闭，也不用先改变偏好。
    const fixed = element('button', null, 'femme-name');
    fixed.type = 'button';
    fixed.addEventListener('click', () => select(scene,true));
    fixed.hidden = true;
    fixed.dataset.i18n = 'femme.' + scene;
    fixed.id = 'femme-' + scene;
    row.append(fixed);
    if (scene !== 'waiting') {
      const input = element('input', null, 'switch');
      input.name = input.id = statusKey(scene);
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.setAttribute('aria-labelledby', label.id);
      if (!options) label.htmlFor = input.id;
      row.append(input);
    }
    wire(row, scene);
    container.append(row);
  }

  // 任务相关动作集中排列。其他内置角色仍仅显示支持的三种基础反馈。
  group.append(element('div', 'rhythm', 'status-heading'));
  for (const scene of ['wink', 'think', 'command', 'search', 'computer', 'read', 'write', 'paint', 'compact', 'skill', 'waiting']) addScene(group, scene);
  basic.append(element('div', 'basic', 'status-heading'));
  for (const scene of ['success', 'failure', 'tap']) addScene(basic, scene);
  const other = form.querySelector('#status-extras');
  const extraHeading = element('div', null, 'status-heading');
  extraHeading.dataset.i18n = 'actions.extra';
  other.append(extraHeading);
  for (const scene of ['stopped', 'summon', 'sweat']) addScene(other, scene);

  // 普通装扮仍保留原来的信封下拉框。专属装扮多一个可独立关闭的举杯开关。
  const waitRow = group.querySelector('[data-scene="waiting"]');
  const waitSwitch = element('input',null,'switch');
  waitSwitch.name = waitSwitch.id = 'statusWaiting';
  waitSwitch.type = 'checkbox';
  waitSwitch.setAttribute('role', 'switch');
  waitSwitch.setAttribute('aria-labelledby', 'statusWaiting-label');
  const idleLists = [];
  // 两种待机选项及舞步在开关外展示，未开启自动播放时仍可试演。
  for (const [id,names] of [['face', FEMME_FACES],['action', FEMME_IDLE]]) {
    const strip = element('div', null, 'femme-previews');
    strip.hidden = true;
    let dances;
    for (const name of names) {
      if (FEMME_DANCES.includes(name) && !dances) {
        dances = element('div', null, 'femme-dances');
        const heading = element('span', null, 'femme-dance-title');
        heading.dataset.i18n = 'femme.dances';
        dances.append(heading);
        strip.append(dances);
      }
      const button = element('button', null, 'femme-preview');
      button.type = 'button';
      button.dataset.i18n = 'femme.' + name;
      wire(button,name);
      button.addEventListener('click', () => select(name,true));
      (FEMME_DANCES.includes(name) ? dances : strip).append(button);
    }
    form.querySelector('#idle-' + id + '-cycle').parentElement.after(strip);
    idleLists.push(strip);
  }

  // 切换到手势预设时一次启用对应的可选动作。经典预设不清空用户原有分项选择。
  preset.addEventListener('change', () => {
    if (drafts.wearing || preset.value === FEMME) {
      preset.value = drafts.wearing ? FEMME : getSettings().actionPreset || 'classic';
      syncSelects(list);
      return;
    }
    if (preset.value !== 'custom') {
      const type = preset.value === 'gestures' ? 1 : 0;
      for (const [scene, input] of choices) {
        input.value = ACTION_CHOICES[scene][type];
        if (type && form.elements[statusKey(scene)]) form.elements[statusKey(scene)].checked = true;
      }
      syncSelects(list);
    }
    // 保持用户正在对比的场景，不把预览跳回任务开始。
    select(selected, true);
  });

  // 处理换装、角色切换、恢复草稿和国际化更新，保持右侧预览与用户看到的角色一致。
  function sync() {
    const settings = getSettings();
    const role = form.elements.characterId?.value || settings.characterId;
    dragon = role === 'dragon' && !settings.characterAsset;
    const wearing = isFemme({ ...settings, characterId: role });
    if (wearing && !waitSwitch.isConnected) waitRow.append(waitSwitch);
    drafts.switchTo(wearing, settings);
    if (!wearing) waitSwitch.remove();
    for (const option of preset.options) option.disabled = (option.value === FEMME) !== wearing;
    for (const [name, input] of choices) {
      const row = input.closest('[data-scene]');
      row.querySelector('.action-choice').hidden = input.disabled = wearing || !dragon;
      row.querySelector('label').htmlFor = wearing || !dragon ? statusKey(name) : input.id;
    }
    for (const title of list.querySelectorAll('.femme-name')) {
      title.hidden = !wearing;
      const input = title.closest('[data-scene]').querySelector('.switch');
      if (input && wearing) input.setAttribute('aria-describedby', title.id);
      else input?.removeAttribute('aria-describedby');
    }
    for (const strip of idleLists) strip.hidden = !wearing;
    for (const id of ['face','action']) {
      const copy = form.querySelector('#idle-' + id + '-cycle-help');
      copy.dataset.i18n = (wearing ? 'femme.' : 'ui.') + 'idle-' + id + '-cycle-help';
      copy.textContent = t(copy.dataset.i18n);
    }
    if (!wearing && (FEMME_IDLE.includes(selected) || FEMME_FACES.includes(selected))) selected = 'wink';
    const supported = supportsBasicSettings(role, settings.characterAsset);
    list.hidden = !supported;
    list.disabled = !master.checked;
    // 其他角色沿用基础表情，隐藏的手势与专属场景既不可操作也不清除草稿。
    form.querySelector('#action-type').hidden = preset.disabled = !dragon;
    group.hidden = group.disabled = extras.hidden = extras.disabled = !dragon;
    circles.hidden = form.elements.statusCircles.disabled = panel.hidden = !dragon;
    syncSelects(list);
    const help = form.querySelector('#status-help');
    help.dataset.i18n = wearing ? 'femme.help' : dragon ? 'status.help' : 'status.basic-help';
    help.textContent = t(help.dataset.i18n);
    help.hidden = !supported;
    form.querySelector('#idle-face-options').hidden = !form.elements.idleFaceCycle.checked;
    // 只有启用待机动作时才会发生两种打断。隐藏后不改变用户已保存的方向。
    const idleActions = form.elements.idleActionCycle.checked;
    form.querySelector('#idle-options').hidden = !idleActions;
    form.querySelector('#action-switching').hidden = !idleActions;
    if (!dragon || !active || document.hidden) preview.cancel(true);
    else select(selected, true);
  }
  // 离开动作页时撤销正在解码的请求、眨眼、手势循环和定时器。
  sync.drafts = drafts;
  sync.setActive = visible => {
    // 只有打开动作页时才监听窗口可见性，离开后不再重建预览或响应后台事件。
    if (!!visible !== active) {
      active = !!visible;
      if (active) document.addEventListener('visibilitychange', sync);
      else document.removeEventListener('visibilitychange', sync);
    }
    sync();
  };
  master.addEventListener('change', sync);
  form.elements.idleFaceCycle.addEventListener('change', sync);
  form.elements.idleActionCycle.addEventListener('change', sync);
  window.addEventListener('pagehide', () => preview.cancel(true));
  return sync;
}
