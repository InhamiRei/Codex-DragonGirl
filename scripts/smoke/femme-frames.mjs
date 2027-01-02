import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FEMME_MANUAL } from '../../src/shared/femme-actions.js';

// 所有专属动作的代表帧都在同一尺寸下检查。
const frames = [
  ['original',0], ['tap',481], ['command',211], ['command',220,431],
  ['success',381], ['failure',1266], ['stopped',433], ['wink',605],
  ['think',1413], ['idea',504], ['search',1530], ['computer',1163],
  ['read',2040], ['write',2035], ['paint',2300], ['waiting',728],
  ['compact',2153], ['skill',1720], ['summon',2642], ['sweat',845],
  ['drowsy',1718], ['peek',1310], ['flushed',872], ['dazed',1427],
  ['pout',790], ['nap',2204], ['ear',1253], ['bow',1160],
  ['polish',1300], ['sway',2151], ['prayer',741], ['success',875],
  ['bounce',315], ['bounce',425], ['groove',320], ['groove',663],
  ['reel',210], ['reel',609], ['reel',1110], ['reel',1170], ['search',1960], ['sweat',515],
];

// 共用纯画布验收。无头设置页与托管桌面都从自己的渲染器加载立绘，不截屏、不修改当前动作。
export async function verifyFemmeCollar(page) {
  const result = await page.evaluate(async () => {
    const { dragonLook } = await import('../shared/dragon-gear.js');
    const { loadDragonPortrait } = await import('./dragon-portrait.js');
    const { drawPortrait } = await import('./femme/portrait.js');
    const { actingPose } = await import('./femme/pose.js');
    const { previewPerformance } = await import('./femme/timeline.js');
    const look = dragonLook({characterId:'dragon',dragonCosplayId:'femme-soule'});
    const url = new URL('../../'+look.hairstyle.image,location.href);
    const art = await loadDragonPortrait(url.href,look.outfit);
    const canvas = new OffscreenCanvas(1330,1182);
    const c = canvas.getContext('2d',{willReadFrequently:true});
    c.lineCap = c.lineJoin = 'round';
    // 与桌宠绘制时的采样质量一致，防止把滤波器差别算成衣领移动。
    c.imageSmoothingQuality = 'high';
    c.drawImage(art,0,0);
    // 在两侧下颌的末端分别寻找第一段真实墨线，同时保留颈影、领口和胸针中心的原画。
    function measure() {
      const tips = [624,711].map(x => {
        const line = c.getImageData(x,925,1,90).data;
        for (let i=0; i<line.length; i+=4) {
          if (line[i]+line[i+1]+line[i+2]<210 && line[i+3]>248) return 925+i/4;
        }
        throw Error('下颌墨线中断 '+x);
      });
      return { tips, collar:c.getImageData(640,983,54,130).data };
    }
    const original = measure();
    let count=0, maxShift=0, changed=0, holes=0;
    // 覆盖首尾、抬头最高、低头最低、左右侧倾和握拳回拍，固定原画尺寸检查接缝。
    for (const [name,times] of [
      ['tap',[40,408,670,1060,1290]], ['bounce',[310,420,598]],
      ['groove',[310,620,707,750,803]], ['reel',[210,418,606,710,1106,1210]],
      ['success',[315,550]], ['search',[610,2100]], ['sweat',[562,980]],
    ]) for (const age of times) {
      c.clearRect(0,0,1330,1182);
      drawPortrait(c,art,actingPose(previewPerformance(name,age)));
      const { tips, collar } = measure();
      maxShift = Math.max(maxShift,...tips.map((v,i)=>Math.abs(v-original.tips[i])));
      if (collar.some((value,i)=>value!==original.collar[i])) changed++;
      const rgba = c.getImageData(275,820,780,210).data;
      for (let i=3;i<rgba.length;i+=4) if (rgba[i]<230) holes++;
      count++;
    }
    return { count,maxShift,changed,holes };
  });
  console.log('酒鬼女神下颌与领口实测',result);
  assert.equal(result.count,25);
  assert.ok(result.maxShift<=2,'下巴离开领口');
  assert.equal(result.changed,0,'颈影、领口或胸针随头部移动');
  assert.equal(result.holes,0,'转头时发梢或领口露出透明裂缝');
}

