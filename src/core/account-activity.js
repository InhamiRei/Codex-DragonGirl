// 服务端日期直接作为日历标签使用。缺失的日期保留空白，重复日期不能相加。
export function normalizeDailyActivity(buckets) {
  if (buckets == null) return {};
  if (!Array.isArray(buckets)) throw new Error('无效的每日用量');
  const daily = {};
  let total = 0;
  for (const row of buckets) {
    const day = row?.startDate;
    const amount = row?.tokens;
    const time = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(day) : NaN;
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day ||
        !Number.isSafeInteger(amount) || amount < 0 || (Object.hasOwn(daily, day) && daily[day] !== amount))
      throw new Error('无效的每日用量');
    if (Object.hasOwn(daily, day)) continue;
    total += amount;
    if (!Number.isSafeInteger(total)) throw new Error('每日用量超出范围');
    daily[day] = amount;
  }
  return daily;
}
