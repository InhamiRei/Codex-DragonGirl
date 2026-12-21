import { dayKey, formatterForZone } from '../shared/time.js';
import { isQuiet } from './settings.js';
import { parameter } from '../shared/plugins.js';

const clock = formatterForZone('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const MINUTE = 60000;

// 所有规则用相同的日界和星期，与免打扰时区保持一致。
export function calendar(now, timezone) {
  const day = dayKey(now, timezone);
  return { day, weekday: new Date(day + 'T12:00:00Z').getUTCDay(), time: clock(timezone).format(now) };
}

// 跨午夜的时间段从开始日延续到次日，结束分钟不再触发。
export function activeWindow({ start, end, days }, settings, when) {
  const from = parameter(start, settings),
    to = parameter(end, settings),
    week = parameter(days, settings);
  const overnight = from && from > to;
  const weekday = overnight && when.time < to ? (when.weekday + 6) % 7 : when.weekday;
  if (week && !week.includes(weekday)) return false;
  if (!from || from === to) return true;
  return overnight ? when.time >= from || when.time < to : when.time >= from && when.time < to;
}

// 一个时钟服务所有角色。仅存在已启用的时间规则时才安排下一次唤醒。
export class PluginClock {
  // 将时间和定时器分离，便于精确验证休眠和跨日。
  constructor(list, preferences, fire, onChange = () => {}) {
    this.list = list;
    this.preferences = preferences;
    this.fire = fire;
    this.onChange = onChange;
    this.due = new Map();
    this.fired = new Map();
  }

  // 重新配置、停用和卸载时清除对应旧规则。
  forget(id) {
    for (const rule of this.due.keys()) if (this.due.get(rule).id === id) this.due.delete(rule);
    for (const rule of this.fired.keys()) if (this.fired.get(rule).id === id) this.fired.delete(rule);
  }

  // 手动打卡或按钮将当前规则的下一次时间移至新的截止点。
  reset(item, rule, minutes, now = Date.now()) {
    this.due.set(rule, {
      id: item.state.id,
      at: now + (minutes ?? parameter(rule.minutes, item.state.settings)) * MINUTE,
    });
    this.schedule();
  }

  // 前进到指定时刻，错过的周期不补播，每条固定时刻规则一天只触发一次。
  tick(now) {
    const prefs = this.preferences(),
      when = calendar(now, prefs.timezone);
    const quiet = isQuiet(prefs, new Date(now));
    let next = Infinity,
      changed = this.day !== when.day;
    this.day = when.day;
    for (const item of this.list()) {
      const { id, enabled, settings } = item.state;
      if (!enabled) continue;
      for (const r of item.pkg.spec.rules) {
        if (!['interval', 'clock'].includes(r.on)) continue;
        next = Math.min(next, now + MINUTE - (now % MINUTE));
        if (quiet || !activeWindow(r, settings, when)) {
          if (this.due.delete(r)) changed = true;
          continue;
        }
        if (r.on === 'clock') {
          if (parameter(r.at, settings) === when.time && this.fired.get(r)?.day !== when.day) {
            this.fired.set(r, { id, day: when.day });
            this.fire(item, r);
          }
          continue;
        }
        const at = this.due.get(r)?.at;
        if (at === undefined || at <= now) {
          changed = true;
          this.due.set(r, { id, at: now + parameter(r.minutes, settings) * MINUTE });
          if (at !== undefined && now - at < MINUTE) this.fire(item, r);
        }
        next = Math.min(next, this.due.get(r).at);
      }
    }
    // 仅在跨日、重新进入时段或真正到期时刷新插件摘要。
    if (changed) this.onChange();
    return next;
  }

  // 系统唤醒和修改时区后，统一从恢复时刻开始计时。
  schedule(restart = false) {
    clearTimeout(this.timer);
    if (restart) this.due.clear();
    if (this.suspended) return;
    const now = Date.now(),
      next = this.tick(now);
    if (Number.isFinite(next)) this.timer = setTimeout(() => this.schedule(), Math.max(1, next - Date.now()));
  }

  // 系统休眠或应用退出时回收唯一的计时器。
  pause() {
    this.suspended = true;
    clearTimeout(this.timer);
    this.due.clear();
  }
}
