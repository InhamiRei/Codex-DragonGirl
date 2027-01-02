import { EYE_ARTWORK } from '../../shared/gaze.js';
import { drawPortrait } from './portrait.js';
import { actingPose } from './pose.js';
import { mixDrink, danceHands } from './service.js';
import { choreography } from './choreography.js';
import { toast, polish } from './glass.js';
import { menu, order, coaster, receipts, recipe } from './paper.js';
import { ponder, inspiration, scout, keyboard, pause, disappointed, earTip, bow, wish, doze, perspire, fizz } from './gestures.js';
import { helpers } from './helpers.js';

// 只有前臂和道具从画面下方进出。人物、后发、衣领始终使用同一个原画坐标系。
function foreground(c, frame, portrait, cue) {
  const { name, age, weight } = frame;
  if (frame.sweat) perspire(c,frame.sweatAge ?? age,frame.sweat,name && name !== 'sweat');
  if (!name || !weight) return;
  c.save();
  c.translate(0, (1 - weight) * 352);
  c.globalAlpha = Math.min(1, weight * 2.7);
  switch (name) {
    case 'command': mixDrink(c, age); break;
    case 'success':
    case 'groove':
    case 'reel': danceHands(c, name, cue); break;
    case 'think': ponder(c, age); break;
    case 'idea': inspiration(c, age); break;
    case 'search': scout(c, cue.lens, age); break;
    case 'computer': keyboard(c, age); break;
    case 'read': menu(c, age); break;
    case 'write': order(c, age); break;
    case 'paint': coaster(c, age); break;
    case 'compact': receipts(c, age); break;
    case 'skill': recipe(c, age); break;
    case 'waiting': toast(c, age); break;
    case 'failure': disappointed(c, age); break;
    case 'stopped': pause(c, age); break;
    case 'summon': helpers(c, portrait, age); break;
    case 'prayer': wish(c, age); break;
    case 'nap': doze(c, age); break;
    case 'ear': earTip(c, age); break;
    case 'bow': bow(c, age); break;
    case 'polish': polish(c, age); break;
    case 'sway': ponder(c, age, true); break;
  }
  c.restore();
}

// 设置页和桌宠共用这条渲染路径，不能因道具或特效改变裁框、基线和取样分辨率。
export function paintFemme(canvas, portrait, frame, tracking) {
  const c = canvas.getContext('2d');
  // 没有前景道具时，真实负载的汗珠也带垂耳和低头。持物、已完成和待办的脸部表演不被覆盖。
  const alone = !frame.name && frame.sweat > 0;
  const cue = alone ? choreography('sweat',frame.sweatAge ?? frame.age) : choreography(frame.name,frame.age);
  const pose = actingPose(alone ? { ...frame, weight: Math.min(1,frame.sweat*2) } : frame, tracking, cue);
  c.save();
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.scale(canvas.width / EYE_ARTWORK.width, canvas.height / EYE_ARTWORK.height);
  c.lineCap = c.lineJoin = 'round';
  c.imageSmoothingQuality = 'high';
  drawPortrait(c, portrait, pose, tracking);
  if (frame.tap) fizz(c,frame.tap);
  foreground(c, frame, portrait, cue);
  c.restore();
  return pose;
}
