import { createEditor } from './editor.js';
import { inspectHome } from '../life/home-plan.js';
import { furniturePairs, pairAligned, pieces } from '../layout.js';
import { defaultMounts } from './mounts.js';
import { displayFloors, sameMounts } from './placement.js';

// 重新进入已改造的住宅也应能检查遗留问题。默认新屋无需在入场时创建楼上导航。
function customized({ layout, floors, mounts }) {
  return !sameMounts(mounts, defaultMounts()) || pieces.some(({ id, x, z, r, level }) => {
    const pose = layout[id];
    return floors[id] !== level || pose[0] !== x || pose[1] !== z || pose[2] !== r;
  });
}

// 编辑、住宅诊断和保存的交接点。指针预览只交给编辑器，昂贵的规划推迟到落位后。
export function decorationSession({ store, panel, scene, canvas, level, notice, close, available, prepare, initialPlan }) {
  let timer, plan = initialPlan, checked, closed = false, busy = false, revision = 0;
  const home = store.current;
  const editor = createEditor({
    scene, canvas, level, ...home, notice, dropAt: panel.dropAt,
    change: panel.render, checkpoint, exit: leave,
  });
  panel.render(editor.state());
  panel.saved(home.draft ? 'draftSaved' : 'editReset');
  if (home.draft || customized(home)) scheduleCheck();

  function inspect() {
    clearTimeout(timer);
    const { layout, floors, mounts } = editor.snapshot();
    if (layout !== checked?.layout || floors !== checked?.floors || mounts !== checked?.mounts) {
      plan = inspectHome(layout, floors, plan, mounts);
      checked = { layout, floors, mounts };
      const { warnings, errors } = plan;
      editor.diagnostics(warnings);
      const unaligned = furniturePairs.filter((pair) => floors[pair[0]] && !pairAligned(pair, layout));
      panel.report({ warnings, errors, floors: displayFloors(floors, mounts), unaligned });
    }
    return plan;
  }
  function scheduleCheck() {
    clearTimeout(timer);
    panel.report(null);
    timer = setTimeout(function check() {
      if (!closed && !busy) {
        if (editor.state().moving) {
          timer = setTimeout(check, 180);
          return;
        }
        try { inspect(); } catch { notice('checkFailed', true); }
      }
    }, 180);
  }
  function checkpoint(value, levelOnly) {
    const saving = store.checkpoint(value, levelOnly);
    if (!saving) return;
    const id = ++revision;
    panel.saved('draftSaving');
    if (!levelOnly) scheduleCheck();
    saving.then((ok) => {
      if (closed || busy || id !== revision) return;
      panel.saved(ok ? (store.current.draft ? 'draftSaved' : 'editReset') : 'draftFailed');
    });
  }
  function dispose() {
    closed = true;
    clearTimeout(timer);
    panel.lock(false);
    panel.report(null);
    editor.dispose(store.current);
    plan = null;
  }
  // 主动退出也核对最后一次保存，失败时仍能在原地继续编辑、重试或放弃。
  async function leave(mode = 'keep') {
    if (busy || closed || !available()) return;
    const state = editor.state();
    if (mode === 'apply' && state.moving) return notice('editPlace', true);
    editor.cancel();
    let candidate, trial = null;
    try {
      if (mode === 'apply' && store.current.draft) {
        candidate = inspect();
        if (candidate.errors.length) return panel.review();
        if (state.selected && candidate.find(state.selected)) trial = state.selected;
      }
      busy = true;
      panel.lock(true);
      panel.saved('draftSaving');
      let ok;
      if (candidate) ok = await store.apply(candidate, prepare(candidate));
      else if (mode === 'discard') ok = await store.discard();
      else ok = await store.save();
      if (closed) return;
      if (ok) close(candidate ? 'applied' : mode, trial);
      else panel.saved('draftFailed');
    } catch {
      if (!closed) {
        panel.saved('draftFailed');
        notice('checkFailed', true);
      }
    } finally {
      busy = false;
      if (!closed) panel.lock(false);
    }
  }
  return { ...editor, dispose, leave, get busy() { return busy; }, get dragging() { return editor.dragging; } };
}
