// Run from a workbench tab with playwright-cli run-code --filename tests/quote-intake.browser.js.
async page => {
  const context = await page.context().browser().newContext({ viewport: { width: 1360, height: 880 }, locale: "zh-CN", reducedMotion: "reduce" });
  const tab = await context.newPage();
  tab.setDefaultTimeout(5500);
  const errors = [];
  tab.on("pageerror", error => errors.push(error.message));
  const checks = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const url = query => new URL(query, page.url()).href;
  const form = tab.locator("#sales-create-dialog");
  const customerName = "岫砾器件组" + Date.now().toString().slice(-6);
  const chooseCustomer = async editor => {
    await editor.getByRole("combobox",{name:"客户名称"}).fill(customerName);
    await editor.getByRole("option",{name:new RegExp(customerName)}).click();
  };
  const submit = () => form.getByRole("button", { name: "创建草稿", exact: true }).click();
  const saveDetails = () => form.getByRole("button", { name: "保存报价资料", exact: true }).click();
  async function createQuoteDraft(browserTab, name) {
    await browserTab.locator("#sales-create-quote").click();
    const dialog = browserTab.getByRole("dialog", { name: "新建报价", exact: true });
    await dialog.getByRole("textbox", { name: "客户名称", exact: true }).fill(name);
    await dialog.getByRole("button", { name: "创建草稿", exact: true }).click();
    await browserTab.getByRole("button", { name: "添加产品", exact: true }).waitFor();
    const params = new URL(browserTab.url()).searchParams;
    return { code: params.get("quote"), requestId: params.get("rid") };
  }
  async function addFiles(files) {
    await form.locator('input[type="file"]').evaluate((input, payload) => {
      const transfer = new DataTransfer();
      for (const file of payload) transfer.items.add(new File([file.body], file.name, { type: file.type, lastModified: 100 }));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, files);
  }
  const pdf = { name: "柜体原件.pdf", type: "application/pdf", body: "%PDF-1.4\nNODO intake file A\n%%EOF" };
  const step = { name: "支架.step", type: "application/octet-stream", body: "ISO-10303-21;\nHEADER;\nENDSEC;" };
  const detail = tab.locator("#sales-record");
  const openListedQuote = id => tab.locator("#sales-rows").getByRole("link", { name: id, exact: true }).click();
  try {
    await tab.goto(url("?role=sales"));
    await tab.locator("#sales-create-quote").click();
    await submit();
    await form.getByText("请输入客户名称。", { exact: true }).waitFor();
    await form.getByRole("textbox", { name: "客户名称", exact: true }).and(tab.locator(":focus")).waitFor();
    assert(await form.getByRole("textbox").count() === 1, "建单只需客户名称");
    await tab.keyboard.press("Escape");
    await form.waitFor({ state: "hidden" });
    assert(await tab.locator("#sales-create-quote").evaluate(node => node === document.activeElement), "Esc 归还焦点");
    await createQuoteDraft(tab, customerName);
    await tab.reload();
    const addProduct = detail.getByRole("button", { name: "添加产品", exact: true });
    await addProduct.click();
    await form.getByRole("combobox",{name:"客户名称",exact:true}).fill(customerName);
    await form.getByRole("button",{name:"新建客户",exact:true}).click();
    await form.getByRole("button",{name:"建档并选用"}).click();
    await form.getByRole("button",{name:"建档并选用"}).waitFor({state:"detached"});
    await saveDetails();
    await form.getByText("请填写产品或零件名称", { exact: true }).first().waitFor();
    await form.getByLabel("产品或零件名称").fill("控制柜");
    await form.getByLabel("需求数量").fill("0");
    await saveDetails();
    await form.getByText("数量须大于 0", { exact: true }).first().waitFor();
    await tab.keyboard.press("Escape");
    await form.waitFor({ state: "hidden" });
    assert(await addProduct.evaluate(node => node === document.activeElement), "取消补录归还焦点");
    checks.push("只填客户即建立草稿，刷新后原单可补录，产品名与数量仍校验");

    await tab.goto(url("?role=sales&view=customers"));
    await tab.getByRole("searchbox", { name: "搜索客户" }).fill(customerName);
    await tab.locator(".customer-table tbody button[data-customer]").click();
    await tab.getByRole("complementary", { name: "客户档案" }).getByRole("button", { name: "新建询价" }).click();
    const inquiryCustomer = form.getByRole("combobox", { name: "客户名称", exact: true });
    assert((await inquiryCustomer.inputValue()).includes(customerName), "客户档案带入询价客户");
    await inquiryCustomer.fill("待补录客户");
    await inquiryCustomer.fill("");
    await inquiryCustomer.press("Escape");
    await form.getByLabel("需求来源").selectOption("客户来图");
    await form.getByLabel("期望交期").fill("2027-01-20");
    await form.getByLabel("产品或零件名称").fill("进线柜");
    await form.getByLabel("需求数量").fill("2");
    await form.getByLabel("单位", { exact: true }).selectOption("台");
    await form.getByText("规格与工艺要求", { exact: true }).click();
    await form.getByLabel("主材质").fill("冷轧板");
    await form.getByLabel("板厚（mm）").fill("1.5");
    await form.getByLabel("工艺与客户要求").fill("喷粉，交前核对开孔");
    await form.getByLabel("本组图纸版次").fill("A2");
    await addFiles([{ name: "说明.exe", type: "application/octet-stream", body: "no" }]);
    await form.getByRole("alert").filter({ hasText: "不支持此文件格式" }).waitFor();
    // Use an actual drop event, then select the same file again to exercise registry deduplication.
    await form.getByRole("button", { name: /选择或拖入图纸/ }).evaluate((node, file) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([file.body], file.name, { type: file.type, lastModified: 100 }));
      node.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    }, pdf);
    await addFiles([pdf]);
    await form.getByRole("button", { name: "移除 " + pdf.name }).waitFor();
    assert(await form.getByText(pdf.name, { exact: true }).count() === 1, "同一文件去重");
    checks.push("原图可拖入、按类型校验并去重");

    await form.getByRole("button", { name: "添加明细" }).click();
    await form.getByRole("button", { name: "移除明细 02" }).click();
    await form.getByRole("button", { name: "添加明细" }).click();
    await form.getByLabel("产品或零件名称").fill("安装支架");
    await form.getByLabel("需求数量").fill("4");
    await form.getByLabel("本组图纸版次").fill("B1");
    await addFiles([step, { ...pdf, name: "临时.pdf" }]);
    const remove = form.getByRole("button", { name: "移除 临时.pdf" });
    await remove.focus();
    await tab.keyboard.press("Delete");
    await remove.waitFor({ state: "detached" });
    await form.getByRole("button", { name: "明细 01", exact: true }).click();
    assert(await form.getByLabel("本组图纸版次").inputValue() === "A2", "返回首行恢复版次");
    assert(await form.getByText(pdf.name, { exact: true }).isVisible(), "首行保有 PDF");
    assert(await form.getByText(step.name, { exact: true }).count() === 0, "STEP 未串到首行");
    await form.getByRole("button", { name: "明细 03", exact: true }).click();
    assert(await form.getByText(step.name, { exact: true }).isVisible(), "第三行保有 STEP");
    checks.push("稳定行号、多单位和逐行文件版次，键盘移除附件后仍可切换");

    await tab.evaluate(() => {
      window.restoreIntakeDb = Object.getOwnPropertyDescriptor(window, "indexedDB");
      Object.defineProperty(window, "indexedDB", { configurable: true, value: { open() { throw new DOMException("quota", "QuotaExceededError"); } } });
    });
    await submit();
    await form.getByRole("alert").filter({ hasText: "未能保存到此浏览器" }).waitFor();
    assert(await form.getByLabel("产品或零件名称").inputValue() === "安装支架", "失败保留编辑");
    await tab.evaluate(() => {
      if (window.restoreIntakeDb) Object.defineProperty(window, "indexedDB", window.restoreIntakeDb);
      else delete window.indexedDB;
    });
    await form.locator("form").evaluate(node => { node.requestSubmit(); node.requestSubmit(); });
    await tab.waitForURL(candidate => candidate.searchParams.get("quote")?.startsWith("XJ-"));
    const inquiryId = new URL(tab.url()).searchParams.get("quote");
    await openListedQuote(inquiryId);
    await detail.getByRole("button", { name: "下载 " + pdf.name }).waitFor();
    assert(inquiryId?.startsWith("XJ-"), "生成独立询价号");
    assert(await detail.getByText("2 项明细", { exact: true }).isVisible(), "混合单位不强加");
    assert(await detail.getByText(/客户待补录/).isVisible(), "询价获准稍后补客户");
    assert(await detail.getByText(/工艺|喷粉/).first().isVisible(), "规格收进原单");
    checks.push("保存失败后重试成功，双击仅建一笔询价，缺客户可暂存");

    await tab.reload();
    await detail.getByRole("button", { name: "下载 " + pdf.name }).waitFor();
    const downloadEvent = tab.waitForEvent("download");
    await detail.getByRole("button", { name: "下载 " + pdf.name }).click();
    const download = await downloadEvent;
    assert(download.suggestedFilename() === pdf.name, "下载保留原文件名");
    const stream = await download.createReadStream();
    let downloaded = "";
    for await (const chunk of stream) downloaded += chunk.toString("utf8");
    assert(downloaded === pdf.body, "下载原件字节完全一致");
    await tab.getByRole("link", { name: "NODO，返回工作台" }).click();
    const todo = tab.getByRole("region", { name: "我的待办", exact: true });
    assert(await todo.locator('[data-task-id="' + inquiryId + '"]').count() === 1, "待办只收到一笔");
    checks.push("刷新恢复同一单号，下载原件的文件名及字节一致，待办无重复");

    await tab.goto(url("?role=sales&quote=" + inquiryId));
    await openListedQuote(inquiryId);
    await detail.getByRole("button", { name: "下载 " + pdf.name }).waitFor();
    await detail.getByRole("link", { name: "销售报价", exact: true }).click();
    await createQuoteDraft(tab, customerName);
    await detail.getByRole("button", { name: "添加产品", exact: true }).click();
    await form.getByLabel("产品或零件名称").fill("旧输入");
    await form.getByLabel("从已有询价带入").selectOption(inquiryId);
    await form.getByRole("button", { name: "保留已填内容" }).click();
    assert(await form.getByLabel("产品或零件名称").inputValue() === "旧输入", "替换前可保留");
    await form.getByLabel("从已有询价带入").selectOption(inquiryId);
    await form.getByRole("button", { name: "确认带入" }).click();
    await chooseCustomer(form);
    assert(await form.getByLabel("本组图纸版次").inputValue() === "A2", "带入逐行图版");
    await saveDetails();
    const selection = tab.locator(".sel-page");
    await selection.getByRole("button", { name: "下一项明细" }).waitFor();
    const quoteId = new URL(tab.url()).searchParams.get("quote");
    assert(quoteId?.startsWith("S") && quoteId !== inquiryId, "另立报价号");
    await selection.getByRole("heading", { name: quoteId, exact: true }).waitFor();
    const contextInfo = detail.locator("#sales-record-context");
    await contextInfo.locator("summary").click();
    await contextInfo.getByText(new RegExp("来源询价 " + inquiryId)).waitFor();
    await contextInfo.locator("summary").click();
    await selection.getByRole("button", { name:"下一项明细" }).click();
    await selection.getByRole("link", { name:"下载 " + step.name }).waitFor();
    assert(new URL(tab.url()).searchParams.get("task")==="current","新单进入待选型");
    checks.push("从已有询价建立独立报价，保留来源、交期、稳定明细及原图，原单可核对");

    await tab.goto(url("?role=sales"));
    await tab.setViewportSize({ width: 390, height: 700 });
    await tab.emulateMedia({ colorScheme: "dark" });
    await tab.evaluate(() => workbenchAppearance.select("system"));
    await tab.locator("#sales-create-quote").click();
    assert(await form.evaluate(el => document.documentElement.dataset.theme === "dark" && getComputedStyle(el).backgroundColor !== "rgb(255, 255, 255)"), "实际切换深色表单");
    assert(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "窄屏无横向溢出");
    await form.getByRole("button", { name: "创建草稿", exact: true }).waitFor();
    await form.getByRole("button", { name: "取消", exact: true }).click();
    await form.waitFor({ state: "hidden" });
    checks.push("窄屏深色窗口可关闭并保持可见操作");

    const other = await context.newPage();
    other.setDefaultTimeout(5500);
    await other.goto(url("?role=sales"));
    const [first, second] = await Promise.all([createQuoteDraft(tab, "上支板客户"), createQuoteDraft(other, "下支板客户")]);
    assert(first.code && second.code && first.code !== second.code &&
      first.requestId && second.requestId && first.requestId !== second.requestId, "并行创建的本地草稿各自取号");
    await Promise.all([tab.goto(url("?role=sales")), other.goto(url("?role=sales"))]);
    await tab.locator('#sales-rows [data-request-id="' + second.requestId + '"]').waitFor();
    await other.locator('#sales-rows [data-request-id="' + first.requestId + '"]').waitFor();
    assert(errors.length === 0, errors.join("; "));
    checks.push("两个标签页同时建单分别取号，均能看到对方的草稿，无脚本异常");
    return { passed: checks.length, checks };
  } finally { await context.close(); }
}
