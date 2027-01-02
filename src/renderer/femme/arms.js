import { at, blend, ease, INK, line, oval, shape } from './drawing.js';

// 肩窝按原画位置固定。肘部在肩下弯曲，袖口的方向由肘腕连线决定。
// 两手的目标点是手掌中心，旋转和翻面不会改变与道具的接触位置。
export function hand(side, x, y, grip = 'fist', angle = 0, size = 1) {
  return { side, x, y, grip, angle, size };
}

// 从道具局部坐标计算两只手的世界坐标，同一把壶不会分别使用两套摇晃进度。
export function holding(prop, side, x, y, grip, angle, size) {
  const cs = Math.cos(prop.angle), sn = Math.sin(prop.angle);
  return hand(side, prop.x + cs * x - sn * y, prop.y + sn * x + cs * y, grip, angle + prop.angle, size);
}

// 先画上臂，再由手腕向肘部绘制有翻边的喇叭袖。用掌心的遮挡量决定袖口深入手套的距离。
export function sleeve(c, h) {
  const { x, y, side, size } = h;
  const shoulder = 665 + side * 226;
  // 抬手遮眉时肘部先向外打开，留出眼睛的空间。前臂跟着屈肘，不拉长袖筒。
  const lift = ease(910,590,y);
  const elbowX = shoulder + side * (48 + 191*lift) + (x - shoulder) * (.34-.14*lift);
  const elbowY = Math.min(1166, Math.max(1088, 1148 + (y - 970) * .32))-152*lift;
  const angle = Math.atan2(x - elbowX, elbowY - y);
  const length = Math.hypot(elbowX - x, elbowY - y);
  const depth = Math.max(56, length - 31 * size);
  const seam = blend(c, shoulder, 1092, elbowX, elbowY+18, '#453d4d', '#534959', '#322d3e');
  const span = new Path2D();
  span.moveTo(shoulder,1144);
  span.quadraticCurveTo(shoulder + side * (49+102*lift), 1117+13*lift, elbowX, elbowY);
  line(c, span, INK, 164);
  line(c, span, seam, 144);
  // 两道银边随腕旋转，袖顶的暗椭圆留在手套背面。
  at(c, x, y, angle, () => {
    c.translate(0, Math.min(39 * size, length * .44));
    const l = depth, w = 96 * size, r = 81 - lift*9;
    const fabric = blend(c, -w, 15, w, -12, '#373040', '#625969', '#524b5b', '#3a3443', '#272433');
    const p = new Path2D();
    p.moveTo(-w, 6);
    p.bezierCurveTo(-w - 4, -40, w + 4, -40, w, 6);
    p.bezierCurveTo(w + 5, l * .41, r - 11, l * .62, r, l - 26);
    p.quadraticCurveTo(r+8, l-2, r, l + 5);
    p.bezierCurveTo(r - 20, l + 62, -r + 20, l + 62, -r, l + 5);
    p.bezierCurveTo(-r-21,l-50,-w+5,l*.68,-w,6);
    shape(c, p, fabric);
    c.save();
    c.clip(p);
    shape(c, `M${-w} 43 Q-15 95 ${w} 37 L${w} 3 H${-w}Z`, '#383040', '#231d2d', 7);
    line(c, `M${-w} 19 Q0 77 ${w} 15`, '#c8c1d1', 10);
    line(c, `M${-w + 7} 35 Q0 89 ${w - 5} 32`, '#827a8e', 4);
    if (l > 90) {
      c.globalAlpha *= ease(90,128,l);
      const v = Math.min(l - 28, 116);
      line(c, `M-34 ${v-18} l38 40 M3 ${v-18} l-37 39`, '#b9afc3', 7);
      line(c, `M${-w + 15} 70 Q-78 95 -73 ${Math.min(l,148)}`, '#776d7e', 7);
      // 由前臂背光处折入肘窝，保留袖口的十字绣和原衣服的深灰色调。
      if (l>131) {
        c.globalAlpha *= ease(131,181,l);
        const y = l-37;
        shape(c,`M95 ${y-124} Q72 ${y-15} -53 ${y+47} Q39 ${y+34} 90 ${y+5}Z`,'#30283b99',null);
        line(c,`M-63 ${y} Q-32 ${y+6} -11 ${y-21} M31 ${y-15} Q53 ${y-33} 71 ${y-76}`, '#352d41',6);
        line(c,`M-62 ${y+11} Q-32 ${y+14} -19 ${y+1}`,'#736b7c',5);
      }
    }
    c.restore();
    oval(c, 0, 4, w - 3, 35, '#211d2a', INK, 8);
  });
}

