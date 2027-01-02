import { EYE_ARTWORK } from '../../shared/gaze.js';
import { SHADE_RECT } from '../quota-shade.js';
import { at, blend, ease, line, oval, shape } from './drawing.js';

// 支点取自原画领口正中。脸颊、眼眶和发梢共用同一旋转，衣领和胸针始终保持原位。
const NECK_X = 667, NECK_Y = 975;
// 活动层只带走两侧脸颊和鬓发。中间下颌由两段曲线接到原画领口，头上抬时不带走领尖。
const JAW = 'M187 862 Q217 834 231 803 L261 824 '
  + 'C234 909 254 977 322 1000 Q293 972 298 924 '
  + 'C329 966 426 986 470 957 Q443 950 428 925 L427 905 Q610 878 815 917 L814 976 '
  + 'Q835 973 855 967 L867 966 Q855 979 835 985 '
  + 'C872 1014 954 1007 990 955 Q987 994 965 1023 '
  + 'C1026 1007 1057 945 1047 873 L1053 817 Q1071 865 1103 881 L1088 791';
// 左耳下缘与后发在 x=186 处仅剩一像素空隙。让遮罩穿过透明缝，避免把后发尖带到耳朵下面。
const CHIN = JAW + ' Q1130 899 1262 963 H1334 V-2 H-2 V949 L103 922 L138 899 '
  + 'L151 894 L165 885 L177 873 L183 866 L186 862Z';
// 只保留露在前发之外的后发；墨线和被前发遮住的尖角归前层，不能留一份在原地。
const BACK = 'M0 955 L125 926 L137 898 L162 888 L193 866 Q218 839 232 808 L260 823 '
  + 'C229 920 251 979 328 1005 Q298 974 302 931 '
  + 'C345 981 446 984 475 959 Q458 953 444 941 Q495 965 566 973 '
  + 'Q575 978 585 974 L629 976 L636 968 H699 L706 976 '
  + 'L756 975 Q761 975 764 982 Q799 981 832 979 L832 989 '
  + 'C872 1018 941 1014 989 966 Q985 998 965 1025 '
  + 'C1025 1013 1052 956 1050 883 L1053 822 Q1080 871 1126 883 L1158 912 L1188 927 L1215 938 L1270 961 H1330 V1182 H0Z';
const layers = new WeakMap();

// 眉线经过刘海，清除原色时沿局部发丝方向取样，只处理一次。保留两侧墨线和发色差异。
function cleanBrows(face) {
  for (const [x,y,w,h] of [[458,553,93,63],[760,564,100,74]]) {
    const pixels = face.getImageData(x-444,y-546,w,h);
    const raw = pixels.data.slice();
    for (let i = 1; i < w - 1; i++) {
      for (let j = 15; j < h - 14; j++) {
        const p = 4 * (w*j+i);
        if (raw[p] < 205 || raw[p+1] > 168 || raw[p+2] > 159) continue;
        const a = p - 4*(w*12 + (x === 458 ? 2 : -2)), b = p*2-a;
        for (let k=0; k<3; k++) pixels.data[p+k] = (raw[a+k]+raw[b+k])*.5;
      }
    }
    face.putImageData(pixels,x-444,y-546);
  }
}

