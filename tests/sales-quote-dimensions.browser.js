// Run on an isolated sales draft with one editable cabinet and no drawing.
// The fixture must have width 600, height 800, depth 250 and thickness 1.5 mm.
async page => {
  const assert = (ok, reason) => { if (!ok) throw new Error(reason); };
  const url = new URL(page.url());
  assert(["127.0.0.1", "localhost"].includes(url.hostname) && !["61200", "9082"].includes(url.port),
    "仅在隔离测试服务执行");
  await page.setViewportSize({ width: 1375, height: 889 });
  const record = page.locator("#sales-record-body");
  const group = record.getByRole("group", { name: "尺寸（mm）" });
  const field = key => record.locator('.sel-specs [data-spec="' + key + '"] input');
  const values = () => group.locator("input").evaluateAll(inputs => inputs.map(el => el.value).join("/"));
  const focused = key => field(key).evaluate(el => document.activeElement === el);
  await group.waitFor();
  assert(await values() === "600/800/250", "旧报价按宽、高、深回填");
  assert((await group.locator("label").allTextContents()).join("") === "宽高深", "尺寸标签顺序");
  assert(await field("thickness").inputValue() === "1.5", "隔离样本料厚");
  assert(await record.locator(".sel-viewer:not([data-has-drawing])").isVisible(), "样本未附图");
  const writes = [];
  const observe = request => {
    if (request.url().endsWith("/confirm-calculation")) writes.push(request.method());
  };
  page.on("request", observe);
  try {
    await field("width").selectText();
    for (const [value, next] of [["610", "height"], ["820", "depth"], ["260", "thickness"]]) {
      await page.keyboard.type(value);
      await page.keyboard.press(next === "depth" ? "NumpadEnter" : "Enter");
      assert(await focused(next), "回车进入 " + next);
    }
    assert(await values() === "610/820/260", "连续录入替换原值");
    await field("depth").focus();
    await page.keyboard.press("Shift+Enter");
    assert(await focused("height"), "反向返回高度框");
    await field("height").evaluate(el => {
      const data = new DataTransfer();
      data.setData("text/plain", "600×800×250");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    assert(await values() === "600/800/250", "整组粘贴按宽、高、深还原");
    for (const area of [field("width"), field("thickness"), record.locator(".sel-canvas-frame")]) {
      await area.click();
      const top = await record.evaluate(el => el.scrollTop);
      await page.mouse.wheel(0, 120);
      await page.waitForFunction(y => document.querySelector("#sales-record-body").scrollTop > y, top, { timeout: 2000 });
      await page.mouse.wheel(0, -240);
      await page.waitForFunction(() => document.querySelector("#sales-record-body").scrollTop === 0, null, { timeout: 2000 });
      assert(await values() === "600/800/250" && await field("thickness").inputValue() === "1.5",
        "滚轮只滚动页面，尺寸和料厚不变");
    }
    assert(!writes.length, "录入尺寸不触发核算");
    return "宽高深回填、连续录入、反向回车、粘贴和滚轮通过";
  } finally {
    page.off("request", observe);
  }
};
