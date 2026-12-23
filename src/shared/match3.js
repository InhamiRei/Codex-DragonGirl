// 只有四色宝石参与配色。道具使用独立编号，不作为第五种颜色随机掉落。
export const PIECES = ['red-heart', 'gold-seal', 'blue-star', 'green-tail'];
export const SIZE = 8;
export const GAME_VERSION = 3;
const COLORS = PIECES.length;
const COUNT = SIZE * SIZE;
export const ROW = COLORS;
export const COLUMN = COLORS + 1;
export const AREA = COLORS + 2;
export const DRAGON = COLORS + 3;

// 新关卡的目标值独立于历史累计得分，最高难度固定在 8000 分。
export function levelTarget(level) {
  return Math.min(8000, 2500 + (level - 1) * 300);
}

// 本关进度可独立重玩，累计得分只用于显示和记录。
export function levelProgress({ level, points }) {
  return { level, completed: level - 1, points, target: levelTarget(level) };
}

// 旧版分数按当时的过关规则还原关数，再换算到新版同等的本关进度比例。
function legacyProgress(score) {
  let completed = 0;
  let target = 500;
  let points = score;
  while (target < 1500 && points >= target) {
    points -= target;
    completed++;
    target += 100;
  }
  // 一次连消可以跨越多关，超出的分数继续计入新一关。
  completed += Math.floor(points / target);
  return { level: completed + 1, completed, points: points % target, target };
}

// 每轮实际得分计入本关，超出的部分顺延至下一关。
function advanceProgress(level, points, gain) {
  points += gain;
  while (points >= levelTarget(level)) {
    points -= levelTarget(level);
    level++;
  }
  return { level, points };
}

// 连消仍有奖励，单颗基础 3 分且倍率最高为 3，限制长连锁的得分增长。
export function roundScore(cleared, index) {
  return cleared * 3 * Math.min(index + 1, 3);
}

// 飞梭和徽章既可原地点击，也可移动到邻格触发。龙娘头像通过交换选择颜色。
export function canActivate(piece) {
  return piece === ROW || piece === COLUMN || piece === AREA;
}

// 横向不能从行尾跨到下一行；外部命令只允许两个有效格子。
export function adjacent(first, second) {
  if (![first, second].every(index => Number.isInteger(index) && index >= 0 && index < COUNT)) return false;
  const distance = Math.abs(first - second);
  return distance === SIZE || (distance === 1 && Math.floor(first / SIZE) === Math.floor(second / SIZE));
}

// 扫描横竖两个方向，记录每条连续的同色线及其延伸方向。
function lines(board) {
  const found = [];
  for (const step of [1, SIZE]) {
    for (let line = 0; line < SIZE; line++) {
      const start = step === 1 ? line * SIZE : line;
      let offset = 0;
      while (offset < SIZE) {
        const first = start + step * offset;
        const shade = board[first];
        const cells = [first];
        offset++;
        while (offset < SIZE && shade < COLORS && board[start + step * offset] === shade) {
          cells.push(start + step * offset);
          offset++;
        }
        if (cells.length >= 3) found.push({ cells, step });
      }
    }
  }
  return found;
}

// 临时交换后只需检查两个落点附近的三连，查找提示时不改变原棋局。
export function canSwap(board, first, second) {
  if (!adjacent(first, second)) return false;
  if (board[first] >= ROW || board[second] >= ROW) return true;
  if (board[first] === board[second]) return false;
  for (const [target, source] of [[first, second], [second, first]]) {
    const shade = board[source];
    for (const step of [1, SIZE]) {
      let length = 1;
      for (const delta of [step, -step]) {
        let index = target;
        while (index + delta !== source && adjacent(index, index + delta) && board[index + delta] === shade) {
          index += delta;
          length++;
        }
      }
      if (length >= 3) return true;
    }
  }
  return false;
}

// 每对相邻棋子只查一次，开局、续玩与洗牌共用同一可玩性判断。
export function findMove(board) {
  for (let index = 0; index < COUNT; index++) {
    for (const neighbor of [index + 1, index + SIZE]) {
      if (canSwap(board, index, neighbor)) return [index, neighbor];
    }
  }
  return null;
}

// 按行布置时只需要检查左侧和上方。道具没有普通颜色，不会构成三连。
function fits(board, index, piece) {
  if (piece >= ROW) return true;
  if (index % SIZE >= 2 && board[index - 1] === piece && board[index - 2] === piece) return false;
  return index < SIZE * 2 || board[index - SIZE] !== piece || board[index - SIZE * 2] !== piece;
}