// 原画尺寸分层仅在首个动作执行时进行，缩放和动作切换不会重复解码或重新居中。
function splitPortrait(portrait) {
  if (layers.has(portrait)) return layers.get(portrait);
  const { width, height } = EYE_ARTWORK;
  const head = new OffscreenCanvas(width, 1026);
  // 后层保留与原图相同的像素原点和降采样网格，避免小倍率时胸针出现亚像素偏移。
  const rear = new OffscreenCanvas(width, height);
  const face = head.getContext('2d');
  face.clip(new Path2D(CHIN));
  face.drawImage(portrait, 0, 0);
  const back = rear.getContext('2d');
  back.lineJoin = 'round';
  const hair = blend(back, 250, 745, 245, 927, '#bd5979', '#d67490', '#f9a6ba');
  shape(back, 'M156 903 Q195 884 222 773 Q232 746 252 737 H1070 Q1074 813 1100 883 '
    + 'L968 985 L792 1027 L479 1027 L263 956 L192 915Z', hair, '#5b2941', 7);
  // 贴脸的卷发随头摆动。补齐被它们遮住的后发和发丝，让两侧在旋转极值处也保持连贯。
  const under = blend(back, 660, 831, 660, 1027, '#b4506e', '#ca6d89', '#d77f99');
  shape(back, 'M238 858 Q238 712 401 702 H1010 Q1056 766 1060 835 V1044 H230Z', under, null);
  shape(back, 'M221 841 Q238 709 311 734 Q255 921 349 1020 H224Z',
    blend(back, 280, 841, 252, 983, '#d56d88', '#ffbcca'), null);
  shape(back, 'M880 1041 Q930 1003 931 961 Q945 963 979 884 H1062 L1070 972 L952 1038Z',
    blend(back, 963, 952, 1020, 998, '#b45b78', '#ec90a7', '#ffd3db'), null);
  line(back,'M909 968 Q949 1007 866 1041','#773348',5);
  line(back,'M1009 967 Q992 1011 950 1032','#8f405c',5);
  line(back,'M264 925 Q298 1008 365 1033','#95435f',5);
  line(back,'M377 905 Q366 964 423 1016','#a74f69',4);
  back.clip(new Path2D(BACK));
  // 领口与后发沿用原图本身的透明度，不能让补在后面的发色透过半透明边缘。
  back.globalCompositeOperation = 'copy';
  back.drawImage(portrait, 0, 0);
  const brows = new OffscreenCanvas(430, 100);
  const clean = brows.getContext('2d', { willReadFrequently: true });
  clean.drawImage(portrait, -444, -546);
  cleanBrows(clean);
  const parts = { head, rear, brows };
  layers.set(portrait, parts);
  return parts;
}

// 肩膀、后发和领结在表演期间完全不动。只在尺寸变化时做一次高清降采样，省去每帧的全图滤波。
function stationaryLayer(c, parts) {
  const { width, height } = c.canvas;
  if (!parts.base || parts.base.width !== width || parts.base.height !== height) {
    const image = new OffscreenCanvas(width,height);
    const layer = image.getContext('2d');
    layer.imageSmoothingQuality = 'high';
    layer.drawImage(parts.rear,0,0,width,height);
    parts.base = image;
  }
  c.save();
  c.resetTransform();
  // 底层已经按输出像素缩好，等大拷贝时不再对衣领和胸针做第二次滤波。
  c.imageSmoothingEnabled = false;
  c.drawImage(parts.base,0,0);
  c.restore();
}

// 两眼由原图中各自的紫色螺旋、活动上睫毛和闭眼轮廓组成。下眼缘保留原有高低差。
const EYES = [
  { x: 489, y: 727, r: 87, box: [347, 610, 242, 218],
    // 由眼角、两控制点、眼角和中部厚度定义上眼线。
    open: [367,681,427,650,503,642,564,648,28],
    shut: [403,729,449,769,519,757,564,725,23],
    happy:[376,732,398,659,516,642,563,705,33] },
  { x: 823, y: 748, r: 94, box: [715, 616, 277, 238],
    open: [740,664,807,659,908,697,957,725,28],
    shut: [747,732,785,769,866,787,911,761,23],
    happy:[739,713,785,670,892,701,929,778,33] },
];

