import { Match3Host } from '../../plugins/match3/main/entry.js';

// 官方交互入口只能由源码注册，所有实例随同一个插件管理器启停。
export function createOfficialHosts(store, directory) {
  const hosts = [new Match3Host(store, directory)];
  return new Map(hosts.map(host => [host.id, host]));
}
