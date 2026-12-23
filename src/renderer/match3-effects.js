import { SIZE, ROW, COLUMN, AREA, DRAGON } from '../shared/match3.js';
import { drawMatch3PowerEffect } from './match3-power-fx.js';

// 横竖飞梭使用流星龙息，祝福使用魔法阵，徽章使用金焰。每种道具有对应的声音。
const powerStyles = {
  [ROW]: { kind: 'row', cue: 'breath' },
  [COLUMN]: { kind: 'column', cue: 'breath' },
  [AREA]: { kind: 'flame', cue: 'flame' },
  [DRAGON]: { kind: 'blessing', cue: 'blessing' },
};
const powerDuration = 840;
const powerLead = 390;
const waveDelay = 55;
const reducedLead = 200;

// 棋盘普通消除使用短星火，定位坐标与道具画布一致。
function matchSpark(x, y) {
  const element = document.createElement('span');
  element.className = 'match3-match-spark';
  element.style.left = x + 'px';
  element.style.top = y + 'px';
  return element;
}

// 所有触发共用一张透明画布。离开棋盘或换回放帧时，画布移除即结束下一帧绘制。
function playPowers(canvas, frames, width, height, reduced, lastWave) {
  if (width <= 0 || height <= 0) return;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(width * density));
  canvas.height = Math.max(1, Math.round(height * density));
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);

  // 减少动态效果时展示清晰的完整特效定格，仍能辨别方向和徽章爆破范围。
  if (reduced) {
    for (const frame of frames) drawMatch3PowerEffect(context, frame, .38);
    return;
  }

  const start = performance.now();
  // 使用实际时间而不是累计帧数，卡顿时也不会使回放与结算速度失步。
  const draw = now => {
    if (!canvas.isConnected) return;
    const elapsed = now - start;
    context.clearRect(0, 0, width, height);
    for (const frame of frames) {
      drawMatch3PowerEffect(context, frame, (elapsed - frame.delay) / powerDuration);
    }
    if (elapsed < powerDuration + lastWave) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

// 根据主进程传来的起点、实际命中格和波次创建当前效果，不再从棋子图案推导范围。
export function paintMatch3Effects(layer, tiles, round, reduced) {
  const box = layer.getBoundingClientRect();
  const bounds = { left: 0, top: 0, right: box.width, bottom: box.height };
  const cells = tiles.map(tile => {
    const rect = tile.getBoundingClientRect();
    return {
      x: rect.left - box.left + rect.width / 2,
      y: rect.top - box.top + rect.height / 2,
    };
  });
  const unit = cells[1].x - cells[0].x;
  layer.style.setProperty('--cell', unit + 'px');

  const cues = new Map();
  const powered = new Set();
  const blessed = new Set();
  let lastWave = 0;
  const frames = round.effects.map(({ piece, origin, hits, wave }) => {
    const { kind, cue } = powerStyles[piece];
    const delay = reduced ? 0 : Math.min(wave, 3) * waveDelay;
    lastWave = Math.max(lastWave, delay);
    if (!cues.has(cue)) cues.set(cue, delay);
    powered.add(origin);
    for (const hit of hits) powered.add(hit);

    // 两头像清盘时两个光源仍各有魔法阵，叠加的目标只绘制一次星芒。
    const targets = piece === DRAGON ? hits.filter(hit => !blessed.has(hit)) : hits;
    if (piece === DRAGON) {
      for (const hit of hits) blessed.add(hit);
    }
    return {
      kind, delay, origin: cells[origin], hits: targets.map(hit => cells[hit]),
      fullBoard: piece === DRAGON && hits.length === SIZE * SIZE, unit, bounds,
    };
  });

  const content = document.createDocumentFragment();
  let canvas = null;
  if (frames.length) {
    canvas = document.createElement('canvas');
    canvas.className = 'match3-power-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    content.append(canvas);
  }
  // 道具本身负责所有命中格的绘制，普通三连才添加短促的小星火。
  if (!reduced) {
    for (const index of round.cleared) {
      if (!powered.has(index)) {
        const { x, y } = cells[index];
        content.append(matchSpark(x, y));
      }
    }
  }
  layer.replaceChildren(content);
  if (canvas) playPowers(canvas, frames, box.width, box.height, reduced, lastWave);
  return { cues, lead: frames.length ? (reduced ? reducedLead : powerLead + lastWave) : 0 };
}
