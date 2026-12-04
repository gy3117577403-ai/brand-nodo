// Run from an open local workbench tab.
async page => {
  const context = await page.context().browser().newContext({ viewport: { width: 1536, height: 960 } });
  try {
    const tab = await context.newPage();
    await tab.clock.setFixedTime(new Date('2026-12-04T12:00:00+08:00'));
    await tab.goto(new URL('?view=dashboard', page.url()).href);
    const sidebar = tab.locator('#home-quote-followup');
    await sidebar.getByRole('heading', { name: '快捷入口' }).waitFor();
    const headings = await sidebar.getByRole('heading', { level: 2 }).allTextContents();
    if (headings.join('/') !== '报价转化漏斗/快捷入口') {
      throw new Error('右栏显示了意外卡片或遗漏现有入口：' + headings.join('/'));
    }
    if (await sidebar.getByRole('button', { name: '安排跟进' }).count()) {
      throw new Error('右栏仍有安排跟进入口');
    }
    if (await tab.getByRole('dialog', { name: /估重算料|同款查价/, includeHidden: true }).count()) {
      throw new Error('已移除的销售工具仍存在弹窗');
    }
    const alerts = sidebar.getByRole('region', { name: '工作台预警', exact: true });
    const business = alerts.getByRole('tab', { name: '业务预警', exact: true });
    const customer = alerts.getByRole('tab', { name: '客户预警', exact: true });
    const businessPanel = alerts.getByRole('tabpanel', { name: '业务预警', exact: true });
    await businessPanel.getByText('逾期 4 天', { exact: true }).waitFor();
    if (await alerts.locator('.home-alert-count').textContent() !== '4 项' || await businessPanel.getByRole('listitem').count() !== 3) {
      throw new Error('业务预警的分组或总数不一致');
    }
    await businessPanel.getByRole('button', { name: '查看全部业务预警' }).click();
    const all = tab.getByRole('dialog', { name: '业务预警', exact: true });
    await all.getByRole('link', { name: /PRJ-0020/ }).waitFor();
    if (await all.getByRole('link').count() !== 4) throw new Error('查看全部未列出四条业务记录');
    await tab.keyboard.press('Escape');
    await all.waitFor({ state: 'hidden' });
    await businessPanel.getByRole('button', { name: /报价超时未回复/ }).click();
    const quotes = tab.getByRole('dialog', { name: '报价超时未回复', exact: true });
    await quotes.getByRole('link', { name: /S00040/ }).click();
    await quotes.waitFor({ state: 'hidden' });
    const task = tab.locator('#home-task-panel');
    await task.getByRole('heading', { name: '报价客户跟进' }).waitFor();
    if (new URL(tab.url()).searchParams.get('quote') !== 'S00040') throw new Error('预警跳转到错误的报价');
    await tab.keyboard.press('Escape');
    await task.waitFor({ state: 'hidden' });
    await businessPanel.getByRole('link', { name: /交付逾期/ }).click();
    await task.getByText(/订单仍在公司内部流转/).waitFor();
    if (new URL(tab.url()).searchParams.get('project') !== 'PRJ-0020') throw new Error('预警跳转到错误的订单');
    await tab.keyboard.press('Escape');
    await task.waitFor({ state: 'hidden' });

    await business.press('ArrowRight');
    const customerPanel = alerts.getByRole('tabpanel', { name: '客户预警', exact: true });
    const sample = customerPanel.getByRole('button', { name: /示例客户 A/ });
    await sample.waitFor();
    if (await customer.getAttribute('aria-selected') !== 'true' || await alerts.locator('.home-alert-count').textContent() !== '1 项' ||
        await customerPanel.getByText('流转异常', { exact: true }).count()) throw new Error('客户页签未独立显示');
    await sample.click();
    const account = tab.getByRole('dialog', { name: '示例客户 A · 客户预警', exact: true });
    await account.getByText('SO-AR-DEMO-001', { exact: true }).waitFor();
    await account.getByText('7 天', { exact: true }).waitFor();
    await account.getByRole('button', { name: '关闭预警明细' }).click();
    await account.waitFor({ state: 'hidden' });
    await sample.and(tab.locator(':focus')).waitFor();
    await customerPanel.getByRole('button', { name: '查看全部客户预警' }).click();
    await tab.getByRole('dialog', { name: '客户预警', exact: true }).getByText('示例客户 A', { exact: true }).waitFor();
    return ['预警页签与计数、业务和客户明细、原单及焦点返回'];
  } finally {
    await context.close();
  }
}
