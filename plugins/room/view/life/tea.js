import { pottery } from '../craft.js';
import { mechanism } from './mechanisms.js';
import { cups, cupWall, serving } from './contact.js';
import { brewing } from './routines.js';
import { smooth } from './movement.js';

// 由家具持有唯一的杯子。杯沿、把手和液面都跟随同一部件，不在角色身上额外生成杯子。
export function teaService(kit, owner, kind) {
  const { group, tube, ring, cream, brass, block, ink, wood } = kit;
  const recipe = cups[kind],
    coffee = kind === 'console';
  const set = group(owner);
  const mug = group(set, recipe.x, recipe.y, recipe.z);
  const tint = kind === 'deckTable' ? '#92bcb1' : cream;
  pottery(
    kit,
    mug,
    0,
    0,
    0,
    [
      [0.002, -0.068],
      [0.046, -0.068],
      ...cupWall,
      [0.064, 0.066],
      [0.058, 0.066],
      [0.056, 0.049],
      [0.044, -0.047],
      [0.001, -0.047],
    ],
    tint,
  );
  ring(mug, 0, 0.065, 0, 0.062, 0.0028, brass);
  if (kind !== 'roundTable') ring(mug, 0.067, 0.005, 0, 0.036, 0.008, tint, false);
  const liquid = group(mug);
  tube(liquid, 0, 0, 0, 0.056, 0.004, coffee ? '#663423' : '#8c532b');
  ring(liquid, 0, 0.003, 0, 0.048, 0.003, coffee ? '#dca974' : '#bf8555');
  let flow, step, platform, flask;
  if (coffee) {
    // 滴滤结束后托盘沿导轨滑出，柜下收纳的矮凳提供真实的脚底支点。
    platform = group(set, recipe.x, 0.901, 0.158);
    block(platform, 0, 0, 0, 0.211, 0.017, 0.179, ink, 0.008);
    ring(platform, 0, 0.009, 0, 0.079, 0.003, brass);
    flow = group(set, recipe.x, 1.229, 0.144);
    tube(flow, 0, -0.104, 0, 0.006, 0.208, '#633619', 0.009);
    step = group(set, recipe.x, 0, 0.297);
    block(step, 0, 0.174, 0, 0.486, 0.32, 0.429, wood, 0.025);
    block(step, 0, 0.34, 0, 0.513, 0.04, 0.454, '#aa8563', 0.017);
    for (const i of [-1, 0, 1]) block(step, 0, 0.361, i * 0.063, 0.391, 0.004, 0.012, brass);
  } else {
    tube(owner, recipe.x, recipe.y - 0.066, recipe.z, 0.079, 0.009, kind === 'tea' ? brass : wood);
    // 桌边续茶只在杯中不足一口时进行，壶嘴的枢轴始终落在杯口正上方。
    flask = group(set, recipe.x, recipe.y + 0.141, recipe.z + 0.004);
    const enamel = kit.surface('#658d88', { roughness: 0.29, metalness: 0.17 });
    tube(flask, 0, 0.092, 0, 0.045, 0.139, enamel, 0.043);
    for (const y of [0.036, 0.137, 0.152]) ring(flask, 0, y, 0, 0.044, 0.002, brass);
    tube(flask, 0, 0.013, 0, 0.033, 0.026, brass, 0.018);
    tube(flask, 0, 0.164, 0, 0.045, 0.009, cream);
    flow = group(set, recipe.x, recipe.y + 0.142, recipe.z + 0.004);
    tube(flow, 0, -0.05, 0, 0.005, 0.101, '#c78547', 0.006);
  }
  // 杯口在靠近嘴边时微倾，液面在杯内保持水平。
  mechanism(
    owner,
    set,
    (_set, { t, fill = coffee ? 0 : 0.58 }, p) => {
      const phase = p?.phase ?? 0;
      const q = serving(recipe, phase, t);
      mug.position.set(recipe.x, q.y, q.z);
      mug.rotation.x = q.tilt;
      // 内壁由底到口逐渐变宽，抬杯时液面保持水平，最后一点也不会穿出杯壁。
      liquid.visible = fill > 0.005;
      liquid.position.y = Math.max(-0.041 + 0.017 * q.high * q.lift, -0.041 + fill * 0.089);
      liquid.scale.setScalar(0.752 + 0.231 * fill - 0.084 * q.high * q.lift);
      liquid.rotation.x = -q.tilt;
      const brewingNow = brewing(p);
      const pouring = brewingNow ? smooth((phase - 0.21) / 0.061) * (1 - smooth((phase - 0.486) / 0.062)) : 0;
      flow.visible = pouring > 0;
      flow.scale.set(
        pouring,
        coffee ? (1.229 - q.y - liquid.position.y) / 0.208 : (0.142 - liquid.position.y) / 0.101,
        pouring,
      );
      if (flask) {
        const tilt = brewingNow ? smooth((phase - 0.094) / 0.129) * (1 - smooth((phase - 0.506) / 0.107)) : 0;
        flask.visible = tilt > 0.012;
        flask.rotation.z = 1.914 - 1.039 * tilt;
        flask.scale.setScalar(tilt);
      }
      if (coffee) {
        step.visible = phase > 0.001;
        step.position.z = 0.291 + 0.262 * smooth(phase / 0.192);
        step.scale.z = Math.max(0.012, smooth(phase / 0.192));
        platform.position.z = 0.158 + q.slide;
      }
    },
    false,
  );
}
