// Only run on the disposable staff_accounts_fixture.py. Never visit a real personnel store.
async page=>{
  const url=new URL(page.url()),o=url.origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(o)||o.endsWith(":61101")||
      (await (await page.request.get(o+"/staff-fixture")).json()).fixture!=="staff-accounts")
    throw Error("需要独立的虚构账号准备库");
  const section=url.hash.slice(1),run=key=>!section||section.split(",").includes(key);
  const checks=[],errors=[],writes=[];
  page.setDefaultTimeout(4000);
  page.on("pageerror",err=>errors.push(err.message));
  page.on("request",r=>{
    if(r.method()==="POST")writes.push(r.url().endsWith("/staff-directory/manage")?r.postDataJSON().action:r.url());
  });
  const root=page.locator("#staff-directory"),d=root.locator(".mg-dialog[open]");
  const rows=root.locator(".aa-page tbody tr");
  const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const btn=(name,scope=root)=>scope.getByRole("button",{name,exact:true});
  const click=(label,scope=root)=>btn(label,scope).first().click();
  const editor=page.locator(".staff-editor");
  const employee=name=>rows.filter({hasText:name}).first();
  const query=root.getByRole("searchbox",{name:"搜索员工",exact:true});
  const rowAction=async(row,label)=>{
    await row.locator("[popovertarget]").click();
    await click(label,row);
  };
  const inspect=name=>rowAction(employee(name),"开通检查");
  const filter=async(key,label)=>{
    if(key!=="dept")await root.locator('[popovertarget=aa-panel]').first().click();
    await root.locator(`select[data-aa-filter="${key}"]`).selectOption({label});
    if(key!=="dept")await click("完成");
  };
  const has=async (label,scope=root)=>{await scope.getByText(label,{exact:false}).first().waitFor();checks.push(label);};
  const close=async()=>{await page.keyboard.press("Escape");await d.waitFor({state:"hidden"});};
  const safe=async label=>{
    const issues=await root.evaluate(el=>[el,...el.querySelectorAll(".aa-page,.ac-grid,.mg-formbody,.mg-dialog[open],#aa-panel,.aa-surface,.aa-tools,.ac-foot")].filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>[x.className,x.scrollWidth,x.clientWidth]));
    check(!issues.length,label+JSON.stringify(issues));
  };
  const resize=(width,height)=>page.setViewportSize({width,height});
  const shot=async name=>{
    await root.locator(".mg-toast").waitFor({state:"hidden",timeout:5000});
    await page.mouse.move(1,1);
    await page.screenshot({path:"staff-account-"+name+".jpg",quality:93,animations:"disabled"});
  };
  const save=async text=>{
    const wait=page.waitForResponse(r=>r.url().endsWith("/staff-directory/manage")&&r.request().method()==="POST"&&r.request().postDataJSON().action==="accountDraft");
    await click(text,d);
    const res=await wait;if(!res.ok())throw Error((await res.json()).error);
    await d.waitFor({state:"hidden"});checks.push(text);
  };
  const go=async(tab="accounts")=>{
    await page.goto(o+"/project-workbench.html?view=staff"+(tab?"&tab="+tab:""));
    await query.waitFor();
  };
  const edit=async name=>{
    await employee(name).locator("td").nth(2).click();
    await editor.waitFor();
  };
  const pick=async(key,label)=>{
    await editor.locator('[data-field="'+key+'"] button').first().click();
    await page.getByRole("option",{name:label,exact:true}).click();
  };
  const dismiss=async()=>{
    await page.keyboard.press("Escape");await editor.waitFor({state:"hidden"});
  };
  const change=async(action,label,scope)=>{
    const waiting=page.waitForResponse(r=>r.url().endsWith("/staff-directory/manage")&&r.request().method()==="POST"&&r.request().postDataJSON().action===action);
    await click(label,scope);
    const res=await waiting;
    if(!res.ok())throw Error((await res.json()).error);
    const data=res.request().postDataJSON().data;
    if(action==="accountEdit"){
      check(!Object.hasOwn(data.patch,"roles"),"账号修改不含角色");
      if(!data.create)check(Object.keys(data.patch).join()==="contact","仅提交已修改的联系字段");
    }
    if(action==="assignRoles")check(Object.keys(data).sort().join()==="ids,roles","权限提交只含角色");
    await scope.waitFor({state:"hidden"});checks.push(label);
  };
  const visibility=show=>page.evaluate(show=>{
    if(!show)Object.defineProperty(document,"hidden",{configurable:true,value:true});
    else delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  },show);
  await resize(1440,908);
  await page.goto(o+"/start");
  await go("");
  if(run("list")){
    await has("共 48 人");
    check(await page.title()==="员工账号 · NODO","管理页标题");
    check(await rows.count()===20,"初始每页 20 人");
    check(!await page.getByRole("link",{name:/^(账号管理|员工目录|岗位与权限配置|岗位管理|角色与权限|变更记录)$/}).count(),"侧栏无旧入口");
    check(!await root.locator(".ac-filters,.aa-drawer").count()&&!await btn("批量复核").count(),"隐藏非常用操作");
    await safe("宽屏布局");await shot("roster");
    await filter("state","待激活 0");await has("暂无待激活的个人账号");await click("清除筛选");
    await filter("state","暂不办理 1");
    check(await rows.count()===1&&await btn("开通预演").count()===0,"非在职筛选");
    await click("重置");
    await filter("role","建议 · 技术设计人员");
    check(await rows.count()>0&&await rows.count()<20,"筛选未采纳建议");
    await click("重置");
    await filter("dept","运营中心 / 图纸中心");
    await filter("job","电气设计");await filter("role","技术设计人员");
    check(await rows.count()===2,"部门包含子级并组合筛选岗位角色");
    await query.fill("Ａ-104");
    check(await rows.count()===1,"工号归一化");
    await rows.first().getByRole("checkbox").check();
    await has("已选 1 人");check(!await editor.count(),"勾选不编辑");
    await click("清空搜索");
    check(!await btn("批量复核").count(),"搜索清空选择");
    await click("重置");
    await root.locator("[data-aa-all]").check();
    await click("下一页");await rows.first().getByRole("checkbox").check();await has("已选 21 人");
    await click("选择全部 48 人");await has("已选 48 人");await click("取消选择");
    await root.locator("[name=aaSize]").selectOption("50");check(await rows.count()===48,"每页人数切换");
    await filter("flag","工号待处理");await query.fill("001");await inspect("姚初月");
    await has("工号已被现有账号占用",d);
    await click("完善",d.locator(".aa-checks li").nth(1));
    check(await editor.locator('[name="number"]').evaluate(x=>x===document.activeElement),"直达工号输入");
    await dismiss();await go("directory");await has("共 48 人");await go("organization");await has("共 48 人");await go();
  }
  if(run("edit")){
    await edit("卢南禾");
    check(await editor.locator("[name=name]").inputValue()==="卢南禾","点击部门直达本人编辑");
    check(!await editor.locator('[name=roles],input[type=password]').count()&&!await root.locator("dialog").count(),"无详情层和授权字段");
    await has("个人登录未开通",editor);
    check(await btn("保存",editor).isDisabled(),"未修改禁用保存");
    await shot("editor");
    await editor.locator("[name=manager]").click();
    const manager=editor.locator('[role=listbox]');
    await manager.waitFor();await page.waitForTimeout(290);
    check(await manager.evaluate(el=>{const rect=el.getBoundingClientRect(),d=el.closest('[role=dialog]').getBoundingClientRect();return rect.top>=d.top&&rect.bottom<=d.bottom;}),"主管选项在弹窗内");
    await page.keyboard.press("Escape");await manager.waitFor({state:"hidden"});
    check(await editor.isVisible(),"Esc 只关闭候选框");
    await editor.locator("[name=contact]").fill("分机 523");
    await page.keyboard.press("Escape");await has("有未保存的修改",editor);
    await click("继续编辑",editor);
    await visibility(false);
    check(!await page.locator('.staff-editor,#staff-directory tr').count(),"后台无弹窗和名单");
    await visibility(true);await editor.waitFor();
    check(await editor.locator("[name=contact]").inputValue()==="分机 523","同一管理员恢复未提交内容");
    await click("取消",editor);await click("放弃修改",editor);await editor.waitFor({state:"hidden"});
    check(!writes.length,"取消没有写入");
    await query.fill("A-104");
    await rows.first().locator('.aa-id').press("Enter");
    check(await editor.locator("[name=contact]").inputValue()!=="分机 523","键盘编辑无残留");
    await editor.locator("[name=number]").fill("A-103");await click("保存",editor);await has("正式工号已使用",editor);
    await editor.locator("[name=number]").fill("A-104");await editor.locator("[name=contact]").fill("分机 807");
    await change("accountEdit","保存",editor);
    check(await query.inputValue()==="A-104"&&await rows.count()===1,"保存保留搜索");
    await edit("卢南禾");check(await editor.locator("[name=contact]").inputValue()==="分机 807","重新打开已保存的联系信息");
    await dismiss();await click("清空搜索");
    await click("新增员工");await click("保存",editor);await has("请填写姓名",editor);
    await editor.locator("[name=name]").fill("何雪松");
    await pick("department","运营中心");
    await pick("job","电气设计");
    await click("取消",editor);await click("放弃修改",editor);await editor.waitFor({state:"hidden"});
    await inspect("卢南禾");await has("已满足 8 / 8 项",d);await safe("开通检查");await shot("check");await close();
    await rowAction(employee("卢南禾"),"业务关系");await has("图纸设计",d);await close();
    await rowAction(employee("卢南禾"),"变更记录");await has("确认岗位权限",d);await close();
    await inspect("林栖远");await click("核对",d.locator(".aa-checks li").first());await has("同名",d);await close();
  }
  if(run("rights")){
    await page.getByRole("link",{name:"权限管理",exact:true}).click();
    await has("分配角色");await shot("rights");
    const person=root.locator(".ac-grid tbody tr").filter({hasText:"卢南禾"});
    await person.locator("td").nth(2).click();await has("业务角色",d);await shot("roles");
    check(!await d.locator("[name=number],[name=department],[name=contact]").count(),"分配角色无账号字段");
    await close();
    const another=root.locator(".ac-grid tbody tr").nth(11);
    await click("分配角色",another);
    await d.locator('[name=roles][value=sales]').check();
    await change("assignRoles","保存角色",d);
    await has("销售人员",another);await click("核验权限",person);await has("已确认权限",d);await close();
    await click("角色模板");await has("新增角色");await click("返回权限管理");
    await click("岗位建议");await has("查看建议");await click("返回权限管理");
    await page.getByRole("link",{name:"员工账号",exact:true}).click();await query.waitFor();
  }
  if(run("preview")){
    const prior=writes.length;
    await query.fill("A-111");await rowAction(rows.first(),"开通预演");await has("已确认权限",d);
    const sim=d.locator(".aa-surface"),scene=d.locator("[name=aaCase]");
    await click("订单管理",sim);await click("审批",sim);
    await has("审批时的敏感字段",sim);await safe("预演布局");await shot("preview");
    await scene.selectOption("self");await has("不可操作",sim);
    check(!await btn("审批",sim).count(),"本人提交不能审批");
    await scene.selectOption("other");await has("此场景没有可见菜单",d);
    await scene.selectOption("mine");await has("可见菜单",d);
    await click("开通检查",d);await has("开通条件",d);await close();
    await query.fill("电气设计");await rowAction(rows.last(),"开通预演");
    await has("建议角色推演",d);await close();
    check(writes.slice(prior).every(x=>x==="accountPreview"),"预演无业务提交");
    await query.fill("");
  }
  if(run("batch")){
    await root.locator("[data-aa-all]").check();await click("选择全部 48 人");await click("开通检查");
    await has("拟保存 4 份",d);await has("涉及的菜单与数据范围",d);
    await safe("混合批次检查");await shot("batch");
    await d.locator(".aa-range summary").first().click();await has("敏感字段",d);
    await save("保存 4 份准备方案");
    check(await root.evaluate(el=>el.querySelector(".mg-toast").getBoundingClientRect().bottom<
      el.querySelector(".ac-foot").getBoundingClientRect().top),"提示不遮住分页");
    await has("已准备");
    await page.reload();await has("已准备");
    await filter("flag","已保存准备");check(await rows.count()===4,"已保存筛选");
    await inspect("卢南禾");await click("撤回准备",d);
    await d.locator("[name=reason]").fill("核对调整范围");
    await save("确认撤回");check(await rows.count()===3,"撤回后筛选自动更新");
    await click("重置");
  }
  if(run("single")){
    await query.fill("A-109");await inspect("宋映川");
    await click("核对准备方案",d);await has("逐人核对依据",d);
    await click("保存准备方案",d);
    check(await d.isVisible()&&await d.locator("input:invalid,select:invalid").count()>0,"逐人准备校验");
    await d.locator("[name=entry]").selectOption("技术工作台");
    await d.locator("[name=reason]").fill("职责和范围已逐人核实");
    await page.keyboard.press("Escape");await has("有尚未保存的修改",d);
    await click("继续编辑",d);await save("保存准备方案");
    await inspect("宋映川");await has("技术工作台",d);
    await close();await rowAction(employee("宋映川"),"变更记录");await has("职责和范围已逐人核实",d);await close();
    await query.fill("");
  }
  if(run("sizes")){
    await resize(900,860);await safe("平板布局");
    await resize(430,875);await safe("窄窗口列表");
    await filter("state","具备开通条件 7");await shot("compact");
    check(await rows.count()===7,"小屏状态筛选");
    await inspect("卢南禾");await safe("小屏详情");
    await click("开通预演",d);await has("权限来源",d);await safe("小屏预演");
    await shot("small-preview");await close();
    await rows.first().getByRole("checkbox").check();await click("选择全部 7 人");await click("开通检查");await has("暂不符合",d);await safe("小屏批量检查");await close();
    await click("取消选择");await resize(360,740);await safe("最窄列表");await edit("卢南禾");
    check(await editor.evaluate(el=>el.clientWidth>=el.scrollWidth-1),"小屏编辑无横向溢出");await shot("compact-editor");await dismiss();
    await resize(1440,908);
    await go();
  }
  if(run("privacy")){
    await inspect("卢南禾");await click("开通预演",d);await has("权限来源",d);
    await page.evaluate(()=>{
      Object.defineProperty(document,"hidden",{configurable:true,value:true});
      document.dispatchEvent(new Event("visibilitychange"));
    });
    check(!await root.locator("dialog,table").count()&&!(await root.textContent()).includes("卢南禾"),"隐藏后清空");
    check(await page.evaluate(()=>![location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(s=>s.includes("卢南禾")||s.includes("A-104"))),"无身份信息持久化");
    await go();await has("共 48 人");
  }
  if(run("handoff")){
    await go("");
    await query.fill("林栖远");
    const duplicate=rows.last();
    const chosen=await duplicate.getAttribute("data-employee");
    await rowAction(duplicate,"管理权限");
    await has("分配角色",d);
    check(await page.title()==="权限管理 · NODO"&&!page.url().includes(chosen),"从名单转入独立权限页且地址不含人员编号");
    await close();
    check(await root.locator('[data-mg=assign]:focus').getAttribute("data-key")===chosen,"同名员工按内部编号定位");
    await page.getByRole("link",{name:"员工账号",exact:true}).click();await query.waitFor();
    check(await query.inputValue()==="林栖远"&&await rows.count()===2,"返回保留筛选");
    await click("清空搜索");await inspect("沈砚秋");
    await click("核验权限",d);await has("权限核验",d);await close();
  }
  if(run("conflict")){
    await go("");
    await edit("卢南禾");
    await editor.locator('[name=contact]').fill("分机 321");
    const other=await page.context().newPage();
    try {
      await other.goto(o+"/project-workbench.html?view=staff");
      await other.locator(".aa-id").filter({hasText:"卢南禾"}).click();
      const otherEditor=other.locator(".staff-editor");
      await otherEditor.locator('[name=contact]').fill("分机 666");
      await click("保存",otherEditor);await otherEditor.waitFor({state:"hidden"});
    } finally {await other.close();}
    await click("保存",editor);await has("其他页面已保存新版本",editor);
    check(await editor.locator("[name=contact]").inputValue()==="分机 321","冲突保留本页输入");
    await click("放弃修改并刷新",editor);await query.waitFor();await edit("卢南禾");
    check(await editor.locator("[name=contact]").inputValue()==="分机 666","刷新读取已保存内容");
    await dismiss();
    await click("新增员工");await editor.locator("[name=name]").fill("何雪松");
    await pick("department","运营中心");
    await pick("job","电气设计");await change("accountEdit","保存",editor);
    await query.fill("何雪松");await has("共 1 人");await edit("何雪松");
    await has("个人登录未开通",editor);await dismiss();
  }
  check(!errors.length,"脚本异常 "+errors.join("，"));
  check(writes.every(x=>["accountCheck","accountPreview","accountDraft","accountEdit","assignRoles","verify"].includes(x)),"无其他接口提交");
  return {count:checks.length,checks,writes};
}
