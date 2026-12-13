// nodo · exercises only the temporary fictional staff_accounts_fixture.py workspace.
async page=>{
  const {origin,hash}=new URL(page.url());
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)||origin.endsWith(":61101")||
    (await (await page.request.get(origin+"/staff-fixture")).json()).fixture!=="staff-accounts")
    throw Error("仅限独立虚构账号库");
  const checks=[],errors=[];
  const run=k=>!hash||hash.slice(1).split(",").includes(k);
  const check=(ok,m)=>{if(!ok)throw Error(m);checks.push(m);};
  page.setDefaultTimeout(4500);
  page.on("pageerror",err=>errors.push(err.message));
  const area=page.locator("#staff-directory"), editor=page.locator(".staff-editor"), crop=page.locator(".np-dialog");
  const dialog=area.locator(".mg-dialog[open]"),settings=page.locator(".np-settings");
  const get=(el,text)=>el.getByRole("button",{name:text,exact:true});
  const shot=async name=>{
    await page.mouse.move(1,1);
    await area.locator(".mg-toast").waitFor({state:"hidden"});
    await page.waitForTimeout(350);
    await page.screenshot({path:"staff-identity-"+name+".jpg",quality:93,animations:"disabled"});
  };
  const safe=async(el,label)=>check(await el.evaluate(x=>x.scrollWidth<=x.clientWidth+1),label);
  const gone=el=>el.waitFor({state:"hidden"});
  const go=async(tab="")=>{
    await page.goto(origin+"/project-workbench.html?view=staff&tab="+tab);
    await area.locator(".ac-grid tbody tr").first().waitFor();
  };
  const openMenu=async label=>{
    await page.locator("#workspace-account button").first().click();
    await page.getByRole("menuitem",{name:label,exact:true}).click();
  };
  const upload=async()=>{
    // A geometric pattern, generated entirely inside this disposable page.
    await crop.locator('input[type="file"]').evaluate(async input=>{
      const canvas=document.createElement("canvas");
      canvas.width=670;canvas.height=440;
      const c=canvas.getContext("2d");
      c.fillStyle="#163e48";c.fillRect(0,0,670,440);
      c.fillStyle="#f8cf84";c.beginPath();c.arc(390,159,78,0,7);c.fill();
      for(const [x,y,r,color] of [[80,595,385,"#327c80"],[515,595,360,"#74bfb0"],[223,735,410,"#22545f"]]){
        c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,7);c.fill();
      }
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      const dt=new DataTransfer();
      dt.items.add(new File([blob],"山色.png",{type:"image/png"}));input.files=dt.files;
      input.dispatchEvent(new Event("change",{bubbles:true}));
    });
    await crop.locator("canvas").waitFor();
  };
  await page.setViewportSize({width:1440,height:908});
  await page.goto(origin+"/start");
  await go();
  if(run("crop")){
    const row=area.locator(".aa-page tr[data-employee]").first(),picture=row.locator(".aa-picture");
    const before=await picture.locator(".sd-avatar").getAttribute("data-tone");
    await area.evaluate(x=>Promise.allSettled(x.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)));
    await page.mouse.move(1,1);
    await picture.hover();await area.locator(".sd-person-tip").waitFor();
    checks.push("悬停查看人员资料");
    await picture.click();await crop.waitFor();
    check(await editor.count()===1&&!await editor.isVisible()&&!await area.locator(".sd-person-tip").count(),"裁剪时收起底层编辑窗和浮层");
    await crop.locator('input[type="file"]').evaluate(input=>{
      const dt=new DataTransfer();dt.items.add(new File(["oops"],"a.txt",{type:"text/plain"}));
      input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}));
    });
    await crop.getByRole("alert").waitFor();checks.push("非图片提示");
    await upload();
    await get(crop,"放大").click();
    await crop.locator("canvas").press("ArrowLeft");
    const a=await crop.locator("canvas").evaluate(c=>c.toDataURL());
    const bounds=await crop.locator("canvas").boundingBox();
    await page.mouse.move(bounds.x+75,bounds.y+110);await page.mouse.down();
    await page.mouse.move(bounds.x+131,bounds.y+113,{steps:4});await page.mouse.up();
    await shot("crop");
    check(await crop.locator("canvas").evaluate(c=>c.toDataURL())!==a,"照片拖动和缩放");
    await get(crop,"使用头像").click();await gone(crop);
    check(await get(editor,"保存").isEnabled(),"裁剪尚未提交");
    await get(editor,"取消").click();await get(editor,"放弃修改").click();await gone(editor);
    check(!await picture.locator(".has-picture").count(),"丢弃头像未写入");
    await row.locator(".aa-id").click();await get(editor,"更换头像").click();await upload();
    await get(crop,"使用头像").click();await gone(crop);
    await get(editor,"保存").click();await gone(editor);
    await picture.locator(".has-picture").waitFor();await page.reload();
    await picture.locator(".has-picture").waitFor();checks.push("保存与刷新头像");
    await picture.click();await get(crop,"恢复默认头像").click();await gone(crop);
    await get(editor,"保存").click();await gone(editor);
    check(!await picture.locator(".has-picture").count()&&before===await picture.locator(".sd-avatar").getAttribute("data-tone"),"恢复原文字和底色");
    await page.setViewportSize({width:360,height:724});
    await picture.click();await upload();await safe(crop,"窄屏头像无溢出");
    await page.keyboard.press("Escape");await gone(crop);check(await editor.isVisible(),"Esc 仅关闭头像窗口");
    await page.keyboard.press("Escape");await gone(editor);
    await page.setViewportSize({width:1440,height:908});
  }
  if(run("profile")){
    await openMenu("个人资料");await settings.locator(".np-details").waitFor();
    await shot("profile");
    await get(settings,"更换头像").click();await upload();
    await get(crop,"使用头像").click();await gone(crop);
    await get(settings,"保存头像").click();
    await settings.getByText("头像已保存").waitFor();
    check((await page.locator("#workspace-account img").first().getAttribute("src")).startsWith("data:image/jpeg"),"个人头像同步到菜单");
    await get(settings,"更换头像").click();await get(crop,"恢复默认头像").click();await gone(crop);
    await get(settings,"保存头像").click();await settings.getByText("头像已保存").waitFor();
    await get(settings,"关闭").click();await gone(settings);
    await openMenu("账号安全");await settings.getByText("当前会话").waitFor();
    check(await settings.locator('a[href="/account/password"]').count()===1,"密码入口与真实会话");
    await shot("security");
    await get(settings,"关闭").click();await gone(settings);
    await openMenu("切换账号");await page.locator(".preview-account-option").first().waitFor();
    check(await page.locator(".preview-account-option .nodo-photo").count()===5,"原五个预览账号与头像");
    await page.keyboard.press("Escape");await gone(page.locator(".preview-account-dialog"));
  }
  if(run("permissions")){
    await go();
    const person=area.locator(".aa-page tbody tr").filter({hasText:"卢南禾"}).first();
    await person.locator(".aa-id").click();await get(editor,"管理权限").click();
    await dialog.locator("[name=findRole]").waitFor();
    check((await dialog.locator(".mg-assign").innerText()).includes("卢南禾"),"从编辑窗口进入本人权限");
    await dialog.locator("[name=findRole]").fill("技术设计");
    check(await dialog.locator("[data-choose-role]:visible").count()===1,"筛选角色");
    await dialog.locator("[name=findRole]").fill("");
    await dialog.locator(".mg-limits summary").click();
    const limit=dialog.locator('.mg-limit[data-role=design]');
    await limit.locator("[name=project]").selectOption({index:1});
    check(await limit.locator("[name=until]").evaluate(x=>x.required),"指定项目须有截止日");
    await limit.locator("[name=until]").fill("2030-01-08");
    await limit.locator("[name=taskOnly]").check();
    await shot("limits");
    await get(dialog,"保存角色").click();await gone(dialog);
    const r=area.locator("[data-permission-row]").filter({hasText:"卢南禾"}).first();
    await r.getByText("截至 2030-01-08").waitFor();
    await get(r,"核验权限").click();
    await dialog.locator("[name=acCase]").selectOption("outsideProject");
    await dialog.getByText("该场景没有可用菜单").waitFor();checks.push("项目范围外拒绝");
    await dialog.locator(".ac-record summary").click();
    await dialog.locator("[name=acRef]").selectOption({index:1});
    await dialog.locator("[data-decision]").getByText("无权访问").first().waitFor();checks.push("真实归属未绑定不冒认");
    await get(dialog,"关闭").click();await gone(dialog);
    await get(area,"岗位建议").click();
    await area.locator('[data-mg="ac-filter"][data-key="todo"]').click();
    check(!await area.locator(".ac-grid tr").getByText("已配置",{exact:true}).count(),"仅列待处理");
    await get(area,"返回权限管理").click();
    await get(area,"角色模板").click();
    await area.locator(".mg-picker-list button").filter({hasText:"销售主管"}).click();
    await get(area,"编辑角色").click();
    await dialog.locator(".mg-permissions-grid").waitFor();
    await shot("matrix");
    const menu=dialog.locator('[data-menu="订单管理"]');
    await dialog.locator("[name=findMenu]").fill("订单管理");
    await menu.locator("select").selectOption("指定任务");
    await get(dialog,"保存角色").click();await gone(dialog);
    await get(area,"编辑角色").click();check(await menu.locator("select").inputValue()==="指定任务","菜单单独范围持久化");
    await page.setViewportSize({width:390,height:810});
    await safe(dialog.locator(".mg-permissions-grid"),"窄屏权限矩阵");
    await page.keyboard.press("Escape");await gone(dialog);
    await go("access");
    await get(area,"分配角色").first().click();await safe(dialog.locator(".mg-formbody"),"窄屏分配角色");
    await page.keyboard.press("Escape");await gone(dialog);
  }
  check(!errors.length,"无页面异常 "+errors.join("/"));
  return {count:checks.length,checks};
}
