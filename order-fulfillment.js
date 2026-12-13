/* Shared by order details, sales ledgers and the restricted operator queue. */
window.NodoFulfillment = function (kit) {
  "use strict";
  const {discuss, esc:e, today, date, openForm, field, note, select, pickFile, notify, account} = kit;
  const number = n => Number(n).toLocaleString("zh-CN", {maximumFractionDigits:6});
  const money = cents => Number.isFinite(cents) ? "¥" + (cents/100).toLocaleString("zh-CN", {
    minimumFractionDigits:2,maximumFractionDigits:2}) : "—";
  const qty = n => number(n/1000000);
  const qtyText = (n,l) => qty(n) + " " + e(l.unit);
  const steps = ["下料","折弯","焊接","装配"];
  const labels = {delegate:"指派履约经办人",receiveProduction:"接收生产任务",step:"完成工序",inspect:"登记质检",
    plan:"制定交付计划",ship:"创建发货单",receipt:"登记签收",replace:"核实并补发",print:"查看发货单",
    signContract:"确认合同签订",installment:"新增回款计划",payment:"登记回款",invoice:"登记开票",
    reverse:"冲正",complaint:"登记客诉",caseStep:"处理客诉"};
  const roles = {factory:"生产经办人",inspector:"质检经办人",dispatcher:"发货经办人"};
  const access = (o,k) => o.work.ops?.includes(k);
  const btn = (o,k,ref="",text=labels[k],primary=false) => (k==="print" || access(o,k)) ?
    `<button type="button" class="ow-btn${primary?" ow-primary":""}" data-fo="${k}" data-id="${e(o.id)}" data-key="${e(ref)}">${e(text)}</button>` : "";
  const line = (o,i) => `${+i+1}. ${e(o.lines[i].name)}`;
  const card = (title,aside,body,id="") => `<section class="fo-card"${id?` data-focus="${e(id)}" tabindex="-1"`:""}>
    <header><h3>${e(title)}</h3><div class="fo-buttons">${aside}</div></header>${body}</section>`;
  const hint = html => `<div class="fo-hint ow-wide">${html}</div>`;
  const row = (title,sub,side="",id="") => `<div class="fo-row"${id?` data-focus="${e(id)}" tabindex="-1"`:""}>
    <div><strong>${title}</strong>${sub?`<small>${sub}</small>`:""}</div><div class="fo-buttons">${side}</div></div>`;
  const attr = (label,value) => `<div><small>${label}</small><b>${value}</b></div>`;
  const badge = (s,tone="") => `<span class="fo-badge" data-tone="${tone}">${e(s)}</span>`;
  const file = id => id ? `<a download class="ow-link" href="/api/workspace/order-work?file=${encodeURIComponent(id)}">下载凭证</a>` : "";
  const orderLink = (o,target,text,cls="ow-link") => `<a class="${cls}" data-fo-route href="?project=${encodeURIComponent(o.id)}&amp;orderTask=${encodeURIComponent(target)}">${text}</a>`;
  const refItem = (arr,ref) => arr?.find(x=>x.id===ref);
  const upcoming = (value,done) => !done && value && value<today() ? badge("已逾期","warn") : "";
  const dates = (key,label,value=today(),attrs="") => field(key,label,value,"date","required "+attrs);
  const actual = (key,label) => dates(key,label,today(),'max="'+today()+'"');
  const info = (label,key="note",required=false) => note(label,key,"",required);
  const controls = (o) => {
    const p = o.work.production;
    return btn(o,"receiveProduction","","接收生产任务",true)+
      btn(o,"step","","完成"+steps[p?.steps.length],true)+btn(o,"inspect","","登记质检",true);
  };

  function production(o) {
    const w = o.work, p = w.production, names = w.operatorNames || {};
    const assign = btn(o,"delegate","",p ? "调整分工与计划" : labels.delegate,!p);
    if (!p) {
      const message = w.externalChanges?.length ? "有已核准的变更待业务系统执行，履约办理已暂停。" :
        w.phase==="done" ? "技术处理已完成，待本组主管指派生产、质检与发货经办人。" : "完成全部技术交接后，由本组主管指派履约经办人。";
      return card("生产跟进",assign,`<p>${message}</p>`,"production");
    }
    const state = ({waiting:"待接收",working:"生产中",quality:"待质检",qualified:"质检通过"})[p.state];
    const timeline = steps.map((s,i)=>{
      const r=p.steps[i], active=!r && i===p.steps.length && p.state==="working";
      return `<li class="${r?"done":active?"now":""}"><span>${s}</span><small>${r?e(r.name)+" · "+date(r.at):
        active?"进行中 · "+date(p.stepStart):"待开始"}</small>${r?.note?`<small>${e(r.note)}</small>`:""}</li>`;
    }).join("");
    return card("生产跟进",badge(state,p.qualified?"ok":"")+discuss("exception",o.id,"","异常讨论")+controls(o)+assign,`
      ${w.externalChanges?.length?hint("变更已核准，待业务系统执行。履约办理暂停。"):w.change?hint("变更审批中，暂不能继续办理。"):""}
      ${p.reworkNote?hint(e(p.reworkNote)):""}
      <div class="fo-facts">${attr("计划周期",e(p.start)+" 至 "+e(p.end))}${attr("实际开始",date(p.started))}
      ${attr("生产完成",date(p.finished))}${attr("工序进度",p.steps.length*25+"%")}
      ${Object.entries(roles).filter(([k])=>names[k]).map(([k,v])=>attr(v,(window.NodoPortrait?.(w.operators?.[k],names[k],23)||"")+e(names[k]))).join("")}
      ${p.qualified?attr("质检通过",date(p.qualified)):""}</div>
      ${(p.inspections||[]).map(x=>row(e(x.result)+" · "+e(x.by),date(x.at)+" · "+e(x.note),file(x.file))).join("")}
      <ol class="fo-track">${timeline}</ol>`,"production");
  }

  function delivery(o,restricted=false) {
    const d=o.delivery, items=d.items || [];
    if (restricted && !d.batches) return "";
    const productRows = items.map((x,i)=>`<tr><th>${line(o,i)}<small>${e(o.lines[i].specification)}</small></th>
      <td>${qtyText(x.ordered,o.lines[i])}</td><td>${qty(x.planned)}</td><td>${qty(x.sent)}</td>
      <td>${qty(x.accepted)}</td><td>${qty(x.ordered-x.accepted)}</td></tr>`).join("");
    const table=productRows?`<div class="fo-table" tabindex="0"><table><thead><tr><th>产品</th><th>订货</th>
      <th>已计划</th><th>净发货</th><th>签收</th><th>待交付</th></tr></thead><tbody>${productRows}</tbody></table></div>`:
      "<p>产品数量或单位未核实，暂不能制定交付计划。</p>";
    const plans=d.batches.map(b=>{
      const send=Object.values(b.items).some(p=>p.sent<p.planned);
      const details=Object.entries(b.items).map(([i,p])=>`${line(o,i)}　计划 ${qtyText(p.planned,o.lines[i])} · 已发 ${qty(p.sent)} · 签收 ${qty(p.accepted)}`).join("<br>");
      return row(`${e(b.id)}　${e(b.due)}　${b.complete?badge("已签收","ok"):upcoming(b.due,false)}`,
        `${e(b.address)} · ${e(b.contact)}<br>${details}`,
        (!b.complete ? btn(o,"plan",b.id,"调整计划") : "")+(send?btn(o,"ship",b.id,"创建发货单",true):""),b.id);
    }).join("");
    const slips=d.shipments.slice().reverse().map(s=>{
      const pending=Object.values(s.remaining||{}).some(Boolean);
      const lines=Object.entries(s.parts).map(([i,n])=>line(o,i)+" × "+qtyText(n,o.lines[i])).join("，");
      const summary=[s.sent,s.carrier,s.waybill,s.plate].filter(Boolean).map(e).join(" · ");
      const receipts=(s.receipts||[]).map(r=>row(badge(r.kind,r.kind==="签收"?"ok":r.resolved?"":"warn")+
        "　"+line(o,r.index)+" · "+qtyText(r.qty,o.lines[r.index]),
        e([r.date,r.person,r.note,r.resolved?"已核实补发 · "+r.decision:""].filter(Boolean).join(" · ")),
        file(r.file)+(r.kind!=="签收"&&!r.resolved?btn(o,"replace",r.id):""))).join("");
      return `<div class="fo-slip">${row(e(s.id)+"　"+e(s.plan)+upcoming(s.expected,!pending),
        summary+" · 约定签收 "+e(s.expected)+"<br>"+lines,
        file(s.file)+btn(o,"print",s.id)+(pending?btn(o,"receipt",s.id,"登记签收",true):""),s.id)}${receipts}</div>`;
    }).join("");
    const planBtn=items.some(x=>x.ordered>x.planned)?btn(o,"plan"):"";
    return card("交付计划",badge(o.batchesAllowed==="是"?"允许分批":"整单交付")+planBtn,table+
      (plans||"<p>暂无交付批次。评审通过后可制定计划，质检通过后方可发货。</p>"),"promise")+
      card("发货与签收",`<small>${d.shipments.length} 张发货单</small>`,slips||"<p>暂无发货记录</p>");
  }

  function finance(o) {
    const f=o.finance, w=o.work;
    if (!f?.total) return card("回款与开票","","<p>暂缺可核实的正数订单金额，不能登记收款或发票。</p>");
    const journal=(w.entries||[]).slice().reverse().map(r=>row(
      badge(r.kind==="payment"?"回款":"开票",r.reversal?"":"ok")+"　"+e(r.number)+"　"+money(r.cents),
      e([r.date,r.by,r.note].filter(Boolean).join(" · "))+(r.reversal?`<br>已冲正 ${money(r.reversal.cents)} · ${date(r.reversal.at)} · ${e(r.reversal.by)} · ${e(r.reversal.note)}`:""),
      file(r.file)+(!r.reversal?btn(o,"reverse",r.id):""),r.id)).join("");
    return card("回款与开票",btn(o,"invoice")+btn(o,"payment","","登记回款",true),
      `<div class="fo-facts">${attr("已回款",money(f.paid))}${attr("待收",money(f.total-f.paid))}
        ${attr("已开票",money(f.billed))}${attr("待开票",money(f.total-f.billed))}</div>`+
      (journal||"<p>暂无收款或开票凭证。这里仅登记已发生的业务。</p>"),"journal")+
      card("回款计划",btn(o,"installment"),`<p>按到期日从早到晚分配已收款。尚未安排 ${money(f.available)}</p>`+
        f.payments.map(r=>row(e(r.name)+"　"+money(r.cents),e(r.due)+" 到期 · 剩余 "+money(r.unpaid),
          upcoming(r.due,!r.unpaid)+badge(r.status,r.unpaid?"":"ok"),r.id)).join(""));
  }
  function complaints(o) {
    return card("客诉跟进",btn(o,"complaint"), (o.work.cases||[]).slice().reverse().map(x=>row(
      e(x.issue)+"　"+badge(x.status,x.status==="已关闭"?"ok":x.severity==="高"?"warn":""),
      e([x.id,x.severity+"优先级",x.due+" 截止",x.ownerName].join(" · "))+"<br>"+e(x.description)+
      x.timeline.slice(1).map(r=>`<br>${e(r.date)} · ${e(r.owner)} · ${e(r.label)}　${e(r.note)}`).join(""),
      file(x.file)+(x.status!=="已关闭"?btn(o,"caseStep",x.id):""),x.id)).join("")||"<p>本单暂无客诉</p>","cases");
  }
  function agreement(o) {
    const w=o.work, sign=w.signature;
    return card("合同履约",sign?file(sign.file):btn(o,"signContract"),
      `<div class="fo-facts">${attr("合同编号",e(o.contractNumber||"未关联"))}
        ${attr("签订确认",sign?e(sign.date):"未登记")}${attr("生产",w.production?.started?"已接收":"未接收")}
        ${attr("交付",e(o.delivery.status||"未安排"))}</div>`+
      (sign ? row(e(sign.by),e(sign.note)) : ""),"contract");
  }

  let current;
  function detail(o,tab,host) {
    current=o;
    if (!o.work.ops) return;
    if (o.work.phase==="done" && !o.work.change) {
      const toolbar=document.getElementById("ow-actions");
      const next=controls(o)||(!o.work.production?btn(o,"delegate","","指派履约经办人",true):"");
      const action=next||(!o.work.delivered && tab!=="execution" ?
        '<button class="ow-btn ow-primary" type="button" data-fo-jump="execution">查看履约进度</button>':"");
      if(action) toolbar.querySelector(".ow-primary").outerHTML=action;
    }
    const risks=o.work.risks;
    const view={execution:()=>production(o)+delivery(o),finance:()=>finance(o),agreement:()=>agreement(o),
      updates:()=>complaints(o),overview:()=>risks.length ? card("需关注",badge(risks.length+" 项","warn"),
        risks.map(r=>row(e(r.kind),e([r.due,r.text].filter(Boolean).join(" · ")),
        `<button class="ow-link" type="button" data-fo-jump="${e(r.area+"."+r.ref)}">查看详情 ›</button>`)).join("")):""};
    const content=view[tab]?.();
    if (tab==="finance") {
      const source=host.querySelector(".order-detail-section");
      if (source && (o.finance?.registration || o.handoff?.financeStatus)) host.replaceChildren(source);
      else host.replaceChildren();
    }
    if (tab==="execution") host.querySelector(".ol-delivery")?.remove();
    if (content) host.insertAdjacentHTML("afterbegin",`<div class="fo-stack">${content}</div>`);
  }

  function locate(key) {
    const [tab,...rest]=key.split(".");
    if (!["execution","updates","agreement","finance","overview"].includes(tab)) return false;
    kit.tab(tab);
    const ref=rest.join(".");
    const node=[...document.querySelectorAll("#order-record [data-focus],#order-record .ow-task-cards [data-ref]")]
      .find(x=>x.dataset.focus===ref || x.dataset.ref===ref);
    if (node) { node.focus({preventScroll:true}); node.scrollIntoView({block:"center"}); }
    return true;
  }

  function fieldsFor(o,b,shipping) {
    const cols = o.delivery.items.map((x,i)=>{
      const a=b?.items[i];
      const max=shipping?(a?a.planned-a.sent:0):x.ordered-x.planned+(a?.planned||0);
      if (!max) return "";
      const n=shipping?max:(a?.planned??max);
      return `<label class="ow-field ow-wide"><span>${line(o,i)} · ${shipping?"可发":"可计划"} ${qtyText(max,o.lines[i])}</span>
        <input name="qty${i}" type="number" inputmode="decimal" step="0.000001" value="${n/1e6}" min="${shipping?0:(a?.sent||0)/1e6}" max="${max/1e6}" ${o.batchesAllowed==="是"?"":"readonly"}></label>`;
    }).join("");
    return cols+hint(o.batchesAllowed==="是"?"不在本批的产品请填 0。":"此单未允许分批，按全部余量办理。");
  }

  function preview(o,s) {
    const doc=`<article class="fo-print"><header><b>NODO</b><h2>发货单</h2></header>
      <p>${e(s.id)}　·　${e(s.sent)}　·　${e(s.plan)}</p>
      ${row("订单 "+e(o.id),e(o.name))}${row("收货单位 "+e(o.customer),e(s.address)+" · "+e(s.contact))}
      ${row("运输信息",e([s.carrier,s.waybill,s.plate,s.driver,s.boxes+" 件包装"].filter(Boolean).join(" · ")))}
      <table><thead><tr><th>产品 / 规格</th><th>发货数量</th></tr></thead><tbody>
      ${Object.entries(s.parts).map(([i,n])=>`<tr><td>${line(o,i)}<br>${e(o.lines[i].specification)}</td><td>${qtyText(n,o.lines[i])}</td></tr>`).join("")}
      </tbody></table><p>备注　${e(s.note||"—")}</p><footer>发货人　${e(s.by)}　　　收货签字　________________</footer></article>`;
    const form=openForm(o,"print",`<div class="ow-wide">${doc}</div>`,{readOnly:true,title:"发货单预览",
      extra:'<button class="ow-btn ow-primary" type="button" data-print-slip>打印发货单</button>'});
    if (!form) return;
    form.querySelector("[data-print-slip]").onclick=()=>{
      const sheet=form.querySelector(".fo-print").cloneNode(true);
      sheet.id="fo-print-sheet";
      document.body.append(sheet);
      window.addEventListener("afterprint",()=>sheet.remove(),{once:true});
      try { window.print(); } catch(error) { sheet.remove();notify("无法打开打印窗口，请检查浏览器设置。"); }
    };
  }

  function handle(o,k,ref) {
    const w=o.work, p=w.production, f=o.finance;
    if (k!=="print" && !access(o,k)) return notify("权限或进度已变化，请更新数据。");
    const show=(html,opts={})=>openForm(o,k,html,{ref,title:labels[k],submit:labels[k],...opts});
    const required=(key,label,v="")=>field(key,label,v,"text",'required maxlength="150"');
    if (k==="delegate") {
      const staff=Object.entries(roles).map(([id,name])=>select(id,name,w.roster,"选择同组人员",true,w.operators[id])).join("");
      return show(hint("只授予这张订单的对应操作权限。可兼岗，改派后原经办人立即失去对应权限。")+
        staff+dates("start","计划开始",p?.start||today())+dates("end","计划完成",p?.end||o.due||today())+
        info(p?"调整原因":"安排说明","note",!!p),{submit:"保存分工",title:p?"调整分工与计划":labels[k]});
    }
    if (k==="receiveProduction" || k==="step") {
      const start=k==="receiveProduction", name=start?"接收生产任务":"完成"+steps[p.steps.length];
      return show(hint("计划 "+e(p.start)+" 至 "+e(p.end)+"<br>"+o.lines.map((x,i)=>
        line(o,i)+" · "+e(x.specification)+" × "+number(x.quantity)+e(x.unit)+" · 图纸 "+e(x.drawingVersion||"—")).join("<br>"))+
        info(p.end<today()&&!start?"延期原因":"办理说明","note",p.end<today()&&!start),
        {title:name,submit:name,fields:{step:steps[p.steps.length]}});
    }
    if (k==="inspect") {
      const form=show(hint("装配完成于 "+date(p.finished)+"。质检通过后，已计划的产品方可发货。")+
        select("result","检验结果",["通过","退回返工"],"请选择",true)+select("step","返工起点",steps,"请选择",true)+
        info("检验结论","note",true)+pickFile(false),{submit:"保存检验结果"});
      if (!form) return;
      const toggle=()=>{
        const step=form.elements.step;
        step.disabled=form.elements.result.value!=="退回返工";
        step.parentElement.hidden=step.disabled;
      };
      form.elements.result.onchange=toggle;toggle();return;
    }
    if (k==="plan") {
      const b=refItem(o.delivery.batches,ref);
      const max=o.due?'max="'+e(o.due)+'"':"";
      return show(dates("due","计划交期",b?.due||o.due,max)+required("contact","收货人及电话",b?.contact||[o.contact,o.phone].filter(Boolean).join(" "))+
        required("address","收货地址",b?.address||o.address)+fieldsFor(o,b,false)+(b?info("调整原因","note",true):""),
        {title:b?"调整交付计划 · "+ref:labels[k],submit:"保存计划"});
    }
    if (k==="ship") {
      const b=refItem(o.delivery.batches,ref);
      return show(hint(e(b.id)+" · "+e(b.due)+"<br>"+e(b.address)+" · "+e(b.contact))+
        fieldsFor(o,b,true)+actual("sent","发货日期")+dates("expected","约定签收日期",b.due<today()?today():b.due)+
        field("carrier","物流公司")+field("waybill","运单号")+field("plate","车牌号")+field("driver","司机及电话")+
        field("boxes","包装件数","","number",'min="1" step="1" required')+info("发货备注")+pickFile(false),{submit:"确认发货"});
    }
    if (k==="print") return preview(o,refItem(o.delivery.shipments,ref));
    if (k==="receipt") {
      const s=refItem(o.delivery.shipments,ref);
      const list=Object.entries(s.remaining).filter(([,n])=>n).map(([i,n])=>({id:i,name:o.lines[i].name+" · 待签收 "+qty(n)+o.lines[i].unit}));
      const form=show(hint(e(s.id)+" · 按明细逐笔登记。拒收、损坏或差异需主管核实后才能补发。")+
        select("line","产品明细",list)+select("kind","本次结果",["签收","拒收","运输损坏","数量差异"],"请选择",true)+
        field("qty","本次数量","","number",'min="0.000001" step="0.000001" required')+actual("date","签收或异常日期")+
        required("person","签收人或反馈人")+info("情况说明")+pickFile(false),{submit:"确认登记"});
      if (!form) return;
      const sync=()=>{
        const n=s.remaining[form.elements.line.value]/1e6;
        form.elements.qty.max=n;form.elements.qty.value=n;
      };
      form.elements.line.onchange=sync;
      form.elements.kind.onchange=()=>{form.elements.note.required=form.elements.kind.value!=="签收";};
      sync();return;
    }
    if (k==="replace") {
      const r=refItem(o.delivery.shipments.flatMap(s=>s.receipts),ref);
      return show(hint(e(r.kind)+" · "+line(o,r.index)+" · "+qtyText(r.qty,o.lines[r.index])+"<br>"+e(r.note)+
        "<br>确认后扣减本批净发货量，发货经办人可重新创建发货单。")+info("核实结果及补发原因","note",true),{submit:"开放补发"});
    }
    if (k==="signContract") return show(hint("合同 "+e(o.contractNumber)+" · "+e(o.customer))+
      actual("date","实际签订日期")+info("签订依据（与附件至少填一项）")+pickFile(false));
    if (["installment","invoice","payment"].includes(k)) {
      const limit=k==="installment"?f.available:f.total-(k==="payment"?f.paid:f.billed);
      const input=field("money","金额（元）","","number",'required min="0.01" step="0.01" max="'+limit/100+'"');
      if (k==="installment") return show(hint("可安排 "+money(limit)+" · 回款优先抵扣先到期的款项。")+
        required("title","分期名称")+dates("due","应收日期")+input,{submit:"保存计划"});
      const label=k==="payment"?"回款":"开票";
      return show(hint("可登记 "+money(limit)+" · 保存后立即计入统计。仅登记已有凭证，不会发起收款或开具税务发票。")+
        actual("date",label+"日期")+input+required("number",k==="payment"?"回款凭证号":"发票号码")+info("备注")+pickFile(false));
    }
    if (k==="reverse") {
      const r=refItem(w.entries,ref);
      return show(hint(e(r.number)+" · "+money(r.cents)+" · "+e(r.by)+"<br>冲正后原凭证仍保留，对应金额将从统计中扣回。")+
        info("冲正原因","note",true),{title:"冲正"+(r.kind==="invoice"?"开票":"回款"),submit:"确认冲正"});
    }
    if (k==="complaint") return show(required("title","问题摘要")+select("severity","严重度",["低","中","高"],"",true,"中")+
      dates("due","处理截止",today(),'min="'+today()+'"')+info("客户反馈","note",true)+pickFile(false));
    if (k==="caseStep") {
      const r=refItem(w.cases,ref);
      const next={"待受理":["受理"],"处理中":["提交验证"],"待验证":["客户确认关闭","退回处理"]}[r.status];
      return show(hint(e(r.issue)+" · "+e(r.status)+"<br>"+e(r.description))+
        select("move","处理结果",next,"请选择",true)+info("处理措施或客户确认依据","note",true),{submit:"保存处理记录"});
    }
  }

  const allRisks=orders=>orders.flatMap(o=>(o.work.risks||[]).map(r=>({...r,o})))
    .sort((a,b)=>a.level.localeCompare(b.level)||a.due.localeCompare(b.due));
  function alertRows(list) {
    return list.map(r=>orderLink(r.o,r.area+"."+r.ref,`
      <span>${badge(r.kind,r.level==="high"?"warn":"near")}</span>
      <span><b>${e(r.o.id)}</b><small>${e(r.o.customer)}</small></span>
      <span>${e(r.text)}</span><time>${e(r.due)}　›</time>`,"fo-alert")).join("");
  }
  function home(host,orders) {
    const list=allRisks(orders);
    host.hidden=!list.length;
    host.innerHTML=list.length ? card("履约预警 · "+list.length,
      '<a data-fo-route class="ow-link" href="?view=order-insights&amp;focus=risks">查看全部 ›</a>',alertRows(list.slice(0,3))) : "";
  }
  const STATUS={sales:"销售",technical:"技术",production:"生产",quality:"质量",delivery:"交付",closed:"完成"};
  const states=["待生产","生产中","待发货","部分交付","已完成"];
  function lane(o) {
    if (o.stage==="closed") return 4;
    if (o.work.production?.state==="waiting") return 0;
    if (o.delivery.shipments.length) return 3;
    if (o.stage==="delivery") return 2;
    return ["production","quality"].includes(o.stage)?1:0;
  }
  const state={mode:"表格",month:"",search:"",from:"",to:"",owner:"",dimension:"客户",drill:null,focus:"",risk:""};
  function summaryQty(o,field) {
    const map=new Map();
    o.delivery.items.forEach((x,i)=>map.set(o.lines[i].unit,(map.get(o.lines[i].unit)||0)+x[field]));
    return [...map].map(([unit,n])=>qty(n)+" "+e(unit)).join(" · ")||"—";
  }
  function table(orders,analytics=false) {
    return `<div class="fo-table" tabindex="0"><table><thead><tr><th>订单 / 客户</th><th>负责人</th>
      <th>交期</th><th>当前节点</th><th>${analytics?"订单金额":"净发货"}</th><th>${analytics?"已回款":"已签收"}</th><th>风险</th>
      </tr></thead><tbody>${orders.map(o=>`<tr><th>${orderLink(o,analytics?"overview":"execution",e(o.id))}
      <small>${e(o.customer)}</small></th><td>${window.NodoPortrait?.(o.owner,o.ownerName,22)||""}${e(o.ownerName||"—")}</td><td>${e(o.due||"待确认")}</td>
      <td>${e(o.currentNode||STATUS[o.stage]||"—")}</td>
      <td>${analytics?money(o.finance?.total):summaryQty(o,"sent")}</td>
      <td>${analytics?money(o.finance?.paid):summaryQty(o,"accepted")}</td>
      <td>${o.work.risks.length ? orderLink(o,"overview",badge(o.work.risks.length+" 项","warn")):"—"}</td></tr>`).join("")}
      </tbody></table></div>`;
  }
  function board(orders) {
    return `<div class="fo-board">${states.map((name,i)=>{
      const items=orders.filter(o=>lane(o)===i);
      return `<section><header>${name}<span>${items.length}</span></header>${items.map(o=>orderLink(o,"execution",`
        <span>${e(o.id)}${o.work.risks.length?badge(o.work.risks.length+" 项","warn"):""}</span><strong>${e(o.name)}</strong>
        <small>${e(o.customer)}</small><span>${e(o.currentNode||STATUS[o.stage])}</span>
        <small>交期　${e(o.due||"待确认")}</small>`,"fo-tile")).join("")||"<p>暂无订单</p>"}</section>`;
    }).join("")}</div>`;
  }
  function calendar(orders) {
    const entries=new Map();
    let missing=0;
    for (const o of orders) {
      function add(day,ref,text,done) {
        if (!day) {missing++;return;}
        if (!entries.has(day)) entries.set(day,[]);
        entries.get(day).push(orderLink(o,"execution."+ref,`<b>${e(o.id)}</b><small>${text}</small>`,done?"fo-day done":"fo-day"));
      }
      o.delivery.batches.forEach(b=>add(b.due,b.id,e(b.id)+" · "+Object.entries(b.parts).map(([i,n])=>
        e(o.lines[i].name)+" "+qtyText(n,o.lines[i])).join("、"),b.complete));
      if (!o.delivery.batches.length||o.delivery.items.some(x=>x.planned<x.ordered))
        add(o.due,"promise",o.delivery.batches.length?"剩余待计划":"承诺交期",o.stage==="closed");
    }
    const month=state.month||today().slice(0,7);
    const [y,m]=month.split("-").map(Number);
    const first=(new Date(y,m-1,1).getDay()+6)%7, days=new Date(y,m,0).getDate();
    return `<div class="fo-calendar-head"><button class="ow-btn" data-month="-1" aria-label="上个月">‹</button>
      <b>${y} 年 ${m} 月</b><button class="ow-btn" data-month="1" aria-label="下个月">›</button>
      <button class="ow-btn" data-month="0">本月</button><small>按批次交期显示 · ${missing} 单未定日期</small></div>
      <div class="fo-table"><div class="fo-calendar">${[..."一二三四五六日"].map(x=>"<b>周"+x+"</b>").join("")}
      ${Array.from({length:first+days},(_,i)=>{
        const n=i-first+1,k=month+"-"+String(n).padStart(2,"0");
        return n<1?"<div></div>":`<div class="${today()===k?"is-today":""}"><time>${n}</time>${(entries.get(k)||[]).join("")}</div>`;
      }).join("")}</div></div>`;
  }
  const options=(list,value)=>list.map(x=>`<option ${value===x?"selected":""}>${e(x)}</option>`).join("");
  function orderDay(o) {
    return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date(o.confirmedOn));
  }
  const sum=(items,key)=>items.reduce((acc,o)=>acc+(o.finance?.[key]||0),0);
  function analytics(orders) {
    const risks=allRisks(orders), total=sum(orders,"total"), paid=sum(orders,"paid"), billed=sum(orders,"billed");
    const groups=new Map();
    const groupOf=o=>({"客户":o.customer,"销售人员":o.owner,"确认月份":orderDay(o).slice(0,7),
      "订单阶段":STATUS[o.stage]})[state.dimension]||"未记录";
    orders.forEach(o=>{const name=groupOf(o);if(!groups.has(name))groups.set(name,[]);groups.get(name).push(o);});
    const caption=name=>state.dimension==="销售人员"?groups.get(name)?.[0]?.ownerName||"未记录":name;
    const ranking=[...groups].sort((a,b)=>state.dimension==="确认月份"?b[0].localeCompare(a[0]):sum(b[1],"total")-sum(a[1],"total"));
    const max=Math.max(...ranking.map(([,g])=>sum(g,"total")),1);
    if(!risks.some(x=>x.kind===state.risk)) state.risk="";
    const matched=risks.filter(x=>!state.risk||x.kind===state.risk);
    const alerts=card("风险明细 · "+matched.length,
      `<select aria-label="风险类型" data-filter="risk"><option value="">全部类型</option>${options([...new Set(risks.map(r=>r.kind))],state.risk)}</select>`,
      alertRows(matched)||"<p>当前条件下没有风险事项。</p>","risks");
    const chosen=groups.get(state.drill)||orders;
    return `<div class="fo-metrics">${attr("订单金额",money(total))}${attr("已回款",money(paid))}
      ${attr("待收金额",money(total-paid))}${attr("已开票",money(billed))}
      ${attr("已交付 / 订单",orders.filter(o=>o.stage==="closed").length+" / "+orders.length)}
      ${attr("风险订单",new Set(risks.map(r=>r.o.id)).size+" 单")}</div>
      <p>统计按订单确认日期筛选，金额取所选订单的累计净额。缺少可核实金额的 ${orders.filter(o=>!o.finance?.total).length} 单仅计单量。风险按事项逐条列出。</p>
      ${state.focus==="risks"?alerts:""}
      ${card("订单分布",`<select aria-label="分析维度" data-filter="dimension">${options(["客户","销售人员","订单阶段","确认月份"],state.dimension)}</select>`,
        `<div class="fo-ranks">${ranking.map(([name,items])=>`<button type="button" data-drill="${e(name)}" aria-pressed="${state.drill===name}">
          <span>${e(caption(name))}</span><span>${items.length} 单</span><span class="fo-bar"><i style="width:${sum(items,"total")*100/max}%"></i></span>
          <b>${money(sum(items,"total"))}</b></button>`).join("")}</div>`)}
      ${card((groups.has(state.drill)?caption(state.drill)+" · ":"")+"订单明细 · "+chosen.length,
        state.drill?'<button type="button" class="ow-link" data-drill="">查看全部</button>':"",table(chosen,true),"details")}
      ${state.focus!=="risks"?alerts:""}`;
  }

  let queue=[], refreshQueue, generation=0;
  const entry=new URLSearchParams(location.search);
  let jump=entry.get("workQueue")==="production" && entry.get("workItem");
  async function tasks(host,reopen=[]) {
    const tick=++generation;
    try {
      const res=await fetch("/api/workspace/order-work?assigned=1",{cache:"no-store"});
      if(!res.ok) throw Error("履约任务读取失败");
      const result=await res.json();
      if(tick!==generation||!host.isConnected)return;
      const expanded=new Set([...reopen,...openedTasks(host)]);
      queue=result.orders;
      host.hidden=!queue.length;
      host.innerHTML=queue.map(o=>`<details class="fo-assignment" data-queue="${e(o.id)}" ${expanded.has(o.id)?"open":""}>
        <summary>${e(o.id)}　${e(o.name)}　${badge(o.work.roles.join(" / "))}　${e(o.currentNode)}</summary>
        <div class="fo-stack">${production(o)}${delivery(o,true)}</div></details>`).join("");
      if(jump){
        const row=[...host.querySelectorAll("[data-queue]")].find(el=>el.dataset.queue===jump);
        if(row){
          jump=null;
          row.open=true;
          row.querySelector("summary").focus();
          row.scrollIntoView({block:"center"});
        }
      }
    } catch {
      if (!host.isConnected||tick!==generation) return;
      host.hidden=false;host.innerHTML='<p>履约任务读取失败，请刷新后重试。</p>';
    }
  }
  function openedTasks(host) {
    return [...host.querySelectorAll(".fo-assignment[open]")].map(el=>el.dataset.queue);
  }
  function connectQueue(host,reopen=[]) {
    refreshQueue=()=>tasks(host);
    tasks(host,reopen);
  }
  function hub(host,orders,mode,status,refresh) {
    const insights=mode==="order-insights", route=new URLSearchParams(location.search);
    const returning=host.dataset.mode===mode;
    // A second render follows when the sales ledger finishes loading.
    const reopen=returning?openedTasks(host):[];
    host.dataset.mode=mode;
    if (!returning || (route.get("focus")||"")!==state.focus) {
      Object.assign(state,{search:"",owner:"",from:"",to:"",risk:"",drill:null});
    }
    state.focus=route.get("focus")||"";
    const owners=new Map(orders.map(o=>[o.owner,o.ownerName||o.owner]));
    host.innerHTML=`<header class="fo-title"><h1>${insights?"经营分析":"交付管理"}</h1>
      <button class="ow-btn" type="button" data-refresh>更新数据</button></header>
      ${insights?"":'<section data-queue-host hidden></section>'}
      <div class="fo-toolbar"><input type="search" aria-label="搜索履约订单" placeholder="订单、项目、客户" value="${e(state.search)}">
      <select aria-label="订单负责人" data-filter="owner"><option value="">全部负责人</option>
        ${[...owners].map(([id,name])=>`<option value="${e(id)}" ${state.owner===id?"selected":""}>${e(name)}</option>`).join("")}</select>
      ${insights?`<label>确认日期 <input data-filter="from" type="date" value="${state.from}" aria-label="起始日期"></label>
        至 <input data-filter="to" type="date" value="${state.to}" aria-label="结束日期">`:
      `<div class="fo-segment" role="group" aria-label="交付视图">${["表格","看板","日历"].map(x=>`<button data-mode="${x}" aria-pressed="${x===state.mode}">${x}</button>`).join("")}</div>`}
      <button type="button" class="ow-link" data-reset>重置</button></div><div class="fo-results fo-stack"></div>`;
    if(!insights) connectQueue(host.querySelector("[data-queue-host]"),reopen);
    function draw() {
      const rows=orders.filter(o=>(!state.owner||state.owner===o.owner)&&(!insights||
        ((!state.from||orderDay(o)>=state.from)&&(!state.to||orderDay(o)<=state.to)))&&
        state.search.trim().toLowerCase().split(/\s+/).every(word=>[o.id,o.name,o.customer].join(" ").toLowerCase().includes(word)));
      const content=status==="loading"?"正在读取订单…":status==="unavailable"?"读取失败，请更新数据。":
        insights&&state.from&&state.to&&state.from>state.to?"起始日期不能晚于结束日期。":
        !rows.length?"没有匹配的订单":insights?analytics(rows):state.mode==="日历"?calendar(rows):
        state.mode==="看板"?board(rows):card("交付清单 · "+rows.length,"",table(rows));
      host.querySelector(".fo-results").innerHTML=content.startsWith("<")?content:`<p role="status">${content}</p>`;
    }
    host.oninput=ev=>{ if(ev.target.type==="search"){state.search=ev.target.value;state.drill=null;draw();} };
    host.onchange=ev=>{
      const key=ev.target.dataset.filter;
      if(key){ state[key]=ev.target.value;state.drill=null;draw();host.querySelector('[data-filter="'+key+'"]')?.focus({preventScroll:true}); }
    };
    host.onclick=async ev=>{
      const b=ev.target.closest("button");
      if(!b||b.dataset.fo)return;
      if(b.hasAttribute("data-refresh")){
        b.disabled=true; const ok=await refresh();if(ok===false)notify("刷新失败，请检查连接。");b.disabled=false;return;
      }
      if(b.hasAttribute("data-reset")){
        Object.assign(state,{owner:"",search:"",from:"",to:"",month:"",drill:null,risk:""});
        return hub(host,orders,mode,status,refresh);
      }
      if(b.dataset.mode){
        state.mode=b.dataset.mode;
        host.querySelectorAll("[data-mode]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));
      }
      if(b.dataset.month){
        const [y,m]=(state.month||today().slice(0,7)).split("-").map(Number);
        state.month=+b.dataset.month?new Date(Date.UTC(y,m-1+Number(b.dataset.month),1)).toISOString().slice(0,7):"";
      }
      if(b.hasAttribute("data-drill")) state.drill=b.dataset.drill===state.drill?null:b.dataset.drill;
      draw();
      if(b.hasAttribute("data-drill")) host.querySelector('[data-focus="details"]')?.focus();
      if(b.dataset.month)host.querySelector('[data-month="'+b.dataset.month+'"]')?.focus({preventScroll:true});
    };
    draw();
    if(state.focus==="risks") host.querySelector('[data-focus="risks"]')?.focus();
  }
  document.addEventListener("click",ev=>{
    const b=ev.target.closest("[data-fo],[data-fo-jump]");
    if(!b)return;
    if(b.dataset.foJump)return locate(b.dataset.foJump);
    const order=b.closest("[data-queue]")?refItem(queue,b.dataset.id):
      (b.closest("#order-record")?current:refItem(kit.orders(),b.dataset.id));
    if(order&&order.id===b.dataset.id) handle(order,b.dataset.fo,b.dataset.key);
  });
  function newCase(orders) {
    const choices=orders.filter(o=>access(o,"complaint"));
    if(!choices.length)return notify("当前没有可登记客诉的订单。");
    const form=openForm(choices[0],"chooseCase",select("order","关联订单",choices.map(o=>({
      id:o.id,name:[o.id,o.name,o.customer].join(" · ")})),"选择订单",true),{readOnly:true,title:"登记客诉",
      extra:'<button type="button" class="ow-btn ow-primary" data-case-start>下一步</button>'});
    if(!form)return;
    form.querySelector("header small").textContent="先选择客户反馈对应的订单。";
    form.querySelector(".ow-field").classList.add("ow-wide");
    form.querySelector("[data-case-start]").onclick=()=>{
      if(form.reportValidity())handle(refItem(choices,form.elements.order.value),"complaint","");
    };
  }
  return {detail, locate, hub, home, connectQueue, finance, complaints, agreement, orderLink, btn,newCase,
    refresh:()=>refreshQueue?.(), production, delivery};
};
