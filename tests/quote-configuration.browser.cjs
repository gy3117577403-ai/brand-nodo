const assert = require("node:assert/strict");

// 在独立测试库中打开可编辑的空白报价后调用。在右侧创建首行。
module.exports = async function startQuoteFromSelection(page) {
  const tabs = page.getByRole("tablist", { name: "报价单明细", exact: true });
  await page.locator("#sales-workspace-config-tab").waitFor();
  const checkTabs = async () => assert.deepEqual(
    await tabs.getByRole("tab").allTextContents(),
    ["选型配置", "历史订单匹配"]
  );
  assert.deepEqual(await page.locator(".sales-workspace-tabs [role=tab]:visible").allTextContents(), ["选型配置", "历史订单匹配"]);
  const configuration = page.locator("#sales-workspace-config");
  const details = page.getByRole("tablist", { name: "底部明细页签" });
  assert.equal(await details.count(), 0);
  const rail = page.locator(".sel-product-rail:visible");
  const checkLayout = async drawing => {
    if (page.viewportSize()?.width <= 1050) return;
    const [products, viewer, panel] = await Promise.all([rail, drawing, page.locator(".sel-workspace-tabs:visible, .sales-workspace-details:visible")].map(el => el.boundingBox()));
    assert(products.x + products.width <= viewer.x && viewer.x + viewer.width <= panel.x);
  };
  const add = configuration.getByRole("button", { name: "新增产品", exact: true });
  await add.click();
  const name = configuration.getByRole("textbox", { name: "产品名称" });
  await name.press("Escape");
  await add.click();
  await name.fill("测试柜");
  await configuration.getByRole("button", { name: "添加", exact: true }).click();
  const pane = page.locator(".sel-form-pane");
  const series = pane.locator('[data-spec="kind"] [role="combobox"]');
  await series.waitFor();
  await pane.getByRole("button", { name: "保存并计算" }).click();
  await pane.locator(".sel-field-problem").getByText("请选择产品系列。").waitFor();
  const rows = page.locator(".quote-detail-table:visible tbody tr").filter({ hasText: "测试柜" });
  assert.equal(await rows.count(), 0);
  await series.click();
  const options = page.getByRole("option");
  await options.first().waitFor();
  assert.deepEqual((await options.allTextContents()).filter(s => s.startsWith("AE")), ["AE"]);
  await page.getByRole("option", { name: "AE", exact: true }).click();
  await page.locator(".sel-workspace-tabs").waitFor();
  await checkLayout(page.locator(".sel-viewer:visible"));
  assert.equal(await rail.locator('[data-product-key]').count(), 1);
  await checkTabs();
  assert.equal(await pane.locator(".sel-field-problem").count(), 0);
  const progress = page.locator("#sales-output-progress");
  assert.equal(await progress.locator("button:not(.sales-step-help)").filter({ hasText: /^价格调整$/ }).count(), 0);
  assert.equal(await details.count(), 0);
  await page.getByRole("button", { name: "添加附件", exact: true }).waitFor();
  await page.locator(".sel-save-actions").getByRole("button", { name: "保存并计算", exact: true }).waitFor();
};
