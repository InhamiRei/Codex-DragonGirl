import path from 'node:path';
import { officialResources } from '../core/official-plugins.js';

// 自定义协议允许界面、共享模块、角色素材和注册的官方插件资源，并拒绝编码后的路径穿越。
export function resolveResourcePath(root, address) {
  try {
    const base = path.resolve(root);
    const url = new URL(address);
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (
      url.protocol !== 'dragon:' ||
      url.hostname !== 'app' ||
      relative.includes('\\') ||
      relative.split('/').some((segment) => segment === '..' || segment === '.')
    )
      return null;
    if (!officialResources.has(relative) &&
        !/^locales\/zh-CN\.json$/.test(relative) && !/^(src\/(renderer|shared)\/|assets\/characters\/)/.test(relative)) return null;
    const resolved = path.resolve(base, relative);
    return resolved.startsWith(base + path.sep) ? resolved : null;
  } catch {
    return null;
  }
}
