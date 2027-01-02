import { at, beat, ease, glint, oval } from './drawing.js';
import { arm, hand } from './arms.js';
import { drawPortrait } from './portrait.js';
import { actingPose, TIMING } from './pose.js';

// 分身直接取当前粉发立绘。两侧各一张小牌翻开，探头、招手、退场错开半拍，主角色保持原位。
export function helpers(c, portrait, time) {
  for (const side of [-1,1]) {
    const t = time - (side === 1 ? 648 : 0);
    const rise = beat(t, 27, 750, TIMING.summon-1810, TIMING.summon-982);
    if (rise < .002) continue;
    const x = 665 + side*469, y = 1168;
    const bob = Math.sin(t*.005 + side);
    oval(c,x,y-8,166*rise,20*rise,'#783456','#ffd8a8',6);
    // 以牌口为遮罩，升起时不会从主画布边缘突然弹入。
    c.save();
    c.beginPath();
    c.rect(0,0,1330,y-9);
    c.clip();
    at(c,x,y - 309*rise + 7*bob,0,() => {
      c.translate(-665,0);
      const pose = actingPose({ name:'wink', age: Math.max(0,(t-360)%3330), weight:1 });
      pose.tilt = -.067*side*Math.cos(t*.0052);
      pose.earR = 28*bob;
      pose.earL = -28*bob;
      drawPortrait(c,portrait,pose,{helper:true});
      arm(c,hand(side,665+side*(319+112*bob),905-60*Math.cos(t*.009),'palm',side*(.36+.61*bob),1.34));
    },.265,.265);
    c.restore();
    for (let i=0;i<3;i++) {
      const u = (time+412*i) % 1770 / 1770;
      glint(c,x + (i%2 ? -1 : 1)*159,y-272*u,25*ease(0,.35,u)*(1-ease(.35,1,u))*rise,.23);
    }
  }
}
