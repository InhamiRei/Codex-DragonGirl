import { accent, at, beat, blend, ease, glint, INK, line, oval, shape } from './drawing.js';
import { arm, cuff, glove, hand, holding, sleeve } from './arms.js';

// 托腮时轻压手心。双手版用两肘托脸，眼神与耳尖向相反方向慢慢摇动。
export function ponder(c, t, both = false) {
  const rock = Math.sin(t * .0034);
  const angle = both ? .085 * rock : -.071 - .011 * rock;
  for (const side of [-1,1]) {
    if (side < 0 || both) {
      const y = (side < 0 ? 927 : 957) + side * 259 * angle;
      arm(c,hand(side,665 + side*297, y, 'cheek', side*.43 + angle,1.07));
    } else arm(c,hand(1,889,1124,'rest',-.06,.97));
  }
  if (!both) {
    const u = t % 2340;
    for (let i=0; i<3; i++) {
      const f = beat(u, 260*i, 250+260*i, 1460+130*i, 1810+130*i);
      if (f > .08) oval(c,1035+i*59,398-i*25-20*f,18*f,18*f,'#fff1f4','#763954',6);
    }
  }
}

// 灵感用竖起的食指和指尖腾起的金色气泡，避免给眼睛增加高光。
export function inspiration(c, t) {
  const hit = beat(t,95,384,574,915);
  arm(c,hand(1,992,916-40*hit,'point',.31,1.08));
  arm(c,hand(-1,436,1113,'rest',.13));
  const flare = beat(t,221,522,2673,3580);
  glint(c,1047,640+13*Math.sin(t*.004),60*flare,-.02);
  glint(c,1142,683,29*flare,.17,'#fffdf2');
  glint(c,1103,572,22*flare,.36);
}

// 观察镜的握点固定在下半截酒红柄上。镜片只探到脸颊旁，不盖住螺旋瞳。
export function lensHand(lens) {
  return holding(lens,1,0,196,'grip',-.27,.87);
}

// 先画短袖、再画小金镜，最后用手指压住镜柄。视线移到下一侧时，镜面掠过一道玻璃反光。
export function scout(c, lens, t) {
  const h = lensHand(lens);
  cuff(c,h);
  at(c,lens.x,lens.y,lens.angle,()=>{
    const gold=blend(c,-64,-84,41,74,'#ffe7ac','#fff8d0','#e6a364','#ffca88');
    shape(c,'M-18 70 H18 L21 221 Q0 258 -21 221Z',
      blend(c,-21,0,21,0,'#762f55','#ec8498','#9b405f'));
    shape(c,'M-24 69 Q-31 95 -14 99 H14 Q31 95 24 69Z',gold,INK,7);
    // 中央留空，镜内只采样下方的发丝和衣领，避开金属外圈。
    oval(c,0,0,79,79,null,INK,29);
    oval(c,0,0,79,79,null,gold,15);
    const rim=oval(c,0,0,70,70,null,'#864350',5);
    c.save();
    c.clip(rim);
    // 从当前画面取样，亲肤色与发梢在镜内放大。入场时按同一帧的实际画布矩阵取中心。
    const transform = c.getTransform();
    const size = Math.hypot(transform.a,transform.b);
    c.rotate(-lens.angle);
    c.drawImage(c.canvas,transform.e-55*size,transform.f-55*size,110*size,110*size,-72,-72,144,144);
    oval(c,0,0,72,72,blend(c,-40,-60,26,68,'#a5dfefc1','#e2f4ff97','#879adeb8'),null);
    const x=38*Math.sin(t*.0035);
    line(c,`M${x+24} -87 l-92 170`,'#ffffff70',20);
    line(c,`M${x+48} -88 l-91 170`,'#ffffff99',7);
    line(c,'M-49 -21 Q-35 -51 -6 -53','#ffffff',10);
    c.restore();
    const u=t%1500;
    glint(c,78,-51,34*beat(u,382,563,661,988),-.14,'#fff4be');
  });
  glove(c,h);
}

// 低矮机械键盘。键帽与对应手指同拍下压，浮动光标只在肩膀内侧活动。
export function keyboard(c, t) {
  const hands = [], strokes = [];
  for (const side of [-1,1]) {
    const phase = (t + (side < 0 ? 0 : 203)) % 406;
    const down = beat(phase,53,156,202,324);
    const x = 665 + side * 157 + 42 * Math.sin(t*.006+side);
    const h = hand(side,x,973+42*down,'rest',side*.14,1.05);
    hands.push(h);
    strokes.push([x,down]);
    sleeve(c,h);
  }
  at(c,665,1093,0,() => {
    shape(c,'M-291 -65 Q-293 -73 -273 -73 H275 Q290 -73 291 -65 L325 45 Q327 80 300 80 H-300 Q-329 80 -325 45Z',
      blend(c,0,-85,0,79,'#62536a','#483b54','#292332'));
    line(c,'M-315 43 Q-316 57 -298 57 H300 Q315 57 315 43','#9f88aa',6);
    for (let j = 0; j < 2; j++) {
      for (let i = -4; i <= 4; i++) {
        if (j && Math.abs(i) === 1) continue;
        const x = i*(j ? 65 : 61);
        const pressed = !j && strokes.some(([u,down]) => Math.abs(x+665-u) < 31 && down > .58);
        const w = j && !i ? 178 : 54;
        const key = new Path2D();
        key.roundRect(x-w/2,(j ? 2 : -53)+(pressed ? 7 : 0),w,42,9);
        shape(c,key,pressed ? '#ff98af' : Math.abs(i) === 4 ? '#c47391' : '#dbcfdc',INK,6);
      }
    }
  });
  for (const h of hands) glove(c,h);
  const cursor = Math.sin(t*.004);
  at(c,685+105*cursor,897+12*Math.cos(t*.009),-.13,() => {
    shape(c,'M-29 -38 L44 1 L13 11 L26 37 L5 49 L-8 21 L-27 42Z','#fa819f','#462c49',7);
    line(c,'M-17 -17 L-16 7','#fff0e7',6);
  });
}

