import { basketWeight, laundryBasket } from './linen.js';
import { buildOutingProp, outingParts, holdOuting } from './outing-props.js';
import { writing } from './keys.js';
import { artStand, brushStroke } from './contact.js';
import * as T from '../vendor/three.module.min.js';
import { RISE } from '../layout.js';
import { smooth } from './movement.js';
import { activityTiming } from './poses.js';
import { propAmount, watering } from './object-actions.js';
import { botanics } from '../botanical.js';
import { mapleMotion } from './leisure-actions.js';
import { curve } from '../craft.js';
import { batchDetails } from '../materials.js';

// 随身物件以角色手心为原点，和角色一起渲染。每种工具在当前视图只制作一份原型。
export function propLibrary(kit) {
  const { group, block, rod, tube, ring, oval, wood, darkWood, brass, cream, ink } = kit;
  const mint = '#4b9995',
    clay = '#c76a40',
    terra = '#d78355',
    paper = '#fff2d1',
    navy = '#384570';
  const templates = new Map();
  // 全部原型共用材质、网格和缓存，角色离开后只需移除实例。
  function build(key) {
    const g = new T.Group();
    switch (key) {
      case 'hamper':
        laundryBasket(kit, g);
        break;
      case 'weight':
        rod(g, [-0.117, 0, 0], [0.117, 0, 0], 0.014, '#bdc8cf');
        for (const side of [-1, 1]) {
          rod(g, [side * 0.069, 0, 0], [side * 0.121, 0, 0], 0.057, '#29313d');
          rod(g, [side * 0.12, 0, 0], [side * 0.125, 0, 0], 0.044, mint);
          rod(g, [side * 0.125, 0, 0], [side * 0.126, 0, 0], 0.026, ink);
          ring(g, 0.093 * side, 0, 0, 0.056, 0.004, mint, false).rotation.y = Math.PI / 2;
        }
        break;
      case 'leaves':
        // 复用庭院枫树的弧形双面叶片、色板和宽度，只在首次接叶时创建。
        botanics(kit).leaf(g, 0, 0, -0.056, 0, 0, 0.147, '#d36532', 1.43);
        break;
      case 'book':
        for (const sign of [-1, 1]) {
          const half = group(g, 0, 0, 0, 0.447 * sign);
          block(half, sign * 0.075, 0, 0.013, 0.15, 0.201, 0.022, navy, 0.009);
          block(half, sign * 0.072, 0, -0.008, 0.141, 0.186, 0.019, paper, 0.004);
          block(half, 0.074 * sign, 0.039, 0.026, 0.087, 0.008, 0.005, brass);
          block(half, 0.074 * sign, -0.004, 0.026, 0.045, 0.044, 0.005, brass, 0.008).rotation.z = 0.78;
          for (let j = 0; j < 5; j++)
            block(
              half,
              0.073 * sign,
              0.051 - j * 0.023,
              -0.018,
              0.087 + 0.013 * Math.sin(j * 2),
              0.005,
              0.002,
              '#917569',
            );
        }
        block(g, 0, 0, 0.011, 0.023, 0.211, 0.028, darkWood, 0.008);
        block(g, 0.029, -0.1, -0.016, 0.015, 0.056, 0.005, clay);
        break;
      case 'mug':
        tube(g, 0, 0.016, 0, 0.059, 0.117, mint, 0.049);
        ring(g, 0, 0.075, 0, 0.057, 0.004, cream);
        tube(g, 0, 0.074, 0, 0.054, 0.003, '#6d4530');
        ring(g, 0.062, 0.02, 0, 0.035, 0.009, mint, false);
        ring(g, 0, -0.034, 0, 0.048, 0.004, brass);
        break;
      case 'bowl':
        tube(g, 0, -0.027, 0, 0.056, 0.034, cream);
        tube(g, 0, 0.018, 0, 0.123, 0.079, '#f9f6ed', 0.056);
        ring(g, 0, 0.057, 0, 0.12, 0.006, navy);
        ring(g, 0, 0.042, 0, 0.108, 0.004, '#ec9171');
        tube(g, 0, 0.058, 0, 0.109, 0.005, '#b9763f');
        for (let i = 0; i < 4; i++) ring(g, 0.011, 0.062, 0.009, 0.021 + 0.016 * i, 0.004, '#f2d18e');
        oval(g, -0.048, 0.069, 0.017, 0.043, 0.013, 0.035, '#fff4d2');
        oval(g, -0.048, 0.081, 0.018, 0.022, 0.008, 0.019, '#ef9d39');
        break;
      case 'sticks':
        for (const s of [-1, 1])
          rod(g, [-0.075, s * 0.021, 0.051], [0.155, s * 0.004, -0.028], 0.0055, darkWood, 0.0035);
        break;
      case 'can':
        tube(g, 0, 0.016, 0, 0.088, 0.146, mint, 0.094);
        ring(g, 0, 0.085, 0, 0.089, 0.006, brass);
        rod(g, [0, -0.005, 0.082], [0, 0.069, 0.291], 0.017, mint, 0.029);
        ring(g, 0, 0.057, -0.007, 0.083, 0.012, mint, false);
        oval(g, 0, 0.074, 0.29, 0.042, 0.046, 0.018, brass);
        break;
      case 'spray': {
        // 半透明小水珠逐颗更新。物件模板共用几何，不在浇水时不断创建新网格。
        const water = new T.MeshBasicMaterial({
          color: '#9de5ff',
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        });
        for (let i = 0; i < 12; i++) oval(g, 0, 0, 0, 0.008, 0.013, 0.008, water);
        break;
      }
      case 'towel':
        block(g, 0, -0.035, 0, 0.217, 0.155, 0.054, '#f5dec5', 0.024);
        for (const i of [-1, 1]) block(g, 0, -0.076 + i * 0.01, 0.027, 0.198, 0.009, 0.004, mint);
        break;
      case 'travelBook':
        // 旅行箱取出的是行程册和车票，收衣只发生在洗衣流程内。
        block(g, 0, -0.011, 0, 0.162, 0.162, 0.025, '#336355', 0.011);
        block(g, 0.012, 0.082, -0.004, 0.109, 0.121, 0.008, paper, 0.004);
        block(g, 0.013, 0.12, 0.001, 0.102, 0.021, 0.005, terra, 0.003);
        ring(g, 0, 0.003, 0.014, 0.032, 0.003, brass, false);
        block(g, 0, -0.055, 0.014, 0.087, 0.005, 0.004, brass, 0.001);
        break;
      case 'brush':
        rod(g, [0, 0, -0.078], [0, 0, artStand.brush - 0.064], 0.011, wood, 0.008);
        rod(g, [0, 0, artStand.brush - 0.064], [0, 0, artStand.brush - 0.025], 0.013, brass, 0.009);
        rod(g, [0, 0, artStand.brush - 0.025], [0, 0, artStand.brush], 0.009, '#efb976', 0.003);
        break;
      case 'palette':
        oval(g, 0, 0, 0, 0.117, 0.014, 0.089, wood);
        for (let n = 0; n < 5; n++)
          oval(
            g,
            Math.sin(n) * 0.079,
            0.014,
            Math.cos(n) * 0.053,
            0.016,
            0.006,
            0.016,
            [navy, terra, paper, mint, clay][n],
          );
        break;
      case 'pen':
        rod(g, [-0.025, 0.07, -0.04], [0.009, -0.061, 0.094], 0.008, navy);
        rod(g, [0.009, -0.061, 0.094], writing.tip, 0.007, brass, 0.001);
        break;
      case 'cue':
        rod(g, [0, 0.019, -0.463], [0, -0.038, 0.982], 0.016, wood, 0.007);
        rod(g, [0, 0.019, -0.463], [0, 0.001, -0.11], 0.018, ink, 0.014);
        break;
      case 'step':
        block(g, 0, 0.179, 0, 0.426, 0.353, 0.361, darkWood, 0.036);
        block(g, 0, 0.362, 0, 0.456, 0.044, 0.382, '#b58b6c', 0.015);
        block(g, 0, 0.378, 0, 0.417, 0.016, 0.354, mint, 0.007);
        for (let i = -1; i <= 1; i++) block(g, 0, 0.381, 0.101 * i, 0.39, 0.01, 0.008, cream);
        break;
      case 'rake':
        rod(g, [0, 0.194, -0.083], [0, -0.34, 0.392], 0.013, wood);
        for (let i = -2; i <= 2; i++) rod(g, [0, -0.339, 0.392], [i * 0.039, -0.41, 0.43], 0.007, brass);
        break;
      case 'keys':
        ring(g, 0.012, 0, 0, 0.038, 0.006, brass, false);
        block(g, -0.014, -0.065, 0, 0.018, 0.092, 0.009, brass);
        block(g, -0.003, -0.104, 0, 0.028, 0.017, 0.009, brass);
        break;
      case 'note':
        block(g, 0, 0, 0, 0.146, 0.15, 0.004, '#f7c58e', 0.002);
        for (let i = 0; i < 3; i++)
          block(g, -0.009, 0.036 - i * 0.026, -0.003, 0.092 - i * 0.015, 0.004, 0.002, ink);
        break;
      case 'bag':
        block(g, 0, -0.159, 0, 0.224, 0.204, 0.132, '#e5bc84', 0.013);
        for (const side of [-1, 1]) ring(g, 0, -0.059, side * 0.036, 0.053, 0.005, wood, false);
        block(g, 0, -0.152, 0.068, 0.208, 0.049, 0.003, mint);
        block(g, 0, -0.182, 0.068, 0.208, 0.01, 0.003, terra);
        break;
      case 'umbrella':
        rod(g, [0, -0.355, 0], [0, 0.096, 0], 0.009, ink);
        tube(g, 0, -0.144, 0, 0.057, 0.38, mint, 0.009);
        curve(
          kit,
          g,
          [
            [0, 0.08, 0],
            [0, 0.131, 0],
            [0.058, 0.134, 0],
            [0.056, 0.091, 0],
          ],
          0.012,
          wood,
        );
        break;
      default:
        buildOutingProp(kit, g, key);
    }
    batchDetails(g);
    templates.set(key, g);
    return g;
  }
  // 无额外物件时直接复用角色动作；有道具时绑定到双手。
  function attach(rig) {
    const holder = group(rig.root);
    let action = null,
      objects = [];
    const shapes = {
      curl: ['weight', 'weight'],
      leaves: ['leaves'],
      read: ['book'],
      readSeat: ['book'],
      coffee: ['mug'],
      sip: ['mug'],
      barDrink: ['mug'],
      mix: ['mug'],
      dine: ['bowl', 'sticks'],
      noodles: ['bowl', 'sticks'],
      water: ['can', 'spray'],
      spin: ['step'],
      towel: ['towel'],
      polish: ['towel'],
      carry: ['hamper'],
      pack: ['travelBook'],
      paint: ['brush', 'palette'],
      write: ['pen'],
      billiards: ['cue', 'step'],
      chalk: ['cue'],
      rake: ['rake'],
      keys: ['keys'],
      notes: ['note'],
      browse: ['bag'],
      umbrella: ['umbrella'],
    };
    // 短动作用线性插值接入，换手或离开后不留下空中物件。
    return (p, site) => {
      // 桌上的杯子由家具直接递给角色，不再生成第二只。
      const basket = basketWeight(p);
      const next = basket > 0 ? 'carry' : site?.cup ? null : site?.action;
      if (action !== next) {
        action = next;
        holder.clear();
        const parts = site?.outing ? outingParts(site.outing) : (shapes[action] ?? []);
        // 同一件小物只建一次网格；新实例保留自己的手心位置与旋转。
        objects = parts.map((key) => {
          const obj = (templates.get(key) ?? build(key)).clone();
          holder.add(obj);
          return obj;
        });
      }
      const { t, weight: grip } = activityTiming(p);
      if (action === 'spin' && site.center) {
        // 复用台球踏凳，脚下抬升多少，凳脚就向下补多少。
        const h = rig.root.position.y - (p.level - 1) * RISE;
        holder.visible = !!site.height && h > 0.001;
        if (holder.visible) {
          objects[0].position.set(0, -h, 0);
          objects[0].scale.set(1, h / 0.384, 1);
        }
        return;
      }
      const weight = action === 'carry' ? basket : site?.center ? grip * propAmount(action, t) : grip;
      const step = action === 'billiards' && p.phase > 0.005;
      holder.visible = !!objects.length && (weight > 0.01 || step);
      if (!holder.visible) return;
      const left = rig.joint('HandL'),
        right = rig.joint('HandR'),
        center = left.clone().lerp(right, 0.5);
      const [a, b] = objects;
      for (const obj of objects) obj.scale.setScalar(Math.min(1, weight * 1.43));
      a.position.copy(center);
      a.rotation.set(0, 0, 0);
      if (site?.outing) return holdOuting(site, t, objects, left, right, center);
      switch (action) {
        case 'carry':
          a.position.z += 0.032;
          break;
        case 'curl':
          a.position.copy(rig.heldAt(1));
          b.position.copy(rig.heldAt(-1));
          break;
        case 'leaves': {
          const { approach, depart, visible } = mapleMotion(t);
          const flutter = approach + depart;
          a.visible = visible > 0;
          a.scale.multiplyScalar(visible);
          a.position.set(
            right.x - 0.118 * approach - 0.22 * depart + 0.077 * flutter * Math.sin(t * 7.8),
            right.y + 0.035 + 0.671 * approach - 0.321 * depart,
            right.z + 0.051 + 0.188 * flutter,
          );
          a.rotation.set(-0.34 + flutter * 0.67 * Math.sin(t * 8), 0.59 + flutter * 1.82, 0.32 * flutter);
          break;
        }
        case 'read':
        case 'readSeat':
          a.rotation.x = -0.418;
          a.position.z += 0.068;
          break;
        case 'noodles':
        case 'dine':
          a.position.copy(left);
          a.position.x -= 0.071;
          a.position.z += 0.072;
          b.position.copy(right);
          b.rotation.z = 0.2 + 0.28 * Math.sin(t * 2.51);
          break;
        case 'water': {
          const pour = site.center ? watering(t) : 0.5 + 0.5 * Math.sin(t * 2.357);
          a.rotation.x = 0.067 + 0.336 * pour;
          a.position.z += 0.041;
          // 壶嘴位置随手腕转动。水珠从黄铜莲蓬头出发，朝花盆方向作加速下落。
          const nozzle = new T.Vector3(0, 0.074, 0.306).applyQuaternion(a.quaternion).add(a.position);
          const depth = Math.hypot(site.center.x - p.x, site.center.z - p.z);
          const distance = Math.max(0.067, Math.min(0.46, depth - nozzle.z - 0.047));
          const fall = Math.max(0.079, nozzle.y - (site.kind === 'plant' ? 0.437 : 0.39));
          b.visible = pour > 0.408 && weight > 0.958;
          if (b.visible)
            for (const [i, drop] of b.children.entries()) {
              const u = (t * 3.18 + i * 0.381966) % 1;
              drop.position.set(
                nozzle.x + 0.018 * Math.sin(i * 1.62) * (1 + u),
                nozzle.y - fall * u * u,
                nozzle.z + u * distance + 0.009 * Math.cos(i * 3.3),
              );
              drop.rotation.x = -Math.atan2(distance, 0.02 + 2 * u * fall);
              // 椭球由单位球缩放而来。保留毫米级水珠尺寸，不能用可见度直接覆盖三个轴的半径。
              const k = Math.min(1, (pour - 0.408) * 3.86);
              drop.scale.set(0.007 * k, (0.01 + u * 0.006) * k, 0.007 * k);
            }
          break;
        }
        case 'paint': {
          const stroke = brushStroke(t);
          const line = new T.Vector3(stroke.x, stroke.y, stroke.z).sub(right);
          a.position.copy(right);
          a.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), line.normalize());
          b.position.copy(left);
          b.rotation.x = 0.34;
          break;
        }
        case 'billiards':
          a.position.copy(right);
          a.rotation.y = 0.061;
          a.visible = weight > 0.015;
          // 踏凳先抽出再站上去，停下后沿相反顺序收回。不跟随角色一同悬起。
          b.position.set(0, -(rig.root.position.y - (p.level - 1) * RISE), 0);
          b.scale.set(1, 1, smooth(p.phase / 0.25));
          break;
        case 'chalk':
          a.position.copy(right);
          a.rotation.y = -0.427;
          a.rotation.x = -1.33;
          break;
        case 'browse':
          a.position.copy(right);
          a.position.x -= 0.143;
          break;
        case 'notes':
        case 'keys':
        case 'write':
        case 'umbrella':
          a.position.copy(right);
          break;
        default:
          a.position.z += 0.043;
      }
    };
  }
  // 模板原型不直接挂在场景内，关闭插件时主动释放共享资产。
  function dispose() {
    const resources = new Set();
    for (const g of templates.values())
      g.traverse((m) => {
        if (m.geometry) resources.add(m.geometry);
        if (m.material) resources.add(m.material);
      });
    for (const item of resources) item.dispose();
    templates.clear();
  }
  return { attach, dispose };
}
