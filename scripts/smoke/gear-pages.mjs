import assert from 'node:assert/strict';

// 以实际卡片边界判断整卡可见性，同时检查所有选项是否同排及最小点击宽度。
export async function visibleOptions(row) {
  const result = await row.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const cards = [...element.children];
    const first = cards[0].getBoundingClientRect();
    const visible = cards.filter((card) => {
      const bounds = card.getBoundingClientRect();
      return bounds.left >= box.left - 1 && bounds.right <= box.right + 1;
    });
    return { singleRow: cards.every((card) => card.getBoundingClientRect().top === first.top),
      wideEnough: cards.every((card) => card.clientWidth >= 48),
      names: visible.map((card) => card.textContent) };
  });
  assert.ok(result.singleRow, '选项卡片发生换行');
  assert.ok(result.wideEnough, '选项卡片不足 48 像素宽');
  return result.names;
}

// 从首页逐页检查到末页，再回到首页。末页不足一屏时会与上一页重叠。
export async function verifyOptionPages(row, names, perPage) {
  const picker = row.locator('..');
  const previous = picker.locator('[data-page="previous"]');
  const next = picker.locator('[data-page="next"]');
  const last = Math.ceil(names.length / perPage) - 1;
  await row.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await row.getByRole('button').allTextContents(), names);
  assert.equal(await previous.isVisible(), last > 0);
  assert.equal(await next.isVisible(), last > 0);
  const check = async (index) => {
    const start = Math.min(index * perPage, names.length - perPage);
    assert.deepEqual(await visibleOptions(row), names.slice(start, start + perPage));
    if (last) {
      assert.equal(await previous.isDisabled(), index === 0);
      assert.equal(await next.isDisabled(), index === last);
    }
  };
  await check(0);
  for (let index = 1; index <= last; index++) {
    await next.click();
    await check(index);
  }
  for (let index = last - 1; index >= 0; index--) {
    await previous.click();
    await check(index);
  }
}