// 手心示停略带制动回弹。停下后始终掌心朝前，不做庆祝的左右摇动。
export function pause(c, t) {
  const lift = beat(t,16,302,366,736);
  const palm = hand(1,988+19*lift,980-33*lift,'palm',.19-.13*lift,1.14);
  arm(c,palm);
  arm(c,hand(-1,442,1114,'rest',.04));
  accent(c,1087,900,1,lift);
}

// 委屈时放松双手，袖口稍微沉下去，真实肩线继续固定。
export function disappointed(c,t) {
  const drop = beat(t,0,402,1050,1955);
  for (const side of [-1,1]) arm(c,hand(side,665+side*219,1084+41*drop,'rest',-side*(.27-.13*drop)));
}

// 捏没有缺口的一侧，指尖与耳朵内缘同向移动，缺口完全留给原画。
export function earTip(c,t) {
  const amount = .5+.5*Math.sin(t*.008);
  arm(c,hand(1,1162,877+15*amount,'pinch',-.17+.16*amount,.97));
  arm(c,hand(-1,432,1118,'rest',.1));
  accent(c,1257,794,1,amount);
}

// 整理蝴蝶结时双手只触碰两侧结翼，银色胸针可一直看见。
export function bow(c,t) {
  const pull = beat(t,317,716,928,1184)+.69*beat(t,1422,1734,1945,2190);
  for (const side of [-1,1])
    arm(c,hand(side,665 + side*(130 + 36*pull),1072 - 23*pull,'pinch',side*.36,.99));
  glint(c,752,994,27*beat(t,1902,2218,2381,2711),.14);
}

// 合掌许愿保留原来的祈祷气泡，手掌相接处有上升的小光尘。
export function wish(c,t) {
  const breath = Math.cos(t*.004);
  const hands = [-1,1].map(side => hand(side,665+side*23,1055+5*breath,'joined',0,1.08));
  for (const h of hands) sleeve(c,h);
  for (const h of hands) glove(c,h);
  for (let i=0; i<6; i++) {
    const u = ((t+317*i)%1680)/1680, side = i%2 ? 1 : -1;
    glint(c,665+side*(118 + 73*u),1138-242*u,27*Math.sin(Math.PI*u),u*.55);
  }
}

// 打盹时袖口垫在下巴下面，惊醒的一刻手指跟着一抬。
export function doze(c,t) {
  const jolt = beat(t,2990,3190,3280,3672);
  for (const side of [-1,1]) arm(c,hand(side,665+side*(97+108*jolt),1081-53*jolt,'rest',side*.09));
  accent(c,1043,425,1,jolt);
  for (let i=0; i<3; i++) {
    const rise = beat(t, 823+i*432, 1388+i*432, 2641+i*100, 2920+i*66);
    if (rise > .12) oval(c,368-i*57,511-i*58-rise*21,21*rise,21*rise,'#fff2fb','#944b71',6);
  }
}

// 微醺时两枚汽泡沿酒馆粉色玻璃的色调上浮。依附头部的回正进度，连点不增加粒子数。
export function fizz(c, tap) {
  const rise = tap.flush, drift = tap.ear;
  if (rise < .04) return;
  c.save();
  c.globalAlpha *= rise * .93;
  const y = 535 - 81*drift - 45*(1-tap.tilt);
  for (const [x,cy,r] of [[1185,y,26],[1246,y-53,15]]) {
    oval(c,x,cy,r,r,blend(c,x,cy-r,x,cy+r,'#fff7f2','#ffd2dc','#f29aba'),'#a65478',5);
    oval(c,x-5,cy-r*.39,r*.32,r*.18,'#ffffff',null,0,-.54);
  }
  c.restore();
}

// 汗珠先在发际凝结，再沿脸侧逐渐加速下滑；高光跟着水滴，不画额外的手。
function droplet(c,x,y,r,age) {
  const size = r * beat(age,0,.24,.81,1);
  if (size < .025) return;
  const fall = ease(.31,1,age);
  at(c, x+14*fall, y+116*fall, -.14+.26*fall,()=>{
    shape(c,'M-2 -57 C-10 -33 -44 -8 -40 21 C-34 68 33 72 40 23 Q43 5 23 -16 Q5 -37 -2 -57Z',
      blend(c,-11,-52,6,52,'#eefcff','#a3e8f5','#76b5ee'),'#483a5b',8);
    oval(c,-15,13,8,15,'#ffffff',null,0,.32);
    line(c,'M8 39 Q23 34 25 21','#c2f4ff',6);
  },size,size);
}

// 手里有东西时只在鬓边挂一滴，独立反馈时小汗珠晚半拍跟上。
export function perspire(c,t,value,occupied) {
  const u = t % 2420;
  const scale = Math.min(1, value * 2.1);
  c.save();
  c.globalAlpha *= Math.min(1, value * 3);
  droplet(c,985,543,scale*(occupied ? .85 : 1.09),u/2220);
  if (!occupied) droplet(c,1064,616,.54*scale,(u-466)/1510);
  c.restore();
}
