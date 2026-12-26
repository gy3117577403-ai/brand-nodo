// Run on a fresh isolated AE-101 left/right or AE-202 project with the default layout.
async page => {
  const url = new URL(page.url());
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  assert(url.hostname === "127.0.0.1" && url.searchParams.get("cabinetProject") &&
    url.searchParams.get("view") === "models" && url.searchParams.get("supplementFixture") === "1",
    "仅在独立试装工程验收");
  const button = (name, root = page) => root.getByRole("button", { name, exact: true });
  const side = page.getByRole("region", { name: "补充选配" });
  const spec = button("基础规格");
  const stock = button("用料");
  const width = page.getByRole("spinbutton", { name: "宽", exact: true });
  const details = page.getByRole("group", { name: "尺寸（毫米）" });
  const list = page.locator(".asm-list");
  const canvas = page.locator(".eng-cabinet-model canvas:visible").first();
  await page.setViewportSize({ width: 1375, height: 889 });
  await side.locator('.ae-options-scroll[aria-busy="false"]').waitFor();
  await canvas.waitFor();
  const caption = await page.locator(".eng-model-caption").innerText();
  assert(/AE-101 · [左右]开门|AE-202 · 双开门/.test(caption) && /\d+ × \d+ × \d+ mm/.test(caption),
    "折叠后仍可核对柜型、开门方向和宽高深");
  assert(await spec.getAttribute("aria-pressed") === "false" && !await details.isVisible(), "首次进入收起基础规格");
  assert(await button("BOM").isVisible(), "规格收起时可直接查看 BOM");
  await spec.press("Enter");
  await width.waitFor();
  const initial = await width.inputValue();
  await spec.press("ArrowRight");
  await stock.getByText("用料", { exact: true }).waitFor();
  assert(await stock.getAttribute("aria-pressed") === "true" && !await details.isVisible(), "方向键切换到用料");
  await stock.press("ArrowLeft");
  await width.waitFor();
  assert(await width.inputValue() === initial, "横向切换未改变尺寸");
  await spec.press("Space");
  await details.waitFor({ state: "hidden" });
  await button("搜索零件", side).click();
  const search = side.getByRole("searchbox");
  for (const term of ["MS813", "弯角件", "发泡密封条"]) {
    await search.fill(term);
    await side.getByText("没有匹配的零件").waitFor();
  }
  await search.fill("门安装条");
  await side.getByRole("checkbox", { name: "选配 门安装条" }).waitFor();
  await button("展开装配清单").click();
  await list.waitFor();
  assert(/标配/.test(await list.innerText()), "装配清单保留标配件");
  const original = await canvas.boundingBox();
  await button("收起配置栏").press("Enter");
  await side.waitFor({ state: "hidden" });
  await page.waitForFunction(w => Array.from(document.querySelectorAll(".eng-cabinet-model canvas"))
    .some(node => node.getBoundingClientRect().width > w + 200), original.width);
  assert(await list.isVisible(), "收起配置栏不会关闭装配清单");
  await button("展开配置栏").press("Enter");
  await side.waitFor();
  assert(await search.inputValue() === "门安装条", "展开配置栏保留搜索内容");
  await search.press("Escape");
  await button("收起装配清单").click();
  await list.waitFor({ state: "hidden" });
  assert(!await width.isVisible(), "收放配置栏保留规格折叠状态");
  return caption;
}