// 旧局迁移时尽量沿用原色，不合适再从其余可选颜色中挑选。
function nextColor(board, random, preferred) {
  const choices = PIECES.map((_, shade) => shade).filter(shade => fits(board, board.length, shade));
  return choices.includes(preferred) ? preferred : choices[Math.floor(random() * choices.length)];
}

// 开局避开自然三连，遇到没有可行交换的棋盘再洗牌。
export function newGame(random = Math.random) {
  const board = [];
  while (board.length < COUNT) board.push(nextColor(board, random));
  return { version: GAME_VERSION, score: 0, level: 1, points: 0, board: findMove(board) ? board : shuffle(board, random) };
}

// 重玩当前关只生成全新棋盘并重置本关进度，历史总分与当前关数继续保留。
export function restartLevel(game, random = Math.random) {
  return { ...newGame(random), score: game.score, level: game.level };
}

// 四色棋盘直接随机打散很容易出现三连，逐格从剩余棋子中选择，尽量保留每种数量。
export function shuffle(board, random = Math.random) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const remaining = [...board];
    const shuffled = [];
    while (remaining.length) {
      const start = Math.floor(random() * remaining.length);
      let offset = 0;
      while (offset < remaining.length && !fits(shuffled, shuffled.length, remaining[(start + offset) % remaining.length])) offset++;
      if (offset === remaining.length) break;
      shuffled.push(remaining.splice((start + offset) % remaining.length, 1)[0]);
    }
    if (shuffled.length === COUNT && findMove(shuffled)) return shuffled;
  }
  // 极端分布或恒定随机源下使用四色交错盘兜底，保留原有道具。
  return board.map((piece, index) => {
    const row = Math.floor(index / SIZE);
    return piece >= ROW ? piece : (row + index) % 2 + (row % 4 >= 2 ? 2 : 0);
  });
}

// 先检查存档大小和数字边界，再按版本解释格子编号。
function validData(game, maxPiece) {
  return Number.isSafeInteger(game.score) && game.score >= 0 &&
    Array.isArray(game.board) && game.board.length === COUNT &&
    game.board.every(piece => Number.isInteger(piece) && piece >= 0 && piece <= maxPiece);
}

// 存档必须是一张已结算、还有下一步的完整棋盘。
export function validGame(game) {
  return game?.version === GAME_VERSION && validData(game, DRAGON) &&
    Number.isSafeInteger(game.level) && game.level >= 1 && game.level <= Math.floor(game.score / 500) + 1 &&
    Number.isSafeInteger(game.points) && game.points >= 0 && game.points < levelTarget(game.level) &&
    !lines(game.board).length && !!findMove(game.board);
}

// 第一版转换六色棋子，第二版直接保留棋盘；两种旧档都保留累计分数、关数与过关比例。
export function migrateGame(saved, random = Math.random) {
  if (![1, 2].includes(saved?.version) || !validData(saved, saved.version === 1 ? 24 : DRAGON)) return null;
  let board = [...saved.board];
  if (saved.version === 1) {
    board = [];
    const palette = [null, null, 0, 2, 3, 1];
    const powers = [ROW, COLUMN, AREA, DRAGON];
    for (const piece of saved.board) {
      if (piece < 6) board.push(nextColor(board, random, palette[piece]));
      else board.push(powers[Math.floor(piece / 6) - 1]);
    }
    if (!findMove(board)) board = shuffle(board, random);
  } else if (lines(board).length || !findMove(board)) {
    return null;
  }
  const previous = legacyProgress(saved.score);
  const level = previous.level;
  const points = Math.floor(previous.points * levelTarget(level) / previous.target);
  return { version: GAME_VERSION, score: saved.score, level, points, board };
}

// 相交的消除线只生成一次奖励，优先五连，其次交点，普通四连优先落在交换位置。
function rewards(matches, moved) {
  const created = new Map();
  const used = new Set();
  for (const match of matches) {
    if (used.has(match)) continue;
    const group = [match];
    used.add(match);
    let joint;
    for (const line of group) {
      for (const other of matches) {
        if (used.has(other) || line.step === other.step) continue;
        const cross = line.cells.find(index => other.cells.includes(index));
        if (cross === undefined) continue;
        joint ??= cross;
        group.push(other);
        used.add(other);
      }
    }
    const longest = group.reduce((best, line) => line.cells.length > best.cells.length ? line : best);
    const { cells, step } = longest;
    const position = moved.find(index => cells.includes(index)) ?? cells[Math.floor(cells.length / 2)];
    if (cells.length >= 5) created.set(position, DRAGON);
    else if (joint !== undefined) created.set(joint, AREA);
    else if (cells.length === 4) created.set(position, step === 1 ? ROW : COLUMN);
  }
  return created;
}

