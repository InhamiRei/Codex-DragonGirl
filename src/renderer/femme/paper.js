import { at, beat, blend, ease, glint, line, oval, shape } from './drawing.js';
import { glove, hand, holding, sleeve } from './arms.js';

const GOLD = '#ffdc9c';
const WINE = '#893853';

// 方形卡片通用圆角与描边，装饰均为图案，不会因机器字体不同而变形。
function card(c, x, y, w, h, fill, stroke, radius = 15, ink = 9) {
  const outline = new Path2D();
  outline.roundRect(x, y, w, h, radius);
  return shape(c, outline, fill, stroke, ink);
}

// 金箔高脚杯与一片橙皮，菜单封面和配方的背纹采用同一标记。
function goblet(c, color) {
  shape(c, 'M-54 -48 H54 Q47 8 0 12 Q-45 7 -54 -48Z', color, null);
  line(c, 'M0 0 V55 M-33 57 Q0 45 33 57', color, 10);
  line(c, 'M-34 -34 H30', '#b55367', 6);
  glint(c, 49, -53, 15, .25,'#fff7e1');
}

// 封面保持朝向用户。纸张的外缘绕书脊翻过，只有上方的纸角会探出封面。
export function menu(c, t) {
  const phase = t % 2430;
  const page = ease(1720,2418,phase);
  const turn = Math.sin(page*Math.PI);
  const book = { x:665, y:1015 + 3*Math.cos(t*.003), angle:-.018 * Math.sin(t*.0029) };
  const left = holding(book,-1,-270,44,'grip',-.15,1.09);
  const right = holding(book,1,270 + turn*17,44 - turn*62,'grip',.1,1.09);
  sleeve(c,left);
  sleeve(c,right);
  at(c,book.x,book.y,book.angle,() => {
    for (const dir of [-1,1]) {
      at(c,0,0,0,() => {
        shape(c, 'M0 -89 Q120 -146 250 -165 L254 79 L0 149Z', '#fff2df', '#48293e', 7);
        line(c,'M7 -81 Q97 -124 229 -146','#bf999d',5);
      },dir,1);
    }
    if (turn > .01) {
      const edge = Math.cos(page * Math.PI) * 246;
      shape(c,`M0 -89 Q${edge*.23} ${-163-turn*90} ${edge} ${-148-58*turn} L${edge} 96 L0 142Z`,
        blend(c,0,-225,0,-70,'#fffdf5','#f3d3ca'),'#81465e',6);
      line(c,`M0 -89 Q${edge*.23} ${-155-turn*90} ${edge*.95} ${-138-56*turn}`, '#cc8b8c',4);
    }
    for (const dir of [-1,1]) {
      at(c,0,0,0,() => {
        const leather = blend(c,0,-112,254,110,dir === 1 ? '#9e3f5f':'#702c4c','#ba536e','#8b3853');
        shape(c,'M0 -89 L254 -151 Q272 -155 272 -137 V93 L11 154 H0Z',leather);
        line(c,'M25 130 L251 75 V-124 L25 -71Z','#f3ab93',5);
        line(c,'M35 -56 L58 -61 L35 -36Z M232 61 L208 66 L232 42Z',GOLD,5);
        at(c,141,4,-.13,() => goblet(c,GOLD),.9,.9);
      },dir,1);
    }
    shape(c,'M-16 -91 Q0 -84 16 -91 V153 H-16Z','#722b4b','#462338',7);
    line(c,'M-10 -59 H11 M-10 -36 H11 M-10 114 H11',GOLD,5);
  });
  glove(c,left);
  glove(c,right);
}

// 点单纸上方的扣环与杯垫上的樱桃共用短铅笔，笔尖和写痕源自同一组关键点。
function pencil(c, x, y, angle) {
  at(c,x,y,angle,() => {
    shape(c,'M0 0 L-23 -61 L-21 -262 H21 L23 -61Z','#f7ca96');
    shape(c,'M-22 -62 L-21 -260 H21 L22 -62 L0 -75Z',blend(c,-20,0,20,0,'#ffc770','#ffdf98','#dc8462'),'#472d41',7);
    shape(c,'M-22 -243 V-281 Q0 -305 22 -281 V-243Z','#e96b90','#39253a',7);
    line(c,'M-17 -236 H18','#fdf4e2',10);
    shape(c,'M0 0 L-9 -26 H9Z','#352032',null);
  },1,.79);
}

// 沿一条折线展开到指定进度，返回笔尖的同一坐标。
function trace(c, points, progress, color, width) {
  const last = points.length - 1, u = Math.min(last,Math.max(0,progress*last));
  let index = Math.floor(u);
  const [x,y] = points[index];
  const [a,b] = points[Math.min(index+1,last)];
  const tip = [x+(a-x)*(u-index), y+(b-y)*(u-index)];
  if (u > 0) {
    const ink = new Path2D();
    for (let i = 0; i <= index; i++) ink.lineTo(...points[i]);
    ink.lineTo(...tip);
    line(c,ink,color,width);
  }
  return tip;
}

