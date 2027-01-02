import { accent, at, beat, blend, ease, glint, line, oval, shape } from './drawing.js';
import { cuffedHand, glove, hand, holding, sleeve } from './arms.js';
import { shaker } from './pose.js';

// 镜面银壶，左侧窄反光、右侧粉色环境光。壶盖、滤网、腰线和底圈采用同一光源。
function silverShaker(c, t, turn) {
  const sheen = 8 * turn;
  const metal = blend(c, -102 + sheen, 0, 102 + sheen, 0, '#847b92', [.18,'#cdc7d4'], [.31,'#f9f7fb'],
    [.37,'#edeaf0'], [.40,'#cec9d8'], [.66,'#fffdfc'], [.68,'#e7dfe6'], [.86,'#a19aaf'], '#c3a3bd');
  const pewter = blend(c, -65, 0, 65, 0, '#90839b', '#f4eef7', '#ada4b6', '#fcf7f8', '#776a80');
  shape(c, 'M-52 -158 L-47 -214 Q0 -236 47 -214 L52 -158Z', pewter);
  oval(c, 0, -215, 45, 9, '#fff9fa', '#4d425b', 5);
  shape(c, 'M-102 -92 Q-97 -138 -51 -161 Q0 -153 51 -161 Q95 -135 102 -92Z', metal);
  shape(c, 'M-105 -96 Q0 -78 105 -96 L86 143 Q84 172 0 174 Q-84 171 -86 143Z', metal);
  shape(c, 'M-103 -95 Q0 -80 103 -95 L104 -67 Q0 -48 -104 -67Z', pewter, '#41384d', 8);
  line(c, 'M-79 -68 Q-50 -61 -7 -61', '#fffbff', 6);
  line(c, 'M-84 140 Q0 162 84 140', '#786982', 7);
  // 一道玫瑰色搪瓷腰牌，中心保留酒馆的菱形图案。
  shape(c, 'M-90 65 Q0 82 90 65 L88 93 Q-2 111 -88 93Z', '#984960', '#564059', 5);
  shape(c, 'M1 46 L33 87 L1 129 L-32 87Z', '#ffe3b3', '#51394d', 6);
  shape(c, 'M1 68 L14 87 L1 106 L-13 87Z', '#b24765', null);
  const flash = beat(t % 1530, 141, 225, 290, 485);
  glint(c, -73, -219, 28 * flash, .05);
}

// 先画双臂，再画壶身，最后用手指包住壶盖和底圈。停手时高光与手指也一起停。
export function mixDrink(c, t) {
  const prop = shaker(t);
  const top = holding(prop, -1, -85, -103, 'grip', .67, 1);
  const base = holding(prop, 1, 60, 127, 'grip', .64, 1.05);
  sleeve(c, top);
  sleeve(c, base);
  at(c, prop.x, prop.y, prop.angle, () => silverShaker(c, t, prop.swing));
  glove(c, base);
  glove(c, top);
  accent(c, 175, 970, -1, Math.max(0, prop.swing));
}

// 半身演出使用固定袖长。最高的拳头留在脸颊下缘，另一手留在领结外侧。
export function shortFists(name, cue) {
  if (name === 'success') {
    return [-1,1].map(side => hand(side,665+side*(209+36*cue.lift),
      1095-108*cue.lift,'curled', -side*(.13+.29*cue.lift), .93));
  }
  if (name === 'groove') {
    return [
      hand(-1,330+64*cue.lift,1090-148*cue.lift,'curled',-.28+.55*cue.lift,1.01),
      hand(1,923-11*cue.lift,1099+27*cue.lift,'curled',-.23,.92),
    ];
  }
  // 低头时把两拳一起收近蝴蝶结。头甩向左边时，右手跟着右耳扬起。
  return [-1,1].map(side => {
    const high = side === -cue.side ? cue.lift : 0;
    const low = side === cue.side ? cue.lift : 0;
    return hand(side,665+side*(214+98*high+28*low),1064-132*high+39*low,
      'curled',-side*(.35-.42*high-.2*low),.96);
  });
}

// 收在胸前的两拍只有袖口与指节起伏，闪光落在袖外，不叠进眼睛。
export function danceHands(c, name, cue) {
  for (const h of shortFists(name,cue)) {
    cuffedHand(c,h);
    const hit = ease(.39,1,cue.lift);
    if (name === 'success') {
      glint(c,h.x+h.side*103,h.y-55,41*hit,.18*h.side);
      glint(c,h.x+h.side*145,h.y-2,21*hit,-.21*h.side,'#fff9ed');
    } else if (h.y < 1004) {
      accent(c,h.x+h.side*108,h.y+8,h.side,ease(1004,948,h.y));
    }
  }
}
