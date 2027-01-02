import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeSettings, SettingsStore } from '../../src/core/settings.js';
import { supportsNativeDesktop } from '../../src/core/platform.js';
import { dragonLook } from '../../src/shared/dragon-gear.js';
import { languageFor, languageOptions } from '../../src/core/locales.js';
import { Monitor } from '../../src/main/monitor.js';
import { activityMode, enabledToolActions, shadeEnabled } from '../../src/shared/status-expressions.js';
import { StatusCycle } from '../../src/shared/status-cycle.js';
import { activeActions, FEMME, FEMME_KEYS, FEMME_DANCES, FEMME_IDLE, FEMME_FACES, FEMME_MANUAL, FEMME_TASKS,
  FEMME_RESULTS, isFemme } from '../../src/shared/femme-actions.js';
import { FemmeTimeline, previewPerformance } from '../../src/renderer/femme/timeline.js';
import { actingPose, TIMING, tapPose } from '../../src/renderer/femme/pose.js';
import { headPlacement } from '../../src/renderer/femme/portrait.js';
import { choreography } from '../../src/renderer/femme/choreography.js';
import { shortFists } from '../../src/renderer/femme/service.js';
import { lensHand } from '../../src/renderer/femme/gestures.js';
import { FemmeStage } from '../../src/renderer/femme/stage.js';
import { LEAVE_MS } from '../../src/shared/work-transition.js';

const normal = normalizeSettings({ actionPreset:'custom', actionSearch:'typing', actionCommand:'typing',
  actionWaiting:'badge', actionSuccess:'random', statusSweat:false, statusSkill:false, statusStopped:false,
  idleActionBlinks:5, idleActionCycle:true, idleFaceBlinks:3, idleFaceRandom:true, statusCircles:true });
const dressed = normalizeSettings({ ...normal,dragonCosplayId:FEMME });

// 使用旧版能保存的选择和真实配置读写器，核对首次启动、保存、重启都不替用户决定套装。
test('新装与旧角色默认不穿 Cosplay，已选角色、插件部件、独立图片及普通装扮均保留', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-upgrade-look-'));
  t.after(() => fs.rm(directory, { recursive:true, force:true }));
  const store = new SettingsStore(directory);
  const first = await store.load();
  assert.equal(first.characterId, 'dragon');
  assert.equal(first.dragonCosplayId, 'off');
  assert.equal(Object.hasOwn(first, 'femmeActions'), false);
  const original = { ...normal, dragonHairstyleId:'ponytail', dragonOutfitId:'midnight-duffle',
    whiteArtStyle:'wool', dragonEyeId:'custom', dragonEyeColor:'#579acf', mode:first.mode };
  delete original.dragonCosplayId;
  for (const selection of [
    {characterId:'dragon'}, {characterId:'kanna',kannaOutfitId:'yukata'},
    {characterId:'maro',maroOutfitId:'cardigan-redraw'}, {characterId:'kokkoro',kokkoroArtStyle:'pencil'},
    {characterId:'official.miku',packGear:{'official.miku':{preset:'classic_series',style:'sakura'}}},
    {characterId:'example.role',packGear:{'example.role':{hair:'short'}}},
    {characterId:'dragon',characterAsset:'a'.repeat(32)+'.png'},
  ]) {
    const previous = { ...original, ...selection };
    const expected = { ...previous, dragonCosplayId:'off' };
    await fs.writeFile(store.file, JSON.stringify(previous));
    assert.deepEqual(await store.load(), expected);
    await store.save(store.value);
    const next = await new SettingsStore(directory).load();
    assert.deepEqual(next, expected);
    assert.equal(activeActions(next), next);
    assert.equal(dragonLook(next).outfit.id, original.dragonOutfitId);
  }
  // 插件还在加载时可能临时借用普通龙娘立绘。保留过去穿过的套装，但不能在其他角色下提前显示。
  const pending = normalizeSettings({...original,characterId:'example.role',dragonCosplayId:FEMME});
  assert.equal(pending.dragonCosplayId,FEMME);
  assert.equal(dragonLook(pending).outfit.id,original.dragonOutfitId);
  assert.equal(dragonLook({...pending,characterId:'dragon'}).outfit.id,FEMME);
});