// 无界面分镜检验复用离线的无头内核，不创建桌面窗口或网络连接。
export async function verifyFemmeFrames(context,origin,output) {
  const page = await context.newPage();
  await page.goto(origin + '/src/renderer/dashboard.html');
  await verifyFemmeCollar(page);
  await page.evaluate(async () => {
    const { dragonLook } = await import('/src/shared/dragon-gear.js');
    const { loadDragonPortrait } = await import('/src/renderer/dragon-portrait.js');
    const { paintFemme } = await import('/src/renderer/femme/paint.js');
    const { tapPose } = await import('/src/renderer/femme/pose.js');
    const look = dragonLook({characterId:'dragon',dragonCosplayId:'femme-soule'});
    const art = await loadDragonPortrait(location.origin + '/' + look.hairstyle.image,look.outfit);
    // 正式逻辑在原始透明画布上绘制，不裁掉头顶留白。
    window.render = ([scene,age,click], width, reuse, tracking) => {
      const canvas = reuse || document.createElement('canvas');
      if (!reuse) {
        canvas.width = width;
        canvas.height = width === 312 ? 278 : Math.round(width * 1182 / 1330);
      }
      const name = scene === 'tap' ? null : scene;
      if (scene === 'original') {
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(art,0,0,width,canvas.height);
      }
      else paintFemme(canvas,art,{ name, age, weight:1, sweat: name === 'sweat' ? .93 : 0,
        tap:click ? tapPose(click) : !name ? tapPose(age) : null },tracking);
      return canvas;
    };
  });
  // 同一网格并排对比，保留透明边、缺口及肩线。分镜只在显式指定输出目录时写盘。
  if (output) {
    await fs.mkdir(output,{recursive:true});
    for (const entry of frames) {
      const [name,age,click] = entry;
      const png = await page.evaluate(f => window.render(f,1330).toDataURL(),entry);
      await fs.writeFile(path.join(output,name+'-'+(click || age)+'.png'),Buffer.from(png.split(',')[1],'base64'));
    }
    for (const width of [312,665]) {
      const image = await page.evaluate(({frames,width}) => {
        const sheet = document.createElement('canvas');
        const cols = width === 312 ? 4 : 2, height = width === 312 ? 278 : 591;
        sheet.width = width * cols;
        sheet.height = height * Math.ceil(frames.length / cols);
        const c = sheet.getContext('2d');
        c.fillStyle = '#f4f1fa';
        c.fillRect(0,0,sheet.width,sheet.height);
        frames.forEach((f,i) => c.drawImage(window.render(f,width),i % cols * width,Math.floor(i/cols)*height));
        return sheet.toDataURL();
      },{frames,width});
      await fs.writeFile(path.join(output,'frames-'+width+'.png'),Buffer.from(image.split(',')[1],'base64'));
    }
  }
  const unique = new Set(frames.map(([name])=>name));
  assert.ok(FEMME_MANUAL.every(name=>unique.has(name)));
  // 快速甩耳时眼睑正在收拢，已遮住的下半部应与闭眼底图逐像素相同，不允许白色螺旋透出来。
  const residual = await page.evaluate(() => {
    function lowerEyes(blink) {
      const c = window.render(['neutral',0],1330,null,{blink}).getContext('2d');
      return [[432,771,117,38],[765,788,128,37]].map(box => c.getImageData(...box).data);
    }
    const closed = lowerEyes(1);
    return [0,.74,.78,.82,.86].map(v => lowerEyes(v).map((rgba,i) =>
      rgba.reduce((n,channel,k)=>n+Number(channel!==closed[i][k]),0)));
  });
  assert.ok(residual[0].every(diff=>diff>1000),'睁眼时没有读到两眼螺旋');
  assert.ok(residual.slice(1).flat().every(diff=>diff===0),'眯眼时眼睑下仍有虹膜残影 '+JSON.stringify(residual));
  const report = await page.evaluate(frames => {
    const results = [];
    // 在原生坐标验证真实像素。遮挡胸针的手势单独检查衣服底层，不让前臂导致假阳性。
    const reference = window.render(['original',0],1330).getContext('2d');
    const pin = c => c.getImageData(622,1038,87,87).data;
    const original = pin(reference);
    // 检查两只耳朵旁断开的透明像素岛。只在没有道具和粒子经过的动作取样。
    function fragments(c) {
      const w=1330,h=1182;
      const rgba=c.getImageData(0,0,w,h).data;
      const todo=new Uint32Array(w*h);
      const specks=[];
      for (let start=0;start<w*h;start++) {
        if (rgba[start*4+3] < 50) continue;
        todo[0]=start;
        rgba[start*4+3]=0;
        let size=1;
        for (let j=0;j<size;j++) {
          const pos=todo[j];
          for (let dy=-w;dy<=w;dy+=w) {
            for (let dx=-1;dx<=1;dx++) {
              const q=pos+dy+dx;
              if (rgba[q*4+3]>=50) {
                rgba[q*4+3]=0;
                todo[size++]=q;
              }
            }
          }
        }
        if (size<500) specks.push([start%w,Math.floor(start/w),size]);
      }
      return specks;
    }
    for (const row of frames) {
      const canvas = window.render(row,1330);
      const c = canvas.getContext('2d',{willReadFrequently:true});
      const pixels = pin(c);
      const exact = pixels.every((v,i)=>v === original[i]);
      const left = c.getImageData(0,0,1,1182).data, right = c.getImageData(1329,0,1,1182).data;
      const clear = [left,right].every(edge => edge.every((v,i)=>i%4 !== 3 || v < 24));
      const spots = ['original','tap','wink','pout','peek','flushed','drowsy','dazed'].includes(row[0])
        ? fragments(c) : [];
      results.push([row[0],exact,clear,spots]);
    }
    return results;
  },frames);
  assert.deepEqual(report.filter(([, ,clear])=>!clear),[],'耳尖或道具超出原始画布');
  assert.deepEqual(report.filter(([, , ,spots])=>spots.length),[],'耳旁有脱离主体的杂点');
  const fixed = ['tap','wink','drowsy','pout','peek','flushed','success','dazed','waiting','failure','stopped','summon',
    'bounce','groove','reel','search','sweat'];
  assert.deepEqual(report.filter(([scene,exact])=>fixed.includes(scene)&&!exact),[],'无遮挡的胸针偏移');
  console.log('独立表演数',FEMME_MANUAL.length,'原生像素与左右边缘通过',report.length);
  // 固定屏幕像素坐标，逐帧检查三种桌宠大小下银色胸针的亮度重心。包括摇头的两个极值和回正。
  const samples = await page.evaluate(frames => {
    const results = [];
    for (const width of [260,312,520,780]) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.round(width/2*1182/1330)*2;
      const c = canvas.getContext('2d',{willReadFrequently:true});
      const x = Math.round(width*607/1330), y = Math.round(canvas.height*1022/1182);
      const w = width-2*x, h = Math.round(canvas.height*118/1182);
      // 只对原图胸针范围内的银色高亮像素取质心，排除黑色衣领和缎带。
      function anchor() {
        let ax=0, ay=0, total=0;
        const pixels = c.getImageData(x,y,w,h).data;
        for(let i=0; i<pixels.length; i+=4) {
          const bright = Math.max(0,pixels[i]+pixels[i+1]+pixels[i+2]-428);
          ax += (i/4 % w)*bright;
          ay += Math.floor(i/(w*4))*bright;
          total += bright;
        }
        return [ax/total,ay/total];
      }
      window.render(['original',0],width,canvas);
      const [bx,by] = anchor();
      let drift = 0;
      const began = performance.now();
      for (let i=0; i<74; ++i) {
        const time = 37*i;
        const inputs = { gaze:{x:Math.sin(i*.4),y:Math.cos(i*.4)}, ears:20*Math.sin(i*.4) };
        const row = time < 1460 ? ['tap',time] : ['success',time-1460];
        window.render(row,width,canvas,inputs);
        const [ax,ay] = anchor();
        drift = Math.max(drift, Math.hypot(ax-bx,ay-by));
      }
      const ms = (performance.now()-began)/74;
      // 从侧边扫描每项动作在入场、稳定和收尾时的最外一列，最左和最右应保留透明余量。
      const clipped = [];
      for (const [name,t] of frames) {
        for (const age of [55,t,t+957]) {
          c.clearRect(0,0,width,canvas.height);
          window.render([name,age],width,canvas,{ears:age===55?20:-20});
          for (const edge of [0,width-1]) {
            const line = c.getImageData(edge,0,1,canvas.height).data;
            if (line.some((v,i)=>i%4===3 && v>127)) clipped.push([name,age,edge]);
          }
        }
      }
      results.push({ width, height:canvas.height, drift, ...(ms ? {ms} : {}), clipped });
    }
    return results;
  },frames);
  console.log('缩放与固定胸针实测',JSON.stringify(samples));
  for (const {width,drift,clipped} of samples) {
    assert.equal(drift,0,'胸针相对原画的物理像素偏差 '+width+' '+drift);
    assert.deepEqual(clipped,[],'边缘局部截断 '+width);
  }
  await page.close();
}
