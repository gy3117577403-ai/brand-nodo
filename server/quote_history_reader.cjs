"use strict";
// This browser has its own profile. Only the configured quotation form is read.
const fs = require("node:fs");
const {createHash} = require("node:crypto");
const {join} = require("node:path");
const fields = new Map([["项目原始资料1","source1"],["项目原始资料2","source2"],
  ["项目原始资料3","source3"],["项目原始资料4","source4"],
  ["成本文件","costFile"],["报价文件","quoteFile"],["成本复核文件","reviewFile"]]);
const emit = x=>process.stdout.write(JSON.stringify(x)+"\n");
const check = (value, reason="source")=>{if (!value) throw Object.assign(new Error(reason),{reason});};
const now = ()=>new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace("T"," ");
function clock(raw, observed){
  let value=(raw||"").trim();
  const match=value.match(/^(今天|昨天|前天)\s*(\d\d?:\d\d:\d\d)$/);
  if(match){
    const date=new Date(observed.slice(0,10)+"T00:00:00Z");
    date.setUTCDate(date.getUTCDate()-["今天","昨天","前天"].indexOf(match[1]));
    value=date.toISOString().slice(0,10)+" "+match[2].padStart(8,"0");
  }
  return value;
}

// These functions deliberately use displayed labels, cells, and recorded remarks only.
function readForm(detail){
  const data={};
  for(const widget of detail.querySelectorAll(".fx-form-data-widget")){
    if(!widget.getClientRects().length)continue;
    const label=widget.querySelector(".widget-label")?.innerText.trim().replace(/^\*\s*/,"");
    const box=widget.querySelector(".widget-data");
    if(label&&box)data[label]=box.innerText.trim();
  }
  return data;
}
function readFlow(cards){
  return cards.map(el=>{
    const text=el.innerText.trim(), lines=text.split("\n");
    const pick=s=>el.querySelector(s)?.innerText.trim()||"";
    const node=pick(".flow-log-title .title").split("\n")[0]||lines[0];
    const n={node,at:pick(".time"),action:pick(".action"),copies:[],text,
      names:[...el.querySelectorAll(".operator-name")].map(n=>n.innerText.trim()).filter(Boolean),
      start:text.match(/开始处理[：:]\s*([^\n]+)/)?.[1]?.trim()||"",
      duration:text.match(/处理耗时[：:]\s*([^\n]+)/)?.[1]?.trim()||""};
    if(lines[1]==="(转交)")n.suffix=lines[1];
    if(lines[1]?.startsWith("累计耗时"))n.total=lines[1];
    return n;
  });
}
function readLogs(rows){
  return rows.map(el=>{
    const get=(node,selector)=>node.querySelector(selector)?.innerText.trim()||"";
    const text=el.innerText.trim();
    const changes=[...el.querySelectorAll(".fx-field-log")].map(line=>{
      const diff=line.querySelector(".data-diff"),key=get(line,".label-text");
      return {key,old:get(line,".old-value"),value:get(line,".new-value"),text:diff?.innerText.trim()||""};
    });
    return {at:get(el,".log-time"),action:get(el,".header-info .darken")||text.split("\n")[2],
      count:get(el,".update-count").replace(/\s/g,""),text,changes,
      names:[get(el,".header-info .name .x-biz-member-name")||get(el,".header-info .name")].filter(Boolean)};
  });
}
function readComments(container){
  const get=(node,selector)=>node.querySelector(selector)?.innerText.trim()||"";
  if(container.innerText.trim()==="暂无评论")return [];
  const selector=".comment-item,.fx-comment-item,.comment-list-item,.fx-data-comment-item";
  const items=[...container.querySelectorAll(selector)].filter(x=>x.getClientRects().length);
  const rows=items.length?items:[...container.children].filter(x=>x.getClientRects().length&&x.innerText.trim());
  const output=rows.map(row=>{
    const actor=get(row,".comment-author .x-biz-member-name,.comment-creator,.comment-user .name,.x-biz-member-name,.author-name,.user-name,.member-name");
    const at=get(row,".comment-time,.create-time,.time-view,.comment-date,.time,time");
    const content=row.querySelector(".comment-text,.comment-body,.comment-content,.text-content,.rich-text");
    const text=content?.innerText.trim()||"";
    const reply=get(row,".reply-to,.reply-user,.quoted-comment");
    return {actor,at,text,reply,raw:row.innerText.trim()};
  });
  return output.length&&output.every(c=>c.actor&&c.at&&c.text)?output:null;
}