// 即使没有开启工具采集，普通的工作状态和待办也足以避开自动舞步。
test('舞步只在没有工作、待办和合掌时自动触发',()=>{
  const stage = Object.create(FemmeStage.prototype);
  stage.model={appearance:{status:'idle'}};
  assert.equal(stage.canDance(),true);
  for (const data of [{appearance:{status:'working'}},{statusActivity:{turns:[{id:1}]}},{mail:{count:1}},{praying:true}]) {
    stage.model=data;
    assert.equal(stage.canDance(),false);
  }
});

// 自动舞步本身的退场不应吞掉刚触发的歪头。新任务靠近时仍须及时抬起工具。
test('轻戳自动舞步后先收拳再歪头，接到真实任务及时让位',()=>{
  const timeline = new FemmeTimeline();
  const dance = {name:'groove',start:0,source:'idle'};
  timeline.frame(0,dance);
  timeline.frame(660,dance);
  timeline.poke(660,true);
  assert.ok(timeline.frame(660,null).leaving);
  const tilted = timeline.frame(1150,null);
  assert.equal(tilted.name,null);
  assert.ok(tilted.tap.tilt>.95);
  const command = {name:'command',start:1210,turn:1};
  assert.equal(timeline.frame(1210,command).name,'command');
  assert.equal(timeline.frame(1210+LEAVE_MS,command).tap,null);
});

// 在原画坐标内逐个取样握点。拳头停在脸颊以下，小镜子始终避开真实的右眼边界。
test('酒馆手势始终收在肩侧，搜索镜片与螺旋瞳分开，冒汗时没有高举的手',()=>{
  for (const name of ['success','search',...FEMME_DANCES,'sweat']) {
    for (let age=0; age<TIMING[name]; age+=8) {
      const cue = choreography(name,age);
      const hands = name==='search' ? [lensHand(cue.lens)] :
        ['success','groove','reel'].includes(name) ? shortFists(name,cue) : [];
      for (const h of hands) {
        assert.ok(h.y >= 930 && h.y <= 1130, name+' 手越过脸颊或底边');
        const shoulder=665+226*h.side;
        assert.ok(Math.hypot(h.x-shoulder,h.y-1110)<205,name+' 的袖口离开肩部');
      }
      if (name==='search') {
        const {x,y,angle} = cue.lens;
        // 视线的偏移在脸部局部坐标里完成，随后随脸一起转动。
        const [cx,cy]=headPlacement(cue).point(823+14*cue.x,748+10*cue.y);
        assert.ok(Math.hypot(x-cx,y-cy)>195,'金镜遮住眼睛');
        assert.ok(Math.abs(hands[0].x-(x-Math.sin(angle)*196))<.001);
      }
    }
  }
  assert.equal(choreography('sweat',560).lens,undefined);
});

// 三段各有自己的节拍与方向，不能用任务庆祝的重复播放代替。
test('闭眼弹耳、单拳打拍与左右甩耳分别保留参考中的停顿与镜像',()=>{
  assert.deepEqual(FEMME_DANCES,['bounce','groove','reel']);
  assert.ok(FEMME_DANCES.every(name=>FEMME_IDLE.includes(name)));
  assert.equal(FEMME_MANUAL.length,32);
  const down=choreography('bounce',312), up=choreography('bounce',421);
  assert.ok(down.close===1 && down.smile===1 && down.nod>up.nod && down.ear<up.ear-150);
  const raised=shortFists('groove',choreography('groove',657));
  const lowered=shortFists('groove',choreography('groove',319));
  assert.ok(lowered[0].y-raised[0].y>135 && Math.abs(raised[1].y-lowered[1].y)<30);
  assert.equal(choreography('groove',653).lift,choreography('groove',1193).lift);
  const left=actingPose(previewPerformance('reel',613)),right=actingPose(previewPerformance('reel',1113));
  assert.ok(left.tilt<-.12 && right.tilt>.12);
  assert.equal(left.earL,right.earR);
  assert.equal(left.earR,right.earL);
  assert.ok(actingPose(previewPerformance('reel',710)).nod>20);
  assert.ok(Math.abs(choreography('success',350).tilt)<.04);
});

