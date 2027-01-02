import assert from 'node:assert/strict';
import path from 'node:path';
import { languageOptions, languageFor } from '../../src/core/locales.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { FEMME, FEMME_DANCES, FEMME_FACES, FEMME_IDLE, FEMME_RESULTS, FEMME_TASKS } from '../../src/shared/femme-actions.js';

// 打开真实表单和衣柜，只把主进程替换成内存设置。窗口、声音、账户及文件系统都不接入。
export async function verifyFemmeSettings(context,origin,model,output) {
  const page = await context.newPage();
  await page.setViewportSize({width:1176,height:828});
  let saved = normalizeSettings({ ...model.appearance.settings, locale:'zh-CN', snowEnabled:false,
    actionPreset:'custom',actionCommand:'typing',actionSearch:'search',actionSuccess:'random',
    idleActionCycle:false,idleActionBlinks:3,idleFaceCycle:true,idleFaceBlinks:4,statusSearch:true,statusSweat:false });
  const requests = [];
  // 保留主进程实际使用的字段校验，监控页面只能读取合成快照。
  await page.exposeFunction('preferenceCommand',(command,value) => {
    requests.push(command);
    if (command === 'snapshot') return { settings:saved, languages:languageOptions(),language:languageFor(saved.locale),
      appearance:{scale:.6},systemZone:'Asia/Shanghai',instances:[],appVersion:'1.11.3',dashboardVisible:true,nativeDesktop:true };
    if (command === 'dragon-equipment') {
      assert.equal(value.slotId,'cosplay');
      saved = normalizeSettings({...saved,dragonCosplayId:value.itemId});
      return saved;
    }
    if (command === 'settings') {
      saved = normalizeSettings({...value,dragonCosplayId:saved.dragonCosplayId});
      return saved;
    }
    if (command === 'update-status') return {status:'idle'};
    if (command === 'plugins' || command === 'reset-view') return null;
    throw Error('表演预览不允许调用 '+command);
  });
  // 测试域已移除自动启动标签。先绑定内存命令，再载入未经改写的正式管理页入口。
  async function open() {
    await page.goto(origin + '/src/renderer/dashboard.html');
    await page.evaluate(async () => {
      window.dragonGirl = new Proxy({
        command:window.preferenceCommand,
        onLocale:fn => { window.swapLanguage=fn; },
        onMonitor:fn => { window.monitor=fn; },
      },{ get:(obj,key) => obj[key] ?? (()=>()=>{}) });
      await import('./dashboard.js');
    });
    await page.waitForFunction(() => window.monitor || document.querySelector('#toast')?.textContent?.includes('失败'));
    assert.ok(await page.evaluate(()=>!!window.monitor),await page.locator('#toast').textContent());
    await actions();
  }
  // 所有点击都由无头测试文档分派。表单提交与用户从其它设置页保存走同一路径。
  async function click(selector) {
    await page.locator(selector).evaluate(el => el.click());
  }
  // 让设置侧栏与动作选项卡均走真实的页面切换回调。
  async function actions() {
    await click('button[data-tab=settings]');
    await click('[data-settings-tab=actions]');
    await page.locator('#action-preview[data-action]').waitFor({state:'attached'});
  }
  // 使用真实的套装按钮切换，不向设置页注入期望值。
  async function dress(on) {
    await click('button[data-tab=dragon-config]');
    await click('#dragon-config [data-slot="cosplay"]');
    await click('#dragon-gear-options button:'+(on?'last':'first')+'-child');
    await page.locator('#dragon-config-portrait[data-outfit="'+(on?FEMME:'midnight-duffle')+'"]').waitFor();
    await actions();
  }
  // 用真实保存按钮，等新的绑定值和取消基线一起生效。
  async function save() {
    await click('#save-settings');
    await page.waitForFunction(() => !document.querySelector('#save-settings').disabled &&
      document.querySelector('#dirty-hint').dataset.dirty === 'false');
  }
  // 下拉框的原生选项与自绘菜单必须同时禁用不可用的动作类型。
  async function locked(on) {
    assert.equal(await page.locator('#action-preset').inputValue(),on?FEMME:'custom');
    const disabled = on ? [true,true,true,false] : [false,false,false,true];
    assert.deepEqual(await page.locator('#action-preset option').evaluateAll(nodes=>nodes.map(n=>n.disabled)),disabled);
    await click('[data-select="action-preset"]');
    assert.deepEqual(await page.locator('#action-preset-list [role=option]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-disabled')==='true')),disabled);
    await click('#action-preset-list [aria-disabled="true"][data-value="'+(on?'classic':FEMME)+'"]');
    assert.equal(await page.locator('#action-preset').inputValue(),on?FEMME:'custom');
    await click('[data-select="action-preset"]');
    assert.equal(await page.locator('#actionSearch').isDisabled(),on);
    assert.equal(await page.locator('#statusWaiting').count(),Number(on));
    assert.equal(await page.locator('#statusSearch').isEnabled(),true);
    assert.equal(await page.locator('#actionCommand').inputValue(),'typing');
    assert.equal(await page.locator('#actionSuccess').inputValue(),'random');
  }
  await open();
  await locked(false);
  // 未保存的普通偏好仍是草稿。第一次穿上只继承已保存选择。
  await click('#statusSearch');
  await dress(true);
  await locked(true);
  assert.ok(await page.locator('#statusSearch').isChecked());
  await dress(false);
  assert.ok(!await page.locator('#statusSearch').isChecked());
  await click('#cancel-settings');
  await dress(true);
  const commandsBeforePreview = requests.length;
  const preview = page.locator('#action-preview');
  const bounds = await page.locator('.status-stage > canvas').boundingBox();
  // 按本机两个自动开关关闭的组合验证。预览不会改变设置或发出桌宠命令。
  assert.ok(!await page.locator('#idle-action-cycle').isChecked());
  for (const scene of ['success','search','sweat',...FEMME_DANCES]) {
    const selector = FEMME_DANCES.includes(scene) ? '.femme-dances [data-scene="'+scene+'"]' : '#femme-'+scene;
    assert.ok(await page.locator(selector).isVisible());
    await click(selector);
    await page.locator('#action-preview[data-action="femme-'+scene+'"]').waitFor({state:'attached'});
    assert.ok(!await page.locator('#statusSweat').isChecked());
    assert.ok(!await page.locator('#idle-action-cycle').isChecked());
    if (scene === 'sweat' || FEMME_DANCES.includes(scene)) assert.ok(await page.locator('#action-disabled').isVisible());
    assert.deepEqual(await page.locator('.status-stage > canvas').boundingBox(),bounds);
  }
  // 滚到酒馆舞步时右栏会自然吸顶。分别对比滚动前和吸顶后的落点，截图后恢复原滚动位置。
  const strip = page.locator('.femme-dances');
  const offsets = await strip.evaluate(el => {
    const saved = [];
    for (let n=el.parentElement; n; n=n.parentElement) saved.push(n.scrollTop);
    return saved;
  });
  await strip.scrollIntoViewIfNeeded();
  const sticky = await page.locator('.status-stage > canvas').boundingBox();
  for (const name of FEMME_DANCES) {
    await click('.femme-dances [data-scene="'+name+'"]');
    await page.locator('#action-preview[data-action="femme-'+name+'"]').waitFor({state:'attached'});
    assert.deepEqual(await page.locator('.status-stage > canvas').boundingBox(),sticky);
  }
  if (output) {
    await page.waitForTimeout(580);
    await page.screenshot({path:path.join(output,'dance-preview-off.png'),scale:'css'});
  }
  await strip.evaluate((el,saved) => {
    let i = 0;
    for (let n=el.parentElement; n; n=n.parentElement) n.scrollTop = saved[i++];
  },offsets);
  assert.deepEqual(await page.locator('.status-stage > canvas').boundingBox(),bounds);
  await click('#idle-action-cycle');
  for (const scene of [...FEMME_TASKS,...FEMME_RESULTS,...FEMME_FACES,...FEMME_IDLE,'tap']) {
    const row = page.locator('[data-scene="'+scene+'"]');
    await row.evaluate(el=>el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true})));
    await page.locator('#action-preview[data-action="femme-'+scene+'"]').waitFor({state:'attached'});
    const rect = await page.locator('.status-stage > canvas').boundingBox();
    assert.deepEqual(rect,bounds,scene+' 的预览改变角色尺寸或落点');
    assert.equal(await preview.locator('#action-title').textContent(),languageFor('zh-CN').catalog.messages['femme.'+scene]);
    assert.ok(!((await preview.locator('#action-description').textContent()).includes('femme.')));
  }
  // 键盘聚焦与悬停应选择同一个场景，且不会自动打开已经关闭的开关。
  await page.locator('#statusCommand').evaluate(el => el.focus({preventScroll:true}));
  await page.locator('#action-preview[data-action=femme-command]').waitFor({state:'attached'});
  assert.equal(requests.length,commandsBeforePreview,'预览不应触发主进程请求');
  if (output) {
    await page.waitForTimeout(515);
    await page.screenshot({path:path.join(output,'action-settings.png'),scale:'css'});
  }
  // 同一份表单在窄窗和常规宽度下切换语言，不能丢失已锁定的动作、按钮名称和未保存的勾选。
  for (const [width, height] of [[880,660],[1176,828]]) {
    await page.setViewportSize({width,height});
    for (const {locale} of languageOptions()) {
      const language = languageFor(locale);
      const messages = language.catalog.messages;
      const overflow = await page.evaluate(async language => {
        window.swapLanguage(language);
        await document.fonts.ready;
        const rows = document.querySelectorAll('.action-settings [data-scene],.femme-previews,#action-type,.femme-name,.femme-dances');
        return [...rows].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.textContent.slice(0,18));
      },language);
      assert.deepEqual(overflow,[],locale+' '+width);
      // 核对实际渲染的八个导航名称和侧栏标题，避免不同功能重名或韩语末字折到下一行。
      const tabs = await page.locator('[data-settings-tab]').allTextContents();
      assert.equal(tabs.length,8);
      assert.equal(new Set(tabs.map(label=>label.trim())).size,tabs.length,locale);
      const brand = await page.locator('.brand strong').evaluate(el => {
        const line = parseFloat(getComputedStyle(el).lineHeight);
        return {single:el.getBoundingClientRect().height <= line+1, fits:el.scrollWidth <= el.clientWidth+1};
      });
      assert.deepEqual(brand,{single:true,fits:true},locale+' '+width);
      assert.equal(await page.locator('#action-preset').inputValue(),FEMME);
      assert.equal(await page.locator('#action-preset option:checked').textContent(),messages['dragon-gear.femme-soule']);
      assert.equal(await page.locator('#femme-command').textContent(),messages['femme.command']);
      assert.equal(await page.locator('.femme-dance-title').textContent(),messages['femme.dances']);
      assert.deepEqual(await page.locator('.femme-dances button').allTextContents(),FEMME_DANCES.map(name=>messages['femme.'+name]));
      assert.ok(await page.locator('#idle-action-cycle').isChecked());
      assert.ok(!await page.locator('#statusSweat').isChecked());
      if (output && width === 880) await page.screenshot({path:path.join(output,'settings-'+locale+'.png'),scale:'css'});
    }
  }
  console.log('专属动作六语按钮、锁定状态与草稿通过，已核对 880 和 1176 两种窗口宽度。');
  await page.evaluate(language=>window.swapLanguage(language),languageFor('zh-CN'));
  await click('#statusSearch');
  await click('#statusWaiting');
  await click('#idle-action-random');
  await click('[data-select="idle-frequency"]');
  await click('#idle-frequency-list [data-value="6"]');
  await click('[data-settings-tab=appearance]');
  await save();
  assert.ok(saved.statusSearch && !saved.femmeActions.statusSearch && !saved.femmeActions.statusWaiting);
  assert.ok(!saved.idleActionCycle && saved.femmeActions.idleActionCycle && !saved.femmeActions.statusSweat);
  assert.equal(saved.actionPreset,'custom');
  assert.equal(saved.actionCommand,'typing');
  assert.equal(saved.actionSuccess,'random');
  assert.deepEqual([saved.idleActionBlinks,saved.femmeActions.idleActionBlinks],[3,6]);
  assert.deepEqual([saved.idleActionRandom,saved.femmeActions.idleActionRandom],[false,true]);
  await open();
  await locked(true);
  assert.equal(await page.locator('#idle-frequency').inputValue(),'6');
  assert.ok(!await page.locator('#statusSearch').isChecked());
  await click('#statusSearch');
  await click('#cancel-settings');
  assert.ok(!await page.locator('#statusSearch').isChecked());
  await dress(false);
  await locked(false);
  assert.equal(await page.locator('#idle-frequency').inputValue(),'3');
  assert.ok(await page.locator('#statusSearch').isChecked());
  await click('#dynamic-expressions');
  await dress(true);
  assert.equal(await page.locator('#dynamic-expressions').isChecked(),false);
  assert.equal(await page.locator('#statusSearch').isDisabled(),true);
  assert.equal(await page.locator('#idle-frequency').inputValue(),'6');
  assert.equal(requests.filter(name=>name==='settings').length,1);
  console.log('真实设置表单验证通过，含六语预览、草稿穿脱、开关、取消、重载和锁定');
  await page.close();
}