async function more(panel, reason){
  for(let i=0;i<40;i++){
    const button=panel.getByText(/^(加载更多|查看更多|展开更多|查看更多评论|加载更多评论|查看更多日志|更早的评论)$/).filter({visible:true}).first();
    if(!await button.count())return;
    const previous=await panel.innerText();
    await button.click();
    for(let j=0;j<50&&await panel.innerText()===previous;j++)await new Promise(r=>setTimeout(r,100));
    check(await panel.innerText()!==previous,reason);
    await panel.locator(".x-loading:visible,.is-loading:visible").first().waitFor({state:"hidden"});
  }
  check(false,reason);
}

async function getTimeline(page, expected, observed){
  const panel=page.locator(".fx-form-data-log:visible");
  const tab=async label=>panel.locator(".tab-header-item").filter({hasText:new RegExp("^"+label+"$")}).click();
  await tab("流程动态");
  const cards=panel.locator(".fx-flow-log-item:visible");
  await cards.first().waitFor();
  await more(panel,"flow");
  const flow=await cards.evaluateAll(readFlow);
  const pending=expected.copies.slice();
  for(const [i,n] of flow.entries()){
    n.at=clock(n.at,observed);n.start=clock(n.start,observed);
    if(n.action!=="抄送")continue;
    const unique=x=>x.at===n.at&&x.node===n.node;
    if(pending.filter(unique).length===1&&flow.filter(unique).length===1&&/^\d{4}-/.test(n.at)){
      const known=pending.find(unique);
      n.copies=known.copies;n.copyTime=known.copyTime;continue;
    }
    await cards.nth(i).locator(".fx-flow-log-cc-member").click();
    const dialog=page.locator(".fx-cc-members-dialog:visible");
    await dialog.locator(".member-name").first().waitFor();
    n.copyText=(await dialog.locator(".members-dialog-content").innerText()).trim();
    n.copyTime=clock(await dialog.locator(".time-view").innerText(),observed);
    n.copies=(await dialog.locator(".members-list .member-name").allInnerTexts()).map(x=>x.trim()).filter(Boolean);
    check(n.copies.length,"flow");
    await dialog.locator(".dialog-header-buttons .close-btn").click();
    await dialog.waitFor({state:"hidden"});
  }
  await tab("数据日志");
  const entries=panel.locator(".fx-data-log-list .log-item:visible");
  await entries.first().waitFor();
  await more(panel,"logs");
  const logs=await entries.evaluateAll(readLogs);
  for(const entry of logs)entry.at=clock(entry.at,observed);
  await tab("评论");
  const list=panel.locator(".fx-comment-list .comment-list:visible");
  await list.waitFor();
  await list.locator(".result-description,.comment-item,.fx-comment-item,.comment-list-item,.fx-data-comment-item").first().waitFor({timeout:3200}).catch(()=>{});
  await more(list,"comments");
  const comments=await list.evaluate(readComments);
  check(comments!==null,"comments");
  for(const item of comments)item.at=clock(item.at,observed);
  return {flow,logs,comments,commentsChecked:true};
}

