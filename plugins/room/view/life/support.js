// 支撑面用家具的局部坐标（米）。翻转或移层只变换整件家具。
export const bench = { hipZ: 0.37, seat: 0.662, angle: 0.076, foot: 0.599 };
export function benchTop(z) {
  return bench.seat + (bench.hipZ - z) * Math.tan(bench.angle);
}

// 蛋椅的前缘是弧面，坐在前侧低于垫顶，给小腿留出自然下垂的位置。
export const cradle = { y: 1.222, z: 0.036, seat: 0.824, hipZ: 0.374 };
export function swingPose(t, weight) {
  const swing = 0.086 * weight * Math.sin(1.84 * t);
  return { pitch: -swing * 0.754, z: cradle.z + swing * 0.72, y: cradle.y + swing * swing * 0.31 };
}
