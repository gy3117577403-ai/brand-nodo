const assert = require("node:assert/strict");

// 在独立测试库中打开可编辑的空白报价后调用。选择系列会创建首行。
module.exports = async function startQuoteFromSelection(page) {
  const tabs = page.getByRole("tablist", { name: "报价单明细", exact: true });
  await tabs.waitFor();
  const checkTabs = async () => assert.deepEqual(
    await tabs.getByRole("tab").allTextContents(),
    ["选型配置", "数据核对", "成本", "数据日志"]
  );
  await checkTabs();
  const configuration = page.locator("#sales-workspace-config");
  const series = configuration.locator('[data-spec="kind"] [role="combobox"]');
  await series.waitFor();
  assert.doesNotMatch(await configuration.innerText(), /添加产品/);
  const details = page.getByRole("tablist", { name: "底部明细页签" });
  assert.equal(await details.count(), 0);
  const rail = page.locator(".sel-product-rail:visible");
  const checkLayout = async drawing => {
    if (page.viewportSize()?.width <= 1050) return;
    const [products, viewer, panel] = await Promise.all([rail, drawing, page.locator(".sel-workspace-tabs:visible, .sales-workspace-details:visible")].map(el => el.boundingBox()));
    assert(products.x + products.width <= viewer.x && viewer.x + viewer.width <= panel.x);
  };
  await rail.getByRole("button", { name: "添加产品", exact: true }).click();
  await rail.getByRole("textbox", { name: "产品名称" }).press("Escape");
  await checkLayout(page.locator(".sales-workspace-drawing:visible"));
  const rows = page.locator(".quote-detail-table:visible tbody[aria-label]");
  assert.equal(await rows.count(), 0);
  await series.click();
  const options = page.getByRole("option");
  await options.first().waitFor();
  assert.deepEqual((await options.allTextContents()).filter(s => s.startsWith("AE")), ["AE"]);
  await page.getByRole("option", { name: "AE", exact: true }).click();
  await page.locator(".sel-workspace-tabs").waitFor();
  await checkLayout(page.locator(".sel-viewer:visible"));
  assert.equal(await rail.locator('.sel-product-list button[aria-pressed="true"]').count(), 1);
  await checkTabs();
  await tabs.getByRole("tab", { name: "数据核对", exact: true }).click();
  await details.waitFor();
  assert.deepEqual(await details.getByRole("tab").allTextContents(), ["报价明细", "成本明细"]);
  assert.equal(await details.getByRole("tab", { selected: true }).innerText(), "报价明细");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /AE/);
  await checkTabs();
  await page.getByRole("columnheader", { name: "报价总价" }).waitFor();
  assert.equal(await details.getByRole("tab", { name: "明细表", exact: true }).count(), 0);
  assert.equal(await rail.count(), 0);
  await page.getByLabel("项目总运费（元）").fill("100");
  await tabs.getByRole("tab", { name: "选型配置", exact: true }).click();
  await page.getByRole("button", { name: "添加附件", exact: true }).waitFor();
  await page.locator(".sel-save-actions").getByRole("button", { name: "保存并进入数据核对", exact: true }).waitFor();
};
