import { itemById } from '../layout.js';
import { fittings } from '../life/stations.js';

// 诊断只依赖站点编号和归属。查看问题不会提前改动居民，也不保留导航网格。
export function decorationFeedback({ $, copy, trial, locate, state, run }) {
  const entry = $('room-edit'), note = $('room-edit-note').querySelector('[data-text="editReset"]');
  const alert = $('room-alert'), dialog = $('room-review'), list = dialog.querySelector('div');
  const tryItem = $('room-trial'), discard = document.querySelector('[data-batch="discard"]');
  const name = (id) => copy.names[itemById.get(id)?.kind ?? id] ?? copy[id] ??
    (id.startsWith('curtain') ? copy.curtain : copy.editWarnings);
  let trialTimer;
  function resume(hasDraft) {
    entry.toggleAttribute('data-draft', hasDraft);
    entry.querySelector('span').textContent = hasDraft ? copy.editResume : copy.editTry;
    entry.setAttribute('aria-label', hasDraft ? copy.editResume : copy.editEntry);
  }
  function saved(key) {
    note.textContent = copy[key];
    note.toggleAttribute('data-error', key === 'draftFailed');
    discard.hidden = key === 'editReset';
  }
  function lock(on) {
    $('scene-bar').inert = $('scene').inert = on;
  }
  function offerTrial(id) {
    clearTimeout(trialTimer);
    tryItem.hidden = !id;
    tryItem.onclick = null;
    if (!id) return;
    tryItem.textContent = copy.editTrial + ' · ' + name(id);
    tryItem.onclick = () => {
      offerTrial(null);
      trial(id);
    };
    trialTimer = setTimeout(() => offerTrial(null), 16000);
  }
  function review() {
    if (!alert.hidden && !dialog.open) dialog.showModal();
  }
  alert.onclick = review;
  function report(plan) {
    if (dialog.open) dialog.close();
    list.replaceChildren();
    alert.hidden = !plan || !(plan.errors.length || plan.warnings.length);
    if (alert.hidden) return;
    const blocked = !!plan.errors.length;
    const text = blocked ? copy.editPassage : copy.editWarnings + ' · ' + plan.warnings.length;
    alert.toggleAttribute('data-blocked', blocked);
    alert.textContent = text;
    $('room-review-title').textContent = text;
    function row(message) {
      const p = document.createElement('p');
      p.textContent = message;
      list.append(p);
    }
    for (const code of plan.errors) row(code === 'stairs' ? copy.editStairs : copy.editDoor);
    if (!plan.warnings.length) return;
    row(copy.editExplain);
    const labels = new Map();
    function select(id) {
      dialog.close();
      if (state()?.real) run('view');
      locate(id);
    }
    for (const [root, chair] of plan.unaligned) {
      const b = document.createElement('button');
      b.dataset.align = root;
      b.textContent = plan.floors[root] + 'F · ' + name(root) + ' + ' + name(chair);
      const tip = document.createElement('small');
      tip.textContent = copy.editAlign;
      b.append(tip);
      b.onclick = () => {
        select(root);
        run('align');
      };
      list.append(b);
    }
    for (const id of plan.warnings) {
      if (plan.unaligned.some((pair) => pair.includes(id))) continue;
      const floor = plan.floors[id] ?? fittings.find((s) => s.id === id)?.level;
      const title = floor + 'F · ' + name(id);
      const n = (labels.get(title) ?? 0) + 1;
      labels.set(title, n);
      const b = document.createElement('button');
      b.dataset.site = id;
      b.textContent = title + (n > 1 ? ' ' + n : '');
      const tip = document.createElement('small');
      tip.textContent = id === 'bar' || id === 'table' ? copy.editSeatHint :
        itemById.get(id)?.kind === 'ladder' ? copy.editReachHint : copy.editSpaceHint;
      b.append(tip);
      b.disabled = !plan.floors[id];
      b.onclick = () => select(id);
      list.append(b);
    }
  }
  return { lock, saved, resume, offerTrial, report, review };
}
