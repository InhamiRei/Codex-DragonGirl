import * as T from '../vendor/three.module.min.js';
import { reducedMotion } from '../motion.js';

// 直接复用楼板的实际面层及梯井开孔。网格锚在世界坐标，扫光以视口中心为起点。
function paper() {
  return new T.ShaderMaterial({
    uniforms: { progress: { value: 1 }, aspect: { value: 1 } },
    vertexShader: `
      varying vec2 plan;
      varying vec3 clip;
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.0);
        plan = p.xz;
        gl_Position = projectionMatrix * viewMatrix * p;
        clip = gl_Position.xyw;
      }`,
    fragmentShader: `
      varying vec2 plan;
      varying vec3 clip;
      uniform float progress;
      uniform float aspect;
      float lines(vec2 p) {
        vec2 a = abs(fract(p + .5) - .5) / max(fwidth(p), vec2(.00001));
        return 1. - smoothstep(.13, .86, min(a.x, a.y));
      }
      void main() {
        float detail = 1. - smoothstep(.09, .20, max(fwidth(plan.x), fwidth(plan.y)) * 10.);
        vec2 ratio = vec2(aspect, 1.);
        float radius = length((clip.xy / clip.z) * ratio) / length(ratio);
        float edge = progress * 1.18 - radius;
        float reveal = .13 + .87 * smoothstep(-.08, .05, edge);
        float pulse = (1. - smoothstep(.0, .075, abs(edge))) * (1. - progress);
        vec3 base = mix(vec3(.98,.981,1.), vec3(.79,.81,.91), lines(plan * 10.) * detail * reveal);
        vec3 grid = mix(base, vec3(.64,.67,.81), lines(plan * 2.) * reveal);
        gl_FragColor = vec4(mix(grid,vec3(.63,.54,1.),pulse * .38),1.);
        #include <colorspace_fragment>
      }`,
  });
}

// 切换的是原节点的材质引用。整墙、玻璃、矮墙与家具仍在作者的楼层树上，不挪动或复制模型。
export function editBoard(surfaces) {
  const finishes = new Set(Object.values(surfaces)), grid = paper();
  const tint = (color, opacity) => new T.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false });
  const wall = tint('#65538d', 0.14), glass = tint('#4988a0', 0.065);
  const sill = tint('#594881', 0.42), rail = tint('#317b9b', 0.48);
  const original = new Map();
  let current, start, expanded;
  // 只恢复所指实墙的原材质；选择清空时回到原来的半透明板。
  function focus(id) {
    if (id === expanded?.id) return;
    expanded?.full.traverse(obj => {
      if (original.has(obj)) obj.material = wall;
    });
    expanded = id && current?.sections.find(part => part.id === id);
    expanded?.full.traverse(obj => {
      if (original.has(obj)) obj.material = original.get(obj);
    });
  }
  function use(root, material, test = () => true) {
    root.traverse((obj) => {
      if (!obj.isMesh || !test(obj.material)) return;
      original.set(obj, obj.material);
      obj.material = material;
    });
  }
  function clear() {
    expanded = null;
    for (const [mesh, material] of original) mesh.material = material;
    original.clear();
    current = null;
  }
  function show(house, animate) {
    if (house === current) return;
    clear();
    if (!house) return;
    current = house;
    use(house.slab, grid, (m) => finishes.has(m));
    for (const part of house.sections) {
      use(part.full, part.solid ? wall : glass);
      use(part.trim, part.solid ? sill : rail);
    }
    if (house.door) use(house.door.jamb, wall);
    start = animate && !reducedMotion() ? performance.now() : -Infinity;
  }
  // 只复用场景帧调度。动画不接管指针，首帧即可操作，完成后停止请求重绘。
  function advance(now, aspect) {
    if (!current) return false;
    const t = Math.min(1, Math.max(0, (now - start) / 300));
    grid.uniforms.progress.value = 1 - (1 - t) * (1 - t);
    grid.uniforms.aspect.value = aspect;
    wall.opacity = 0.14 + 0.35 * (1 - t);
    glass.opacity = 0.065 + 0.18 * (1 - t);
    return t < 1;
  }
  function dispose() {
    clear();
    for (const material of [grid, wall, glass, sill, rail]) material.dispose();
  }
  return { show, focus, advance, dispose };
}
