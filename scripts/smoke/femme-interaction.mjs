import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeSettings } from '../../src/core/settings.js';
import { FEMME, FEMME_DANCES, FEMME_KEYS } from '../../src/shared/femme-actions.js';

// 使用隔离页面和模拟时间。事件只在无头文档中分派，不向系统桌面注入输入。
export async function verifyFemmeActions(context, origin, model, selected, output) {
  const page = await context.newPage();
  const clock = new Date('2026-12-01T13:00:00Z');
  await page.clock.install({time:clock});
  await page.clock.pauseAt(new Date(+clock + 1000));
  const settings = normalizeSettings({ ...selected, soundEnabled:false, blinkEnabled:false, eyeTracking:false,
    motion:true, statusCooldown:false, femmeActions:Object.fromEntries(FEMME_KEYS.filter(k=>k.startsWith('status')).map(k=>[k,true])) });
  await page.addInitScript(initial => {
    window.model = initial;
    window.events = [];
    window.dragonGirl = new Proxy({
      bootstrap:async () => window.model,
      ready:() => { window.ready = true; },
      onLayout:fn => { window.layout = fn; },
      onPoke:fn => { window.poke = fn; },
      onExpression:fn => { window.expression = fn; },
      onDragging:fn => { window.dragging = fn; },
      onCursor:fn => { window.cursor = fn; },
      interactive:on => { window.hit = on; },
      beginGesture:() => window.events.push('down'),
      endGesture:() => window.events.push('up'),
      cancelGesture:() => window.events.push('cancel'),
      toggleWaits:() => window.events.push('waits'),
      assetError:() => { throw Error('专属立绘加载失败'); },
    }, { get:(obj, key) => obj[key] ?? (() => {}) });
  },{ ...model, appearance:{ ...model.appearance, settings } });
  await page.goto(origin + '/src/renderer/character.html');
  await page.waitForFunction(() => window.ready,null,{ polling:40 });
  await page.evaluate(() => {
    const host = document.querySelector('#character');
    const stage = document.querySelector('#stage');
    const surface = document.querySelector('#femme-action');
    const bounds = window.model.rect;
    // 真实捕获由独立桌面验收。无头 DOM 事件仅模拟捕获标志和松手通知。
    const pointers = new Set();
    stage.setPointerCapture = id => pointers.add(id);
    stage.hasPointerCapture = id => pointers.has(id);
    stage.releasePointerCapture = id => pointers.delete(id);
    window.pointer = type => stage.dispatchEvent(new PointerEvent(type,{
      bubbles:true,cancelable:true,button:0,pointerId:21,isPrimary:true,
      clientX:bounds.x+78,clientY:bounds.y+90,screenX:401,screenY:220,
    }));
    window.send = change => {
      window.model = { ...window.model, ...change };
      window.layout(window.model);
    };
    // 一轮任务只有一个递增的工具事件编号。重复布局不能重新触发手势。
    let eventId = 0;
    window.task = (name,turn = 1) => {
      const time = Date.now();
      const statusActivity = { level:0, turns:name ? [{id:turn,since:time,started:false,output:0}] : [],
        tool:name ? { id:++eventId,time,turn,actions:[name] } : null };
      window.send({statusActivity});
    };
    window.stats = { samples:0, drifts:[], acts:[] };
    // 记录每个实际渲染帧，除朝向切换外，整个时间轴的外框和变换必须与初始帧一致。
    function measure() {
      const rect = host.getBoundingClientRect();
      const entry = [rect.x,rect.y,rect.width,rect.height];
      const original = [bounds.x,bounds.y,bounds.width,bounds.height];
      if (entry.some((n,i) => n !== original[i])) window.stats.drifts.push(entry);
      const action = host.dataset.femmeAction || '';
      if (window.stats.acts.at(-1) !== action) window.stats.acts.push(action);
      window.stats.samples++;
      requestAnimationFrame(measure);
    }
    measure();
    // 记录手套与壶身接触区，在歪头期间逐字节比较。下巴和耳尖不在这个区域。
    window.snapshot = () => {
      const patch = document.createElement('canvas');
      patch.width = 104; patch.height = 30;
      const c = patch.getContext('2d');
      if (!surface.hidden) c.drawImage(surface,86,237,104,30,0,0,104,30);
      return { action:host.dataset.femmeAction, tap:host.hasAttribute('data-femme-tap'),
        old:!!document.querySelector('#dragon-expression:not([hidden]),#status-art:not([hidden]),#code-rain:not([hidden])'),
        hand:patch.toDataURL(), transform:host.style.transform };
    };
  });
  // 保存真实角色图层，不借用设置预览替代桌宠帧。
  async function capture(name) {
    const snapshot = await page.evaluate(() => window.snapshot());
    assert.equal(snapshot.old, false, '普通龙娘图层泄漏 '+name);
    if (output && snapshot.action) {
      const image = await page.evaluate(() => {
        const source = document.querySelector('#femme-action');
        if (!window.model.flipped) return source.toDataURL();
        // 镜像由角色外层矩阵完成，导出独立透明画布时保留最终朝向。
        const canvas = source.cloneNode();
        const c = canvas.getContext('2d');
        c.setTransform(-1,0,0,1,source.width,0);
        c.drawImage(source,0,0);
        return canvas.toDataURL();
      });
      await fs.writeFile(path.join(output,name+'.png'),Buffer.from(image.split(',')[1],'base64'));
    }
    return snapshot;
  }
  await page.evaluate(() => window.task('command'));
  await page.clock.runFor(540);
  const before = await capture('01-shaking');
  assert.equal(before.action,'command');
  await page.evaluate(() => window.pointer('pointerdown'));
  const down = await capture('02-down');
  assert.ok(before.hand === down.hand,'按下时壶和手的位置改变');
  assert.equal(down.tap,false);
  await page.evaluate(() => { window.pointer('pointerup'); window.poke('femme-soule'); });
  const held = await capture('03-up');
  await page.clock.runFor(511);
  const tipsy = await capture('04-tipsy');
  assert.ok(tipsy.tap && tipsy.action === 'command' && tipsy.hand === held.hand,'歪头时道具未保持');
  await page.evaluate(() => { window.poke('femme-soule'); window.poke('femme-soule'); });
  await page.clock.runFor(777);
  assert.ok((await capture('05-multi')).hand === held.hand,'连点不应补摇');
  await page.clock.runFor(875);
  const resume = await capture('06-resume');
  assert.ok(resume.action === 'command' && !resume.tap && resume.hand !== held.hand,'原命令应接着摇');
  await page.evaluate(() => {
    window.pointer('pointerdown'); window.dragging(true); window.pointer('pointermove'); window.pointer('pointerup');
  });
  await page.clock.runFor(395);
  const drag = await capture('07-drag');
  assert.ok(!drag.tap && drag.action === 'command','拖动不能歪头或撤掉道具');
  assert.deepEqual(await page.evaluate(() => window.events),['down','up','down','up']);
  // 任务结果经通知与布局两条通道先后到达，播放期间旧任务不能回场。
  for (const [source,name] of [['celebrate','success'],['sad','failure'],['stopped','stopped']]) {
    await page.evaluate(() => window.task('command'));
    await page.clock.runFor(511);
    await page.evaluate(() => window.poke('femme-soule'));
    await page.clock.runFor(360);
    await page.evaluate(source => {
      window.task(null);
      window.expression({name:source,source:'task',outfit:'femme-soule'});
      window.expression({name:source,source:'task',outfit:'femme-soule'});
    },source);
    await page.clock.runFor(95);
    assert.equal((await capture('08-drop-'+name)).action,'command');
    await page.clock.runFor(511);
    const result = await capture('09-'+name);
    assert.ok(result.action === name && !result.tap, '结果没有接管 '+name);
    await page.clock.runFor(3911);
    assert.equal((await capture('10-rest-'+name)).action,undefined);
  }
  // 一次连续交接中只使用最后收到的任务。
  await page.evaluate(() => window.task('command'));
  await page.clock.runFor(480);
  await page.evaluate(() => window.poke('femme-soule'));
  await page.clock.runFor(411);
  await page.evaluate(() => { window.task('read',2); window.task('write',3); });
  await page.clock.runFor(525);
  assert.equal((await capture('11-replace')).action,'write');
  await page.evaluate(() => {
    const visible = {x:0,y:0,width:411,height:411};
    window.send({mail:{count:2,open:false,visible}});
    document.querySelector('#wait-badge').click();
  });
  await page.clock.runFor(856);
  assert.equal((await capture('12-waiting')).action,'waiting');
  assert.equal(await page.evaluate(() => window.events.at(-1)),'waits');
  await page.evaluate(() => window.poke('femme-soule'));
  await page.clock.runFor(403);
  assert.equal((await capture('13-waiting-tap')).action,'waiting');
  const stats = await page.evaluate(() => window.stats);
  assert.deepEqual(stats.drifts,[]);
  assert.equal(stats.acts.filter(name=>name==='success').length,1);
  assert.ok(!stats.acts.includes('read'),'中间事件不应重播');
  console.log('逐帧检查、轻戳、拖动、连点、结果衔接、待办与任务替换',stats);
  await page.evaluate(() => {
    window.send({visible:false});
    window.send({visible:true,mail:null});
    window.task(null);
  });
  await page.clock.runFor(400);
  assert.equal((await capture('14-hidden')).action,undefined);
  // 原生翻转矩阵在两个朝向下都只做镜像。按歪头后的缺口和耳尖坐标检查透明穿透。
  for (const flipped of [false,true]) {
    const hits = await page.evaluate(({settings,flipped})=>{
      window.send({flipped, appearance:{...window.model.appearance,settings:{...settings,motion:false}}});
      window.poke('femme-soule');
      const rect=window.model.rect;
      return [[155,648],[87,785],[673,843],[663,70]].map(([x,y])=>{
        window.cursor({x:rect.x+rect.width*(flipped ? 1-x/1330 : x/1330), y:rect.y+rect.height*y/1182});
        return window.hit;
      });
    },{settings,flipped});
    assert.deepEqual(hits,[false,true,true,false]);
    assert.ok((await capture('15-mirror-'+flipped)).tap);
    await page.clock.runFor(1500);
    assert.equal((await capture('16-mirror-rest')).action,undefined);
  }
  // 禁用举杯时信封照常可用。关闭轻戳和命令时即使收到迟到的布局也不能触发旧动作。
  await page.evaluate(settings=>{
    window.send({flipped:false,appearance:{...window.model.appearance,settings:{...settings,motion:false,
      femmeActions:{...settings.femmeActions,statusWaiting:false,statusTap:false,statusCommand:false}}}});
    window.task('command',11);
    window.poke('femme-soule');
    window.send({mail:{count:1,visible:{x:0,y:0,width:411,height:411}}});
    document.querySelector('#wait-badge').click();
  },settings);
  assert.equal((await capture('17-off')).action,undefined);
  assert.equal(await page.evaluate(()=>window.events.filter(event=>event==='waits').length),2);
  // 真实自然眨眼计数触发两条独立的循环。时钟、随机源及角色都限定在本无头页面。
  for (const [key,expected] of [['idleFaceCycle','drowsy'],['idleActionCycle','nap']]) {
    await page.evaluate(({settings,key})=>{
      window.send({visible:false,mail:null});
      window.task(null);
      Math.random = ()=>0;
      window.send({visible:true,appearance:{...window.model.appearance,settings:{...settings,blinkEnabled:true,
        femmeActions:{...settings.femmeActions,[key]:true,idleActionBlinks:3,idleFaceBlinks:3}}}});
    },{settings,key});
    await page.clock.runFor(10500);
    assert.equal((await capture('18-before')).action,undefined);
    await page.clock.runFor(1400);
    assert.equal((await capture('19-'+expected)).action,expected);
  }
  await page.evaluate(()=>window.task('read',19));
  await page.clock.runFor(500);
  assert.equal((await capture('20-idle-to-read')).action,'read');
  await page.evaluate(()=>window.poke('femme-soule'));
  await page.clock.runFor(366);
  assert.equal((await capture('21-read-tap')).action,'read');
  await page.evaluate(()=>{
    window.send({praying:true});
    window.task(null);
  });
  await page.clock.runFor(656);
  assert.equal((await capture('22-prayer')).action,'prayer');
  await page.evaluate(()=>window.send({praying:false}));
  await page.clock.runFor(366);
  assert.equal((await capture('23-rest')).action,undefined);
  // 自动开关关闭时，菜单仍可独立点播三段完整舞步与汗珠，不能改变保存的偏好。
  await page.evaluate(settings => {
    window.send({visible:false,mail:null});
    window.task(null);
    window.send({visible:true,appearance:{...window.model.appearance,settings:{...settings,blinkEnabled:false,
      femmeActions:{...settings.femmeActions,idleActionCycle:false,idleFaceCycle:false,statusSweat:false}}}});
  },settings);
  for (const scene of [...FEMME_DANCES,'sweat','success','search']) {
    await page.evaluate(name => window.expression({name,source:'preview',outfit:'femme-soule'}),scene);
    await page.clock.runFor(scene==='bounce'?330:591);
    assert.equal((await capture('24-'+scene)).action,scene);
  }
  assert.ok(await page.evaluate(()=>{
    const flags=window.model.appearance.settings.femmeActions;
    return !flags.statusSweat && !flags.idleActionCycle;
  }));
  // 独立内存配置开启随机循环后，三次自然眨眼抽到末项。读文件到来时须及时停舞。
  await page.evaluate(settings=>{
    window.send({visible:false});
    Math.random=()=>.999;
    window.send({visible:true,appearance:{...window.model.appearance,settings:{...settings,blinkEnabled:true,
      idleOverridesStatus:true, femmeActions:{...settings.femmeActions,idleActionCycle:true,
        idleFaceCycle:false,idleActionBlinks:3,idleActionRandom:true}}}});
  },settings);
  await page.clock.runFor(24250);
  assert.equal((await capture('25-idle-reel')).action,'reel');
  await page.evaluate(()=>window.task('read',24));
  await page.clock.runFor(550);
  assert.equal((await capture('26-dance-to-read')).action,'read');
  await page.evaluate(()=>window.task(null));
  await page.clock.runFor(430);
  const extended = await page.evaluate(()=>({samples:window.stats.samples,drifts:window.stats.drifts}));
  assert.deepEqual(extended.drifts,[]);
  console.log('含双向缺口命中、关闭自动播放后手动试演、待机舞步、工作打断、合掌和恢复的逐帧复核',extended);
  // 换装时取消旧的预览、歪头和退场，迟到的消息不能重新穿回。
  await page.evaluate(({normal,femme,tag}) => {
    window.expression({name:'read',source:'preview',outfit:tag});
    window.poke(tag);
    for (const settings of [normal,femme,normal]) window.send({appearance:{ ...window.model.appearance,settings }});
    window.poke(tag);
    window.expression({name:'prayer',source:'preview',outfit:tag});
  },{ normal:model.appearance.settings, femme:settings, tag:FEMME });
  await page.waitForFunction(() => document.querySelector('#portrait')?.dataset.outfit === 'midnight-duffle',null,{polling:40});
  await page.clock.runFor(1000);
  assert.equal(await page.locator('#femme-action').isHidden(),true);
  assert.equal(await page.locator('#prayer-hands').isHidden(),true);
  await page.close();
}
