import { at, blend, ease, glint, line, oval, shape } from './drawing.js';
import { arm, glove, hand, holding, sleeve } from './arms.js';

// 杯沿的半月柠檬，描边比手套稍细，缩到 60% 仍能看见黄色轮廓。
function lemon(c) {
  oval(c, 0, 0, 54, 54, '#ffd667', '#633b4b', 8);
  oval(c, 0, 0, 44, 44, '#ffcc46', '#fff6cc', 6);
  for (let i = 0; i < 8; i++) {
    at(c, 0, 0, i * Math.PI / 4, () => line(c, 'M0 0 L0 44', '#fff6c7', 5));
  }
  oval(c, 0, 0, 8, 8, '#fffbde');
}

// 冰块的亮边和暗面只在液面内显示。
function ice(c, x, y, angle) {
  at(c, x, y, angle, () => {
    const cube = new Path2D();
    cube.roundRect(-33, -29, 66, 60, 13);
    shape(c, cube, '#ffdaea98', '#fee8f2cc', 5);
    line(c, 'M-21 -14 L-21 -18 L3 -18', '#fff9f9', 6);
  });
}

// 粉色短饮杯沿用游戏里透亮的分层酒液，杯口、液面和厚底各有不同曲率。
function tumbler(c, t, full) {
  const glass = blend(c, -115,0,115,0, '#e7e2ee', '#fff9f1d9', '#fdf6faaf', '#f5eafaad', '#afb2ce');
  const cup = shape(c, 'M-114 -101 Q-94 -129 0 -129 Q91 -129 114 -101 '
    + 'L100 69 Q96 126 3 126 Q-95 126 -99 70Z', glass);
  oval(c, 0,-101,110,24,'#f3edf2bb','#584358',6);
  if (full) {
    c.save();
    c.clip(cup);
    // 刚举起时液面先向反方向偏转，阻尼衰减后静止。
    const u = Math.max(0,t-250);
    const slosh = t >= 1300 ? 0 : Math.sin(u*.016)*Math.exp(-u/304);
    const y = 14 * slosh;
    shape(c,`M-99 ${-42+y} Q-52 -30 2 -36 T99 ${-42-y} L87 63 Q84 104 0 104 Q-79 104 -86 67Z`,
      blend(c,0,-45,0,95,'#ffb9d5','#ff88b1','#ea6893','#f69ab5'),'#d65580',5);
    oval(c,0,-39,99,20,'#ffd0de','#ff91b1',5,-.15*slosh);
    ice(c,-40,-20 + y*.65,-.18+slosh*.18);
    ice(c,45,-21-y*.85,.35-slosh*.12);
    ice(c,6,44,-.45 + slosh*.08);
    for (const [x,v,r] of [[-59,32,7],[64,65,5],[-11,-4,6],[44,40,4]]) oval(c,x,v,r,r,'#fff3fa');
    c.restore();
    at(c,-90,-97,.28,() => lemon(c));
    line(c,'M-85 -88 Q-29 -68 29 -78', '#fffbed',7);
  } else {
    oval(c, 0,67,87,25,'#efe9f5a8','#ad96bb',6);
    line(c,'M4 -68 L-34 8 M39 -57 L-18 46','#ffffffe3',9);
  }
  line(c,'M85 -63 L78 38 M66 73 Q57 86 26 89', '#fff8f9',10);
  line(c,'M-69 -115 Q-9 -128 42 -118','#fffdfa',7);
  glint(c,94,-96,23 + 15 * Math.max(0,1-Math.abs(t-560)/272),.12,'#fff9f2');
}

// 手指环住杯壁，另一手垫在衣领下方。举杯后停在眼线下，不遮待办入口。
export function toast(c, t) {
  const raise = ease(55,489,t);
  const bounce = 1 - ease(505,837,t);
  const prop = { x: 418 - 70*raise, y: 1067 - 113*raise - 16*raise*bounce,
    angle: -.11 + .16*raise - .04*raise*bounce };
  const h = holding(prop,-1,-82,48,'grip',-.19,1.08);
  arm(c,hand(1,932,1091,'fist',.41,1));
  sleeve(c,h);
  at(c,prop.x,prop.y,prop.angle,() => tumbler(c,t,true));
  glove(c,h);
}

// 扶杯手与杯子共用腕点，另一手带着绣有酒红滚边的方巾沿杯壁擦拭。
export function polish(c, t) {
  const wave = Math.sin(t*.0078), turn = Math.cos(t*.0078);
  const prop = { x:711, y:1007, angle:.32+.12*wave };
  const base = holding(prop,1,93,65,'grip',-.27,1.05);
  const wipe = holding(prop,-1,-53+52*wave,36*turn,'grip',-.35,1);
  sleeve(c,base);
  sleeve(c,wipe);
  at(c,prop.x,prop.y,prop.angle,() => tumbler(c,t,false));
  glove(c,base);
  at(c,wipe.x,wipe.y,-.24 + wave*.1,() => {
    shape(c,'M-46 -72 L64 -92 Q125 -69 87 -8 L72 81 L-20 131 L-57 75Z',
      blend(c,0,-57,5,113,'#fffbfc','#f5d7dd','#d3b7cd'));
    line(c,'M80 8 L58 67 L-20 104','#b64567',9);
    line(c,'M50 -63 Q79 -42 47 -14','#dac6d7',6);
  });
  glove(c,wipe);
  glint(c,875,831,33 * Math.max(0,-turn),.1);
}
