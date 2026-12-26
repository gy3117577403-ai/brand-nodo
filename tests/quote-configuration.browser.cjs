const assert = require("node:assert/strict");

// 在独立测试库中打开可编辑的空白报价后调用。选择系列会创建首行。
module.exports = async function startQuoteFromSelection(page) {
  const tabs = page.getByRole("tablist", { name: "报价单明细", exact: true });
  await tabs.waitFor();
  const checkTabs = async () => assert.deepEqual(
    await tabs.getByRole("tab").allTextContents(),
    ["选型配置", "报价", "成本", "版本记录"]
  );
  await checkTabs();
  const configuration = page.locator("#sales-workspace-config");
  const series = configuration.locator('[data-spec="kind"] [role="combobox"]');
  await series.waitFor();
  assert.doesNotMatch(await configuration.innerText(), /添加产品/);
  const details = page.getByRole("tablist", { name: "底部明细页签" });
  await details.waitFor();
  assert.deepEqual(await details.getByRole("tab").allTextContents(), ["明细表", "报价明细", "成本明细", "附件清单"]);
  const table = page.locator(".quote-overview:visible");
  await table.waitFor();
  assert.deepEqual((await table.getByRole("columnheader").allTextContents()).slice(0, 3), ["序号", "产品名称", "物料名称"]);
  const rail = page.locator(".sel-product-rail:visible");
  const checkLayout = async drawing => {
    if (page.viewportSize()?.width <= 1050) return;
    const [products, viewer, panel] = await Promise.all([rail, drawing, page.locator(".sel-workspace-tabs:visible, .sales-workspace-details:visible")].map(el => el.boundingBox()));
    assert(products.x + products.width <= viewer.x && viewer.x + viewer.width <= panel.x);
  };
  await rail.getByRole("button", { name: "添加产品", exact: true }).click();
  await rail.getByRole("textbox", { name: "产品名称" }).press("Escape");
  await checkLayout(page.locator(".sales-workspace-drawing:visible"));
  const rows = page.locator(".quote-detail-table:visible [data-product-key]");
  assert.equal(await rows.count(), 0);
  await series.click();
  const options = page.getByRole("option");
  await options.first().waitFor();
  assert.deepEqual((await options.allTextContents()).filter(s => s.startsWith("AE")), ["AE"]);
  await page.getByRole("option", { name: "AE", exact: true }).click();
  await page.locator(".sel-workspace-tabs").waitFor();
  await rows.first().waitFor();
  await checkLayout(page.locator(".sel-viewer:visible"));
  assert.equal(await rail.locator('.sel-product-list button[aria-pressed="true"]').count(), 1);
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /AE/);
  await checkTabs();
  await table.getByRole("button", { name: "新增明细" }).waitFor();
  assert.equal(await table.locator("tbody tr").count(), 1);
  assert.equal(await table.locator("tbody td").nth(2).innerText(), "柜体");
  await details.getByRole("tab", { name: "报价明细" }).click();
  await page.getByRole("columnheader", { name: "折扣总价" }).waitFor();
  await details.getByRole("tab", { name: "明细表" }).click();
  await page.getByRole("button", { name: "添加附件", exact: true }).waitFor();
  await page.locator(".sel-save-actions").getByRole("button", { name: "计算报价", exact: true }).waitFor();
};
