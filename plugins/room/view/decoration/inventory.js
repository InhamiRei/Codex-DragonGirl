import { atlas } from './atlas.js';
import { pieces } from '../layout.js';
import { members } from './placement.js';
import { mountById, mountIds } from './mounts.js';
import { drawPrint } from '../prints.js';
import { random } from '../materials.js';

const types = {
  editSeats: 'bed guestBed chair bench sofa officeSeat loungeSeat stool deckChair swing pouf gymBench barSeat studyChair pianoSeat outdoorSofa chaise',
  editTables: 'bedside wardrobe desk shelf console table tea record deckTable locker nightBooks bar library writing roundTable',
  editPlay: 'scope dumbbells weights treadmill bike yoga poolTable cues ladder globe piano easel',
  editPlants: 'plant blossom citrus fern planter maple',
  editWalls: mountIds.join(' '),
};
const category = new Map();
for (const [key, list] of Object.entries(types)) for (const kind of list.split(' ')) category.set(kind, key);
const catalog = new Map();
const items = [...pieces, ...mountById.values()];
for (const piece of items) {
  if (!catalog.has(piece.kind)) catalog.set(piece.kind, []);
  catalog.get(piece.kind).push(piece);
}

function button(text) {
  const node = document.createElement('button');
  node.type = 'button';
  if (text) node.textContent = text;
  return node;
}