// 在 60% 的真实显示比例下跨过每一处拍点，限制头顶单帧行程，同时验证眼距不因缓动改变。
test('领口支点固定，打拍与甩耳跨过循环边界时头部不跳帧也不缩放',()=>{
  const step = 1000 / 60, scale = 156 / 1330;
  for (const [scene,limit] of [['tap',.6],['bounce',.5],['groove',1.2],['reel',2]]) {
    // 每毫秒取一次起点，错开实际刷新相位，避免漏掉循环最后十几毫秒的急转。
    const placement = time => headPlacement(actingPose(previewPerformance(scene,time)));
    let largest = 0;
    for (let t=0; t<TIMING[scene]+LEAVE_MS; ++t) {
      const a = placement(t), b = placement(t+step);
      const [x,y] = a.point(669,157), [u,v] = b.point(669,157);
      largest = Math.max(largest, Math.hypot(u-x,v-y)*scale);
      assert.deepEqual(a.point(667,975),[667,975+a.drop]);
      assert.ok(Math.abs(a.drop)<=14 && Math.abs(a.angle)<.094);
      const [lx,ly] = a.point(489,727), [rx,ry] = a.point(823,748);
      assert.ok(Math.abs(Math.hypot(rx-lx,ry-ly)-Math.hypot(334,21))<1e-8);
    }
    assert.ok(largest>.25 && largest<=limit,scene+' 单帧移动 '+largest+' 像素');
  }
});

// 换边时要一气呵成，半拍前后均向同一方向通过中线，不能停一下再开动。
test('左右甩耳在中线两侧等速衔接，头和耳朵可以错拍',()=>{
  const angle = t => headPlacement(choreography('reel',t)).angle;
  for (const time of [710,1210,1710,2210,2710]) {
    const incoming = angle(time)-angle(time-1), outgoing = angle(time+1)-angle(time);
    assert.ok(incoming*outgoing>0 && Math.abs(outgoing-incoming)<.00003);
    assert.equal(Math.abs(angle(time)),0);
  }
});

// 在临时目录完整往返一次旧版配置，不使用本机账号、安装目录或原生桌面。
test('专属设置只初始化一次，旧版已穿装扮与首次穿戴一致，重启与脱下保留两套偏好',async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'dg-femme-actions-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  assert.ok(!Object.hasOwn(normal,'femmeActions'));
  const store = new SettingsStore(directory);
  await fs.writeFile(store.file,JSON.stringify({...normal,dragonCosplayId:FEMME}));
  const first = await store.load();
  // 从支持跟随的平台迁移到 Linux 时，桌宠始终留在桌面，穿脱装扮不改变这一点。
  const mode = supportsNativeDesktop() ? 'follow' : 'desktop';
  assert.deepEqual(first,{ ...dressed, mode });
  assert.deepEqual(Object.keys(first.femmeActions).sort(),[...FEMME_KEYS].sort());
  for (const key of FEMME_KEYS) assert.equal(first.femmeActions[key],key === 'statusWaiting' ? true : first[key]);
  const changed = { ...first.femmeActions, statusSearch:false, idleActionBlinks:6, idleFaceRandom:false, statusCircles:false };
  await store.save({ ...first, femmeActions:changed });
  await store.save(previous=>({...previous,dragonCosplayId:'off'}));
  const daily = await new SettingsStore(directory).load();
  assert.deepEqual(daily,{ ...normal, mode, femmeActions:changed });
  assert.equal(activeActions(daily),daily);
  assert.equal(shadeEnabled(daily),true);
  const second = await store.save({...daily, idleActionBlinks:4, dragonCosplayId:FEMME});
  assert.equal(second.mode,mode);
  assert.equal(second.idleActionBlinks,4);
  assert.deepEqual(second.femmeActions,changed);
  assert.equal(activeActions(second).idleActionBlinks,6);
  assert.equal(shadeEnabled(activeActions(second)),false);
  assert.equal(second.actionPreset,'custom');
  assert.equal(second.actionSearch,'typing');
});