// 龙娘头像被范围效果击中时清除最多的普通颜色，相同数量按棋子顺序决定。
function mostCommon(board) {
  const counts = Array(COLORS).fill(0);
  for (const piece of board) if (piece < COLORS) counts[piece]++;
  return counts.indexOf(Math.max(...counts));
}

// Set 的遍历会包含新命中的棋子，同一轮重叠范围只触发、计分一次。
function expand(board, cleared, targets) {
  const effects = [];
  const waves = new Map();
  for (const index of cleared) {
    const piece = board[index];
    if (piece < ROW) continue;
    const row = Math.floor(index / SIZE);
    const column = index % SIZE;
    const hits = [];
    if (piece === DRAGON) {
      const partner = targets.get(index);
      const target = partner < COLORS ? partner : mostCommon(board);
      board.forEach((other, position) => {
        if (partner === DRAGON || other === target) hits.push(position);
      });
    } else if (piece === AREA) {
      for (let vertical = Math.max(0, row - 1); vertical <= Math.min(SIZE - 1, row + 1); vertical++) {
        for (let horizontal = Math.max(0, column - 1); horizontal <= Math.min(SIZE - 1, column + 1); horizontal++)
          hits.push(vertical * SIZE + horizontal);
      }
    } else {
      for (let offset = 0; offset < SIZE; offset++)
        hits.push(piece === COLUMN ? offset * SIZE + column : row * SIZE + offset);
    }
    // 同时交换的道具从第零波开始，后续只记录首次被波及的道具。
    const wave = waves.get(index) ?? 0;
    for (const hit of hits) {
      if (!cleared.has(hit) && board[hit] >= ROW) waves.set(hit, wave + 1);
      cleared.add(hit);
    }
    effects.push({ piece, origin: index, hits, wave });
  }
  return effects;
}

// 从底向上压实每列，记录每格的实际下落距离，供界面逐轮回放。
function refill(board, cleared, created, random) {
  const next = [];
  const drops = [];
  for (let column = 0; column < SIZE; column++) {
    let destination = COUNT - SIZE + column;
    for (let index = destination; index >= 0; index -= SIZE) {
      if (cleared.has(index) && !created.has(index)) continue;
      next[destination] = created.get(index) ?? board[index];
      drops[destination] = (destination - index) / SIZE;
      destination -= SIZE;
    }
    const missing = Math.floor(destination / SIZE) + 1;
    for (; destination >= 0; destination -= SIZE) {
      next[destination] = Math.floor(random() * COLORS);
      drops[destination] = missing;
    }
  }
  return { board: next, drops };
}

// 一次交换或原地使用道具只提交最后的稳定棋局。中间帧用于动画，不写入存档。
export function playMove(game, first, second, random = Math.random) {
  const tap = first === second;
  if (tap && (!Number.isInteger(first) || !canActivate(game.board[first]))) return null;
  if (!tap && !canSwap(game.board, first, second)) return null;
  let board = [...game.board];
  let score = game.score;
  let { level, points } = game;
  if (!tap) [board[first], board[second]] = [board[second], board[first]];
  const rounds = [];
  const targets = new Map();
  // 对调后按落点触发道具。两个道具交换时一起生效，重叠格仍只结算一次。
  for (const [index, other] of [[first, second], [second, first]]) {
    if (board[index] >= ROW) targets.set(index, board[other]);
  }
  let matches = lines(board);
  while (matches.length || targets.size) {
    const created = rewards(matches, rounds.length ? [] : [second, first]);
    const cleared = new Set([...targets.keys(), ...matches.flatMap(line => line.cells)]);
    const effects = expand(board, cleared, targets);
    targets.clear();
    const frame = refill(board, cleared, created, random);
    const gain = Math.min(roundScore(cleared.size, rounds.length), Number.MAX_SAFE_INTEGER - score);
    score += gain;
    ({ level, points } = advanceProgress(level, points, gain));
    rounds.push({ ...frame, cleared: [...cleared], awarded: [...created.values()], effects, score, level, points });
    board = frame.board;
    matches = lines(board);
    // 对失常的随机源设置上限，防止无穷连消阻塞主进程。
    if (rounds.length >= 64 && matches.length) {
      board = shuffle(board, random);
      break;
    }
  }
  if (!findMove(board)) board = shuffle(board, random);
  return { game: { version: GAME_VERSION, board, score, level, points }, rounds, shuffled: board !== rounds.at(-1).board };
}
