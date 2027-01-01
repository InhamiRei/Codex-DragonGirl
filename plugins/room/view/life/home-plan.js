import { entrance, flights, pieces } from '../layout.js';
import { homeNavigator, returnStops, stairLanding, stairPath } from './home.js';
import { point } from './routes.js';
import { fittings, stations } from './stations.js';
import { defaultMounts, mountById, mountLevel } from '../decoration/mounts.js';

const sites = [...pieces, ...fittings];
const platforms = flights.flatMap((f) => {
  const path = stairPath(f, true);
  return [stairLanding(path[0]), stairLanding(path.at(-1))];
});

// 网格只保留与本层楼梯连通的区域。A* 会把不可达终点吸到附近，故必经点直接验格。
function passages(nav) {
  const errors = [];
  const ground = nav.grid(1);
  const door = [entrance.landing, entrance.host, entrance.unlock, entrance.inside];
  // 楼梯口的空地本身也能站人，必须还能走出楼梯间，到达室内。
  const west = flights[0].x - flights[0].width;
  const indoors = (level) => nav.grid(level).nearest(point(west, 1, level), Infinity,
    (v) => v.x < west && v.z > -0.91 && v.z < 3.36);
  if (!door.every((xz) => ground.valid(point(...xz))) || !indoors(1) || returnStops(ground, 4).length < 4)
    errors.push('entrance');
  // 与 homeNavigator 的两端平台一致，楼梯本身由逐级踏面接管。
  if (!platforms.every((p) => nav.grid(p.level).valid(p)) || !flights.every((f) => indoors(f.to)))
    errors.push('stairs');
  return errors;
}

// 草稿可继续原地编辑。检查结果独立持有坐标，不让后续拖动改写导航依据。
export function inspectHome(layout, floors = {}, previous, mounts = defaultMounts()) {
  layout = structuredClone(layout);
  floors = { ...floors };
  mounts = structuredClone(mounts);
  const nav = homeNavigator(layout, floors, previous);
  const find = stations(layout, nav, floors, mounts);
  const errors = passages(nav);
  const warnings = [];
  for (const { id, level } of sites) {
    const hanging = mountById.has(id);
    const floor = hanging ? mountLevel(mounts[id]) : floors[id] ?? level;
    if (!floor) continue;
    const same = !hanging && previous?.warnings && previous.nav.grid(floor) === nav.grid(floor);
    if (same ? previous.warnings.includes(id) : !find(id)) warnings.push(id);
  }
  return { layout, floors, mounts, nav, find, errors, warnings };
}