// 总开关、尺寸、输入和调度策略只有一份，不能被导入配置中的嵌套字段改写。
test('专属设置只允许布尔开关和受限频率，不泄漏给普通、插件和导入图片',()=>{
  const given = { statusSkill:true,statusRead:false,statusCommand:'yes',idleFaceBlinks:'6',idleActionBlinks:0,
    motion:false,characterId:'kanna',actionPreset:'gestures',statusCooldown:false, url:'hidden',scale:.8 };
  const tampered = normalizeSettings({...dressed, femmeActions:given, statusCooldown:true});
  const effective = activeActions(tampered);
  assert.equal(effective.actionPreset,FEMME);
  assert.equal(effective.actionCommand,'command');
  assert.equal(effective.actionSuccess,'celebrate');
  assert.equal(effective.statusSkill,true);
  assert.equal(effective.statusRead,false);
  assert.equal(effective.statusCommand,dressed.statusCommand);
  assert.equal(effective.idleActionBlinks,5);
  assert.equal(effective.idleFaceBlinks,6);
  assert.ok(effective.statusCooldown && effective.motion);
  assert.equal(effective.scale,undefined);
  assert.equal(effective.url,undefined);
  assert.equal(activeActions(effective),effective);
  for (const other of [{characterId:'maro'},{characterId:'example.role'},{characterAsset:'art.png'},{dragonCosplayId:'off'}]) {
    const s = {...tampered,...other};
    assert.equal(isFemme(s),false);
    assert.equal(activeActions(s),s);
  }
  const off = activeActions({...tampered,expressionsEnabled:false});
  assert.equal(activityMode(off),false);
  assert.deepEqual(enabledToolActions(off),[]);
});

// 真实的监控入口使用专属的有效开关，验证成功只在最后一个任务上播放。
test('任务采集、等待和结果与当前装扮一致，冷却期间保留同一调用',()=>{
  const profile = { ...dressed.femmeActions,statusCommand:true,statusSkill:true,statusSearch:false,statusRead:false,
    statusSummon:true,statusThink:false,statusSweat:false,statusWaiting:true };
  const raw = {...dressed,femmeActions:profile};
  const settings = activeActions(raw);
  const sent = [];
  const m = Object.assign(Object.create(Monitor.prototype),{ settings:raw, instances:[], pendingWaits:new Map(),
    taskWorker:{postMessage:packet=>sent.push(packet)} });
  m.configureTaskWorker();
  assert.equal(sent[0].status,'tools+summon');
  assert.ok(sent[0].toolActions.includes('skill') && !sent[0].toolActions.includes('search'));
  assert.equal(m.successExpression({workComplete:false}),null);
  assert.equal(m.successExpression({workComplete:true}),'celebrate');
  const cycle = new StatusCycle(1);
  const data = {level:0, turns:[{id:5,since:0}],tool:{id:100, time:2,turn:5,actions:['read','command']}};
  assert.equal(cycle.tick(20,data,settings).pose.name,'command');
  assert.equal(cycle.tick(900,data,settings).pose.start,20);
  assert.equal(cycle.tick(905,data,settings,true).pose.name,'waiting');
  assert.ok(!cycle.tick(910,data,settings,false).pose);
  m.settings = {...raw,femmeActions:{...profile,statusSuccess:false,statusWaiting:false}};
  assert.equal(m.successExpression({workComplete:true}),null);
  assert.ok(!cycle.tick(920,data,activeActions(m.settings),true).pose);
  assert.equal(activeActions(m.settings).actionWaiting,'badge');
});

// 工作相位与眼神时间分离。按下前最后一帧、连点和恢复首帧保持完全相同的握点。
test('各工作道具保留相位，连点不排队，头先回正耳尖后回落',()=>{
  for (const name of [...FEMME_TASKS,'idea']) {
    const timeline = new FemmeTimeline(), target = {name,turn:1,start:0};
    timeline.frame(0,target);
    const base = timeline.frame(490,target);
    timeline.poke(493);
    const held = timeline.frame(842,target);
    assert.equal(held.age,base.age);
    assert.ok(held.tap.tilt>.9);
    timeline.poke(842);
    const repeated = timeline.frame(842,target);
    assert.deepEqual(repeated.tap,held.tap);
    assert.equal(timeline.frame(1726,target).age,base.age);
    const released = timeline.frame(2053,target);
    assert.equal(released.tap.tilt,0);
    assert.ok(released.tap.ear>0);
    const resumed = timeline.frame(2344,target);
    assert.ok(!resumed.tap && resumed.age > base.age && resumed.age < 1000);
  }
});

