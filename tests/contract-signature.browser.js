// Start on a sales quote with a manageable contract in an isolated workspace.
async page => {
  const step = page.locator("#sales-output-progress li").filter({ hasText: /^销售合同$/ });
  await step.waitFor();
  if (await step.getAttribute("aria-current") !== "step") await step.click();
  await page.locator("#contract-record-signature").click();
  await page.locator('#contract-signature-panel [data-contract-preorder-action="attachSignature"]').click();
  const dialog = page.locator("#sales-record #contract-review-dialog[open]");
  const file = dialog.locator('input[name="file"]');
  await file.setInputFiles({ name: "签章测试.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });

  // setInputFiles skips the native picker. Simulate focus returning and wait for
  // applyWorkspaceLocation to refresh the quote's back button before asserting.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      observer.disconnect();
      reject(new Error("未完成报价页面刷新"));
    }, 8000);
    const observer = new MutationObserver(() => {
      observer.disconnect();
      clearTimeout(timeout);
      resolve();
    });
    observer.observe(document.getElementById("sales-record-back"), { attributeFilter: ["aria-label"] });
    window.dispatchEvent(new Event("focus"));
  }));
  if (!await dialog.isVisible() || await file.evaluate(input => input.files[0]?.name) !== "签章测试.pdf") {
    throw new Error("从文件选择器返回后应保留签章弹窗与已选文件");
  }
  await dialog.locator("[data-cancel]").click();
  await dialog.waitFor({ state: "hidden" });
}
