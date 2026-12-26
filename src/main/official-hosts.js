// 旧版源码测试和升级夹具复用原始存档读写器。独立插件从不在主进程加载下载的代码。
export async function createOfficialHosts(store, directory) {
  if (store.channel) return new Map();
  const { Match3Host } = await import('../../plugins/match3/main/entry.js');
  const hosts = [new Match3Host(store, directory)];
  return new Map(hosts.map(host => [host.id, host]));
}