async function download(page, locator, file, slot){
  // The compact row only exposes its download button on hover. A previous download can
  // move focus to another tab and the next attachment can be below a sticky footer.
  let dl;
  for(let attempt=0;attempt<2&&!dl;attempt++){
    await page.bringToFront();
    await locator.evaluate(el=>el.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"}));
    await locator.hover({timeout:6500});
    const button=locator.locator(".upload-btn-download:visible").first();
    const visible=await button.waitFor({state:"visible",timeout:3500}).then(()=>true,()=>false);
    if(!visible)continue;
    const pending=page.waitForEvent("download",{timeout:30000}).catch(()=>null);
    // Once the control is shown, click it without re-scrolling the hover target.
    await button.evaluate(el=>el.click());
    dl=await pending;
  }
  check(dl,"file");
  const path=join(process.cwd(),slot);
  await dl.saveAs(path);
  check(!await dl.failure(),"file");
  const size=fs.statSync(path).size;
  check(size>0&&size<=500*1024*1024,"limit");
  const hash=createHash("sha256");
  let first=true;
  for await (const data of fs.createReadStream(path)){
    if(first)check(!/^\s*(<!doctype html|<html|<script)/i.test(data.subarray(0,200).toString()),"file");
    first=false;hash.update(data);
  }
  await dl.delete();
  await page.bringToFront();
  return {...file,slot,size,sha256:hash.digest("hex")};
}

async function fileGroup(detail, label){
  const group=detail.locator(".fx-form-data-widget:visible").filter({has:detail.page().locator(".widget-label").getByText(label,{exact:true})});
  // The label can itself be the text node.
  const widget=await group.count()===1?group:detail.locator(".fx-form-data-widget:visible")
    .filter({has:detail.page().locator(".widget-label").filter({hasText:new RegExp("^"+label+"$")})});
  check(await widget.count()===1,"file");
  const nodes=widget.locator(".fx-file-item:visible");
  const files=await nodes.evaluateAll(items=>items.map(item=>{
    const box=item.querySelector(".info-text");
    return ((box?.querySelector(".text-info")?.innerText||"")+(box?.querySelector(".text-ext")?.innerText||"")).trim()
      ||item.querySelector("img[alt]")?.alt||item.querySelector("[title]")?.title||"";
  }));
  check(files.every(Boolean),"file");
  return files.map((name,i)=>({name,field:fields.get(label),locator:nodes.nth(i)}));
}

// The list virtualizes both rows and columns. Read the actual row binding and number together.
async function listPage(page){
  const grid=page.locator(".virtual-table-wrapper:visible").filter({
    has:page.locator("th.table-header-cell").filter({hasText:/^报价编号$/})
  });
  const body=grid.locator(".table-body:visible");
  await body.locator("tr.table-row[data-row-id]").first().waitFor();
  const rows=await body.evaluate(async box=>{
    const head=[...box.closest(".virtual-table-wrapper").querySelectorAll("th.table-header-cell")]
      .find(el=>el.innerText.trim()==="报价编号");
    const result=new Map();
    const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    try{
      box.scrollLeft=0;
      box.scrollTop=0;
      await settle();
      for(;;){
        for(const row of box.querySelectorAll("tr.table-row[data-row-id]")){
          const index=Number(row.getAttribute("data-rowindex"));
          const code=row.cells[head.cellIndex]?.innerText.trim();
          const source=row.getAttribute("data-row-id");
          if(result.has(index)&&result.get(index).source!==source)return [];
          result.set(index,{source,code,index});
        }
        if(box.scrollTop+box.clientHeight>=box.scrollHeight-1)break;
        const top=box.scrollTop;
        box.scrollTop+=Math.max(1,Math.floor(box.clientHeight*.7));
        await settle();
        if(box.scrollTop<=top)return [];
      }
    }finally{box.scrollTop=0;}
    return [...result.values()].sort((a,b)=>a.index-b.index);
  });
  check(rows.length&&rows.every((r,i)=>r.index===rows[0].index+i&&/^[a-f0-9]{24}$/.test(r.source)),"discovery");
  return rows;
}

async function discover(page, items, form){
  const originals=items.filter(x=>x.initial).sort((a,b)=>b.submitted.localeCompare(a.submitted));
  const anchor=originals[0];
  const bound=new Map(items.map(x=>[x.source,x.code]));
  // Use the original source row, not the largest number or the previous run time.
  // Check the displayed submission time again in the detail before importing.
  const stamp=id=>parseInt(id.slice(0,8),16);
  const boundary=stamp(anchor.source);
  const seen=new Set(),fresh=[];
  let reached=false, previous=Infinity;
  for(;;){
    check(form(page.url()),"login");
    const rows=await listPage(page);
    for(const {source,code} of rows){
      const time=stamp(source);
      check(!seen.has(source)&&time<=previous,"discovery");
      previous=time;
      seen.add(source);
      if(source===anchor.source){
        check(code===anchor.code,"identity");
        reached=true;
      }
      if(time<boundary){
        check(reached,"discovery");
        return fresh;
      }
      if(bound.has(source))continue;
      check(/^BJ[0-9]{9}$/.test(code),"discovery");
      fresh.push({source,code});
    }
    const next=page.locator(".page-turn-next:visible");
    if(!await next.count()||await next.evaluate(n=>n.classList.contains("page-btn-disabled"))){
      check(reached,"discovery");
      return fresh;
    }
    const first=rows[0].source;
    await next.click();
    await page.waitForFunction(id=>{
      const box=[...document.querySelectorAll(".virtual-table-wrapper .table-body")].find(n=>n.getClientRects().length);
      const row=box?.querySelector("tr.table-row[data-row-id]");
      return row&&row.getAttribute("data-row-id")!==id&&box.scrollTop===0;
    },first,{timeout:15000});
  }
}

function readSubtable(detail,label){
  const widget=[...detail.querySelectorAll(".fx-form-data-widget")].find(w=>
    w.getClientRects().length&&w.querySelector(".widget-label")?.innerText.trim()===label);
  if(!widget||!widget.querySelector(".subform-table"))return null;
  const table=widget.querySelector(".subform-table");
  const headers=[...table.querySelectorAll("th")].map(n=>n.innerText.trim());
  const expected=label==="成本明细"?["工装编号/项目号","内部码","采购编号/订单号码","编码","名称","柜型","规格型号（W×D×H）","数量","单位","单价（元）","小计（元）","备注"]:["时间","情况说明"];
  if(headers.slice(1).join("|")!==expected.join("|"))return null;
  const rows=[...widget.querySelectorAll(".subform-table tbody tr")].filter(r=>r.cells.length&&r.getClientRects().length);
  if(rows.some(r=>r.cells.length!==headers.length))return null;
  return rows.map(r=>[...r.cells].slice(1).map(c=>c.innerText.trim()));
}

async function initialForm(page,detail,part,facts){
  const title=await page.locator(".header-title .title-text:visible").first().innerText({timeout:3500}).catch(()=>"");
  const fields={...facts};
  let lines,track;
  for(const [title,key] of [["成本核算","成本明细"],["商务报价","报价（元）"],["报价审核","报价审核意见"],["项目跟踪","跟进记录"],["辅助","1.序号"]]){
    await part(title);
    await detail.locator(".widget-label:visible").filter({hasText:key}).first().waitFor();
    const section=await detail.evaluate(readForm);
    if(title==="辅助"){
      fields["辅助/报价批准人员指定"]=section["报价批准人员指定"];
      delete section["报价批准人员指定"];
    }
    Object.assign(fields,section);
    if(title==="成本核算")lines=await detail.evaluate(readSubtable,key);
    if(title==="项目跟踪")track=await detail.evaluate(readSubtable,key);
  }
  check(lines&&track,"form");
  return {title:title.trim(),fields,lines,track};
}

async function capture(page, expected, index, form){
  check(form(page.url()),"login");
  if(await page.evaluate(()=>document.hidden))await page.bringToFront();
  const cell=page.locator("td.table-cell:visible").filter({hasText:new RegExp("^"+expected.code+"$")});
  if(!await cell.count()){
    const search=page.getByPlaceholder("搜索数据",{exact:true}).filter({visible:true}).first();
    await search.fill(expected.code);
    await search.press("Enter");
    await cell.first().waitFor({timeout:12500}).catch(()=>{});
  }
  check(await cell.count()===1,"missing");
  const source=await cell.evaluate(el=>el.closest("tr")?.getAttribute("data-row-id"));
  check(source&&source===expected.source,"identity");
  const detail=page.locator(".fx-form-data-detail:visible");
  for(let attempt=0;attempt<2;attempt++){
    check(form(page.url())&&await cell.count()===1,"missing");
    // Target the text cell itself, away from hover actions and the previous dialog animation.
    check(await cell.evaluate((el,id)=>{
      if(el.closest("tr")?.getAttribute("data-row-id")!==id)return false;
      el.click();return true;
    },source),"identity");
    if(await detail.waitFor({timeout:6000}).then(()=>true,()=>false))break;
    if(await page.locator(".fx-form-data-detail").count())break;
  }
  await detail.waitFor();
  const part=async label=>detail.locator(".tab-header-item").filter({hasText:new RegExp("^"+label+"$")}).click();
  await part("报价备案");
  await detail.locator(".widget-system-data:visible").first().waitFor();
  const facts=await detail.evaluate(readForm);
  const identity={code:facts["报价编号"],customer:facts["客户全称"],subject:facts["项目名称"],submitted:facts["提交时间"]};
  check(identity.code===expected.code&&Object.keys(identity).every(k=>identity[k]&&
    (expected.new||identity[k]===expected[k].trim())),"identity");
  const observed=now();
  const timeline=await getTimeline(page,expected,observed);
  const head=timeline.flow[0],stage=facts["流程状态"],active=stage==="进行中";
  const status={updated:facts["更新时间"],stage,current:active?head.node:null,assignee:active?head.names.join(","):null};
  check(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(status.updated||""),"identity");
  // Only reconcile fields whose change is recorded; preserve the untouched original document.
  for(const row of timeline.logs.slice().reverse()){
    for(const {key,value} of row.changes){
      if(key==="报价结案")status.closed=value||null;
      if(key==="结案确认时间")status.closeTime=/^\d{4}-\d\d-\d\d$/.test(value)?value+" 00:00:00":value||null;
      if(key==="成交价格（元）"&&/^[\d.,]+$/.test(value))status.price=Number(value.replaceAll(",",""));
    }
  }
  const original=expected.new?await initialForm(page,detail,part,facts):{};
  const files=[],seen=new Map();
  let counter=0;
  const groups=[["报价备案",["项目原始资料1","项目原始资料2","项目原始资料3","项目原始资料4"]],
                ["成本核算",["成本文件"]],["商务报价",["报价文件","成本复核文件"]]];
  try{
    for(const [title,labels] of groups){
      await part(title);
      await detail.locator(".widget-label:visible").filter({hasText:new RegExp("^"+labels[0]+"$")}).first().waitFor();
      for(const label of labels){
        const group=await fileGroup(detail,label);
        for(const {name,field,locator} of group){
          const key=field+"\n"+name;
          const occurrence=(seen.get(key)||0)+1;seen.set(key,occurrence);
          const known=expected.files.filter(([k,n])=>k===field&&n===name).length;
          if(status.updated===expected.updated&&occurrence<=known)continue;
          check(form(page.url()),"identity");
          const data=await download(page,locator,{name,field},String(index*10000+(counter++))+".bin");
          files.push(data);
        }
      }
    }
  }catch(e){check(false,e.reason||"file")}
  check(form(page.url())&&(await detail.evaluate(readForm))["更新时间"]===status.updated,"identity");
  return {...identity,source,...original,asOf:observed,status,...timeline,files,filesChecked:true};
}

async function run(config){
  const {chromium}=require(config.playwright);
  const origin=new URL(config.url);
  const form=url=>{
    const u=new URL(url);
    return u.origin===origin.origin&&u.pathname===origin.pathname&&u.hash.startsWith("#/data");
  };
  let context;
  const launch=async headless=>{
    context=await chromium.launchPersistentContext(config.profile,{
      executablePath:config.chrome,headless,acceptDownloads:true,locale:"zh-CN",timezoneId:"Asia/Shanghai",
      viewport:{width:1600,height:1050},args:["--no-first-run","--no-default-browser-check"]});
    const page=context.pages()[0]||await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(config.url,{waitUntil:"domcontentloaded",timeout:50000});
    return page;
  };
  const isReady=page=>page.locator("td.table-cell:visible").first().isVisible();
  try{
    let page=await launch(true);
    await page.locator("td.table-cell:visible").first().waitFor({timeout:12000}).catch(()=>{});
    if(!form(page.url())||!await isReady(page)){
      await context.close();
      emit({kind:"login"});
      page=await launch(false);
      let since=Date.now();
      while(Date.now()-since<300000){
        check(!page.isClosed(),"login");
        if(form(page.url())&&await isReady(page))break;
        const other=context.pages().find(p=>form(p.url()));
        if(other&&other!==page)page=other;
        const here=new URL(page.url());
        if(here.origin===origin.origin&&/^\/(dashboard|workbench)\/?$/.test(here.pathname))
          await page.goto(config.url,{waitUntil:"domcontentloaded",timeout:50000});
        await new Promise(r=>setTimeout(r,1100));
      }
      check(form(page.url())&&await isReady(page),"login");
    }
    check((await page.title()).includes("报价管理"),"identity");
    emit({kind:"scanning"});
    let fresh=[],incomplete=false;
    try{
      fresh=await discover(page,config.items,form);
    }catch(e){
      if(!form(page.url()))throw Object.assign(new Error(),{reason:"login"});
      incomplete=true;
    }
    emit({kind:"discovered",items:fresh,incomplete});
    const pending=fresh.map(({source,code},i)=>[config.items.length+i,
      {source,code,new:true,copies:[],files:[]}]);
    for(const [index,item] of [...pending,...config.items.entries()]){
      const id={index,code:item.code};
      emit({kind:"reading",...id});
      try{
        const row=await capture(page,item,index,form);
        emit({kind:"row",...id,row});
      }catch(e){
        if(page.isClosed()||!form(page.url()))throw Object.assign(new Error(),{reason:"login"});
        emit({kind:"skip",...id,reason:e.reason||"source"});
      }finally{
        if(!page.isClosed()&&form(page.url())){
          const cc=page.locator(".fx-cc-members-dialog:visible .dialog-header-buttons .close-btn");
          if(await cc.count())await cc.click();
          const detail=page.locator(".fx-form-data-detail:visible");
          if(await detail.count()){
            await page.locator(".header-icon .icon-close-normal:visible").last().click();
            await detail.waitFor({state:"hidden"});
          }
        }
      }
    }
  }finally{
    if(context)await context.close().catch(()=>{});
  }
}
if(require.main===module){
  const input=JSON.parse(fs.readFileSync(0,"utf8"));
  run(input).catch(e=>emit({kind:"error",reason:e.reason||"source"}));
}
module.exports={discover,readSubtable,capture,readFlow,readForm,readLogs,readComments,clock};
