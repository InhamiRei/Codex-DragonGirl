import { smooth } from './movement.js';

// 抬起、停留和放下。动作与机件都只读取当前时刻，暂停或反向收势不会累积偏移。
export const rise = (t, start, duration) => smooth((t - start) / duration);
export const beat = (t, a, b, c, d) => rise(t, a, b - a) * (1 - rise(t, c, d - c));

// 点击转身和手部动作共用接触时段，避免暂停在手还搭着家具的那一帧。
export const lightTouch = t => 1 - rise(t, 0.13, 0.58);
export const curtainGrip = t => 1 - rise(t, 0.65, 0.48);
export const recordCue = t => beat(t, 0, 0.23, 0.53, 0.91);