// 按内侧拇指、朝外指节和手背分面绘制。未伸出的三指合成圆弧，避免小尺寸出现梳齿状黑线。
const GLOVES = {
  // 酒馆舞步的指节略弯，拇指压住拳心，指尖的两处折线在缩小时仍然分开。
  curled: ['M-59 27 Q-77 -3 -58 -41 Q-53 -61 -34 -61 Q-13 -77 6 -65 Q33 -72 47 -50 Q67 -44 62 -21 L57 24 Q39 67 -9 63 Q-44 62 -59 27Z',
    'M-34 -58 L-38 -26 M5 -63 L-2 -32 M43 -48 L34 -24 M58 -13 Q31 -27 13 -12 Q-4 -1 14 15 L34 23'],
  fist: ['M-42 54 C-76 35 -82 -10 -59 -35 Q-45 -62 -20 -59 Q4 -80 27 -60 Q50 -55 49 -31 C83 -17 69 34 35 52 Q-1 77 -42 54Z',
    'M49 -31 C27 -42 4 -26 14 -4 Q28 23 6 30 Q-7 36 -25 24'],
  grip: ['M-48 49 Q-85 6 -57 -38 Q-43 -58 -22 -60 C3 -79 40 -62 39 -39 Q60 -39 59 -16 Q77 1 55 21 Q63 52 25 63 Q-20 80 -48 49Z',
    'M39 -39 L14 -32 M58 -16 L33 -10 M55 21 L35 25'],
  cheek: ['M-41 47 Q-70 26 -61 -19 C-60 -47 -32 -91 -8 -88 C11 -87 2 -65 15 -51 C39 -28 72 -20 68 19 Q66 57 19 66 Q-17 73 -41 47Z',
    'M-1 -70 Q-6 -42 19 -29'],
  rest: ['M-76 14 C-77 -33 -33 -69 10 -62 Q63 -61 72 -6 Q85 27 61 40 Q56 60 23 50 Q-2 68 -26 51 Q-65 65 -76 14Z',
    'M23 50 L21 32 M-26 51 L-27 35'],
  point: ['M-38 55 Q-73 41 -58 -13 Q-56 -28 -43 -36 L-46 -100 Q-45 -132 -21 -127 Q1 -127 2 -100 L6 -40 Q35 -50 39 -28 Q66 -27 58 0 C85 30 42 78 -3 68Z',
    'M58 0 Q20 -22 4 0 Q-3 18 20 26 M4 -37 L4 -13'],
  palm: ['M-55 36 Q-74 -3 -81 -61 C-85 -80 -59 -95 -47 -66 L-40 -47 L-43 -91 C-43 -117 -10 -116 -9 -94 L-4 -57 L1 -105 C6 -129 37 -124 35 -97 L32 -55 L44 -78 C57 -100 84 -82 72 -49 L56 -5 C86 -40 109 -8 88 15 L48 56 Q-6 104 -55 36Z',
    'M54 -4 Q22 16 23 38 M-24 -8 Q-8 -16 8 -8'],
  pinch: ['M-51 43 C-85 -3 -44 -70 1 -79 Q33 -95 61 -75 Q87 -50 44 -38 L19 -24 Q49 -22 60 2 C100 28 43 64 18 67 Q-31 75 -51 43Z',
    'M19 -24 Q-11 -8 21 7 L47 8 M58 22 L30 30'],
  joined: ['M-62 37 Q-69 -20 -22 -101 Q-5 -135 15 -120 C33 -102 15 -67 19 -25 L20 47 Q11 76 -24 72 Q-60 69 -62 37Z',
    'M-33 30 Q-36 -20 -4 -68'],
};

// 手套与袖口分别表演，指尖的尺寸不受肘腕距离影响。
export function glove(c, h) {
  const { side, x, y, angle, size, grip } = h;
  const [path, seams] = GLOVES[grip];
  at(c, x, y, angle, () => {
    const white = grip === 'curled'
      ? blend(c, -19, -65, 11, 63, '#fff8f3', '#f1e7ed', '#c0b2c0')
      : blend(c, -19, -73, 10, 68, '#fffefe', '#fffaf5', '#fcf6f2', '#e3dce8');
    const p = shape(c, path, white);
    c.save();
    c.clip(p);
    line(c, 'M-74 15 Q-35 92 62 37', '#d9d0e2', 13);
    c.restore();
    line(c,p,INK,10);
    line(c, seams, '#493c52', grip === 'fist' ? 8 : 6);
  }, -side * size, size);
}

// 一只手不拿道具时，按自然遮挡次序直接绘制。
export function arm(c, h) {
  sleeve(c, h);
  glove(c, h);
}

// 半身表演只露出手套和一截反折的短袖口。肘藏在画面下方，抬手不会拉长布料。
export function cuff(c, h) {
  const incline = h.side * .26 + h.angle * .19;
  at(c,h.x,h.y,incline,()=>{
    const lining = blend(c,-88,0,93,18,'#2b2636','#54495b','#362f3d','#251f2f');
    shape(c,'M-70 96 Q-78 152 -47 195 Q2 228 73 184 Q96 164 75 90Z',lining);
    const turn = blend(c,-89,60,94,32,'#352e3e','#655866','#796876','#4c404f','#2a2432');
    const band = shape(c,'M-84 26 Q-75 86 -92 133 C-64 169 33 191 89 132 Q75 79 84 27Z',turn);
    c.save();
    c.clip(band);
    shape(c,'M-90 30 H90 V51 Q22 122 -90 61Z','#302937',null);
    line(c,'M-91 109 Q-7 173 92 110','#e0d4dc',6);
    // 袖口的短针脚随手腕整体转动。
    for(let i=-3;i<=3;i++){
      const x=i*22, y=140-.0037*x*x;
      line(c,`M${x-3} ${y-8} l7 16`,'#fce7ef',5);
    }
    line(c,'M-68 72 L-74 105','#ac95a7',6);
    line(c,'M60 83 Q49 108 57 122','#443848',7);
    c.restore();
    oval(c,0,27,83,38,'#201b28','#342a39',8);
  },h.size,h.size);
}

// 短拳始终在自己的袖口中心，交给舞步控制抬起高度。
export function cuffedHand(c,h) {
  cuff(c,h);
  glove(c,h);
}