// 沿上眼线裁切虹膜，眼皮下垂时不压扁或放大螺旋。笑眼在闭合后改成上弯。
function drawEye(c, portrait, i, closed, smile, dx, dy, flat) {
  const eye = EYES[i];
  const { open, shut, happy, box } = eye;
  if (!closed && !dx && !dy) return;
  c.drawImage(portrait.whiteBlinkClean, ...box, ...box);
  at(c, dx * (1 - closed), dy * (1 - closed), 0, () => {
    // 取中段曲率控制闭眼弧度，眼角随抬眼动作轻收。
    const lift = smile * ease(.53, .97, closed);
    // 第二段的眼睛是两条轻微倾斜的短线，第一段仍然弯出笑眼。
    const level = i ? [749,730,798,726,858,730,912,732,28] : [400,723,447,719,506,717,563,716,28];
    const [x,y,a,b,d,e,u,v,w] = open.map((value,j) => {
      const lash = shut[j] + lift * (happy[j] - shut[j]);
      return value + (lash + flat * (level[j] - lash) - value) * closed;
    });
    const lid = new Path2D();
    lid.moveTo(x, y);
    lid.bezierCurveTo(a, b, d, e, u, v);
    if (closed < .87) {
      c.save();
      const visible = new Path2D(lid);
      // 下眼睑随闭合进度上提，最后收进睫毛。保留螺旋原色，避免眯眼的过渡帧留下发白的整圈虹膜。
      const gap = 225 * (1 - ease(.30,.87,closed));
      const edge = [d,e+gap*1.2,a,b+gap*1.2,eye.x-112,y+gap*.36];
      const lower = new Path2D();
      lower.moveTo(eye.x + 112, v + gap*.36);
      lower.bezierCurveTo(...edge);
      visible.lineTo(eye.x + 112, v);
      visible.lineTo(eye.x + 112, v + gap*.36);
      visible.bezierCurveTo(...edge);
      visible.lineTo(eye.x - 112, y);
      c.clip(visible);
      const iris = new Path2D();
      const offset = (i ? 64 : 56) * closed;
      const r = eye.r * (1 - .24 * closed);
      iris.ellipse(eye.x, eye.y - offset * .47, r, r, 0, 0, 2 * Math.PI);
      c.clip(iris);
      c.drawImage(portrait, ...box, ...box);
      line(c, iris, '#42334d', 16);
      // 下沿只描虹膜实际露出的部分，避免白色螺旋在眼缝里留下断线。
      line(c, lower, '#42334d', 12);
      c.restore();
    }
    // 笑眼外侧收尖，睫毛的两端不使用方形截面。
    const lash = new Path2D();
    lash.moveTo(x, y - w * .34);
    lash.bezierCurveTo(a, b - w * .65, d, e - w * .62, u, v - w * .34);
    lash.bezierCurveTo(u + 14, v, u + 7, v + w * .53, u - 4, v + w * .36);
    lash.bezierCurveTo(d, e + w * .55, a, b + w * .53, x + 5, y + w * .37);
    lash.bezierCurveTo(x - 8, y + w * .47, x - 11, y - 2, x, y - w * .34);
    shape(c, lash, '#14132e', null);
  });
}

// 只在脸颊下方叠加红晕，浓度与眼睛的亮度无关。
function blush(c, value) {
  if (value < .001) return;
  for (const [x,y] of [[410,829],[857,881]]) {
    at(c, x, y, .16, () => {
      const shade = c.createRadialGradient(0,0,0,0,0,100);
      shade.addColorStop(0,'rgba(255,110,126,.58)');
      shade.addColorStop(1,'rgba(255,136,150,0)');
      c.globalAlpha *= value;
      oval(c, 0, 0, 100, 100, shade);
      line(c, 'M5 -22 L-5 21', '#ff907f', 10);
    }, 1, .56);
  }
}

// 一颗沿着下睫毛聚起的小泪珠，脸颊仍留在同一坐标。
function teardrop(c, x, y, amount) {
  if (amount <= .01) return;
  at(c, x, y, .16, () => {
    shape(c, 'M0 -30 C-7 -18 -33 6 -21 24 C-11 42 17 35 22 20 Q27 4 0 -30Z',
      blend(c, 0,-24,0,27,'#f8fbff','#aac9ef'), '#695882', 5);
    oval(c,-8,9,6,11,'#ffffff');
  },amount,amount);
}

// 耳根在鬓发内保持连续，只有长垂耳的自由端受惯性影响。两耳的缺口与黑扣使用原始像素。
function ears(c, head, left, right, angle) {
  if (!angle && Math.abs(left) + Math.abs(right) < .05) return c.drawImage(head, 0, 0);
  c.drawImage(head, 245, 0, 843, head.height, 245, 0, 843, head.height);
  for (const [x,w,pivot,fall] of [[0,247,246,left],[1086,244,1087,right]]) {
    c.save();
    // 甩耳时耳根固定在鬓发内，耳尖随折角收向身侧，留出两侧的透明边。
    const slope = fall / (x ? 209 : -207);
    // 领口支点比耳尖低，侧倾时下垂的那只耳朵略往内折，保留外框的透明边。
    const fold = .065 * ease(0,.088,x ? angle : -angle);
    const reach = 1 - .13*ease(48,131,fall) - .072*ease(-42,-134,fall) - fold;
    c.transform(reach, slope, 0, 1, pivot * (1-reach), -pivot * slope);
    c.drawImage(head, x, 0, w, head.height, x, 0, w, head.height);
    c.restore();
  }
}

