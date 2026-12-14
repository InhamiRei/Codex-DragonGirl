import { companionArtFile } from '../shared/art-styles.js';
import { HAIR_FRAME_TIMES, MARO_FRAME_SIZE, hairNodAt } from '../shared/characters.js';
import { loadPortraitFrames } from './portrait-frames.js';

// 三套服饰共用头部和表情坐标，手臂与袖口从各自画风和衣服的图集读取。
const FACE = { x: 282, y: 411, width: 548, height: 428 };
const TORSO_Y = 800;
const SIZE = MARO_FRAME_SIZE;
// 左右臂依次绘制，只需一张临时画布。
let sleeveCanvas;

// 每帧记录左手、左肘、右手、右肘的原画坐标。抬手、交替抚发和收手沿用原版节奏。
const GROOM_POSES = [
  null,
  [478,1105,302,1110, 627,1104,818,1111],
  [442,1026,275,1094, 665,1024,865,1092],
  [394,928,232,1042, 732,919,915,1044],
  [314,786,193,974, 803,779,966,973],
  [276,568,166,834, 848,573,1000,845],
  [283,417,149,710, 823,432,988,735],
  [271,348,137,663, 838,353,1000,681],
  [295,336,143,650, 851,363,1007,681],
  [334,354,160,660, 828,370,996,671],
  [354,411,186,702, 795,371,988,672],
  [313,586,162,842, 812,382,989,681],
  [280,637,140,889, 858,391,997,693],
  [272,485,149,782, 857,514,989,798],
  [288,368,161,657, 821,637,967,895],
  [343,332,191,644, 819,604,962,880],
  [354,357,197,670, 858,456,983,779],
  [321,461,182,749, 839,411,995,727],
  [290,603,170,859, 821,512,977,828],
  [306,711,194,930, 818,681,962,925],
  [337,792,222,1014, 793,820,949,1028],
  [370,821,246,1043, 744,923,910,1065],
  [392,850,250,1056, 705,987,873,1093],
  [400,897,251,1066, 680,1022,868,1112],
  [407,971,256,1096, 669,1023,862,1101],
  [427,1020,265,1101, 656,1046,858,1113],
  [441,1064,269,1109, 650,1073,846,1117],
  [454,1088,281,1114, 642,1091,836,1119],
  [472,1114,296,1119, 627,1112,823,1119],
  null,
];

// 换衣时准备一组局部图，避免给每个画风都常驻三十张全尺寸动作画布。
export async function loadMaroArt(style, outfit, current) {
  const sheet = new Image();
  sheet.src = 'dragon://app/' + companionArtFile('maro', style, 'groom-' + outfit.id);
  // 同一画风换衣时复用当前四张表情，不为离开过的画风另建常驻缓存。
  const cached = current?.dataset.artStyle === style ? current.maroArt?.faces : null;
  const [faces] = await Promise.all([
    cached ?? loadPortraitFrames({ id: 'maro', face: FACE }, undefined, style), sheet.decode(),
  ]);
  if (sheet.naturalWidth !== SIZE || sheet.naturalHeight !== 774) throw new Error('麻吕捋发图集尺寸异常');
  return { sheet, faces, outfit, sleeve: alignSleeve(sheet) };
}

// 将前臂转为从左到右的局部坐标，肘部位于 (150, 200)，手心位于 (332, 200)。
function alignSleeve(sheet) {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 400;
  const ctx = canvas.getContext('2d');
  ctx.translate(150, 200);
  ctx.rotate(.71);
  ctx.drawImage(sheet, 8, 470, 300, 284, -100, -191, 300, 284);
  return canvas;
}

// 眼睑用取自同一材质的局部贴图，睁眼时完整恢复原像素。
export function paintMaroFace(ctx, image, name) {
  const { x, y, width, height } = FACE;
  ctx.clearRect(x, y, width, height);
  ctx.drawImage(image, x, y, width, height, x, y, width, height);
  if (name) ctx.drawImage(image.maroArt.faces.get(name), x, y);
}

// 肩肘之间绘制上臂，前臂围绕肘关节转动，左右手分别朝向脸颊。
function paintArm(ctx, { sheet, sleeve }, side, handX, handY, elbowX, elbowY) {
  const shoulderX = side === 1 ? 334 : 796;
  const shoulderY = 955;
  const upper = Math.hypot(elbowX - shoulderX, elbowY - shoulderY);
  ctx.save();
  ctx.translate(shoulderX, shoulderY);
  ctx.rotate(Math.atan2(elbowY - shoulderY, elbowX - shoulderX) - Math.PI / 2);
  ctx.drawImage(sheet, 334, 462, 208, 306, -101, -73, 202, upper + 163);
  ctx.restore();
  // 保持拳头与袖口圆润，伸展只作用在袖管中段。
  const length = Math.hypot(handX - elbowX, handY - elbowY);
  ctx.save();
  ctx.translate(elbowX, elbowY);
  ctx.scale(side, 1);
  ctx.rotate(Math.atan2(handY - elbowY, side * (handX - elbowX)));
  // 一次性拼好袖口与两段袖管再旋转，避免在斜向描边上出现透明缝隙。
  const stretch = Math.round(length) - 182;
  const arm = extendedSleeve(sleeve, stretch);
  ctx.drawImage(arm, -150, -200);
  ctx.restore();
}

// 手部和袖口始终保持原生大小，只拉伸中间的 100 像素衣料。
function extendedSleeve(sleeve, stretch) {
  if (!sleeveCanvas) {
    sleeveCanvas = document.createElement('canvas');
    sleeveCanvas.width = 700;
    sleeveCanvas.height = sleeve.height;
  }
  const ctx = sleeveCanvas.getContext('2d');
  ctx.clearRect(0, 0, sleeveCanvas.width, sleeveCanvas.height);
  ctx.drawImage(sleeve, 0, 0, 110, 400, 0, 0, 110, 400);
  ctx.drawImage(sleeve, 110, 0, 100, 400, 110, 0, 100 + stretch, 400);
  ctx.drawImage(sleeve, 210, 0, 270, 400, 210 + stretch, 0, 270, 400);
  return sleeveCanvas;
}

// 捋发时替换成无手遮挡的衣襟，轻轻低头，两只手按各自的轨迹移动。
export function paintMaroPose(ctx, image, state, index) {
  const { sheet, faces } = image.maroArt;
  const pose = state === 'hair' && GROOM_POSES[index];
  ctx.clearRect(0, 0, SIZE, SIZE);
  if (!pose) {
    ctx.drawImage(image, 0, 0);
    if (faces.has(state)) ctx.drawImage(faces.get(state), FACE.x, FACE.y);
    return;
  }
  const drop = Math.round(SIZE * hairNodAt(HAIR_FRAME_TIMES[index]));
  ctx.drawImage(image, 0, 0, SIZE, TORSO_Y, 0, drop, SIZE, TORSO_Y);
  ctx.drawImage(sheet, 0, 0, SIZE, SIZE - TORSO_Y, 0, TORSO_Y + drop, SIZE, SIZE - TORSO_Y - drop);
  if (index >= 4 && index <= 22) {
    const peek = index === 4 || index === 22 || index === 12;
    ctx.drawImage(faces.get(peek ? 'half' : 'closed'), FACE.x, FACE.y + drop);
  }
  paintArm(ctx, image.maroArt, 1, pose[0], pose[1], pose[2], pose[3]);
  paintArm(ctx, image.maroArt, -1, pose[4], pose[5], pose[6], pose[7]);
}