// 两行订单各有一次停笔，勾号的上挑稍快。
export function order(c, t) {
  const u = t % 2950;
  const pad = { x:612, y:1010, angle:-.086 };
  const left = holding(pad,-1,-168,42,'grip',.18,1.08);
  const a = ease(105,690,u), b = ease(833,1415,u), tick = ease(1510,1890,u);
  sleeve(c,left);
  at(c,pad.x,pad.y,pad.angle,() => {
    card(c,-183,-131,366,276,WINE);
    card(c,-165,-137,330,253,'#fff0df','#67394c',13,7);
    for (let x=-124;x<=124;x+=50) {
      line(c,`M${x} -148 v34`,'#46344c',17);
      line(c,`M${x-2} -148 v32`,'#e4c9bc',6);
    }
    for (let y=-33;y<=84;y+=53) line(c,`M-122 ${y} H125`,'#eac2b9',5);
    const reset = ease(2410,2950,u);
    c.save();
    c.globalAlpha *= 1-reset;
    const first = trace(c,[[-108,-53],[-91,-73],[-78,-48],[-56,-69],[-44,-48],[-3,-58],[50,-63]],a,'#92445c',12);
    const second = trace(c,[[-101,-4],[-76,-22],[-56,9],[-24,-11],[21,-7]],b,'#92445c',11);
    const check = trace(c,[[26,38],[66,77],[131,-13]],tick,'#d44465',17);
    c.restore();
    const tip = u < 795 ? first : u < 1451 ? second : check;
    // 抬笔时在行尾与下一行首之间走一条浅弧，不能瞬移到左端。
    const next = u < 795 ? second : check;
    const move = u < 795 ? ease(690,795,u) : u < 1451 ? ease(1415,1451,u) : 0;
    const x = tip[0] + move*(next[0]-tip[0]), y = tip[1] + move*(next[1]-tip[1]) - 32*Math.sin(Math.PI*move);
    const lift = ease(1890,2231,u) * (1-reset);
    // 让铅笔沿手腕向外倒，抬笔和换行也不压到右眼的螺旋。
    const angle = 1.19 + .066*Math.sin(u*Math.PI*10/2950) - lift*.09;
    const px = x + lift*32 + (-108-x)*reset, py = y - lift*9 + (-53-y)*reset - 28*Math.sin(reset*Math.PI);
    const right = hand(1,px + Math.sin(angle)*130,py - Math.cos(angle)*130,'grip',.28,1);
    // 腕点先转换回原画，避免手臂跟着纸张的坐标原点偏到画外。
    const wrist = holding(pad,1,right.x,right.y,'grip',.28,1);
    c.save();
    c.rotate(-pad.angle);
    c.translate(-pad.x,-pad.y);
    sleeve(c,wrist);
    c.restore();
    pencil(c,px,py,angle);
    glove(c,right);
    glint(c,128,-31,33*beat(u,1789,1950,2010,2380),.2);
  });
  glove(c,left);
}

// 红樱桃、酒红描线与薄荷叶，先画茎再着色。画完后抬高杯垫给用户看。
export function coaster(c, t) {
  const u = t % 3200, show = beat(u,1620,2110,2700,3200);
  const x = 578-134*show, y = 1015-48*show;
  const left = hand(-1,x-137,y+48,'grip',-.25,1.1);
  const reset = ease(2730,3200,u);
  const stem = ease(80,590,u);
  const cherry1 = ease(580,1030,u), cherry2 = ease(1110,1570,u);
  let tip;
  sleeve(c,left);
  oval(c,x,y,163,154,'#9a4461','#2f2232',10);
  oval(c,x,y-4,149,139,'#fff7f0','#fbcb83',8);
  oval(c,x,y-4,131,122,null,'#ebbaa1',5);
  at(c,x,y,0,() => {
    c.globalAlpha *= 1-reset;
    tip = trace(c,[[-50,27],[-24,0],[6,-87],[28,-13],[48,3]],stem,'#76405b',10);
    const leaf = ease(.42,.63,stem);
    if (leaf > 0) at(c,6,-86,0,() => {
      shape(c,'M0 3 Q-7 -32 -67 1 Q-21 38 0 3Z','#70ad93','#514456',7);
    },leaf,leaf);
    // 笔尖沿两枚果实的外轮廓走一圈，再填入红色。收笔后顺着抬手动作移开。
    for (const [side,progress] of [[1,cherry1],[-1,cherry2]]) {
      if (progress <= 0) continue;
      const cx = side*48, cy = 40+3*side;
      const angle = Math.PI * (progress*2-.5);
      const path = new Path2D();
      path.arc(cx,cy,42,-Math.PI*.5,angle);
      line(c,path,'#652641',8);
      const fill = ease(.48,1,progress);
      if (fill > 0) {
        c.save();
        c.globalAlpha *= fill;
        oval(c,cx,cy,42,42,blend(c,0,-8,20,75,'#ff7685','#b12250'),'#652641',8);
        oval(c,cx-12,cy-16,11,7,'#fff4e4',null,0,-.47);
        c.restore();
      }
      tip = [cx+42*Math.cos(angle),cy+42*Math.sin(angle)];
    }
    const gap = ease(1030,1110,u);
    if (gap > 0 && !cherry2) tip = [48-96*gap,1-6*gap-27*Math.sin(Math.PI*gap)];
  });
  const px = x + tip[0] + show*255 - 2*reset;
  const py = y + tip[1] + show*15 + 32*reset;
  const angle = 1.13 + show*.13;
  const right = hand(1,px+Math.sin(angle)*125,py-Math.cos(angle)*125,'grip',.29,1);
  sleeve(c,right);
  pencil(c,px,py,angle);
  glove(c,left);
  glove(c,right);
  glint(c,x+127,y-92,36*show,.1);
}