// 以领口的中点为支点。点头与侧倾同时发生时收一点纵向行程，保留耳朵自己的摆幅。
export function headPlacement({ tilt, nod }) {
  const angle = tilt * .74;
  const drop = nod * (.5 - .22 * ease(0, .125, Math.abs(tilt)));
  const cs = Math.cos(angle), sn = Math.sin(angle);
  // 头部只做转动与平移。下颌的活动端和脸上各点按同一支点换到原画坐标。
  function point(x, y) {
    const u = x - NECK_X, v = y - NECK_Y;
    return [NECK_X + cs*u - sn*v, NECK_Y + drop + sn*u + cs*v];
  }
  return { angle, drop, point };
}

// 两侧第一段控制柄跟着脸颊转，靠领口的末端始终接在原画的黑边上。中间保留原来的暖色颈影。
function drawJaw(c, point) {
  const left = point(415,917.5), right = point(824,969.5);
  const a = [...point(476,950), 559,967, 630.5,975];
  const b = [748,977, ...point(783,976), ...right];
  const face = new Path2D();
  face.moveTo(...left);
  face.bezierCurveTo(...a);
  face.quadraticCurveTo(668,976,705,976);
  face.bezierCurveTo(...b);
  face.lineTo(...point(823,885));
  face.lineTo(...point(415,875));
  face.closePath();
  c.fillStyle = blend(c,415,933,824,966,'#fcebe5','#fcede7','#fdeee8');
  c.fill(face);
  const edge = new Path2D();
  edge.moveTo(...left);
  edge.bezierCurveTo(...a);
  edge.moveTo(705,976);
  edge.bezierCurveTo(...b);
  line(c,edge,'#121324',9.5);
}

// 先画固定的肩部和下颌，再将眼区、刘海与双耳绕领口一起转动。
export function drawPortrait(c, portrait, pose, tracking = {}) {
  const parts = splitPortrait(portrait);
  const { head, rear, brows } = parts;
  const { tilt, nod, earL, earR, blush: pink, left, right, smile, look, x, y } = pose;
  const { blink = 0, gaze = {}, shade, darkness } = tracking;
  // 中性帧直接用原图。仅在转颈或耳尖有位移时拆开各层，消除出入场的局部色差。
  const split = !!(nod || tilt || earL || earR);
  if (split && !tracking.helper) stationaryLayer(c,parts);
  else if (split) c.drawImage(rear, 0, 0);
  else c.drawImage(portrait, 0, 0);
  const { angle, drop, point } = headPlacement(pose);
  if (split) drawJaw(c,point);
  at(c, NECK_X, NECK_Y + drop, angle, () => {
    c.translate(-NECK_X, -NECK_Y);
    if (split) ears(c, head, earL, earR, angle);
    if (pose.brow) {
      c.drawImage(brows, 444, 546);
      line(c,`M470 ${596+pose.brow*6} Q493 ${585+pose.brow*5} 532 ${584+pose.brow*9}`, '#ff8f78', 8);
      line(c,`M780 ${596-pose.brow*9} Q811 ${601-pose.brow*27} 842 ${618-pose.brow*17}`, '#ff8f78', 8);
    }
    const dx = ((gaze.x || 0) * (1 - look) + x * look) * 14;
    const dy = ((gaze.y || 0) * (1 - look) + y * look) * 10;
    const a = Math.max(blink, left), b = Math.max(blink, right);
    drawEye(c, portrait, 0, a, smile, dx, dy, pose.flat ?? 0);
    drawEye(c, portrait, 1, b, smile, dx, dy, pose.flat ?? 0);
    blush(c, pink);
    teardrop(c, 892 + dx, 838 + dy, pose.tear);
    if (darkness > 0 && shade) {
      c.save();
      c.globalAlpha *= darkness;
      c.drawImage(shade, SHADE_RECT.x, SHADE_RECT.y, SHADE_RECT.width, SHADE_RECT.height);
      c.restore();
    }
  });
}
