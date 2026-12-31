import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS_DEFAULTS } from '../../src/shared/status-expressions.js';
import { DURATIONS } from '../../src/shared/status-cycle.js';
import { LEAVE_MS } from '../../src/shared/work-transition.js';

// 只载入工作区内的静态资源。用内存里的任务与额度驱动真实角色页，不启动桌宠、不读用户数据。
const root = fileURLToPath(new URL('../../', import.meta.url));
const origin = 'https://dragon.invalid';
const target = process.env.DRAGONGIRL_STATUS_SCREENSHOTS;
if (process.env.PWDEBUG) throw Error('仅支持无头验收');
if (target) await fs.mkdir(target, { recursive: true });
// 逐像素比较切换画风前后的帧，避免解码大图时浏览器自动切换绘制后端产生抗锯齿差异。
const browser = await chromium.launch({ headless: true,
  channel: process.env.DRAGONGIRL_HEADLESS_CHANNEL || undefined,
  args: ['--mute-audio', '--disable-audio-output', '--disable-accelerated-2d-canvas'],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 960 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1);
    if (url.origin !== origin || !/^(src|locales|assets|plugins|examples\/plugins\/character-full\/assets)\//.test(file)) return route.abort();
    const absolute = path.join(root,file);
    if (!absolute.startsWith(root)) return route.abort();
    // 用拦截的本地地址替代 Electron 自定义协议。管理页只初始化待测表单。
    if (['src/shared/characters.js','src/shared/sad.js','src/renderer/character-sprites.js',
      'src/renderer/portrait-frames.js','src/renderer/pack-portrait.js','src/renderer/companion-art.js',
      'src/renderer/maro-art.js','src/renderer/maro-outfit.js'].includes(file)) return route.fulfill({ contentType:'text/javascript',
      body:(await fs.readFile(absolute,'utf8')).replaceAll('dragon://app',origin) });
    if (file === 'src/renderer/dashboard.html') return route.fulfill({ contentType:'text/html; charset=utf-8',
      body:(await fs.readFile(absolute,'utf8')).replace('<script type="module" src="dashboard.js"></script>','') });
    return route.fulfill({ path: absolute });
  });

  await page.goto(origin + '/src/renderer/dashboard.html');
  await page.evaluate(async () => {
    const { bindStatusSettings } = await import('./dashboard/status-settings.js');
    document.documentElement.dataset.dashboardTheme = 'dark';
    const form = document.querySelector('#settings-form');
    const master = form.elements.expressionsEnabled;
    const panel = master.closest('article');
    document.body.replaceChildren(panel);
    const fresh = document.createElement('form');
    fresh.append(panel);
    document.body.append(fresh);
    for (const child of [...panel.children]) {
      if (!child.querySelector('#dynamic-expressions, #status-toggle, #statusCircles') && child.id !== 'status-options') child.remove();
    }
    document.body.style.cssText = 'display:block;padding:24px;overflow:auto';
    panel.style.cssText = 'width:840px;--control-width:160px';
    const selection = { characterId:'dragon',characterAsset:'' };
    const sync = bindStatusSettings(fresh, () => selection);
    window.selectRole = (id,custom = '') => {
      selection.characterId = id;
      selection.characterAsset = custom;
      sync();
    };
    const { BASIC_DEFAULTS } = await import('../shared/status-expressions.js');
    for (const key of Object.keys(BASIC_DEFAULTS)) fresh.elements[key].checked = BASIC_DEFAULTS[key];
    fresh.elements.expressionsEnabled.checked = true;
    fresh.elements.statusCooldown.checked = true;
    sync();
    (await import('./i18n-dom.js')).translateDocument();
  });
  const circles = page.locator('#statusCircles');
  assert.equal(await page.locator('#quota-circles-row button').count(),0);
  assert.equal(await page.locator('article [role=switch]:visible').count(),2);
  await circles.check();
  if (target) await page.locator('article').screenshot({path:path.join(target,'collapsed.png')});
  await page.locator('#status-toggle').click();
  const basic = page.locator('#statusTap,#statusSuccess,#statusFailure');
  const switches = page.locator('#status-options .status-option:has(button) [role=switch]:not(#statusTap,#statusSuccess,#statusFailure)');
  const checked = controls => controls.evaluateAll(nodes=>nodes.filter(input=>input.checked).length);
  // 可展开标题沿用同级外观选项的字号、字重和行高。
  const typography = el => {
    const {fontSize, fontWeight, lineHeight} = getComputedStyle(el);
    return {fontSize, fontWeight, lineHeight};
  };
  assert.deepEqual(await page.locator('#status-toggle').evaluate(typography),
    await page.locator('#quota-circles-row label').evaluate(typography));
  assert.equal(await basic.count(),3);
  assert.equal(await checked(basic),3);
  assert.equal(await switches.count(),13);
  const cooldown = page.locator('#statusCooldown');
  assert.equal(await cooldown.isChecked(),true);
  const priority = page.locator('#statusSessionPriority');
  assert.equal(await priority.isChecked(),false);
  await priority.check();
  await cooldown.uncheck();
  assert.ok(await priority.isChecked());
  assert.equal(await page.locator('.status-heading button').count(),0);
  assert.equal(await page.locator('#idle-options').isHidden(),true);
  await page.locator('#idle-face-cycle').check();
  assert.ok(await page.locator('#action-switching').isHidden());
  await page.locator('#idle-face-random').check();
  await page.locator('#idle-face-frequency').selectOption('5');
  await page.locator('#idle-action-cycle').check();
  assert.equal(await page.locator('#idle-action-random').isChecked(),false);
  assert.equal(await page.locator('#idle-frequency').inputValue(),'3');
  assert.deepEqual(await page.locator('#idle-frequency option').evaluateAll(rows=>rows.map(r=>r.value)),['3','4','5','6']);
  assert.equal(await page.locator('#idle-overrides-status').isChecked(),false);
  const workOverride = page.locator('#status-overrides-idle');
  assert.equal(await workOverride.isChecked(),true);
  await workOverride.uncheck();
  await page.locator('#idle-face-cycle').uncheck();
  assert.ok(await page.locator('#action-switching').isVisible());
  await page.locator('#idle-action-cycle').uncheck();
  assert.ok(await page.locator('#action-switching').isHidden());
  await page.locator('#idle-action-cycle').check();
  await page.locator('#idle-face-cycle').check();
  assert.equal(await workOverride.isChecked(),false);
  // 主开关与独立额度开关使用同一控制列。
  const columns = await page.locator('article .setting-control').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().x));
  assert.ok(columns.length >= 3 && columns.every(x => Math.abs(x - columns[0]) < 1));
  await page.locator('#idle-overrides-status').check();
  assert.equal(await workOverride.isChecked(),false);
  await basic.first().uncheck();
  assert.equal(await checked(switches),0);
  for (const input of await switches.all()) await input.check();
  assert.equal(await checked(switches),13);
  assert.equal(await basic.first().isChecked(),false);
  for (const id of ['maro','kokkoro','kanna','example.pixel-bot']) {
    await page.evaluate(id=>window.selectRole(id),id);
    assert.equal(await page.locator('#status-dragon').isHidden(),true);
    assert.equal(await circles.isHidden(),true);
    assert.equal(await circles.isDisabled(),true);
    assert.equal(await switches.first().isDisabled(),true);
    assert.equal(await page.locator('#idle-action-cycle').isDisabled(),true);
    assert.equal(await workOverride.isDisabled(),true);
    assert.equal(await page.locator('#status-basic button:visible').count(),0);
    assert.equal(await basic.first().isDisabled(),true);
    assert.equal(await page.locator('#status-toggle').isDisabled(),true);
    assert.equal(await page.locator('#dynamic-expressions').isEnabled(),true);
  }
  if (target) await page.locator('article').screenshot({path:path.join(target,'other-role.png')});
  await page.evaluate(()=>window.selectRole('dragon','custom.png'));
  assert.equal(await page.locator('#status-toggle').isDisabled(),true);
  for (const id of ['idle-face-cycle','idle-action-cycle','idle-face-random','idle-action-random','statusSkill','statusRead','statusWrite','statusCompact','statusPaint','statusCooldown','statusSessionPriority'])
    assert.equal(await page.locator('#'+id).isDisabled(),true,id);
  await page.evaluate(()=>window.selectRole('dragon'));
  await page.locator('#status-toggle').click();
  assert.equal(await page.locator('#idle-face-frequency').inputValue(),'5');
  assert.equal(await page.locator('#idle-face-random').isChecked(),true);
  assert.equal(await page.locator('#idle-action-cycle').isChecked(),true);
  assert.equal(await page.locator('#idle-overrides-status').isChecked(),true);
  assert.equal(await workOverride.isChecked(),false);
  await workOverride.check();
  assert.equal(await checked(switches),13);
  assert.equal(await circles.isChecked(),true);
  assert.equal(await cooldown.isChecked(),false);
  await cooldown.check();
  assert.ok(await priority.isChecked());
  await priority.uncheck();
  assert.equal(await checked(basic),2);
  await basic.first().check();
  assert.equal(await page.locator('#dynamic-expressions').isChecked(),true);
  await switches.last().uncheck();
  await page.locator('#status-toggle').click();
  await page.locator('#status-toggle').click();
  assert.equal(await switches.last().isChecked(),false);
  await switches.last().check();
  if (target) await page.locator('article').screenshot({path:path.join(target,'settings.png')});
  await page.locator('#dynamic-expressions').uncheck();
  assert.equal(await circles.isEnabled(),true);
  assert.equal(await circles.isChecked(),true);
  await circles.uncheck();
  assert.equal(await switches.first().isDisabled(),true);
  assert.equal(await basic.first().isDisabled(),true);
  await page.locator('#dynamic-expressions').check();
  assert.equal(await circles.isChecked(),false);
  assert.equal(await switches.first().isChecked(),true);
  // 模拟一次素材解码失败，确认可重试，关闭后立即打开其他动作也不会被旧回调打断。
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.endsWith('codex-dragon-girl-prayer-hands.png')) return decode.call(this);
      HTMLImageElement.prototype.decode = decode;
      return Promise.reject(new Error('测试首次解码失败'));
    };
  });
  await page.locator('.status-option:has(#statusWink) button').click();
  await page.locator('.status-preview[open] .status-stage[hidden]').waitFor({state:'attached'});
  await page.locator('.status-preview button').first().click();
  await page.locator('.status-preview[open] .status-stage').waitFor({state:'visible'});
  await page.locator('.status-preview button').last().click();
  for (let i=0; i<3; i++) {
    await page.locator('#status-basic button').nth(i).click();
    await page.locator('.status-stage[data-expression=' + (i === 2 ? 'sad' : 'happy') + ']').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.status-preview[open]').waitFor({state:'hidden'});
  }
  await page.locator('.status-option:has(#statusWink) button').click();
  await page.locator('.status-preview[open]').waitFor();
  await page.keyboard.press('Escape');

  // 与桌宠共用召唤图集。预览中也要能看到原画边界上方的法阵。
  for (const id of ['statusSummon','statusCompact']) {
    await page.locator('.status-option:has(#'+id+') button').click();
    await page.locator('.status-preview[open] .summoning').waitFor();
    await page.waitForFunction(()=>{
      const c=document.querySelector('.summoning canvas');
      return c?.getContext('2d').getImageData(0,0,c.width,75).data.some((v,i)=>i%4===3 && v>190);
    });
    await page.keyboard.press('Escape');
  }
  await page.locator('.status-option:has(#statusPaint) button').click();
  // 预览基础表情后，舞台还会保留两个隐藏的眼睛画布。这里仅验证生图主画布。
  await page.locator('.status-preview[open] .status-stage:not(.summoning) > canvas:not(.eye-layer)').waitFor();
  await page.keyboard.press('Escape');

  // 固定姿势与时间，只比较道具层。即使角色本身已换画风，六份相同道具也不能蒙混过关。
  await page.evaluate(async () => {
    const { ART_STYLES } = await import('../shared/art-styles.js');
    const { previewArt } = await import('./dashboard/status-settings.js');
    const { paintStatus, paintCodeRain } = await import('./status-art.js');
    const { paintQuotaShade } = await import('./quota-shade.js');
    const canvas = document.createElement('canvas');
    canvas.width=332; canvas.height=295;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const { summonArt, paintSummon } = await import('./status-summon.js');
    const samples = new Map();
    function record(name,style) {
      if (!samples.has(name)) samples.set(name,new Map());
      const frames = samples.get(name);
      const pixels = canvas.toDataURL();
      if (frames.has(style) && frames.get(style)!==pixels) throw Error(name+' 切回原画后材质残留');
      frames.set(style,pixels);
    }
    const shadow = document.createElement('canvas');
    shadow.width=1330; shadow.height=1182;
    const shadeContext=shadow.getContext('2d',{willReadFrequently:true});
    const readShade=()=>shadeContext.getImageData(300,600,740,360).data;
    let fixedShapes;
    for (const style of [...ART_STYLES,'original']) {
      const {portrait,clean,eyeShapes} = await previewArt({whiteArtStyle:style,dragonEyeId:'custom',dragonEyeColor:'#648fb3'});
      if (portrait.dataset.artStyle!==style) throw Error(style+' 换瞳色后丢失画风');
      // 固定同一轮廓来区分材质，避免把不同画风的眼形差异当作材质变化。
      fixedShapes ??= eyeShapes;
      paintStatus(canvas,{darkness:1},0,{portrait,eyeShapes:fixedShapes});
      record('quota',style);
      // 用该画风的真实轮廓对比着色前后的每个像素。材质不能挪动眼角或改变额度透明度。
      for (const pose of [{},{closure:.5},{closure:.85},{closure:1},{slowClosure:true,closure:.95},
        {wink:.6},{sad:1},{dx:14,dy:-10}]) {
        paintQuotaShade(shadow,eyeShapes,pose);
        const base=readShade();
        paintQuotaShade(shadow,eyeShapes,{...pose,style});
        const tinted=readShade();
        let changed=false;
        for(let i=3;i<base.length;i+=4) {
          if(base[i]!==tinted[i]) throw Error(style+' 黑眼圈轮廓或透明度变化 '+JSON.stringify(pose));
          if(base[i]>100 && base[i-3]!==tinted[i-3]) changed=true;
        }
        if(changed!==(style!=='original')) throw Error(style+' 黑眼圈材质未正确切换');
      }
      // 隔离汗珠层，防止仅有底图随画风变化。相同时刻高负载应比普通忙碌覆盖更多像素。
      let lastArea = 0;
      for (const intensity of [.35,1]) {
        paintStatus(canvas,{sweat:0,sweatIntensity:intensity},2900,{portrait});
        const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let area = 0;
        for (let i=3; i<pixels.length; i+=4) if (pixels[i]>128) area++;
        if (area<=lastArea) throw Error(style+' 汗珠缺失或未随负载增加');
        lastArea = area;
        record('sweat-'+intensity,style);
      }
      for (const name of ['wink','idea','think','stopped','sleep','search','computer','command','read','write','compact','paint']) {
        paintStatus(canvas,{pose:{name,start:0}},750,{portrait,clean});
        // 屏盖左缘向右下方倾斜。键盘左角若穿出屏盖，轮廓会在接近底部时突然向左折返。
        if (name==='computer') {
          // 右侧最远处应为键盘边缘，袖口不能从键盘后探出。给材质描边留足余量。
          const outside = ctx.getImageData(278, 248, canvas.width - 278, canvas.height - 248);
          if (outside.data.some((v,i) => i % 4 === 3 && v > 128)) throw Error(style+' 笔记本右侧有多余轮廓');
          const strip=ctx.getImageData(0,260,120,30);
          let left=0;
          for (let y=0;y<strip.height;y++) {
            let x=0;
            while (x<strip.width && strip.data[4*(y*strip.width+x)+3]<128) x++;
            if (x===strip.width || x<left-1) throw Error(style+' 笔记本屏盖左缘不连续');
            left=Math.max(left,x);
          }
        }
        record(name,style);
      }
      paintCodeRain(canvas,{name:'command',start:0},1250,{portrait});
      record('code-rain',style);
      // 法阵收起后单独对比分身，排除仅改变法阵颜色或立绘导致的误判。
      const helpers=await summonArt(style);
      paintSummon(canvas,helpers,5750);
      record('summon',style);
      paintSummon(canvas,helpers,12000);
      if (ctx.getImageData(0,0,332,295).data.some(v=>v)) throw Error(style+' 召唤结束后有残留');
    }
    for (const [name,frames] of samples)
      if (new Set(frames.values()).size!==ART_STYLES.length) throw Error(name+' 未跟随全部画风');
  });

  // 完整矩阵逐一解码真实服饰，不允许缺图后静默回退到原版。
  if (process.argv.includes('--styles')) {
    const coverage = await page.evaluate(async () => {
      const { DRAGON_HAIRSTYLES, DRAGON_OUTFITS } = await import('../shared/dragon-gear.js');
      const { ART_STYLES } = await import('../shared/art-styles.js');
      const { previewArt, previewFrame } = await import('./dashboard/status-settings.js');
      const { paintStatus } = await import('./status-art.js');
      const { summonArt, paintSummon, drawAgent } = await import('./status-summon.js');
      const { statusBrush } = await import('./status-material.js');
      const { drawBook, titles } = await import('./dragon-book.js');
      const { prepareReadingFonts } = await import('./reading-fonts.js');
      const { bonkFrame, paintDrool } = await import('./dragon-bonk.js');
      await prepareReadingFonts();
      const stage = document.createElement('canvas');
      stage.width=280; stage.height=258;
      const top=stage.getContext('2d',{willReadFrequently:true});
      const small = document.createElement('canvas');
      small.width=240; small.height=213;
      const ctx=small.getContext('2d',{willReadFrequently:true});
      const sample = document.createElement('canvas');
      sample.id='styles';
      sample.width=6*212; sample.height=6*206;
      const grid=sample.getContext('2d');
      grid.fillStyle='#242230';
      grid.fillRect(0,0,sample.width,sample.height);
      grid.fillStyle='#ede6ff';
      grid.font='14px sans-serif';
      grid.textAlign='center';
      document.body.replaceChildren(sample);
      let count=0, frames=0;
      const examples=['compact','paint','wink','sweat','computer','search'];
      const { DURATIONS } = await import('../shared/status-cycle.js');
      const moments={compact:2150,paint:2600,read:1200,write:1200,skill:4200,sleep:2000,think:6300,idea:DURATIONS.think+800,command:1450,stopped:700,sweat:2250,
        circles:2500,computer:1550,search:1500,wink:650};
      for (const [row,style] of ART_STYLES.entries()) {
        const helpers=await summonArt(style);
        for (const [col,hair] of DRAGON_HAIRSTYLES.entries()) {
          for (const outfit of DRAGON_OUTFITS) {
            const art=await previewArt({whiteArtStyle:style,dragonHairstyleId:hair.id,dragonOutfitId:outfit.id});
            const id=[style,hair.id,outfit.id].join('/');
            if ((art.portrait.dataset.artStyle || 'original') !== style || !art.hands || !art.closed) throw Error(id);
            if (!art.clean || art.eyeShapes?.length!==2) throw Error(id+' 缺少连续眼睑');
            count++;
            // 本体上沿在 35 像素以下。分别核对法阵展开和退场后仅分身盘旋的两个时刻。
            for (const time of [650,5750]) {
              paintSummon(stage,helpers,time,{portrait:art.portrait});
              const y=time===650?0:15;
              if (!top.getImageData(0,y,280,35-y).data.some((v,i)=>i%4===3&&v>128))
                throw Error(id+' 召唤上沿缺少内容 '+time);
              frames++;
            }
            // 在独立透明层上验证书封、绕飞的小龙与口水，不能把立绘本身当成动作。
            const brush=statusBrush(ctx,art.portrait);
            for(const action of ['read','bonk','drool']) {
              ctx.save();
              ctx.setTransform(240/1330,0,0,213/1182,0,0);
              ctx.clearRect(0,0,1330,1182);
              if(action==='read') drawBook(ctx,2.1,count%titles.length,brush);
              else if(action==='bonk') {
                ctx.scale(1.33,1.33);
                drawAgent(ctx,helpers,bonkFrame(1150));
              } else paintDrool(ctx,8870,1,brush);
              ctx.restore();
              const area=action==='read'?[32,168,178,45]:action==='bonk'?[30,10,180,80]:[122,157,20,36];
              if(!ctx.getImageData(...area).data.some((v,i)=>i%4===3 && v>120)) throw Error(id+'/'+action);
              frames++;
            }
            // 睁眼命令与汗珠叠加时，额头和双手区域都应存在，眼睛留给自然眨眼。
            const command = previewFrame('command',2700,false);
            paintStatus(small,{...command,sweat:0,sweatIntensity:1},2700,art);
            for (const y of [40,160]) {
              if (!ctx.getImageData(0,y,small.width,60).data.some((v,i)=>i%4===3&&v>128))
                throw Error(id+' 睁眼敲命令缺少汗珠或双手');
            }
            frames++;
            for (const [name,time] of Object.entries(moments)) {
              const frame=name==='circles'?{darkness:.9}:previewFrame(name==='idea'?'think':name,time,name!=='compact');
              paintStatus(small,frame,time,art);
              if (!ctx.getImageData(0,0,240,213).data.some((x,i)=>i%4===3 && x>20)) throw Error(id+'/'+name);
              if (['read','write','paint','compact'].includes(name)) {
                // 叠加高负载与低额度时，手和道具的实色像素应保持原色。
                const prop = ctx.getImageData(0,0,240,213).data;
                paintStatus(small,{...frame,darkness:.9,sweat:0,sweatIntensity:1},time,art);
                const both = ctx.getImageData(0,0,240,213).data;
                for (let i=3;i<prop.length;i+=4) {
                  if (prop[i] === 255 && [1,2,3].some(d=>Math.abs(prop[i-d]-both[i-d])>2))
                    throw Error(id+'/'+name+' 道具被阴影或汗珠覆盖');
                }
              }
              frames++;
              if (outfit.id==='white' && name===examples[col]) {
                const x=col*212+9,y=row*206+5;
                paintStatus(small,{...frame,darkness:.9},time,art);
                grid.drawImage(art.portrait,x,y,194,172);
                grid.drawImage(small,x,y,194,172);
                grid.fillText(style+' · '+hair.id,x+97,y+190);
              }
            }
          }
        }
      }
      return {count,frames};
    });
    assert.equal(coverage.count,360);
    assert.equal(coverage.frames,360*21);
    console.log('画风、发型及服装覆盖',coverage);
    if (target) await page.locator('#styles').screenshot({path:path.join(target,'styles.png')});
  }

  // 用松绿格纹复现换装后眼睑交叉淡化的问题。直接读取睫毛和阴影像素，检查闭合和睁开两段。
  await page.evaluate(async()=>{
    const {previewArt,previewFrame}=await import('./dashboard/status-settings.js');
    const {paintStatus}=await import('./status-art.js');
    const art=await previewArt({dragonHairstyleId:'side-braid',dragonOutfitId:'pine-plaid',
      dragonEyeId:'custom',dragonEyeColor:'#9060c0'});
    const layer=document.createElement('canvas');
    layer.width=1330;
    layer.height=1182;
    const c=layer.getContext('2d',{willReadFrequently:true});
    function sample(name,time,closed=true) {
      const frame=previewFrame(name,time,closed);
      paintStatus(layer,frame,time,art);
      const eyes=[491,833].map(x=>{
        const data=c.getImageData(x,620,1,220).data;
        for(let i=0;i<data.length;i+=4) if(data[i+3]>235 && data[i+1]<65) return i/4+620;
        return null;
      });
      return eyes;
    }
    for(const name of ['think','command'])
      if (sample(name,1000,false).some(y=>y!==null)) throw Error(name+' 睁眼时眼区被覆盖');
    for (const [name,times] of [['think',[80,160,340,7840,7920]],['command',[80,160,340,5840,5920]],['wink',[80,152,340,1200,1300]]]) {
      const frames=times.map(time=>sample(name,time));
      if (name==='wink' && frames.some(pair=>pair[1]!==null)) throw Error('单眼动作覆盖右眼');
      for (let i=0;i<(name==='wink'?1:2);i++) {
        const ys=frames.map(pair=>pair[i]);
        const [a,b,c,d,e]=ys;
        if (ys.includes(null) || !(a<b && b<c && c>d && d>e)) throw Error(name+' 睫毛没有连续移动 '+ys);
      }
    }
    // 虹膜消失前后，阴影上缘应与实际睫毛下缘相接，未眨动的一侧保持原样。
    for(const time of [240,270,340,1010,1050]) {
      const frame=previewFrame('wink',time);
      paintStatus(layer,frame,time,art);
      const raw=c.getImageData(491,715,1,120).data;
      paintStatus(layer,{...frame,darkness:1},time,art);
      const shaded=c.getImageData(491,715,1,120).data;
      let last=-1,first=120;
      for(let y=0;y<120;y++) {
        if(raw[4*y+1]<65 && raw[4*y+3]>230) last=y;
        if(raw[4*y+1]-shaded[4*y+1]>15) first=Math.min(first,y);
      }
      if(last<0 || Math.abs(first-last)>4) throw Error('单眼闭合时阴影脱离眼睑 '+[time,last,first]);
    }
  });
  // 用同一套画布绘制函数生成可供审阅的示例，对每一种动作检查非透明像素。
  await page.evaluate(async () => {
    const { previewArt, previewFrame } = await import('./dashboard/status-settings.js');
    const { paintStatus, paintCodeRain } = await import('./status-art.js');
    const { t } = await import('../shared/i18n.js');
    const art = await previewArt();
    // 在首段结束前续时，核对原结束点两侧仍有道具，动作保持连续，续时届满后清空。
    const { StatusCycle, DURATIONS } = await import('../shared/status-cycle.js');
    const overlay = document.createElement('canvas');
    overlay.width=400; overlay.height=355;
    const ctx=overlay.getContext('2d',{willReadFrequently:true});
    for (const name of ['computer','command','search','read','write','compact','paint']) {
      const duration = DURATIONS[name];
      const cycle=new StatusCycle(0);
      const task={level:0,turns:[{id:1,since:0}]};
      function render(time,id) {
        const tool=id ? {id,time,actions:[name]} : null;
        const frame=cycle.tick(time,{...task,tool},{statusThink:false});
        paintStatus(overlay,frame,time,art);
        return ctx.getImageData(0,0,overlay.width,overlay.height).data;
      }
      render(0,1);
      const before=render(duration-1000);
      const after=render(duration-1000,2);
      if (before.some((v,i)=>v!==after[i])) throw Error(name+' 续时跳帧');
      const middle=render(duration);
      const later=render(duration+300);
      if (!middle.some(v=>v) || !later.some(v=>v) || !middle.some((v,i)=>v!==later[i]))
        throw Error(name+' 续时后消失或停住');
      if (render(2*duration-1000).some(v=>v)) throw Error(name+' 到期后残留');
    }
    // 单眼动作不能遮住另一只眼。独立背景只在命令期间滚动，关闭动画时取固定帧。
    paintStatus(overlay,previewFrame('wink',600),600,art);
    if (ctx.getImageData(201,0,199,355).data.some(v=>v)) throw Error('眨眼遮住另一只眼');
    function rain(time,still=false,name='command') {
      paintCodeRain(overlay,previewFrame(name,time).pose,time,{still});
      return ctx.getImageData(0,0,400,355).data;
    }
    const head=rain(900), tail=rain(1300), paused=rain(900,true), fixed=rain(1300,true);
    if (!head.some(v=>v) || !head.some((v,i)=>v!==tail[i])) throw Error('代码雨没有滚动');
    if (!paused.some(v=>v) || paused.some((v,i)=>v!==fixed[i])) throw Error('关闭动画后背景未静止');
    if (rain(900,false,'search').some(v=>v)) throw Error('切换后残留代码雨');
    const sheet = document.createElement('section');
    sheet.style.cssText = 'display:grid;grid-template-columns:repeat(3,300px);gap:12px;background:#16151e;padding:18px;width:960px';
    document.body.style.padding = '0';
    document.body.replaceChildren(sheet);
    for (const [name,time] of Object.entries({compact:2150,paint:2600,read:1200,write:1200,sleep:2000,think:6600,idea:DURATIONS.think+600,sweat:2200,circles:2500,search:1300,command:1250,computer:1950,stopped:750,wink:650})) {
      const frame = name==='circles'?{darkness:.9}:previewFrame(name === 'idea' ? 'think' : name,time);
      if (name==='idea' && frame.pose?.name!=='idea') throw Error('思考预览未切换到灯泡');
      const box=document.createElement('div');
      box.style.cssText='background:#262331;border-radius:16px;text-align:center;padding:16px;color:#eeeaf8;font-size:17px';
      const canvas=document.createElement('canvas'), layer=document.createElement('canvas');
      canvas.dataset.reaction = name;
      canvas.width=layer.width=532;
      canvas.height=layer.height=473;
      canvas.style.cssText='display:block;margin:0 auto 12px;width:240px';
      paintStatus(layer,frame,time,art);
      if(!layer.getContext('2d').getImageData(0,0,532,473).data.some(x=>x))throw Error(name);
      const c=canvas.getContext('2d');
      if (name==='command') paintCodeRain(canvas,frame.pose,time,art);
      c.drawImage(art.portrait,0,0,532,473);
      c.drawImage(layer,0,0);
      box.append(canvas,document.createTextNode(name==='idea'?'灵光一闪':t('status.'+name)));
      sheet.append(box);
    }
  });
  if (target) {
    await page.locator('section').screenshot({path:path.join(target,'expressions.png')});
    const laptop = page.locator('section canvas[data-reaction="computer"]');
    await laptop.evaluate(c => { c.style.width = '150px'; });
    await laptop.screenshot({path:path.join(target,'laptop.png')});
    await page.locator('section canvas[data-reaction="stopped"]').screenshot({path:path.join(target,'stopped.png')});
    const sweat = page.locator('section canvas[data-reaction="sweat"]');
    await sweat.evaluate(c => { c.style.width = '180px'; });
    await sweat.screenshot({path:path.join(target,'sweat.png')});
  }

  await page.addInitScript(settings => {
    window.model = { visible:true, rect:{x:20,y:20,width:300,height:267},
      appearance:{settings,status:'working'}, asset:location.origin+'/assets/characters/codex-dragon-girl.png',
      statusActivity:{level:1,turns:[{id:1,since:Date.now()-5000,output:17}],quota:{remaining:5}} };
    window.dragonGirl = new Proxy({
      bootstrap:async()=>window.model, onLayout:cb=>window.layout=cb, onExpression:cb=>window.expression=cb,
      ready:()=>window.ready=true, assetError:()=>console.error('asset-error'),
    },{get:(obj,name)=>obj[name]??(()=>{})});
  },{...Object.fromEntries(Object.keys(STATUS_DEFAULTS).map(key=>[key,true])), characterId:'dragon', motion:true});
  await page.goto(origin+'/src/renderer/character.html');
  await page.waitForFunction(()=>window.ready);
  await page.waitForFunction(()=>!document.querySelector('#status-art').hidden);
  const shade = page.locator('#quota-shade');
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('#quota-shade')).opacity)>.89);
  // 主任务开始时只闭一只眼，黑眼圈也只抬起一侧，之后切入同批命令的背景。
  await page.evaluate(()=>{
    const now=Date.now();
    window.model.statusActivity={level:0,turns:[{id:2,since:now,started:true,output:0}],
      tool:{id:3,time:now,actions:['command'],turn:2},quota:{remaining:5}};
    window.layout(window.model);
  });
  await page.waitForFunction(()=>{
    const c=document.querySelector('#quota-shade').getContext('2d');
    return c.getImageData(491,780,1,1).data[3]>0 && !c.getImageData(833,810,1,1).data[3];
  },null,{timeout:2300});
  if (target) await page.locator('#character').screenshot({path:path.join(target,'wink.png')});
  await page.locator('#code-rain').waitFor({state:'visible'});
  await page.waitForTimeout(550);
  if (target) await page.locator('#character').screenshot({path:path.join(target,'command.png')});
  await page.evaluate(async()=>{
    window.model.statusActivity={turns:[],level:0,quota:{remaining:0}};
    window.layout(window.model);
    await window.expression('stopped');
    // 收起命令时眼睑仍有阴影。等 X 眼接管后再验证遮罩。
  });
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#code-rain').isHidden(),true);
  assert.equal(await shade.evaluate(el=>getComputedStyle(el).opacity),'0');
  assert.equal(await page.locator('#status-art').isVisible(),true);
  if (target) await page.locator('#character').screenshot({path:path.join(target,'stopped-live.png')});
  await page.waitForFunction(()=>document.querySelector('#status-art').hidden);
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('#quota-shade')).opacity)>.89);
  await page.evaluate(()=>window.expression('stopped'));
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#quota-shade')).opacity==='0');
  await page.evaluate(()=>window.expression('prayer'));
  assert.equal(await page.locator('#status-art').isHidden(),true);
  await page.waitForFunction(()=>!document.querySelector('#prayer-hands').hidden);
  await page.waitForFunction(()=>document.querySelector('#prayer-hands').hidden);
  // 检查原表情抢占时的遮罩以及每次结束后恢复的真实透明度。
  const expectShade = value => page.waitForFunction(expected =>
    Number(getComputedStyle(document.querySelector('#quota-shade')).opacity) === expected, value);
  await expectShade(1);
  const shadeEdge = () => shade.evaluate(canvas => [491,833].map(x => {
    const pixels = canvas.getContext('2d').getImageData(x,660,1,250).data;
    return Math.floor(pixels.findIndex((v,i)=>i%4===3 && v>40)/4)+660;
  }));
  let openEdges;
  for (const name of ['happy', 'sad', 'heart', 'white-eyes', 'spiral-eyes', 'omurice', 'prayer']) {
    await page.evaluate(name=>window.expression({name,source:'preview'}),name);
    await page.waitForFunction(name=>document.querySelector('#character').dataset.expression===name,name);
    await page.waitForTimeout(name==='sad' ? 2200 : name==='omurice' ? 1750 : 480);
    await expectShade(['happy','sad','heart','prayer'].includes(name) ? 1 : 0);
    assert.equal(await page.locator('#character').getAttribute('data-expression'),name);
    if (name === 'happy') openEdges = await shadeEdge();
    if (name === 'sad') {
      const sadEdges = await shadeEdge();
      console.log('含泪时左右眼阴影上缘',openEdges,sadEdges);
      assert.ok(sadEdges.every((y,i)=>openEdges[i]-y>=10));
    }
    if (target) await page.locator('#character').screenshot({path:path.join(target,'shade-'+name+'.png')});
  }
  // 等祈祷结束、眼区与道具都释放后再采样自然眨眼。
  await page.waitForFunction(()=>!document.querySelector('#character').dataset.expression &&
    document.querySelector('#prayer-portrait').hidden && document.querySelector('#dragon-prop').hidden);
  await expectShade(1);

  // 取真实自然眨眼期间两眼中央的阴影上缘。要求同时随闭眼上移，恢复原位且没有透明度闪烁。
  const blink = await page.evaluate(async () => {
    const shade = document.querySelector('#quota-shade');
    const c = shade.getContext('2d');
    function edge(x) {
      const column = c.getImageData(x,660,1,250).data;
      for(let y=0;y<250;y++) if(column[4*y+3]>40) return y+660;
      throw new Error('黑眼圈图层意外清空');
    }
    function copyFrame() {
      const frame = document.createElement('canvas');
      frame.width=266;
      frame.height=236;
      const f=frame.getContext('2d');
      const portrait=document.querySelector('#portrait');
      f.drawImage(portrait,0,0,266,236);
      for(const layer of document.querySelectorAll('.eye-layer:not([hidden])')) {
        const r=layer.style;
        f.drawImage(layer,parseFloat(r.left)*2.66,parseFloat(r.top)*2.36,
          parseFloat(r.width)*2.66,parseFloat(r.height)*2.36);
      }
      f.globalAlpha=1;
      f.drawImage(shade,0,0,266,236);
      return frame;
    }
    const open=[edge(491),edge(833)], start=performance.now();
    const frames=[{edges:open,frame:copyFrame()}];
    while(performance.now()-start<11000) {
      await new Promise(requestAnimationFrame);
      if (getComputedStyle(shade).opacity!=='1') throw Error('自然眨眼时阴影闪烁');
      const edges=[edge(491),edge(833)];
      if (edges[0]===open[0] && frames.length===1) continue;
      frames.push({edges,frame:copyFrame()});
      if(edges[0]===open[0] && edges[1]===open[1]) break;
    }
    const closed = frames.reduce((a,b)=>a.edges[0]<b.edges[0]?a:b);
    const mid = (open[0]+closed.edges[0])/2;
    const half = frames.reduce((a,b)=>Math.abs(a.edges[0]-mid)<Math.abs(b.edges[0]-mid)?a:b);
    const strip=document.createElement('canvas');
    strip.width=1064;strip.height=236;
    const s=strip.getContext('2d');
    s.fillStyle='#242230';
    s.fillRect(0,0,strip.width,strip.height);
    [frames[0],half,closed,frames.at(-1)].forEach((item,i)=>s.drawImage(item.frame,i*266,0));
    return { open, closed:closed.edges, end:frames.at(-1).edges, count:frames.length,
      image:strip.toDataURL().split(',')[1] };
  });
  assert.deepEqual(blink.end,blink.open);
  assert.ok(blink.open.every((v,i)=>v-blink.closed[i]>20));
  console.log('眨眼上下缘复核',blink.open,blink.closed,blink.end,blink.count);
  if (target) await fs.writeFile(path.join(target,'blink.png'), Buffer.from(blink.image,'base64'));
  await page.evaluate(()=>window.layout({...window.model,statusActivity:{turns:[],level:0,quota:{remaining:80}}}));
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#quota-shade')).opacity==='0');
  await page.evaluate(()=>{
    window.model.appearance.settings.expressionsEnabled=false;
    window.layout({...window.model,statusActivity:{turns:[],level:0,quota:{remaining:10}}});
  });
  await expectShade(.8);
  await page.evaluate(()=>{
    window.model.appearance.settings.statusCircles=false;
    window.layout(window.model);
  });
  await expectShade(0);
  await page.evaluate(()=>window.layout({...window.model,visible:false}));
  assert.equal(await page.locator('#status-art').isHidden(),true);

  // 用虚拟时钟驱动真实眨眼，固定每次间隔为 3.2 秒。
  const clockStart = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({time:clockStart});
  await page.clock.pauseAt(new Date(+clockStart+1000));
  // 角色页在播放中连续切换画风，新立绘和笔记本必须同帧换材质，不能丢失或重启动作。
  await page.goto(origin+'/src/renderer/character.html');
  await page.waitForFunction(()=>window.ready,null,{polling:50});
  await page.evaluate(defaults=>{
    const m=window.model, now=Date.now();
    m.appearance.settings={...defaults,characterId:'dragon',statusComputer:true,blinkEnabled:false};
    m.statusActivity={level:0,turns:[{id:2,since:now}],tool:{id:3,time:now,turn:2,actions:['computer']}};
    window.layout(m);
  },STATUS_DEFAULTS);
  await page.clock.runFor(1200);
  for (const style of ['pencil','papercut','wool','knit','enamel','original']) {
    await page.evaluate(style=>{
      window.model.appearance.settings.whiteArtStyle=style;
      window.layout(window.model);
    },style);
    await page.waitForFunction(style=>document.querySelector('#portrait').dataset.artStyle===style,style,{polling:50});
    const closest=await page.evaluate(async()=>{
      const {paintStatus}=await import('./status-art.js');
      const {ART_STYLES}=await import('../shared/art-styles.js');
      const live=document.querySelector('#status-art'), control=document.createElement('canvas');
      if (live.hidden) throw Error('切换画风时中断了抱电脑动作');
      control.width=live.width; control.height=live.height;
      // 浏览器读回像素时可能切换软硬件绘制。比较笔记本区域，允许描边处的抗锯齿误差。
      const pixels=el=>el.getContext('2d').getImageData(0,Math.floor(el.height*.68),el.width,Math.floor(el.height*.32)).data;
      const actual=pixels(live);
      let best, distance=Infinity;
      for (const artStyle of ART_STYLES) {
        paintStatus(control,{pose:{name:'computer',start:0}},1200,{portrait:{dataset:{artStyle}}});
        const expected=pixels(control);
        let diff=0;
        for (let i=0;i<expected.length;i++) diff+=Math.abs(actual[i]-expected[i]);
        if (diff<distance) { distance=diff; best=artStyle; }
      }
      return best;
    });
    assert.equal(closest,style,'同帧切换道具');
  }
  await page.clock.runFor(8900);
  assert.equal(await page.locator('#status-art').isHidden(),true);
  const expression = () => page.locator('#character').getAttribute('data-expression');
  // 桌面端手动压缩只有任务边界，法阵应接在开工眨眼后，收起后不再用思考代替。
  await page.goto(origin+'/src/renderer/character.html');
  await page.waitForFunction(()=>window.ready,null,{polling:50});
  await page.evaluate(defaults=>{
    const m=window.model, now=Date.now();
    window.layout({...m,statusActivity:null});
    m.appearance.settings={...defaults,characterId:'dragon',expressionsEnabled:true,motion:true,
      statusWink:true,statusCompact:true,statusThink:true,statusCooldown:true};
    m.statusActivity={turns:[{id:1,since:now,started:true,manualCompact:true}],level:0,
      tool:{id:2,turn:1,time:now,actions:['compact']}};
    window.layout(m);
  },STATUS_DEFAULTS);
  await page.clock.runFor(DURATIONS.wink+2200);
  assert.equal(await page.locator('#status-art[data-expanded]').isVisible(),true);
  if (target) await page.screenshot({clip:{x:0,y:0,width:340,height:300},path:path.join(target,'manual-compact.png')});
  await page.clock.runFor(DURATIONS.compact);
  assert.equal(await page.locator('#status-art').isHidden(),true);
  // 关闭动画反馈后，静态工作动作应只绘制一次，仍须准时收起并响应下一次状态更新。
  await page.evaluate(()=>{
    const m=window.model;
    Object.assign(m.appearance.settings,{motion:false,statusCooldown:false,statusCommand:true,statusThink:false});
    m.statusActivity={level:0,turns:[{id:2,since:Date.now()}],
      tool:{id:3,turn:2,time:Date.now(),actions:['command']}};
    const c=document.querySelector('#status-art').getContext('2d');
    const clear=c.clearRect.bind(c);
    window.statusDraws=0;
    c.clearRect=(...args)=>{ window.statusDraws++; clear(...args); };
    window.layout(m);
  });
  await page.clock.runFor(DURATIONS.command-10);
  assert.ok(await page.locator('#code-rain').isVisible());
  assert.equal(await page.evaluate(()=>window.statusDraws),1);
  await page.clock.runFor(20);
  assert.ok(await page.locator('#code-rain').isHidden());
  // 全开时，在第三次眨眼即将触发待机前确认创建子代理。召唤必须完整播放，
  // 同批命令不覆盖召唤，三只分身分别经过真实角色层的前后两侧。
  await page.goto(origin+'/src/renderer/character.html');
  await page.waitForFunction(()=>window.ready,null,{polling:50});
  await page.evaluate(defaults=>{
    const m=window.model;
    window.layout({...m,statusActivity:null});
    m.rect.y=60;
    m.headroom=60;
    m.appearance.settings={...defaults,characterId:'dragon',expressionsEnabled:true,
      motion:true,blinkEnabled:false,idleActionCycle:true,idleOverridesStatus:true,
      statusSummon:true,statusThink:true,statusCommand:true,statusSweat:true};
    m.statusActivity={turns:[{id:1,since:Date.now()-4000,output:1}],level:0};
    // 第一次抽取睁眼思考，让前两次自然眨眼可见。
    Math.random=()=>.5;
    window.layout(m);
    Math.random=()=>0;
    m.appearance.settings.blinkEnabled=true;
    window.layout(m);
  },STATUS_DEFAULTS);
  await page.clock.runFor(9400);
  await page.evaluate(()=>{
    const m=window.model;
    const signal={time:Date.now(),turn:1};
    // 从命令调用开始模拟高负载，五秒后应在分身盘旋时流汗。
    m.statusActivity.level=2;
    m.statusActivity.tool={...signal,id:2,actions:['command']};
    window.layout(m);
  });
  await page.clock.runFor(460);
  assert.equal(await page.locator('#code-rain').isVisible(),true);
  await page.evaluate(()=>{
    const m=window.model;
    m.statusActivity.summon={id:3,time:Date.now(),turn:1};
    window.layout(m);
  });
  await page.clock.runFor(500);
  await page.waitForFunction(()=>document.querySelector('#character').hasAttribute('data-summoning'),null,{polling:50});
  assert.equal(await page.locator('#code-rain').isHidden(),true);
  await page.clock.runFor(1960);
  if (target) await page.locator('#stage').screenshot({path:path.join(target,'summon-stage.png')});
  await page.clock.runFor(3300);
  assert.equal(await expression(),null);
  assert.ok(await page.locator('#status-art').evaluate(canvas=>!canvas.hidden &&
    canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((n,i)=>i%4===3&&n>128)),
    '召唤过程中应继续显示汗珠');
  for(const id of ['summon-art','summon-back']) {
    const visible=await page.locator('#'+id).evaluate(canvas=>!canvas.hidden &&
      canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((n,i)=>i%4===3&&n>128));
    assert.ok(visible,id+' 缺少可见分身');
  }
  if (target) await page.locator('#stage').screenshot({path:path.join(target,'summon-rear.png')});
  await page.clock.runFor(6050);
  assert.equal(await page.locator('#summon-art').isVisible(),true);
  // 召唤接回思考时，旧道具还需走完退场过渡。
  await page.clock.runFor(330 + LEAVE_MS);
  assert.equal(await page.locator('#summon-art').isHidden(),true);
  assert.equal(await page.locator('#summon-back').isHidden(),true);
  // 前两次自然眨眼后用闭眼动作接管，恢复后只差一次，闭眼期间不应偷跑。
  for (const kind of ['command','think']) {
    await page.goto(origin+'/src/renderer/character.html');
    await page.waitForFunction(()=>window.ready,null,{polling:50});
    await page.evaluate(({defaults,kind})=>{
      Math.random=()=>0;
      const m=window.model;
      // 重新创建时间轴，让敲命令和闭眼思考使用固定的随机源，而非页面启动时的随机源。
      window.layout({...m,statusActivity:null});
      m.appearance.settings={...defaults,characterId:'dragon',expressionsEnabled:true,
        motion:true,blinkEnabled:false,idleFaceCycle:true,idleActionCycle:false,idleOverridesStatus:true,statusCommand:kind==='command'};
      m.statusActivity={turns:[{id:1,since:Date.now(),output:1}],level:0};
      window.layout(m);
      m.appearance.settings.blinkEnabled=true;
      window.layout(m);
    },{defaults:STATUS_DEFAULTS,kind});
    await page.clock.runFor(8300);
    await page.evaluate(kind=>{
      const m=window.model;
      if(kind==='think') m.appearance.settings.statusThink=true;
      if(kind==='command') m.statusActivity.tool={id:2,time:Date.now(),turn:1,actions:['command']};
      window.layout(m);
    },kind);
    await page.clock.runFor(3500);
    assert.equal(await expression(),null,kind+' 不应在接管眼区时触发待机');
    assert.equal(await page.locator('#status-art').isVisible(),true,kind);
    // 重复接收布局也不应重新开启计时器。
    await page.evaluate(()=>window.layout(window.model));
    // 动作结束后三秒仍不足一次自然眨眼。
    await page.clock.runFor(DURATIONS[kind] + 3000 - 3500);
    assert.equal(await expression(),null,kind+' 结束后须等一次真实眨眼');
    assert.equal(await page.locator('#status-art').isHidden(),true,kind);
    await page.clock.runFor(2400);
    assert.equal(await expression(),'sad',kind+' 不应丢掉先前两次眨眼');
  }
  // 复现无任务时两个循环都设为三次眨眼。固定起步偏移为一次，分别检查顺序和随机播放。
  for (const random of [false,true]) {
    await page.goto(origin+'/src/renderer/character.html');
    await page.waitForFunction(()=>window.ready,null,{polling:50});
    await page.evaluate(({defaults,random})=>{
      const m=window.model;
      window.layout({...m,statusActivity:null});
      Math.random=()=>0;
      m.appearance.settings={...defaults,characterId:'dragon',motion:true,expressionsEnabled:true,blinkEnabled:false,
        idleFaceCycle:true,idleActionCycle:true,idleFaceBlinks:3,idleActionBlinks:3,
        idleFaceRandom:random,idleActionRandom:random};
      m.statusActivity={level:0,turns:[]};
      window.layout(m);
      m.appearance.settings.blinkEnabled=true;
      window.layout(m);
    },{defaults:STATUS_DEFAULTS,random});
    await page.clock.runFor(9000);
    assert.equal(await expression(),'sad','同频起步时表情应有独立的播放机会');
    await page.clock.runFor(8200);
    if (random) await page.evaluate(()=>{Math.random=()=>.25;});
    await page.clock.runFor(720);
    const action=random?'read':'omurice';
    const layer=page.locator('#dragon-prop[data-action="'+action+'"]');
    await layer.waitFor({state:'visible'});
    await page.evaluate(()=>{Math.random=()=>0;});
    await page.clock.runFor(random?11000:1800);
    assert.ok(await layer.isVisible());
    assert.equal(await expression(),random?null:'omurice','待机动作保留原有眼神');
    await page.clock.runFor(random?5800:10500);
    assert.ok(await layer.isHidden());
    assert.equal(await expression(),random?'sad':'heart','下一轮表情不能被待机动作吞掉');
  }
  // 松绿格纹与白衣对照。任务一直运行，分别让睁眼思考在第三次眨眼前结束，或让放大镜和睁眼敲命令跨过该时刻。
  for (const [outfit,override,thinking] of [
    ['pine-plaid',false,true], ['pine-plaid',true,true],
    ['pine-plaid',false,false], ['pine-plaid',true,false], ['white',false,false], ['white',true,false],
  ]) {
    await page.goto(origin+'/src/renderer/character.html');
    await page.waitForFunction(()=>window.ready,null,{polling:50});
    await page.evaluate(async({outfit,override,thinking,defaults})=>{
      const {dragonHairstyle}=await import('../shared/dragon-gear.js');
      const model=window.model;
      const hair=outfit==='white'?'loose':'side-braid';
      window.layout({...model,statusActivity:null});
      Math.random=()=>.5;
      model.asset=location.origin+'/'+dragonHairstyle(hair).image;
      model.appearance.settings={ ...defaults, characterId:'dragon', dragonHairstyleId:hair, dragonOutfitId:outfit,
        motion:true, expressionsEnabled:true, idleFaceCycle:true, idleFaceBlinks:thinking?3:4, idleActionCycle:false, blinkEnabled:false,
        idleOverridesStatus:override, statusSearch:true, statusCommand:true, statusThink:thinking };
      model.statusActivity={level:0,turns:[]};
      window.layout(model);
    },{outfit,override,thinking,defaults:STATUS_DEFAULTS});
    await page.waitForFunction(id=>document.querySelector('#portrait').dataset.outfit===id,outfit,{polling:50});
    await page.evaluate(thinking=>{
      const model=window.model;
      model.statusActivity.turns=[{id:1,since:Date.now()-(thinking?4000:0),output:0}];
      Math.random=()=>0;
      model.appearance.settings.blinkEnabled=true;
      window.layout(model);
    },thinking);
    if (thinking) {
      await page.clock.runFor(7500);
      assert.equal(await page.locator('#status-art').isVisible(),true);
      await page.clock.runFor(3300);
      assert.equal(await page.locator('#status-art').isHidden(),true);
      assert.equal(await expression(),null);
      await page.clock.runFor(1500);
      assert.equal(await expression(),'sad',outfit+' 思考结束后任务仍在运行，第三次眨眼应触发待机动作');
      continue;
    }
    // 让表情先数一次，再启动三次眨眼的待机循环。两者在同一轮到点，验证工作优先与待机优先两条路径。
    await page.clock.runFor(3500);
    await page.evaluate(()=>{
      window.model.appearance.settings.idleActionCycle=true;
      window.layout(window.model);
    });
    await page.clock.runFor(8300);
    assert.equal(await expression(),null);
    await page.evaluate(name=>{
      window.model.statusActivity.tool={id:2,turn:1,time:Date.now(),actions:[name]};
      window.layout(window.model);
    },outfit==='white'?'command':'search');
    await page.clock.runFor(2500);
    const opacity = () => page.locator('#status-art').evaluate(el=>{
      if(el.hidden) return 0;
      const pixels=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
      let alpha=0;
      for(let i=3;i<pixels.length;i+=4) alpha=Math.max(alpha,pixels[i]);
      return alpha;
    });
    assert.ok(await opacity()>200);
    // 同一回调既要降低前景透明度，也要在立绘坐标中向下收起工作道具。
    await page.evaluate(()=>{
      const ctx=document.querySelector('#status-art').getContext('2d');
      const translate=ctx.translate.bind(ctx);
      window.propOffsets=[];
      ctx.translate=(x,y)=>{
        if (x===0 && y>0 && y<=66) window.propOffsets.push(y);
        translate(x,y);
      };
    });
    await page.clock.runFor(340);
    const offsets=await page.evaluate(()=>window.propOffsets);
    if (override) assert.ok(offsets.length>1 && offsets.at(-1)>offsets[0],outfit+' 工作道具要边下移边淡出');
    const mid = await opacity();
    if (override && outfit === 'pine-plaid') {
      // 在淡出完成后拦住第一次盘面解码，验证等待期间工具不会闪回或吞掉最新调用。
      await page.evaluate(async () => {
        const { DragonFaces } = await import('./dragon-expressions.js');
        const proto = DragonFaces.prototype;
        const { canPlay, prepare } = proto;
        proto.canPlay = function (name) {
          return name === 'omurice' ? false : canPlay.call(this,name);
        };
        proto.prepare = async function (name) {
          if (name === 'omurice') {
            Object.assign(proto,{canPlay,prepare});
            await new Promise(resolve => { window.releasePlate = resolve; });
          }
          return prepare.call(this,name);
        };
        Object.assign(window.model.appearance.settings,{statusCooldown:false,statusPaint:true,idleActionRandom:true});
        window.layout(window.model);
      });
      await page.clock.runFor(360);
      await page.evaluate(() => {
        if (!window.releasePlate) throw Error('未进入盘面加载阶段');
        window.model.statusActivity.tool={id:3,turn:1,time:Date.now(),actions:['paint']};
        window.layout(window.model);
      });
      await page.clock.runFor(80);
      assert.equal(await opacity(),0,'解码中不应重新显示工作道具');
      await page.evaluate(() => window.releasePlate());
      await page.clock.runFor(60);
    } else await page.clock.runFor(500);
    if (override) {
      assert.ok(mid>5 && mid<245,'状态表情应在待机接管前逐渐淡出');
      assert.equal(await opacity(),0);
    } else {
      assert.ok(mid>200);
      assert.equal(await page.locator('#dragon-prop').isHidden(),true);
      assert.ok(await opacity()>200);
    }
    // 原版哭泣有 450 毫秒的起势，眼睑真正下垂后才会标记 data-expression。
    await page.clock.runFor(650);
    assert.equal(await expression(),override?'omurice':'sad','蛋包饭保留眯眼，睁眼工作动作可叠加哭泣');
    assert.equal(await page.locator('#dragon-prop').isVisible(),override);
    assert.equal(await page.locator('#status-art').isVisible(),!override);
    if (override && outfit==='pine-plaid') {
      await page.clock.runFor(3400);
      assert.equal(await page.locator('#dragon-prop').isHidden(),true);
      assert.ok(await opacity()>200,'蛋包饭结束后应接回最新的生图调用');
      await page.clock.runFor(5100);
      assert.equal(await expression(),'sad','同轮让位的表情应在下次可用的自然眨眼后播放');
    }
    if (override && outfit==='white') {
      // 由循环端上蛋包饭，再通过真实菜单事件换表情，检查打开菜单本身不会收走盘子。
      await page.evaluate(()=>{
        window.dragonGirl.menu = () => { window.menuOpened = true; };
        document.querySelector('#stage').dispatchEvent(new MouseEvent('contextmenu',{clientX:170,clientY:150,button:2}));
      });
      assert.equal(await page.evaluate(()=>window.menuOpened),true);
      await page.evaluate(()=>window.expression({name:'heart',source:'preview'}));
      await page.clock.runFor(350);
      assert.equal(await expression(),'heart');
      assert.equal(await page.locator('#dragon-prop').getAttribute('data-action'),'omurice');
    }
  }
  // 两边都开时，第三次眨眼后的停顿不能吞掉刚发出的命令。关闭冷却时也不能重播旧命令。
  for (const statusCooldown of [false,true]) {
    await page.goto(origin+'/src/renderer/character.html');
    await page.waitForFunction(()=>window.ready,null,{polling:50});
    await page.evaluate(({defaults,statusCooldown})=>{
      const m=window.model;
      window.layout({...m,statusActivity:null});
      Math.random=()=>0;
      m.appearance.settings={...defaults,characterId:'dragon',expressionsEnabled:true,motion:true,
        blinkEnabled:false,idleActionCycle:true,idleOverridesStatus:true,statusOverridesIdle:true,
        statusCommand:true,statusCooldown};
      m.statusActivity={turns:[{id:1,since:Date.now()}],level:0};
      window.layout(m);
      m.appearance.settings.blinkEnabled=true;
      window.layout(m);
    },{defaults:STATUS_DEFAULTS,statusCooldown});
    await page.clock.runFor(10800);
    await page.evaluate(()=>{
      window.model.statusActivity.tool={id:2,time:Date.now(),turn:1,actions:['command']};
      window.layout(window.model);
    });
    await page.clock.runFor(1400);
    assert.ok(await page.locator('#code-rain').isVisible(),'停顿期间的新命令应优先播放');
    assert.ok(await page.locator('#dragon-prop').isHidden());
    await page.clock.runFor(DURATIONS.command);
    assert.ok(await page.locator('#code-rain').isHidden());
  }
  // 读取道具画布的立绘坐标，验证下移量与当前透明度一一对应，不受缩放与镜像影响。
  async function expectPropExit(layer) {
    const {opacity,dy}=await layer.evaluate(el=>{
      const t=el.getContext('2d').getTransform();
      return {opacity:Number(el.style.opacity),dy:t.f/t.d};
    });
    assert.ok(opacity>0 && opacity<1 && dy>0);
    assert.ok(Math.abs(dy-66*(1-opacity))<.01,'道具退场的位移与透明度应同步');
  }
  // 工作接管与循环接管独立。等三次真实眨眼后分别检查让位、保留以及退场中的最新调用。
  for (const [action,reverse,forward,draw] of [
    ['omurice',true,false,0], ['read',false,false,.25], ['sleep',true,true,.45],
    ['prayer',true,false,.65], ['bonk',false,true,.85],
  ]) {
    await page.goto(origin+'/src/renderer/character.html');
    await page.waitForFunction(()=>window.ready,null,{polling:50});
    await page.evaluate(({defaults,reverse,forward})=>{
      const m=window.model;
      window.layout({...m,statusActivity:null});
      Math.random=()=>0;
      m.appearance.settings={...defaults,characterId:'dragon',expressionsEnabled:true,motion:true,
        blinkEnabled:false,idleActionCycle:true,idleActionRandom:true,idleOverridesStatus:forward,
        statusOverridesIdle:reverse,statusPaint:true,statusCommand:true,statusCooldown:false,statusSweat:true};
      m.statusActivity={turns:[{id:1,since:Date.now()}],level:forward?0:2};
      window.layout(m);
      m.appearance.settings.blinkEnabled=true;
      window.layout(m);
    },{defaults:STATUS_DEFAULTS,reverse,forward});
    await page.clock.runFor(10800);
    await page.evaluate(draw=>{Math.random=()=>draw;},draw);
    // 计时器使用虚拟时间，但首次解码图集和载入字体仍用真实时间。停在接管宽限期内等素材就绪。
    await page.clock.runFor(650);
    const idle = page.locator(action==='prayer'?'#prayer-hands':'#dragon-prop[data-action="'+action+'"]');
    await idle.waitFor({state:'visible'});
    await page.clock.runFor(700);
    assert.ok(await idle.isVisible(),action+' 应先播放循环动作');
    if (!forward) assert.ok(await page.locator('#status-art').isVisible(),'单独出汗时循环动作仍可播放');
    const tool = (name,id)=>page.evaluate(({name,id})=>{
      window.model.statusActivity.tool={id,time:Date.now(),turn:1,actions:[name]};
      window.layout(window.model);
    },{name,id});
    await tool('command',2);
    await page.clock.runFor(90);
    assert.ok(await idle.isVisible(),action+' 不应瞬间消失');
    if (action==='omurice') await expectPropExit(idle);
    await tool('paint',3);
    await page.clock.runFor(520);
    assert.equal(await idle.isHidden(),reverse,action);
    assert.equal(await page.locator('#status-art[data-file-prop]').isVisible(),reverse,action);
    assert.equal(await page.locator('#code-rain').isHidden(),true);
  }
  // 收起待机和工作动作再交给结果表情。模拟快照先到、通知先到以及退场期间更新结果。
  const resultCases = [
    ['omurice','stopped',0],['read','happy',.25],['sleep','sad',.45],['prayer','happy',.65],['bonk','stopped',.85],
    ['command','sad'],['computer','happy'],['compact','stopped'],['summon','happy'],['think','happy'],
    ['skill','stopped'],['search','sad'],['read','happy'],['write','stopped'],['paint','sad'],
  ];
  for (const [action,result,draw] of resultCases) {
    const idle = draw != null;
    await page.goto(origin+'/src/renderer/character.html');
    await page.waitForFunction(()=>window.ready,null,{polling:50});
    await page.evaluate(({defaults,action,idle})=>{
      const m=window.model, now=Date.now();
      window.layout({...m,statusActivity:null});
      Math.random=()=>0;
      m.appearance.settings={...defaults,characterId:'dragon',expressionsEnabled:true,motion:true,
        blinkEnabled:false,idleActionCycle:idle,idleActionRandom:true,statusCircles:true,statusStopped:true,
        ['status'+action[0].toUpperCase()+action.slice(1)]:!idle};
      const status=m.statusActivity={level:0,turns:[{id:7,since:now-4000}],quota:{remaining:0}};
      if (action==='summon') status.summon={time:now,id:2,turn:7};
      else if (!idle && action!=='think') status.tool={id:2,time:now,turn:7,actions:[action]};
      window.layout(m);
      if (idle) {
        m.appearance.settings.blinkEnabled=true;
        window.layout(m);
      }
    },{defaults:STATUS_DEFAULTS,action,idle});
    const selector=idle ? action==='prayer'?'#prayer-hands':'#dragon-prop[data-action="'+action+'"]'
      : action==='summon'?'#summon-art':'#status-art';
    const layer=page.locator(selector);
    if (idle) {
      await page.clock.runFor(10800);
      await page.evaluate(draw=>{Math.random=()=>draw;},draw);
      await page.clock.runFor(650);
      await layer.waitFor({state:'visible'});
    }
    await page.clock.runFor(action==='bonk'?8100:action==='summon'?3600:1200);
    assert.ok(await layer.isVisible(),action+' 应在播放');
    // 转圈取右上角，分身取前景层。比较同一帧的重心和像素总量，防止只改透明度或直接跳到片尾。
    const floating = action==='summon' || action==='think' || action==='skill';
    const measure=()=>layer.evaluate((el,name)=>{
      const w=el.width,h=el.height;
      const data=el.getContext('2d').getImageData(0,0,w,h).data;
      let alpha=0, y=0;
      for(let i=3;i<data.length;i+=4){
        const row=Math.floor(i/4/w);
        if(name==='think' && row>h*.36) break;
        alpha+=data[i];
        y+=row*data[i];
      }
      return {alpha,y:y/alpha};
    },action);
    const before=floating && await measure();
    const finish=()=>page.evaluate(()=>{
      const m=window.model;
      m.statusActivity={level:0,turns:[],quota:{remaining:0}};
      window.layout(m);
    });
    const notify=name=>page.evaluate(name=>window.expression(name),name);
    if (result==='happy') await notify('sad');
    else await finish();
    await page.clock.runFor(35);
    await notify(result);
    if (result==='happy') await finish();
    await page.clock.runFor(55);
    assert.ok(await layer.isVisible(),action+' 退场不应硬切');
    if (floating) {
      const mid=await measure();
      assert.ok(mid.alpha>0 && mid.alpha<before.alpha && mid.y>before.y,
        action+' 被打断时应从当前位置下沉并淡出 '+JSON.stringify({before,mid}));
    }
    if (idle && ['omurice','read'].includes(action)) await expectPropExit(layer);
    if (idle && action==='bonk') {
      const alpha=await layer.evaluate(el=>Number(el.style.opacity));
      assert.ok(alpha>0 && alpha<1,action+' 退场应有中间帧');
    }
    if (action==='command') assert.ok(await page.locator('#code-rain').isVisible());
    await page.clock.runFor(170);
    assert.ok(await page.locator('#dragon-prop').isHidden());
    assert.ok(await page.locator('#prayer-hands').isHidden());
    assert.ok(await page.locator('#code-rain').isHidden());
    assert.ok(await page.locator('#summon-art').isHidden());
    assert.equal(await page.locator('#status-art').isVisible(),result==='stopped',action);
    assert.equal(await shade.evaluate(el=>el.hasAttribute('data-masked')),result==='stopped',action);
    await page.clock.runFor(650);
    assert.equal(await expression(),result==='stopped'?null:result,action+' 接入任务结果');
  }
  // 通过真实窗口桥的回调驱动角色页，检查不同材质下的双层叠加与倒计时。
  await page.goto(origin+'/src/renderer/character.html');
  await page.waitForFunction(()=>window.ready,null,{polling:50});
  const prop=page.locator('#dragon-prop');
  const shown = async selector => page.locator(selector).evaluate(canvas => !canvas.hidden &&
    canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===3 && v>120));
  const preview=name=>page.evaluate(name=>window.expression({name,source:'preview'}),name);
  await page.evaluate(defaults=>{
    const m=window.model;
    window.layout({...m,statusActivity:null});
    m.appearance.settings={...defaults,characterId:'dragon',expressionsEnabled:true,
      statusSkill:true,statusCommand:true,statusStopped:true,statusCircles:true,blinkEnabled:false,motion:true};
    m.statusActivity={turns:[],level:0,quota:{remaining:8}};
    Math.random=()=>0;
    window.layout(m);
  },STATUS_DEFAULTS);
  // 手动魔法书与其他道具一样让位于任务结果，退场结束才开始计中止时长。
  await preview('read');
  await page.clock.runFor(1200);
  await page.evaluate(()=>window.expression('stopped'));
  await page.clock.runFor(90);
  assert.ok(await prop.isVisible());
  await page.clock.runFor(DURATIONS.stopped);
  assert.ok(await prop.isHidden());
  assert.ok(await page.locator('#status-art').isVisible());
  await page.clock.runFor(150);
  assert.ok(await page.locator('#status-art').isHidden());
  // 手动动作自带初始眼神。之后再选表情只更新眼睛，盘面和书页按原时间继续。
  await preview('spiral-eyes');
  await page.clock.runFor(220);
  await preview('omurice');
  await page.clock.runFor(250);
  assert.equal(await expression(),'omurice');
  await preview('heart');
  await page.clock.runFor(1200);
  assert.equal(await expression(),'heart');
  assert.ok(await shown('#dragon-prop'));
  if (target) await page.locator('#character').screenshot({path:path.join(target,'omurice-heart.png')});
  await preview('read');
  await page.clock.runFor(90);
  await expectPropExit(prop);
  assert.equal(await prop.getAttribute('data-action'),'omurice');
  await page.clock.runFor(660 + LEAVE_MS);
  assert.equal(await expression(),null);
  assert.equal(await prop.getAttribute('data-action'),'read');
  assert.ok(await shown('#dragon-prop'));
  assert.equal(await page.evaluate(()=>Array.from(document.fonts).filter(f=>f.status==='loaded' &&
    ['Caveat','Ma Shan Zheng'].includes(f.family)).length),2);
  // 验证实际打包的英文字形，不让新增书名里的 L 和 M 悄悄回退成系统字体。
  assert.ok(await page.evaluate(async()=>{
    const {titles}=await import('./dragon-book.js');
    const c=document.createElement('canvas').getContext('2d');
    const letters=new Set(titles.flat().join('').match(/[a-z]/gi));
    return [...letters].every(letter=>{
      c.font='100px "Caveat",monospace';
      const width=c.measureText(letter).width;
      c.font='100px "Caveat",serif';
      return c.measureText(letter).width===width;
    });
  }));
  await preview('heart');
  await page.clock.runFor(470);
  assert.equal(await expression(),'heart');
  assert.ok(await shown('#dragon-prop'));
  if(target)await page.locator('#character').screenshot({path:path.join(target,'book-heart.png')});
  await page.evaluate(()=>{
    const m=window.model;
    m.statusActivity.turns=[{id:72,since:Date.now(),started:true}];
    m.statusActivity.tool={id:17,time:Date.now(),turn:72,actions:['skill','command']};
    window.layout(m);
  });
  assert.equal(await page.locator('#status-art').isHidden(),true);
  await page.clock.runFor(4050);
  const changeStyle=async style=>{
    await page.evaluate(style=>{
      window.model.appearance.settings.whiteArtStyle=style;
      window.layout(window.model);
    },style);
    await page.waitForFunction(style=>document.querySelector('#portrait').dataset.artStyle===style,style,{polling:50});
    await page.clock.runFor(80);
  };
  const styles=['pencil','papercut','wool','knit','enamel','original'];
  for(const style of styles){
    await changeStyle(style);
    assert.ok(await shown('#dragon-prop'),style);
    if (target) await page.locator('#character').screenshot({path:path.join(target,'book-'+style+'.png')});
  }
  await page.clock.runFor(5500);
  assert.ok(await shown('#dragon-prop'),'超过八秒仍然在读书');
  await page.clock.runFor(900);
  assert.equal(await prop.isHidden(),true,'切换材质不应重置十二秒倒计时');
  assert.equal(await page.locator('#status-art').isHidden(),true,'阅读结束不补播旧工具');
  await page.evaluate(()=>{
    const m=window.model;
    m.statusActivity.tool={id:18,time:Date.now(),turn:72,actions:['skill','command']};
    window.layout(m);
  });
  await page.clock.runFor(2150);
  assert.ok(await shown('#status-art'));
  assert.equal(await page.locator('#code-rain').isHidden(),true);
  await preview('white-eyes');
  await page.clock.runFor(300);
  assert.equal(await expression(),'white-eyes');
  assert.ok(await shown('#status-art'));
  if(target)await page.locator('#character').screenshot({path:path.join(target,'skill-blank.png')});
  await page.clock.runFor(2600);
  for(const style of styles){
    await changeStyle(style);
    assert.ok(await shown('#status-art'),style);
    if (target) await page.locator('#character').screenshot({path:path.join(target,'skill-'+style+'.png')});
  }
  await page.clock.runFor(2600);
  assert.equal(await page.locator('#status-art').isHidden(),true);
  // 关闭自然眨眼时，翻页不能再自行闭眼。用随眼睑移动的阴影核对双眼位置。
  const readingEyes = () => page.evaluate(() => [491,833].map(x => {
    const c = document.querySelector('#quota-shade').getContext('2d');
    return c.getImageData(x,660,1,250).data.findIndex((v,i) => i%4===3 && v>40);
  }));
  await preview('read');
  await page.clock.runFor(500);
  const openEyes = await readingEyes();
  assert.ok(openEyes.every(edge => edge >= 0));
  await page.clock.runFor(3100);
  assert.deepEqual(await readingEyes(),openEyes,'读书中段不应强制闭眼');
  assert.ok(await shown('#dragon-prop'));
  if (target)await page.locator('#character').screenshot({path:path.join(target,'book-open.png')});
  // 此处随机源固定为 0，自然眨眼在开启后 3.2 秒开始，260 毫秒后恢复。
  const setReadingBlink = enabled => page.evaluate(enabled => {
    window.model.appearance.settings.blinkEnabled = enabled;
    window.layout(window.model);
  },enabled);
  await setReadingBlink(true);
  await page.clock.runFor(3330);
  assert.ok((await readingEyes()).every((edge,i) => edge >= 0 && edge < openEyes[i]-80),'阅读时仍应自然眨眼');
  await page.clock.runFor(270);
  assert.deepEqual(await readingEyes(),openEyes,'自然眨眼后应及时睁开');
  assert.equal(await prop.getAttribute('data-action'),'read');
  await setReadingBlink(false);
  await preview('prayer');
  await page.clock.runFor(450);
  assert.equal(await expression(),'prayer');
  assert.equal(await page.locator('#prayer-hands').isVisible(),true);
  assert.equal(await prop.isHidden(),true);
  await preview('heart');
  assert.equal(await expression(),'prayer');
  if (target) await page.locator('#character').screenshot({path:path.join(target,'pray-action.png')});
  // 瞌睡独占眼区，普通表情不能唤醒。十二秒后应自行恢复。
  await preview('sleep');
  await page.clock.runFor(LEAVE_MS/2);
  assert.equal(await expression(),'prayer','合掌应先收手再进入瞌睡');
  await page.clock.runFor(LEAVE_MS/2+1500);
  await preview('heart');
  assert.equal(await expression(),null);
  assert.equal(await prop.getAttribute('data-action'),'sleep');
  assert.ok(await shown('#dragon-prop'));
  if(target) await page.locator('#character').screenshot({path:path.join(target,'sleep-action.png')});
  await page.clock.runFor(10600);
  assert.equal(await prop.isHidden(),true);
  await preview('read');
  await page.clock.runFor(600);
  // 「降智」沿用第三只分身。前后景、撞击时间和表情均由本地动作驱动，不伪造主任务召唤。
  await preview('bonk');
  await page.clock.runFor(LEAVE_MS+600);
  assert.ok(await shown('#dragon-prop'));
  assert.equal(await page.locator('#summon-art').isHidden(),true);
  await preview('heart');
  await page.clock.runFor(330);
  assert.equal(await expression(),'heart');
  for(const style of styles){
    await changeStyle(style);
    assert.ok(await shown('#dragon-prop'),style);
    if(target) await page.locator('#character').screenshot({path:path.join(target,'fly-'+style+'.png')});
  }
  await page.clock.runFor(2450);
  assert.equal(await prop.getAttribute('data-behind'),'');
  await page.clock.runFor(3480);
  assert.equal(await prop.getAttribute('data-behind'),null);
  assert.equal(await expression(),null);
  await page.clock.runFor(1020);
  assert.equal(await expression(),'white-eyes');
  await preview('heart');
  assert.equal(await expression(),'white-eyes','撞击后的表情受保护');
  assert.equal(await page.locator('#quota-shade').getAttribute('data-masked'),'');
  for(const style of styles){
    await changeStyle(style);
    assert.equal(await expression(),'white-eyes',style);
    assert.ok(await shown('#dragon-prop'),style);
    if(target)await page.locator('#character').screenshot({path:path.join(target,'drool-'+style+'.png')});
  }
  await page.clock.runFor(1520);
  assert.equal(await expression(),null);
  assert.equal(await prop.isHidden(),true);
  assert.equal(await page.locator('#quota-shade').getAttribute('data-masked'),null);
  await preview('bonk');
  await page.clock.runFor(4050);
  await preview('read');
  await page.clock.runFor(LEAVE_MS+10);
  assert.equal(await prop.getAttribute('data-behind'),null);
  await page.clock.runFor(4140);
  assert.equal(await prop.getAttribute('data-action'),'read');
  assert.equal(await expression(),null,'中途换动作不能迟到撞头');
  // 自定义图片或关闭总开关时，即使旧角色画布仍在，也不再接受旧菜单请求。
  await page.evaluate(()=>{
    window.model.appearance.settings.characterAsset='custom.png';
    window.layout(window.model);
  });
  await preview('read');
  await preview('bonk');
  assert.equal(await prop.isHidden(),true);
  await page.evaluate(()=>{
    window.model.appearance.settings.characterAsset='';
    window.model.appearance.settings.expressionsEnabled=false;
    window.layout(window.model);
  });
  await preview('omurice');
  assert.equal(await prop.isHidden(),true);
  // 使用真实角色页和仓库自带的社区示例。切换角色后不得把龙娘素材或禁用设置带过去。
  const pack = JSON.parse(await fs.readFile(path.join(root,'examples/plugins/character-full/manifest.json'),'utf8'));
  const example = JSON.parse(JSON.stringify(pack.character.portrait).replaceAll('"assets/','"examples/plugins/character-full/assets/'));
  const selectPet = async id => {
    await page.evaluate(async ({id,example})=>{
      const {CHARACTERS}=await import('../shared/characters.js');
      const m=window.model;
      const other=id==='example.pixel-bot';
      m.asset=location.origin+'/'+(other ? example.idle : CHARACTERS.find(c=>c.id===id).image);
      m.appearance.pack=other ? {id,portrait:example,layers:[]} : undefined;
      Object.assign(m.appearance.settings,{characterId:id,characterAsset:'',expressionsEnabled:true,
        blinkEnabled:true,idleFaceCycle:true,idleActionCycle:true,statusTap:false,statusFailure:false,
        statusSuccess:false,statusCircles:true,statusSkill:true,statusSummon:true});
      m.statusActivity={turns:[],level:0,quota:{remaining:5}};
      window.layout(m);
    },{id,example});
    await page.waitForFunction(()=>document.querySelector('#portrait')?.dataset.asset===window.model.asset,null,{polling:50});
  };
  for (const id of ['kanna','kokkoro','maro','example.pixel-bot']){
    await selectPet('dragon');
    await preview('read');
    await page.clock.runFor(680);
    assert.ok(await shown('#dragon-prop'));
    await selectPet(id);
    await page.evaluate(()=>{
      const m=window.model, now=Date.now();
      m.statusActivity={level:2,turns:[{id:10,since:now-4000}],tool:{id:50,time:now,turn:10,actions:['skill']},quota:{remaining:0}};
      window.layout(m);
    });
    for(const name of ['read','omurice','sleep','prayer','bonk']) await preview(name);
    await page.clock.runFor(100);
    for (const layer of ['dragon-prop','status-art','summon-art','quota-shade','prayer-hands','dragon-expression'])
      assert.ok(await page.locator('#'+layer).isHidden(),id+' 残留龙娘图层 '+layer);
    if (id==='example.pixel-bot') {
      const idle = await page.locator('#portrait').evaluate(el=>el.toDataURL());
      await preview('pack.wave');
      await page.waitForFunction(idle=>document.querySelector('#portrait').toDataURL()!==idle,idle,{polling:50});
    } else {
      for (const name of ['happy','sad']) {
        await page.evaluate(name=>window.expression(name),name);
        await page.waitForFunction(({id,name})=>document.querySelector('#character').dataset[
          id==='maro'?'spriteState':id+'Frame']===name,{id,name},{polling:50});
      }
    }
  }
  await selectPet('dragon');
  await preview('read');
  await page.clock.runFor(650);
  assert.ok(await shown('#dragon-prop'));
  console.log('角色切换、原生成功失败反馈和示例包挥手通过');
  assert.deepEqual(errors,[]);
  console.log('状态表情无头验收通过');
} finally {
  await browser.close();
  if (errors.length) console.error(errors);
}
