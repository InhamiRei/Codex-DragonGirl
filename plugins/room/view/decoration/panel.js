import { placedOn, members, displayFloors } from './placement.js';
import { mountById } from './mounts.js';
import { inventory } from './inventory.js';
import { itemById } from '../layout.js';
import { decorationFeedback } from './feedback.js';

// 下拉框按当前楼层列出实际家具，卡片则按全屋同款归类。编号始终来自实例。
function listFurniture(choice, state, copy) {
  const pieces = placedOn(state.floors, state.level), counts = new Map(), seen = new Map();
  for (const piece of mountById.values()) if (state.floors[piece.id] === state.level) pieces.push(piece);
  for (const { kind } of pieces) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  choice.replaceChildren(new Option(copy.editPick, ''));
  for (const { id, kind } of pieces) {
    const count = (seen.get(kind) ?? 0) + 1;
    seen.set(kind, count);
    const suffix = counts.get(kind) > 1 ? ' ' + count : '';
    choice.add(new Option(copy.names[kind] + suffix, id));
  }
}

export function decorationPanel({ $, copy, canvas, enter, exit, run, locate, transfer, trial }) {
  const entry = $('room-edit'), leave = $('room-edit-exit'), note = $('room-edit-note'), view = $('room-view');
  const panel = $('room-edit-panel'), choice = $('room-piece'), hint = $('room-edit-state');
  const levels = $('floors'), transferLabel = $('room-transfer');
  const bulk = $('room-bulk'), dialog = $('room-confirm'), options = $('room-operations');
  const accept = $('room-accept'), dismiss = $('room-dismiss'), question = dialog.querySelector('p');
  const actions = {};
  let previous, shortcuts, label, batch, source;
  const feedback = decorationFeedback({ $, copy, trial, locate, run, state: () => previous });
  const shelf = inventory({
    $, copy, canvas, transfer,
    choose: (id, stored) => {
      if (stored) command('take', id);
      else locate(id);
    },
  });
  function command(action, id) {
    shelf.closeList();
    run(action, id);
    if (!panel.hidden) canvas.focus({ preventScroll: true });
  }
  entry.onclick = () => enter();
  leave.onclick = () => exit('keep');
  $('room-apply').onclick = () => exit('apply');
  view.onclick = () => command('view');
  choice.onchange = () => {
    if (mountById.has(choice.value)) locate(choice.value);
    else command('select', choice.value || null);
  };
  for (const button of panel.querySelectorAll('[data-edit-action]')) {
    const action = button.dataset.editAction;
    actions[action] = button;
    button.onclick = () => command(action);
  }
  // 清空一层和恢复全屋都要先选操作、再明确确认。原生对话框阻断背景输入。
  bulk.onclick = () => {
    shelf.closeList();
    batch = null;
    $('room-confirm-title').textContent = copy.editBulk;
    options.hidden = false;
    question.hidden = accept.hidden = true;
    dialog.showModal();
    dismiss.focus();
  };
  for (const button of options.children) button.onclick = () => {
    batch = button.dataset.batch;
    $('room-confirm-title').textContent = button.textContent;
    question.textContent = batch === 'discard' ? copy.draftConfirm : copy.editConfirm;
    options.hidden = true;
    question.hidden = accept.hidden = false;
    dismiss.focus();
  };
  dismiss.onclick = () => dialog.close();
  accept.onclick = () => {
    dialog.close();
    if (batch === 'discard') exit('discard');
    else if (batch) command(batch);
  };
  function keyboard(e) {
    if (dialog.open || $('room-review').open) return true;
    if (shelf.open && e.key === 'Escape') {
      e.preventDefault();
      shelf.closeList();
      canvas.focus({ preventScroll: true });
      return true;
    }
    return false;
  }
  function dropAt(x, y) {
    // 捕获期间事件目标仍是画布，按实际叠放顺序识别抽屉、同款浮层和工具条。
    const under = document.elementFromPoint(x, y);
    if ($('room-drawer').contains(under)) return 'store';
    return under === canvas ? 'place' : 'cancel';
  }
  // 顶栏沿用原楼层按钮，当前层始终保留选中样式。退出或预览时恢复浏览语义。
  function destinations(state) {
    const id = state?.real ? null : state?.selected;
    const group = id && (members(id).length > 1 || mountById.get(id)?.frames.length > 1);
    const text = id ? (group ? copy.editTransferGroup : copy.editTransfer) : '';
    transferLabel.hidden = !id;
    transferLabel.textContent = text;
    levels.setAttribute('aria-label', text || copy.floors);
    for (const button of levels.children) {
      const floor = +button.dataset.level;
      if (!floor) continue;
      const target = !!id && floor !== state.level;
      const label = copy[button.dataset.label];
      button.toggleAttribute('data-transfer', target);
      button.setAttribute('aria-label', target ? text + ' ' + label : label);
    }
  }
  function render(state) {
    if (state) {
      const floors = source === state.floors && previous?.mounts === state.mounts ?
        previous.floors : displayFloors(state.floors, state.mounts);
      source = state.floors;
      state = { ...state, floors };
    }
    shelf.render(state);
    if (state?.level !== previous?.level || state?.real !== previous?.real ||
        state?.selected !== previous?.selected) destinations(state);
    if (!state) {
      if (panel.hidden) return;
      if (dialog.open) dialog.close();
      previous = null;
      source = null;
      panel.hidden = leave.hidden = note.hidden = view.hidden = $('room-apply').hidden = true;
      delete panel.dataset.preview;
      canvas.setAttribute('aria-label', label);
      if (shortcuts) canvas.setAttribute('aria-keyshortcuts', shortcuts);
      else canvas.removeAttribute('aria-keyshortcuts');
      return;
    }
    if (panel.hidden) {
      shortcuts = canvas.getAttribute('aria-keyshortcuts');
      label = canvas.getAttribute('aria-label') ?? copy.help;
      panel.hidden = leave.hidden = note.hidden = view.hidden = $('room-apply').hidden = false;
    }
    const wall = mountById.has(state.selected);
    if (state.real !== previous?.real || wall !== mountById.has(previous?.selected)) {
      panel.dataset.preview = String(state.real);
      view.setAttribute('aria-pressed', String(state.real));
      const text = state.real ? copy.editGrid : copy.editReal;
      view.querySelector('span').textContent = text;
      view.setAttribute('aria-label', text);
      note.querySelector('strong').textContent = state.real ? copy.editReal : copy.editEntry;
      canvas.setAttribute('aria-label', state.real ? copy.editReal : wall ? copy.wallNudge : copy.editHint);
      canvas.setAttribute('aria-keyshortcuts', state.real ? 'Escape' :
        (wall ? '' : 'R ') + 'Delete ArrowUp ArrowDown ArrowLeft ArrowRight Control+Z Control+Y Escape');
    }
    if (state.level !== previous?.level || state.floors !== previous?.floors) listFurniture(choice, state, copy);
    previous = state;
    const { selected, moving, valid, canUndo, canRedo } = state;
    // 跨层搬运时归属仍在原层，只将占位提示改为手里拿着的家具。
    choice.options[0].text = moving && state.floors[selected] !== state.level
      ? copy.names[wall ? selected : itemById.get(selected).kind] : copy.editPick;
    choice.value = selected && state.floors[selected] === state.level ? selected : '';
    actions.move.hidden = moving;
    actions.cancel.hidden = !moving;
    actions.move.disabled = !selected;
    actions.rotate.hidden = wall;
    actions.rotate.disabled = wall || !selected;
    actions.store.disabled = !selected || moving;
    actions.undo.disabled = !canUndo;
    actions.redo.disabled = !canRedo;
    actions.snap.setAttribute('aria-pressed', String(state.snap));
    bulk.disabled = moving;
    $('room-apply').disabled = moving;
    const group = selected && members(selected).length > 1;
    const message = state.wallHint === 'top' ? copy.wallTop : state.wallHint === 'noWall' ? copy.wallNone :
      state.wallHint === 'aim' ? copy.wallAim :
      wall && moving ? (valid ? copy.wallPlace : copy.wallBlocked) :
      wall && !state.warning ? copy.wallNudge :
      moving ? (valid ? copy.editPlace : copy.blocked) :
      state.warning ? copy.editWarnings : selected ? copy.editNudge : copy.editSelect;
    hint.textContent = group ? copy.editGroup + ' · ' + message : message;
    hint.toggleAttribute('data-wall', wall);
    hint.toggleAttribute('data-blocked', moving && !valid && !state.wallHint);
    hint.toggleAttribute('data-warning', state.warning);
  }
  return { render, dropAt, keyboard, ...feedback };
}