// 模拟结果、同时来两项更新与隐藏。退场期间只允许旧物下落，下一帧只接最后的目标。
test('歪头时任务交接无重播、无闪回，独立实例与关动态互不影响',()=>{
  const t = new FemmeTimeline(), second = new FemmeTimeline();
  const working = { name:'command',start:0,turn:1 };
  for (const target of ['success','failure','stopped','read']) {
    t.reset();
    t.frame(0,working);
    t.frame(524,working);
    t.poke(524);
    t.frame(901,working);
    const out = t.frame(922,null);
    const half = t.frame(1001,{name:'skill',turn:2,start:990});
    assert.ok(half.weight < out.weight && half.name === 'command' && half.age === 524);
    const next = {name:target,turn:3,start:1080};
    const fresh = t.frame(922+LEAVE_MS,next);
    assert.ok(!fresh.tap && fresh.name===target);
    assert.equal(t.frame(1590,next).weight,1);
    assert.equal(second.frame(1590,working,true).name,'command');
    t.reset();
    assert.equal(t.frame(1700,null).name,null);
  }
});

// 快速轻戳可能早于抬手完成。入场高度和握点必须一起保持，直到头部开始归位。
test('刚抬起的道具不跳位，快速模式下静态汗珠不会不断唤醒画布',()=>{
  const line = new FemmeTimeline(), target = {name:'command',turn:1,start:5};
  line.frame(5,target);
  const entering = line.frame(81,target);
  line.poke(85);
  const held = line.frame(564,target);
  assert.equal(held.weight,entering.weight);
  assert.equal(held.age,entering.age);
  const s = {...activeActions(dressed),statusCooldown:false,statusSweat:true,statusThink:false};
  const cycle = new StatusCycle(1);
  const busy = {turns:[{id:1,since:1}],level:2};
  cycle.tick(1,busy,s);
  cycle.tick(5001,busy,s);
  assert.equal(cycle.nextDelay(6001,busy,s),4000);
});

// 检查每个专属动作的静止关键帧、进度边界和六语言文案，结果动作不能进入待机抽取。
test('所有入口共用一套专属场景，静态画面和逐帧取样有界',()=>{
  assert.equal(new Set(FEMME_MANUAL).size,FEMME_MANUAL.length);
  for (const name of [...FEMME_IDLE,...FEMME_FACES])
    assert.ok(!FEMME_RESULTS.includes(name) && !FEMME_TASKS.includes(name));
  for (const {locale} of languageOptions()) {
    const texts = languageFor(locale).catalog.messages;
    // 短菜单没有说明文字，每个动作都要单凭当前语言的名称就能区分。
    const labels = new Set();
    for (const name of FEMME_MANUAL) {
      assert.ok(texts['femme.'+name],locale+' '+name);
      const label = texts['femme.'+name].trim();
      assert.ok(!labels.has(label), locale + ' 动作重名 ' + label);
      labels.add(label);
      if (!['idea','prayer'].includes(name)) assert.ok(texts['femme.'+name+'-help']);
    }
  }
  for (const name of FEMME_MANUAL) {
    assert.ok(TIMING[name] > 0);
    const pose = actingPose(previewPerformance(name,500,true));
    assert.ok(Object.values(pose).every(Number.isFinite),name);
    for (let age=0; age<TIMING[name]+LEAVE_MS; age+=16) {
      const current = actingPose(previewPerformance(name,age));
      assert.ok(Number.isFinite(current.tilt) && Math.abs(current.tilt)<.13);
      assert.ok(current.left<=1 && current.right<=1 && current.left>=0 && current.right>=0);
    }
  }
  const one = actingPose({name:null,weight:0,age:0,tap:tapPose(452)});
  assert.ok(one.blush > .7 && one.left > .25 && one.left < .6);
});