// 缩略图来自随包的本地模型图集。加载与绘制都不阻塞画布，不再同步读回 WebGL 像素。
const sheet = new Image();
sheet.decoding = 'async';
sheet.fetchPriority = 'low';
sheet.src = new URL('./furniture.webp', import.meta.url).href;
const decoded = sheet.decode().then(() => true, () => false);
// 墙画沿用原画芯与组内尺寸。只在创建卡片时画一次，不单独生成三维场景或读回像素。
function drawMount(c, piece) {
  c.translate(72, 48);
  c.fillStyle = '#443c4e';
  if (!piece.frames.length) {
    c.beginPath();
    c.arc(0, 0, 40, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#f8e8ce';
    c.beginPath();
    c.arc(0, 0, 34, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#443c4e';
    c.lineCap = 'round';
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(-14, -10);
    c.lineTo(0, 0);
    c.lineTo(19, -16);
    c.stroke();
    return;
  }
  const scale = Math.min(121 / piece.w, 78 / piece.h);
  c.scale(scale, scale);
  for (const [x, y, w, h, type] of piece.frames) {
    c.save();
    c.translate(x - w / 2, -y - h / 2);
    c.fillRect(-0.045, -0.045, w + 0.09, h + 0.09);
    c.scale(w / 512, h / 360);
    c.beginPath();
    c.rect(0, 0, 512, 360);
    c.clip();
    drawPrint(c, 512, 360, type, random(17));
    c.restore();
  }
}
function thumbnail(kind) {
  const canvas = document.createElement('canvas');
  const i = atlas.indexOf(kind), w = 144, h = 96;
  canvas.width = w;
  canvas.height = h;
  canvas.dataset.thumb = kind;
  canvas.setAttribute('aria-hidden', 'true');
  if (mountById.has(kind)) {
    drawMount(canvas.getContext('2d'), mountById.get(kind));
    canvas.dataset.ready = 'true';
    return canvas;
  }
  decoded.then((ok) => {
    if (!ok || i === -1) return;
    canvas.getContext('2d').drawImage(sheet, (i % 8) * w, Math.floor(i / 8) * h, w, h, 0, 0, w, h);
    canvas.dataset.ready = 'true';
  });
  return canvas;
}

export function inventory({ $, copy, canvas, choose, transfer }) {
  const drawer = $('room-drawer'), cards = $('room-cards'), variants = $('room-variants');
  const expand = $('room-expand'), stored = $('room-stored'), tabs = $('room-classes');
  const cached = new Map();
  let floors, selected, filter = 'editAll', onlyStock = false, expanded = false, open = null, press;
  const status = (id) => floors[id] ? floors[id] + 'F' : copy.editStock;
  const kindOf = (p) => category.get(p.kind) ?? 'editDetail';
  const count = (list) => list.filter((p) => !floors[p.id]).length;

  function closeList() {
    open = null;
    variants.hidden = true;
    variants.replaceChildren();
  }
  function pick(id) {
    closeList();
    choose(id, !floors[id]);
  }
  function details(kind) {
    if (open === kind) return closeList();
    open = kind;
    const close = button('×');
    close.setAttribute('aria-label', copy.editDismiss);
    close.onclick = closeList;
    variants.replaceChildren(close);
    for (const [i, { id }] of catalog.get(kind).entries()) {
      const item = button(copy.names[kind] + ' ' + (i + 1) + ' · ' + status(id));
      item.dataset.instance = id;
      if (!floors[id]) item.dataset.take = id;
      item.onclick = () => pick(id);
      variants.append(item);
    }
    variants.hidden = false;
    variants.scrollLeft = 0;
  }
  function mark() {
    for (const card of cards.querySelectorAll('[data-kind]')) {
      const active = catalog.get(card.dataset.kind).some((p) => p.id === selected);
      card.setAttribute('aria-pressed', String(active));
    }
  }
  // 每款只生成一张卡片。换层、筛选和收纳只更新数字与可拖出的实例。
  function cardFor(kind, list) {
    if (cached.has(kind)) return cached.get(kind);
    const card = button(), name = document.createElement('span'), badge = document.createElement('small');
    card.dataset.kind = kind;
    name.textContent = copy.names[kind];
    card.append(thumbnail(kind), name, badge);
    const paired = members(list[0].id).length > 1 || list[0].frames?.length > 1;
    if (paired) {
      const tag = document.createElement('em');
      tag.textContent = copy.editGroup;
      card.append(tag);
    }
    card.onclick = () => list.length === 1 ? pick(list[0].id) : details(kind);
    const parts = { card, name, badge, paired };
    cached.set(kind, parts);
    return parts;
  }
  function refresh(rewind = false) {
    closeList();
    const fragment = document.createDocumentFragment();
    const left = cards.scrollLeft, top = cards.scrollTop;
    const stock = count(items);
    stored.querySelector('b').textContent = String(stock);
    stored.setAttribute('aria-pressed', String(onlyStock));
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.filter === filter));
    // 已收纳的款式优先展示。全部摆出时只定位，不挪走别层的家具。
    const sorted = [...catalog].map(([kind, list]) => ({ kind, list, stock: count(list) }));
    sorted.sort((a, b) => Number(!!b.stock) - Number(!!a.stock));
    for (const { kind, list, stock } of sorted) {
      const available = stock && list.find((p) => !floors[p.id]);
      if ((onlyStock && !available) || (filter !== 'editAll' && kindOf(list[0]) !== filter)) continue;
      const { card, name, badge, paired } = cardFor(kind, list);
      if (available) card.dataset.take = available.id;
      else delete card.dataset.take;
      badge.textContent = list.length > 1 ? stock + '/' + list.length : status(list[0].id);
      card.setAttribute('aria-label', [name.textContent, list.length > 1 ? copy.editCount : '', badge.textContent,
        paired ? copy.editGroup : ''].filter(Boolean).join(' '));
      fragment.append(card);
    }
    if (!fragment.childNodes.length) {
      const text = document.createElement('span');
      text.textContent = copy.editEmpty;
      fragment.append(text);
    }
    cards.replaceChildren(fragment);
    cards.scrollLeft = rewind ? 0 : left;
    cards.scrollTop = rewind ? 0 : top;
    mark();
  }
  function resize() {
    drawer.dataset.expanded = String(expanded);
    expand.setAttribute('aria-expanded', String(expanded));
    expand.setAttribute('aria-label', expanded ? copy.editFold : copy.editExpand);
    tabs.hidden = !expanded;
  }
  expand.onclick = () => {
    expanded = !expanded;
    resize();
    if (!expanded) filter = 'editAll';
    refresh(true);
  };
  stored.onclick = () => {
    onlyStock = !onlyStock;
    filter = 'editAll';
    refresh(true);
  };
  for (const key of ['editAll', ...Object.keys(types), 'editDetail']) {
    const tab = button(copy[key]);
    tab.dataset.filter = key;
    tab.onclick = () => {
      filter = key;
      refresh(true);
    };
    tabs.append(tab);
  }
  cards.onwheel = (e) => {
    if (expanded || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    cards.scrollLeft += e.deltaY;
    e.preventDefault();
  };
  // 卡片本身保留滚动、点击和键盘操作。指针确实进入画布后才把捕获交给原拖放控制器。
  drawer.onpointerdown = (e) => {
    const item = e.target.closest('[data-take]');
    if (!item || e.button !== 0 || !e.isPrimary) return;
    press = { id: item.dataset.take, pointer: e.pointerId };
    item.setPointerCapture(e.pointerId);
  };
  drawer.onpointermove = (e) => {
    if (!press || press.pointer !== e.pointerId || !(e.buttons & 1)) return;
    if (document.elementFromPoint(e.clientX, e.clientY) !== canvas) return;
    const { id } = press;
    press = null;
    transfer(id, e);
    closeList();
  };
  drawer.onpointerup = drawer.onpointercancel = drawer.onlostpointercapture = () => { press = null; };
  // 卡片捕获期间松在操作区，浏览器仍会给卡片补发 click。不要把取消当成取出。
  drawer.addEventListener('click', (e) => {
    const item = e.target.closest('[data-take]');
    if (item && e.detail && !item.contains(document.elementFromPoint(e.clientX, e.clientY))) e.stopPropagation();
  }, true);
  function render(state) {
    if (!state || state.real) {
      closeList();
      press = null;
      if (!state) {
        floors = null;
        onlyStock = expanded = false;
        filter = 'editAll';
      }
      return;
    }
    const first = !floors, changed = floors !== state.floors, focus = selected !== state.selected;
    floors = state.floors;
    selected = state.selected;
    if (first) resize();
    if (changed) refresh(first);
    else if (focus) {
      closeList();
      mark();
    }
  }
  return { render, closeList, get open() { return !!open; } };
}
