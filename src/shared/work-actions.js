// 同一组动作名供菜单、主进程和角色页使用，不传递会话内容。
export const WORK_ACTIONS = Object.freeze(['thinking', 'typing', 'waiting', 'celebrate']);
export const isWorkAction = name => WORK_ACTIONS.includes(name);

export function automaticWorkAction(layout) {
  if (layout?.appearance?.settings?.typingEnabled === false) return '';
  if (layout?.mail?.count) return 'waiting';
  if (!layout?.working) return '';
  return layout.workPhase === 'thinking' ? 'thinking' : 'typing';
}
