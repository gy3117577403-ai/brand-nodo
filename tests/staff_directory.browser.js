// playwright-cli run-code --filename=../../tests/staff_directory.browser.js
// Screenshots are only permitted in this disposable, fictional workspace.
async page => {
  const initial=new URL(page.url()), origin=initial.origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)||origin.endsWith(":61101")) throw Error("仅限隔离环境");
  if ((await (await page.request.get(origin+"/staff-fixture")).json()).fixture!=="staff-directory") throw Error("缺少隔离库标识");
  const checks=[], errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(3500);
  const by=(role,name)=>page.getByRole(role,{name,exact:true});
  const btn=name=>by("button",name);
  const has=async(loc,s)=>{
    if(!(await loc.innerText()).includes(s))throw Error("缺少 "+s);
    checks.push(s);
  };
  const expect=(key,ok)=>{if(!ok)throw Error(key);checks.push(key);};
  const shot=async name=>{
    await page.mouse.move(2,2);
    await page.screenshot({path:"staff-"+name+".jpg",animations:"disabled",quality:92});
  };
  const main=by("main","员工目录");
  const table=by("table","员工目录");
  const search=by("searchbox","搜索员工");
  const dialog=by("dialog","员工档案");
  const change=async (from,to)=>{
    await btn("账号菜单，"+from).click();
    await by("menuitem","切换账号").click();
    await page.locator(".preview-account-option").filter({hasText:to}).click();
    await btn("账号菜单，"+to).waitFor();
  };
  await page.setViewportSize({width:1460,height:920});
  await page.goto(origin+"/start");
  await btn("组织管理").click();
  await by("link","员工目录").click();
  await btn("全部员工 48").waitFor();
  await has(main,"共 48 人");
  await shot("list");
  if (initial.hash!=="#layout") {
    await btn("下一页").click();
    await has(main,"第 21–40 名");
    await by("combobox","每页人数").selectOption("50");
    await has(main,"第 1–48 名");
    await btn("姓名").click();
    expect("姓名升序",await table.getByRole("columnheader",{name:"姓名"}).getAttribute("aria-sort")==="ascending");
    await btn("全部收起").click();
    await btn("展开运营中心").click();
    await btn("图纸中心 10").click();
    await has(main,"共 10 人");
    await search.fill("结构组 章砚书");
    await has(main,"共 1 人");
    await has(table,"待补充");
    await search.fill("没有这条记录");
    await has(main,"没有匹配的员工");
    await btn("查看全部员工").click();
    await btn("岗位未填 4").click();
    await has(main,"共 4 人");
    await btn("暂无复核记录 1").click();
    await has(main,"共 1 人");
  }
  await btn("同名 2").click();
  await has(main,"共 2 人");
  await table.getByRole("button",{name:/查看林栖远的档案/}).first().click();
  await has(dialog,"另有 1 名同名员工");
  await has(dialog,"未开通");
  await has(dialog,"未填写");
  await shot("detail");
  await page.keyboard.press("ArrowRight");
  await has(dialog,"第 2 名");
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await btn("重置").click();
  await page.setViewportSize({width:820,height:780});
  await by("combobox","选择部门").selectOption({label:"制造中心 / 一车间（5）"});
  await has(main,"共 5 人");
  await page.evaluate(()=>workbenchAppearance.select("dark"));
  await shot("narrow");
  await page.setViewportSize({width:540,height:760});
  await has(main,"共 5 人");
  expect("窄窗无横向溢出",await main.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  expect("窄窗姓名横排",await table.locator("tbody th button").first().evaluate(el=>el.offsetHeight<=34));
  await shot("compact");
  await page.evaluate(()=>workbenchAppearance.select("light"));
  await page.setViewportSize({width:1460,height:920});
  if(initial.hash==="#layout") {
    if (errors.length) throw Error(errors.join(" / "));
    return checks;
  }
  await by("link","NODO，返回工作台").click();
  expect("离开清空",await page.locator("#staff-directory tbody").count()===0);
  await page.goBack();
  await btn("全部员工 48").waitFor();
  await change("管理员","销售二");
  expect("销售隐藏目录",!(await btn("组织管理").count()));
  await change("销售二","管理员");
  expect("免密切换不显示目录",!(await btn("组织管理").count()));
  await page.goto(origin+"/project-workbench.html?view=staff");
  await has(main,"预览切换不开放员工档案");
  expect("未泄露数据",!(await page.locator("#staff-directory tr").count()));
  if(errors.length)throw Error(errors.join(" / "));
  return checks;
}
