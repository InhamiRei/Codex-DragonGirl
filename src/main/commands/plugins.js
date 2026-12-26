import { locale } from '../../shared/i18n.js';
import { dialog, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

// 导出离线模板并在本机选择 ZIP，路径只来自系统对话框。
export async function pluginsCommand(dashboard, command, value) {
  // 保存到新目录并生成不同的社区标识，避免误把示例当成已有插件更新。
  if (command === 'plugins' && value?.action === 'kit') {
    const result = await dialog.showOpenDialog(dashboard.window, { properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || dashboard.stopping) return false;
    const folder = await fs.mkdtemp(path.join(result.filePaths[0], 'DragonGirl-Plugins-'));
    for (const relative of ['docs/plugins', ...(dashboard.plugins.updater ? [] : ['plugins/water/package'])])
      await fs.cp(path.join(ROOT, relative), path.join(folder, relative), { recursive: true });
    // 每套模板各自生成新标识，用户可并行导入多次导出的示例。
    for (const name of ['eye-break', 'focus', 'character']) {
      const relative = path.join('examples/plugins', name);
      await fs.cp(path.join(ROOT, relative), path.join(folder, relative), { recursive: true });
      const sample = path.join(folder, relative, 'manifest.json');
      const manifest = JSON.parse(await fs.readFile(sample, 'utf8'));
      manifest.id = 'example.' + name + '-' + randomBytes(4).toString('hex');
      await fs.writeFile(sample, JSON.stringify(manifest, null, 2) + '\n');
    }
    // 海外用户直接看到英文指南，中文界面打开中文指南，两份文档都随模板导出。
    shell.showItemInFolder(path.join(folder, 'docs/plugins', locale.startsWith('zh-') ? 'README.md' : 'README.en.md'));
    return true;
  }
  // 只有本机文件选择器能提供 ZIP 路径，渲染页不能传入任意路径。
  if (command === 'plugins' && value?.action === 'choose') {
    const owner = dashboard.window;
    const chosen = await dialog.showOpenDialog(owner, { properties: ['openFile'], filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (chosen.canceled || owner !== dashboard.window || dashboard.stopping) return null;
    const result = await dashboard.plugins.previewZip(chosen.filePaths[0]);
    if (owner === dashboard.window && !dashboard.stopping) return result;
    dashboard.plugins.discard(result.token);
    return null;
  }
  if (command === 'plugins') return dashboard.plugins.command(value?.action, value);
}
