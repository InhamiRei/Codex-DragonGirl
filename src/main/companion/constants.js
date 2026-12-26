import { fileURLToPath } from 'node:url';

// 所有角色窗口共用固定来源与根路径，目录移动不改变预加载入口。
export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const ORIGIN = 'dragon://app';
export const RECT_KEYS = ['x', 'y', 'width', 'height'];