// 几张散开的单据从外向内收拢，银夹最后扣下，纸边始终保留前后层次。
export function receipts(c, t) {
  const u = t % 3210;
  const bundle = beat(u,349,1504,2740,3208);
  const close = beat(u,1481,1970,2680,3063);
  const hands = [-1,1].map(side => hand(side,665 + side*(336 - 194*bundle),1045 - (side > 0 ? close*96:0),
    'grip',side*(.32-.24*bundle),1.03));
  for (const h of hands) sleeve(c,h);
  for (const i of [-2,2,-1,1,0]) {
    const angle = i*(.28 - .257*bundle);
    at(c,665 + i*(101-90*bundle),1039 + Math.abs(i)*(7-19*bundle),angle,() => {
      card(c,-114,-119,228,234, i ? '#f8dcd5' : '#fff1dd','#553347',12,8);
      line(c,'M-64 -68 H68 M-58 16 H56 M-60 57 H5','#bd7a7c',10);
      line(c,'M-51 -26 H31','#dc99a0',7);
      if (i === 0) {
        oval(c,61,63,30,30,'#c64c67');
        line(c,'M46 64 L58 76 L78 52','#fff7e4',7);
      }
    });
  }
  if (close > 0) {
    at(c,665+73*(1-close),919-60*(1-close),.31*(1-close),() => {
      c.globalAlpha = close;
      card(c,-65,-24,130,58,'#49394d','#261c32',10,8);
      line(c,'M-37 21 L-42 65 Q-42 96 0 96 Q42 96 42 65 L37 21','#413045',18);
      line(c,'M-37 21 L-42 65 Q-42 96 0 96 Q42 96 42 65 L37 21','#e6dfe9',8);
      glint(c,73,-20,27*beat(u,1790,1949,2010,2307),.15);
    });
  }
  for (const h of hands) glove(c,h);
}

// 袖口取出的配方牌绕自己的纵轴翻面。边缘经过正面时只剩纸张的真实厚度。
export function recipe(c, t) {
  const u = t % 3900, pull = beat(u,70,816,3040,3860);
  const progress = beat(u,879,1520,2934,3497);
  const face = -Math.cos(progress*Math.PI);
  const prop = { x:646+315*pull, y:1120-225*pull, angle:-.45+.68*pull };
  const left = hand(-1,448+81*(1-pull),1096,'rest',.14,.98);
  const right = holding(prop,1,58*Math.abs(face),114,'pinch',.03,1.08);
  sleeve(c,left);
  sleeve(c,right);
  at(c,prop.x,prop.y,prop.angle,() => {
    c.scale(Math.max(.046,Math.abs(face)),1);
    card(c,-104,-147,208,294,face > 0 ? '#fff1d8':'#692d52');
    card(c,-88,-128,176,256,null,face > 0 ? '#ba4261':GOLD,10,5);
    if (face > 0) {
      shape(c,'M0 62 C-19 43 -86 -12 -61 -51 Q-35 -85 0 -46 Q37 -84 62 -48 C89 -17 28 37 0 62Z',
        blend(c,0,-59,0,55,'#ff8b9f','#c63461'),WINE,7);
      line(c,'M-47 86 H47 M-22 103 H22','#b07379',6);
      glint(c,-52,-72,26,.3);
    } else goblet(c,GOLD);
  });
  glove(c,left);
  glove(c,right);
  glint(c,1126,770,39*beat(u,1301,1611,1822,2430),.26);
  glint(c,1087,695,22*beat(u,1432,1714,1827,2330),-.2,'#fff6fd');
}
