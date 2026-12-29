/* Shared by order details, sales ledgers and the restricted operator queue. */
window.NodoFulfillment = function (kit) {
  "use strict";
  const {discuss, esc:e, today, date, openForm, field, note, select, pickFile, notify, account} = kit;
  const invoiceOnly = typeof document !== "undefined" && document.documentElement?.dataset?.invoiceOnly === "true";
  const number = n => Number(n).toLocaleString("zh-CN", {maximumFractionDigits:6});
  const money = cents => Number.isFinite(cents) ? "¥" + (cents/100).toLocaleString("zh-CN", {
    minimumFractionDigits:2,maximumFractionDigits:2}) : "—";
  const qty = n => number(n/1000000);
  const qtyText = (n,l) => qty(n) + " " + e(l.unit);
  const steps = p => p?.stepNames || (p?.processVersion === 2 ? ["下料折弯","焊接","喷涂","装配"] : ["下料","折弯","焊接","装配"]);
  const labels = {approveDrawings:"图纸审核通过",returnDrawings:"退回修改图纸",delegate:"调整分工与计划",scheduleProduction:"安排生产计划",receiveProduction:"接收生产任务",step:"完成工序",receiveQuality:"接收质检任务",inspect:"登记质检",
    confirmProductionOrder:"确认技术交接",recordProductionBlocker:"登记交接卡点",
    recordMaterials:"登记齐套评估",recordCoatingDispatch:"登记喷涂送出",stock:"登记成品入库",recordArrival:"更新到货状态",
    plan:"制定交付计划",confirmDelivery:"确认交期",ship:"创建发货单",print:"查看发货单",
    signContract:"确认合同签订",installment:"新增回款计划",payment:"登记回款",invoice:"登记开票",
    reverse:"冲正",complaint:"登记客诉",caseStep:"更新客诉",caseEvidence:"上传证据"};
  const roles = {factory:"生产经办人",inspector:"质检经办人",dispatcher:"发货经办人"};
  const caseNext = status => ({待受理:"受理客诉",处理中:"提交客户确认",待验证:"调整结案责任"})[status];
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
  const file = id => id ? `<a download class="ow-link" href="${account?.flowTrial?.prefix || ""}/api/workspace/order-work?file=${encodeURIComponent(id)}">下载凭证</a>` : "";
  const orderLink = (o,target,text,cls="ow-link",href) => `<a class="${cls}" data-fo-route href="${e(href ??
    "?project="+encodeURIComponent(o.id)+"&orderTask="+encodeURIComponent(target))}">${text}</a>`;
  const refItem = (arr,ref) => arr?.find(x=>x.id===ref);
  const upcoming = (value,done) => !done && value && value<today() ? badge("已逾期","warn") : "";
  const dates = (key,label,value=today(),attrs="") => field(key,label,value,"date","required "+attrs);
  const actual = (key,label) => dates(key,label,today(),'max="'+today()+'"');
  const info = (label,key="note",required=false) => note(label,key,"",required);
  const controls = (o) => {
    const p = o.work.production;
    return btn(o,"recordMaterials")+btn(o,"scheduleProduction","","安排生产计划",true)+btn(o,"receiveProduction","","接收生产任务",true)+
      btn(o,"recordCoatingDispatch")+btn(o,"step","","完成"+steps(p)[p?.steps.length],true)+btn(o,"receiveQuality","","接收质检任务",true)+
      btn(o,"inspect","","登记质检",!access(o,"receiveQuality"))+btn(o,"stock");
  };

  function production(o) {
    const w = o.work, p = w.production, names = w.operatorNames || {};
    const assign = btn(o,"delegate");
    if (w.productionOrder?.status === "未下单") {
      return card("技术交接",btn(o,"recordProductionBlocker")+btn(o,"confirmProductionOrder","","确认技术交接",true),`<div class="fo-facts">
        ${w.productionOrder.contractNumber?attr("合同号",e(w.productionOrder.contractNumber)):""}
        ${w.productionOrder.signedOn?attr("签章日期",e(w.productionOrder.signedOn)):""}
        ${attr("交接状态","待确认技术交接")}${attr("当前卡点",e(w.productionOrder.blocker))}
        </div>`,"production");
    }
    const technicalFiles = (w.technicalFiles || []).map(doc=>row(e(doc.name),"技术资料",file(doc.id))).join("");
    if (w.technicalApproval?.state==="pending") {
      const lines = (o.lines || []).map((item,i)=>row(line(o,i),[item.specification,item.drawingVersion].filter(Boolean).map(e).join(" · "))).join("");
      return card("图纸审核",btn(o,"returnDrawings")+btn(o,"approveDrawings","","审核通过",true),
        "<p>技术工作已完成，图纸审核通过后自动进入生产主管的待办。</p>"+lines+technicalFiles,"drawings");
    }
    if (!p?.state) {
      const message = w.externalChanges?.length ? "有已核准的变更待业务系统执行，履约办理已暂停。" :
        "全部技术工作完成后，系统自动生成生产排期待办。";
      return card("生产跟进",assign,`<p>${message}</p>`,"production");
    }
    const state = ({planning:"待安排生产计划",waiting:"待接收",working:"生产中",
      quality:p.qualityStarted?"质检中":"待接收质检",qualified:p.stockedOn?"已入库":p.processVersion===2?"待入库":"质检完成"})[p.state];
    const timeline = steps(p).map((s,i)=>{
      const r=p.steps[i], active=!r && i===p.steps.length && p.state==="working";
      return `<li class="${r?"done":active?"now":""}"><span>${s}</span><small>${r?e(r.name)+" · "+date(r.at):
        active?"进行中 · "+date(p.stepStart):"待开始"}</small>${r?.note?`<small>${e(r.note)}</small>`:""}</li>`;
    }).join("");
    return card("生产跟进",badge(state,p.qualified?"ok":"")+discuss("exception",o.id,"","异常讨论")+controls(o)+assign,`
      ${w.externalChanges?.length?hint("变更已核准，待业务系统执行。履约办理暂停。"):w.change?hint("变更审批中，暂不能继续办理。"):""}
      ${p.reworkNote?hint(e(p.reworkNote)):""}
      <div class="fo-facts">${attr("计划周期",p.start && p.end ? e(p.start)+" 至 "+e(p.end) : "待排产")}
      ${attr("排产数量",o.lines.map((item,i)=>o.productionQuantities?.[i]>0 ?
        e(item.name)+" "+number(o.productionQuantities[i])+" "+e(item.unit) : "").filter(Boolean).join("、")||"—")}
      ${attr("实际开始",date(p.started))}
      ${attr("生产完成",date(p.finished))}${attr("工序进度",p.steps.length*25+"%")}
      ${p.processVersion===2?attr("优先级",e(p.priority||"待排产"))+attr("最晚开工日期",e(p.latestStart||"未登记"))+
        attr("预计齐套日期",e(p.materialReadyOn||"未登记"))+attr("缺料项",e(p.missingMaterials?.join("、")||"—"))+
        attr("开工齐套复核",p.materialVerifiedAt?date(p.materialVerifiedAt):"待复核"):""}
      ${p.coatingDispatchedAt?attr("喷涂送出时间",date(p.coatingDispatchedAt)):""}
      ${p.stockedOn?attr("实际入库日期",e(p.stockedOn)):""}
      ${Object.entries(roles).filter(([k])=>names[k]).map(([k,v])=>attr(v,(window.NodoPortrait?.(w.operators?.[k],names[k],23)||"")+e(names[k]))).join("")}
      ${p.qualityStarted?attr("质检接收",e(p.qualityReceiver)+" · "+date(p.qualityStarted)):""}
      ${p.qualified?attr("质检通过",date(p.qualified)):""}</div>
      ${technicalFiles}
      ${(p.inspections||[]).map(x=>row(e(x.result)+" · "+e(x.by),date(x.at)+" · "+e(x.note),file(x.file))).join("")}
      <ol class="fo-track">${timeline}</ol>`,"production");
  }

  function commitments(o) {
    const book = o.deliveryCommitments;
    if (!book && !access(o,"confirmDelivery")) return "";
    const rows = (book?.rows || []).map(batch => {
      const products = Object.entries(batch.parts).map(([i,n]) => line(o,i) + " × " + qtyText(n,o.lines[i])).join("，");
      const unplanned = Object.values(batch.items || {}).some(item => item.ordered > item.planned);
      return row(e(batch.id) + "　" + (batch.due ? e(batch.due) : badge("交期待定","warn")), products,
        batch.due ? (unplanned ? btn(o,"plan",batch.id,"安排发货") : "") :
          btn(o,"confirmDelivery",batch.id,"确认交期",true), batch.id);
    }).join("");
    return card("分批交期",book ? "" : btn(o,"confirmDelivery","","设置分批交期",true),
      rows || "<p>按产品填写已确认交期，其余数量登记为待客户计划。</p>","delivery-commitments");
  }

  function delivery(o,restricted=false) {
    const d=o.delivery, items=d.items || [];
    if (restricted && !d.batches) return "";
    const productRows = items.map((x,i)=>`<tr><th>${line(o,i)}<small>${e(o.lines[i].specification)}</small></th>
      <td>${qtyText(x.ordered,o.lines[i])}</td><td>${qty(x.planned)}</td><td>${qty(x.sent)}</td>
      <td>${qty(Math.max(0,x.ordered-x.sent))}</td></tr>`).join("");
    const table=productRows?`<div class="fo-table" tabindex="0"><table><thead><tr><th>产品</th><th>订货</th>
      <th>已计划</th><th>净发货</th><th>待发货</th></tr></thead><tbody>${productRows}</tbody></table></div>`:
      "<p>产品数量或单位未核实，暂不能制定交付计划。</p>";
    const plans=d.batches.map(b=>{
      const send=Object.values(b.items).some(p=>p.sent<p.planned);
      const details=Object.entries(b.items).map(([i,p])=>`${line(o,i)}　计划 ${qtyText(p.planned,o.lines[i])} · 已发 ${qty(p.sent)}`).join("<br>");
      return row(`${e(b.id)}　${b.commitment ? e(b.commitment) + "　" : ""}${e(b.due)}　${b.complete?badge("已发齐","ok"):upcoming(b.due,false)}`,
        `${e(b.address)} · ${e(b.contact)}<br>${details}`,
        (!b.complete ? btn(o,"plan",b.id,"调整计划") : "")+(send?btn(o,"ship",b.id,"创建发货单",true):""),b.id);
    }).join("");
    const slips=d.shipments.slice().reverse().map(s=>{
      const lines=Object.entries(s.parts).map(([i,n])=>line(o,i)+" × "+qtyText(n,o.lines[i])).join("，");
      const summary=[s.sent,s.carrier,s.waybill,s.plate,s.arrivalStatus,s.arrivedOn].filter(Boolean).map(e).join(" · ");
      const receipts=(s.receipts||[]).map(r=>row(badge(r.kind,r.kind==="签收"?"ok":r.resolved?"":"warn")+
        "　"+line(o,r.index)+" · "+qtyText(r.qty,o.lines[r.index]),
        e([r.date,r.person,r.note,r.resolved?"已核实补发 · "+r.decision:""].filter(Boolean).join(" · ")),
        file(r.file))).join("");
      return `<div class="fo-slip">${row(e(s.id)+"　"+e(s.plan),summary+"<br>"+lines,file(s.file)+btn(o,"print",s.id)+btn(o,"recordArrival",s.id),s.id)}
        ${receipts ? `<details class="ow-box"><summary>历史回执</summary>${receipts}</details>` : ""}</div>`;
    }).join("");
    const planBtn=!o.deliveryCommitments&&items.some(x=>x.ordered>x.planned)?btn(o,"plan","","安排发货",o.stage==="delivery"):"";
    return (restricted ? commitments(o) : "") + card("发货安排",badge(o.batchesAllowed==="是"?"允许分批":"整单交付")+planBtn,table+
      (plans||(o.stage==="delivery" ? "<p>质检已通过，请填写发货日期、数量和收货信息。</p>" : "<p>暂无发货安排，质检通过后方可发货。</p>")),"promise")+
      card("发货记录",`<small>${d.shipments.length} 张发货单</small>`,slips||"<p>暂无发货记录</p>");
  }

  function finance(o, {invoiceTable = false} = {}) {
    const f=o.finance, w=o.work;
    if (!f?.total && invoiceOnly) return card("开票管理","","<p>暂缺可核实的正数订单金额，不能登记发票。</p>");
    if (!f?.total) return card("回款与开票","","<p>暂缺可核实的正数订单金额，不能登记收款或发票。</p>");
    const journal=(w.entries||[]).filter(r=>!invoiceOnly || r.kind==="invoice").reverse().map(r=>{
      const isPayment = r.kind === "payment";
      const title=badge(isPayment?"回款":"开票",r.reversal?"":"ok")+"　"+
        (isPayment ? "回款凭证号 " : "")+e(r.number)+"　"+(isPayment ? "已收金额 " : "")+money(r.cents);
      const reversal=r.reversal?`已冲正 ${money(r.reversal.cents)} · ${date(r.reversal.at)} · ${e(r.reversal.by)} · ${e(r.reversal.note)}`:"";
      const summary=e([isPayment && r.date ? "到账日期 "+r.date : r.date,r.by,r.note].filter(Boolean).join(" · "))+(reversal?`<br>${reversal}`:"");
      const actions=file(r.file)+(!r.reversal?btn(o,"reverse",r.id):"");
      if (r.kind!=="invoice") return row(title,summary,actions,r.id);
      const route=new URLSearchParams({view:"order-finance",order:o.id,voucher:r.id});
      const current=new URLSearchParams(location.search);
      if (current.get("view")==="order-finance") {
        for (const key of ["financeCustomer", "financeStatus"]) {
          const value = current.get(key);
          if (value) route.set(key, value);
        }
      }
      if (invoiceTable) return `<tr data-focus="${e(r.id)}" tabindex="-1">
        <th scope="row"><a class="ow-link" href="?${e(route.toString())}" aria-label="查看票据 ${e(r.number)}">${e(r.number)}</a></th>
        <td>${e(r.date)}</td><td class="fo-invoice-amount">${money(r.cents)}</td><td>${e(r.by)}</td>
        <td>${e(r.note || "—")}${reversal?`<small>${reversal}</small>`:""}</td>
        <td><div class="fo-buttons">${actions || "—"}</div></td></tr>`;
      return `<div class="fo-row" data-focus="${e(r.id)}" tabindex="-1">
        <a class="invoice-journal-link" href="?${e(route.toString())}" aria-label="查看票据 ${e(r.number)}">
          <strong>${title}</strong><small>${summary}</small></a><div class="fo-buttons">${actions}</div></div>`;
    }).join("");
    if (invoiceOnly) {
      const hint = !o.delivery?.hasShipped && o.stage!=="closed"
        ? "<p>本单登记发货后可提交开票审批。</p>" : "";
      if (invoiceTable) return card("开票记录","",`
        <div class="fo-table fo-invoice-summary" tabindex="0" role="region" aria-label="开票金额">
          <table aria-label="开票金额"><thead><tr><th scope="col">订单金额</th><th scope="col">已开票金额</th>
            <th scope="col">未开票金额</th></tr></thead>
            <tbody><tr><td>${money(f.total)}</td><td>${money(f.billed)}</td>
              <td>${money(f.total-f.billed)}</td></tr></tbody></table>
        </div>
        <div class="fo-table fo-invoice-journal" tabindex="0" role="region" aria-label="开票凭证">
          <table aria-label="开票凭证"><thead><tr><th scope="col">发票号码</th><th scope="col">开票日期</th>
            <th scope="col" class="fo-invoice-amount">开票金额</th><th scope="col">登记人</th><th scope="col">备注</th>
            <th scope="col">操作</th></tr></thead>
            <tbody>${journal||'<tr><td colspan="6" class="fo-invoice-empty">暂无开票凭证。</td></tr>'}</tbody></table>
        </div>`+hint,"journal");
      return card("开票记录",btn(o,"invoice","","登记开票",true),
        `<div class="fo-facts">${attr("订单金额",money(f.total))}${attr("已开票金额",money(f.billed))}${attr("未开票金额",money(f.total-f.billed))}</div>`+
        hint+(journal||"<p>暂无开票凭证。</p>"),"journal");
    }
    return card("回款与开票",btn(o,"invoice")+btn(o,"payment","","登记回款",true),
      `<div class="fo-facts">${attr("订单金额",money(f.total))}${attr("已收金额",money(f.paid))}${attr("待收金额",money(f.total-f.paid))}
        ${attr("收款状态",e(f.collectionStatus || "—"))}${attr("逾期状态",e(f.overdueStatus || "—"))}
        ${attr("已开票金额",money(f.billed))}${attr("未开票金额",money(f.total-f.billed))}</div>`+
      (journal||"<p>暂无收款或开票凭证。这里仅登记已发生的业务。</p>"),"journal")+
      card("分期应收",btn(o,"installment"),`<p>按到期日从早到晚分配已收款。尚未安排 ${money(f.available)}</p>
        <div class="fo-table" tabindex="0" role="region" aria-label="分期应收">
        <table aria-label="分期应收"><thead><tr>${["分期名称","应收金额","应收日期","已收金额","关联回款凭证号",
          "最近到账日期","收齐日期","收款状态","逾期状态"].map(label=>`<th scope="col">${label}</th>`).join("")}</tr></thead>
        <tbody>${f.payments.map(r=>`<tr data-focus="${e(r.id)}" tabindex="-1">
          <th scope="row">${e(r.name)}</th><td>${money(r.cents)}</td><td>${e(r.due || "—")}</td><td>${money(r.cents-r.unpaid)}</td>
          <td>${e(r.receiptNumbers?.join("、") || "—")}</td><td>${e(r.latestReceiptOn || "—")}</td><td>${e(r.paidOn || "—")}</td>
          <td>${badge(r.collectionStatus || "—",r.unpaid?"":"ok")}</td>
          <td>${badge(r.overdueStatus || "—",r.overdueStatus==="已逾期"?"warn":"")}</td></tr>`).join("") ||
          '<tr><td colspan="9">暂无应收计划。</td></tr>'}</tbody></table></div>`);
  }
  function complaints(o) {
    return card("客诉跟进",btn(o,"complaint"), (o.work.cases||[]).slice().reverse().map(x=>row(
      e(x.issue)+"　"+badge(x.status==="待验证"?"待客户确认":x.status==="已关闭"?"已结案":x.status,x.status==="已关闭"?"ok":x.severity==="高"?"warn":""),
      e([x.id,x.severity+"优先级",x.due+" 截止",x.ownerName].join(" · "))+"<br>"+e(x.description)+
      (x.verification?`<br>结案责任 ${e(x.verification.department)} / ${e(x.verification.personName)}`:"")+
      x.timeline.slice(1).map(r=>`<br>${e(r.date)} · ${e(r.owner)} · ${e(r.label)}　${e(r.note)}`).join(""),
      file(x.file)+(x.status==="待验证" && x.verification?.person===account?.id
        ? `<button class="ow-btn ow-primary" type="button" data-complaint-verify="${e(x.id)}">确认结案</button>`:"")+
      (x.status!=="已关闭"?btn(o,"caseStep",x.id,caseNext(x.status)):""),x.id)).join("")||"<p>本单暂无客诉</p>","cases");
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
      const canArrange=!o.deliveryCommitments && o.stage==="delivery" && !access(o,"ship") && o.delivery?.items?.some(item=>item.planned<item.ordered);
      const next=controls(o)||(canArrange?btn(o,"plan","","安排发货",true):"");
      const primary=toolbar?.querySelector(".ow-primary");
      if(next&&primary) primary.outerHTML=next;
    }
    const risks=o.work.risks;
    const view={execution:()=>commitments(o)+production(o)+delivery(o),finance:()=>finance(o),agreement:()=>agreement(o),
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

  function fieldsFor(o,b,shipping,commitment) {
    const cols = o.delivery.items.map((x,i)=>{
      const a=b?.items[i];
      const limit = commitment?.items[i];
      const max=shipping?(a?a.planned-a.sent:0):commitment ?
        (limit ? limit.ordered-limit.planned+(a?.planned||0) : 0) : x.ordered-x.planned+(a?.planned||0);
      if (!max) return "";
      const n=shipping?max:(a?.planned??max);
      return `<label class="ow-field ow-wide"><span>${line(o,i)} · ${shipping?"可发":"可计划"} ${qtyText(max,o.lines[i])}</span>
        <input name="qty${i}" type="number" inputmode="decimal" step="0.000001" value="${n/1e6}" min="${shipping?0:(a?.sent||0)/1e6}" max="${max/1e6}" ${o.batchesAllowed==="是"?"":"readonly"}></label>`;
    }).join("");
    return cols+hint(o.batchesAllowed==="是"?"不在本批的产品请填 0。":"此单未允许分批，按全部余量办理。");
  }

  const defaultSupplier = "浙江京能电力设备有限公司";

  function shipmentDocument(o,s) {
    const value = input => input ? e(input) : s ? "—" : '<span class="fo-shipment-blank" aria-label="待填写"></span>';
    const fact = (label, input) => `<div><dt>${label}</dt><dd>${value(input)}</dd></div>`;
    const items = s ? Object.entries(s.parts).map(([index, quantity]) => {
      const product = o.lines[index];
      return [Number(index) + 1, product.name, product.specification,
        product.quantity == null ? "" : number(product.quantity), qty(quantity), product.unit];
    }) : Array.from({length: 4}, (_, index) => [index + 1, "", "", "", "", ""]);
    const transport = s && [s.carrier,s.waybill,s.plate,s.driver,s.boxes+" 件包装"].filter(Boolean).join(" · ");
    return `<article class="fo-print fo-shipment-document">
      <header><b>NODO</b><h2>发货单</h2></header>
      <dl class="fo-shipment-facts">
        ${fact("发货单号",s?.id)}${fact("订单编号",o?.id)}
        ${fact("发货日期",s?.sent)}${fact("装车时间",s?.loadingAt?.replace("T"," "))}
      </dl>
      <dl class="fo-shipment-facts fo-shipment-content">
        ${fact("发货内容",s?.shippingContent || o?.name)}
      </dl>
      <div class="fo-shipment-parties">
        <dl class="fo-shipment-facts">
          ${fact("供方名称",s?.supplier || defaultSupplier)}
          ${fact("发货地点",s?.dispatchAddress)}
          ${fact("发货方联系方式",s?.dispatchContact)}
        </dl>
        <dl class="fo-shipment-facts">
          ${fact("客户名称",o?.customer)}
          ${fact("收货地址",s?.address)}
          ${fact("收货人及联系方式",s?.contact)}
        </dl>
      </div>
      <table><caption>订货明细</caption>
        <thead><tr><th scope="col">序号</th><th scope="col">品名</th><th scope="col">规格型号</th>
          <th scope="col">订单数量</th><th scope="col">本次发货数量</th><th scope="col">单位</th></tr></thead>
        <tbody>${items.map(item => `<tr>${item.map(value => `<td>${e(value) || "&nbsp;"}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
      <dl class="fo-shipment-facts fo-shipment-details">
        ${fact("发货要求",s?.shippingRequirements)}${fact("运输信息",transport)}
        ${fact("发货批次",s?.plan)}${fact("发货人",s?.by)}
        ${s?.note ? fact("备注",s.note) : ""}
      </dl>
    </article>`;
  }

  function printShipment(documentNode) {
    const sheet = documentNode.cloneNode(true);
    sheet.id = "fo-print-sheet";
    document.getElementById(sheet.id)?.remove();
    document.body.append(sheet);
    const cleanup = () => sheet.remove();
    window.addEventListener("afterprint",cleanup,{once:true});
    try { window.print(); } catch(error) {
      window.removeEventListener("afterprint",cleanup);
      cleanup();
      notify("无法打开打印窗口，请检查浏览器设置。");
    }
  }

  function preview(o,s) {
    if (!s) return notify("该发货单已更新。");
    const form=openForm(o,"print",`<div class="ow-wide">${shipmentDocument(o,s)}</div>`,{readOnly:true,title:"发货单预览",
      extra:'<button class="ow-btn ow-primary" type="button" data-print-slip>打印发货单</button>'});
    if (form) form.querySelector("[data-print-slip]").onclick=()=>printShipment(form.querySelector(".fo-print"));
  }

  function handle(o,k,ref) {
    const w=o.work, p=w.production, f=o.finance;
    if (k!=="print" && !access(o,k)) return notify("权限或进度已变化，请更新数据。");
    const show=(html,opts={})=>openForm(o,k,html,{ref,title:labels[k],submit:labels[k],...opts});
    const required=(key,label,v="")=>field(key,label,v,"text",'required maxlength="150"');
    const materials=()=>dates("materialReadyOn","预计齐套日期",p?.materialReadyOn||today())+
      note("缺料项（每行一项，可写明预计到料日）","missingMaterials",p?.missingMaterials?.join("\n")||"",false);
    const productionAmounts = () => (w.planningBatches || []).map((batch,batchIndex) => {
      const fields = Object.entries(batch.parts).map(([index,maximum]) => {
        const product = o.lines[Number(index)];
        const saved = batch.saved ? batch.planned[index] ?? 0 : maximum;
        return field("productionQty"+batchIndex+"_"+index,
          product.name+" · 排产数量（"+product.unit+"）", saved/1e6, "number",
          'min="0" max="'+maximum/1e6+'" step="0.000001"');
      }).join("");
      return `<fieldset class="ow-box ow-wide"><legend>${batch.id===o.id ? "排产数量" :
        e(batch.id)+(batch.due ? " · 承诺交期 "+e(batch.due) : "")}</legend>${fields}</fieldset>`;
    }).join("");
    const scheduling=()=>!p?.state||["planning","waiting"].includes(p.state)?materials()+
      select("priority","优先级",["正常","加急"],"",true,p?.priority||"正常")+
      field("latestStart","最晚开工日期",p?.latestStartManual === false ? "" : p?.latestStart || "","date")+
      field("promisedDue","加急时确认交货日期",o.due||"","date"):"";
    const confirmed=(key,label)=>`<label class="ow-field ow-wide"><span>${label}</span><select name="${key}" required>
      <option value="">请选择</option><option value="yes">已确认</option></select></label>`;
    if (k==="confirmProductionOrder") {
      return show(hint("销售订单 "+e(o.id))+
        select("funding","资金条件",["预付款已到账","授信已批准"],"请选择",true)+
        info("付款凭证或授信审批依据","note",true));
    }
    if (k==="recordProductionBlocker") {
      return show(note("技术交接卡点","note",w.productionBlocker||"",true));
    }
    if (k==="approveDrawings" || k==="returnDrawings") {
      const returning = k==="returnDrawings";
      return show((returning?"":confirmed("customerConfirmed","客户已确认图纸与 BOM"))+info(returning?"退回原因":"审核意见","note",returning),
        {submit:returning?"退回技术修改":"审核通过"});
    }
    if (k==="scheduleProduction") {
      return show(dates("start","计划开工日期",p.start||today())+dates("end","计划完成",p.end||o.due||today())+scheduling()+
        productionAmounts()+
        info("排期说明（加急时必填）"),
        {submit:"保存排期"});
    }
    if (k==="recordMaterials") return show(materials());
    if (k==="recordCoatingDispatch") return show(info("送出备注"), {subtitle:o.id+" · 确认后记录当前时间"});
    if (k==="delegate") {
      const staff=Object.entries(roles).map(([id,name])=>select(id,name,w.roster,"选择同组人员",true,w.operators[id])).join("");
      return show(hint("只授予这张订单的对应操作权限。可兼岗，改派后原经办人立即失去对应权限。")+
        staff+dates("start","计划开工日期",p?.start||today())+dates("end","计划完成",p?.end||o.due||today())+
        scheduling()+(!p?.state || ["planning","waiting"].includes(p.state) ? productionAmounts() : "")+
        info(p?"调整原因":"安排说明","note",!!p),{submit:"保存分工",title:p?"调整分工与计划":labels[k]});
    }
    if (k==="receiveProduction" || k==="step") {
      const start=k==="receiveProduction", step=steps(p)[p.steps.length], name=start?"接收生产任务":"完成"+step;
      return show(hint("计划 "+e(p.start)+" 至 "+e(p.end)+"<br>"+o.lines.map((x,i)=>{
        const amount = o.productionQuantities?.[i] ?? x.quantity;
        return amount > 0 ? line(o,i)+" · "+e(x.specification)+" × "+number(amount)+e(x.unit)+" · 图纸 "+e(x.drawingVersion||"—") : "";
      }).filter(Boolean).join("<br>"))+
        (p.reworkNote?hint(e(p.reworkNote)):"")+
        (start?confirmed("materialVerified","开工前实物齐套复核"):"")+
        info(p.end<today()&&!start?"延期原因":"办理说明","note",p.end<today()&&!start),
        {title:name,submit:name,fields:{step}});
    }
    if (k==="receiveQuality") return show(info("接收说明"));
    if (k==="inspect") {
      const form=show(hint("装配完成于 "+date(p.finished)+"。质检通过后登记实际入库。")+
        select("result","检验结果",["通过","退回返工"],"请选择",true)+select("step","返工起点",steps(p),"请选择",true)+
        info("检验结论","note",true)+pickFile(false),{submit:"保存检验结果"});
      if (!form) return;
      const toggle=()=>{
        const step=form.elements.step;
        step.disabled=form.elements.result.value!=="退回返工";
        step.parentElement.hidden=step.disabled;
      };
      form.elements.result.onchange=toggle;toggle();return;
    }
    if (k==="stock") return show(actual("stockedOn","实际入库日期"));
    if (k==="confirmDelivery") {
      const book = o.deliveryCommitments;
      const remaining = book?.remaining ?? o.lines.map(item => item.quantity);
      const products = o.lines.map((item,i) => remaining[i] > 0 ?
        field("qty"+i, (item.name || "产品") + " · 待确认 " + remaining[i] + " " + (item.unit || ""),
          "", "number", 'min="0" step="0.000001" max="' + e(remaining[i]) + '"') : "").join("");
      return show(hint(book ? "填写本次确认的数量，余量保留在原待定子单。" :
        "填写已确认数量和交期。客户尚未给出计划时，可留空并保存为交期待定。") +
        field("due","承诺交期","","date",book ? "required" : "") + products,
        {title:book ? "确认交期 · " + ref : "设置分批交期",submit:book ? "确认交期" : "保存分批交期"});
    }
    if (k==="plan") {
      const b=refItem(o.delivery.batches,ref);
      const commitment=refItem(o.deliveryCommitments?.rows,b?.commitment || ref);
      if(o.deliveryCommitments && !commitment?.due) return notify("请从已确认交期的子订单安排发货。");
      const due=commitment?.due || o.due;
      const max=due?'max="'+e(due)+'"':"";
      return show((commitment ? hint("子单 "+e(commitment.id)+" · 承诺交期 "+e(due)) : "")+
        dates("due","计划发货日期",b?.due||due,max)+required("contact","收货人及联系方式",b?.contact||[o.contact,o.phone].filter(Boolean).join(" "))+
        required("address","收货地址",b?.address||o.address)+fieldsFor(o,b,false,commitment)+(b?info("调整原因","note",true):""),
        {ref:b?.id || "",fields:commitment ? {commitment:commitment.id} : {},title:b?"调整发货安排 · "+ref:"安排发货",submit:"保存发货安排"});
    }
    if (k==="ship") {
      const b=refItem(o.delivery.batches,ref);
      return show(hint(e(b.id)+" · "+e(b.due)+"<br>"+e(b.address)+" · "+e(b.contact))+
        fieldsFor(o,b,true)+actual("sent","发货日期")+
        field("supplier","供方名称",defaultSupplier,"text",'maxlength="160"')+
        field("shippingContent","发货内容",o.name,"text",'maxlength="200"')+
        field("dispatchAddress","发货地点","","text",'maxlength="240"')+
        field("dispatchContact","发货方联系方式","","text",'maxlength="160"')+
        field("loadingAt","装车时间","","datetime-local")+
        note("发货要求","shippingRequirements","",false)+
        field("carrier","物流公司")+field("waybill","物流单号","","text",p?.processVersion===2?"required":"")+
        field("plate","车牌号")+field("driver","司机及电话")+
        field("boxes","包装件数","","number",'min="1" step="1" required')+info("发货备注")+pickFile(false),{submit:"确认发货"});
    }
    if (k==="recordArrival") {
      const slip=refItem(o.delivery.shipments,ref);
      if (!slip) return notify("该发货单已更新。");
      return show(select("arrivalStatus","到货状态",["未到货","已到货","到货异常"],"",true,slip.arrivalStatus||"未到货")+
        field("arrivedOn","实际到货日",slip.arrivedOn||today(),"date")+note("到货说明","note",slip.arrivalNote||"",false));
    }
    if (k==="print") return preview(o,refItem(o.delivery.shipments,ref));
    if (k==="signContract") return show(hint("合同 "+e(o.contractNumber)+" · "+e(o.customer))+
      actual("date","实际签订日期")+info("签订依据（与附件至少填一项）")+pickFile(false));
    if (["installment","invoice","payment"].includes(k)) {
      const limit=k==="installment"?f.available:f.total-(k==="payment"?f.paid:f.billed);
      const input=k==="invoice"
        ? field("money","本单开票金额（元）",(limit/100).toFixed(2),"text","readonly")
        : field("money",({installment:"应收金额",payment:"已收金额",invoice:"开票金额"})[k]+"（元）",
          "","number",'required min="0.01" step="0.01" max="'+limit/100+'"');
      if (k==="installment") return show(hint("可安排 "+money(limit)+" · 回款优先抵扣先到期的款项。")+
        required("title","分期名称")+dates("due","应收日期")+input,{submit:"保存计划"});
      const label=k==="payment"?"回款":"开票";
      return show(hint("可登记 "+money(limit)+(invoiceOnly?" · 仅登记已开具的发票，保存后计入开票统计。":" · 保存后立即计入统计。仅登记已有凭证，不会发起收款或开具税务发票。"))+
        actual("date",k==="payment"?"到账日期":label+"日期")+input+required("number",k==="payment"?"回款凭证号":"发票号码")+info("备注")+pickFile(false));
    }
    if (k==="reverse") {
      const r=refItem(w.entries,ref);
      if (!r || (invoiceOnly && r.kind!=="invoice")) return notify("当前凭证不可冲正。");
      return show(hint(e(r.number)+" · "+money(r.cents)+" · "+e(r.by)+"<br>冲正后原凭证仍保留，对应金额将从统计中扣回。")+
        info("冲正原因","note",true),{title:"冲正"+(r.kind==="invoice"?"开票":"回款"),submit:"确认冲正"});
    }
    if (k==="complaint") return show(caseFields());
    if (k==="caseEvidence") {
      const record=refItem(w.cases,ref);
      if (!record || record.status==="已关闭") return notify("客诉已结案或无法访问。");
      return show(hint(e(record.id)+" · "+e(record.issue))+pickFile(true)+info("证据说明"),{submit:"上传证据"});
    }
    if (k==="caseStep") {
      const r=refItem(w.cases,ref);
      if (!r || r.status==="已关闭") return notify("客诉已结案或无法访问。");
      const next={"待受理":["受理"],"处理中":["提交验证","保存处理记录"],"待验证":["调整验证责任"]}[r.status];
      const people=w.verificationPeople ?? {};
      const processing=r.status==="处理中";
      const needsDepartment=processing||r.status==="待验证";
      const labels={受理:"受理客诉",提交验证:"提交客户确认",调整验证责任:"调整结案责任"};
      const form=show(hint(e(r.issue)+" · "+e(r.status)+"<br>"+e(r.description))+
        select("move","本次操作",next.map(id=>({id,name:labels[id]||id})),"",true,next[0])+
        (processing?note("根因分析","rootCause",r.rootCause ?? "",false)+
          field("responsibility","责任判定",r.responsibility ?? "","text",'maxlength="1500"')+
          note("纠正 / 预防措施","measures",r.measures ?? "",false):"")+
        (needsDepartment?select("responsibleDepartment","责任部门",Object.keys(people),"选择部门",false,
          r.responsibleDepartment || r.verification?.department):"")+
        select("verifyPerson","结案经办人",[],"选择责任人",true)+
        info("处理说明","note",true),{title:caseNext(r.status),submit:caseNext(r.status)});
      if (!form) return;
      const {move,responsibleDepartment,verifyPerson}=form.elements;
      function showVerification() {
        const submitting=move.value==="提交验证";
        const verifying=submitting||move.value==="调整验证责任";
        verifyPerson.disabled=verifyPerson.parentElement.hidden=!verifying;
        if (responsibleDepartment) responsibleDepartment.required=verifying;
        for (const key of ["rootCause","measures"]) {
          if (form.elements[key]) form.elements[key].required=submitting;
        }
        move.hidden=next.length===1;
        move.parentElement.hidden=move.hidden;
        form.elements.note.required=!processing;
        form.querySelector('[type="submit"]').textContent=labels[move.value]||move.value;
        const selected=verifyPerson.value || r.verification?.person;
        verifyPerson.replaceChildren(new Option("选择责任人",""),
          ...(people[responsibleDepartment?.value] || []).map(p=>new Option(p.name,p.id,false,p.id===selected)));
      }
      move.addEventListener("change",showVerification);
      responsibleDepartment?.addEventListener("change",showVerification);
      showVerification();
      return;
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
      '<a data-fo-route class="ow-link" href="?view=order-sales&amp;analysis=fulfillment&amp;focus=risks">查看全部 ›</a>',alertRows(list.slice(0,3))) : "";
  }
  const STATUS={sales:"销售",technical:"技术",production:"生产",quality:"质量",delivery:"交付",closed:"完成"};
  function table(orders) {
    return `<div class="fo-table" tabindex="0"><table><thead><tr><th>订单 / 客户</th><th>订单负责人</th>
      <th>交货日期</th><th>当前节点</th><th>订单金额</th><th>${invoiceOnly?"已开票金额":"已收金额"}</th><th>风险</th>
      </tr></thead><tbody>${orders.map(o=>`<tr><th>${orderLink(o,"overview",e(o.id))}
      <small>${e(o.customer)}</small></th><td>${window.NodoPortrait?.(o.owner,o.ownerName,22)||""}${e(o.ownerName||"—")}</td><td>${e(o.due||"待确认")}</td>
      <td>${e(o.currentNode||STATUS[o.stage]||"—")}</td>
      <td>${money(o.finance?.total)}</td>
      <td>${money(invoiceOnly?o.finance?.billed:o.finance?.paid)}</td>
      <td>${o.work.risks.length ? orderLink(o,"overview",badge(o.work.risks.length+" 项","warn")):"—"}</td></tr>`).join("")}
      </tbody></table></div>`;
  }
  const calendarMonth = selected => selected || today().slice(0,7);
  function shiftCalendarMonth(selected, offset) {
    const [year, month] = calendarMonth(selected).split("-").map(Number);
    return offset ? new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0,7) : "";
  }

  function calendar(orders,selectedMonth,pendingHref) {
    const pendingOnly=Boolean(pendingHref);
    const entries=new Map();
    const undated=[];
    const quantities=(o,parts)=>parts.map(([i,n])=>e(o.lines[i].name)+" "+qtyText(n,o.lines[i])).join("、");
    for (const o of orders) {
      function add(day,ref,text,done) {
        const target="execution."+ref;
        const link=orderLink(o,target,`<b>${e(o.id)}</b><small>${text}</small>`,
          done?"fo-day done":"fo-day",pendingHref?.(o,target));
        if (!day) {undated.push(link);return;}
        if (!entries.has(day)) entries.set(day,[]);
        entries.get(day).push(link);
      }
      for (const batch of o.delivery.batches) {
        const parts = pendingOnly
          ? Object.entries(batch.items).filter(([,item])=>item.sent<item.planned)
            .map(([i,item])=>[i,item.planned-item.sent])
          : Object.entries(batch.parts);
        if (parts.length && (!pendingOnly || !batch.complete))
          add(batch.due,batch.id,e(batch.id)+" · "+quantities(o,parts),batch.complete);
      }
      const unplanned=o.delivery.items.flatMap((item,i)=>item.ordered>item.planned ? [[i,item.ordered-item.planned]] : []);
      if (!o.delivery.batches.length || unplanned.length) {
        const label=o.delivery.batches.length?"剩余待计划":"交货日期";
        const detail=pendingOnly && unplanned.length ? label+" · "+quantities(o,unplanned) : label;
        add(o.due,"promise",detail,o.stage==="closed");
      }
    }
    const month=calendarMonth(selectedMonth);
    const [y,m]=month.split("-").map(Number);
    const first=(new Date(y,m-1,1).getDay()+6)%7, days=new Date(y,m,0).getDate();
    return `<div class="fo-calendar-head"><button class="ow-btn" data-month="-1" aria-label="上个月">‹</button>
      <b>${y} 年 ${m} 月</b><button class="ow-btn" data-month="1" aria-label="下个月">›</button>
      <button class="ow-btn" data-month="0">本月</button><small>按计划发货日期显示 · ${undated.length} 项未定日期</small></div>
      <div class="fo-table" tabindex="0" role="region" aria-label="发货日历"><div class="fo-calendar">${[..."一二三四五六日"].map(x=>"<b>周"+x+"</b>").join("")}
      ${Array.from({length:first+days},(_,i)=>{
        const n=i-first+1,k=month+"-"+String(n).padStart(2,"0");
        return n<1?"<div></div>":`<div class="${today()===k?"is-today":""}"><time>${n}</time>${(entries.get(k)||[]).join("")}</div>`;
      }).join("")}</div></div>
      ${pendingOnly && undated.length ? `<details class="ow-box" open><summary>未定日期 · ${undated.length} 项</summary>
        <div class="ow-stack">${undated.join("")}</div></details>` : ""}`;
  }
  const shipmentMonths = new WeakMap();
  function shipmentSchedule(host, orders, status, href) {
    const state = shipmentMonths.get(host) || {month: "", markup: ""};
    shipmentMonths.set(host, state);
    function draw() {
      const message = status === "loading" ? "正在读取待发货订单…" :
        status === "unavailable" ? "暂时无法读取待发货订单，请刷新页面重试。" :
        orders.length ? "" : "当前范围暂无待发货订单。";
      const markup = message ? `<p class="sales-home-status" role="status">${message}</p>` : calendar(orders, state.month, href);
      if (markup !== state.markup) {
        host.innerHTML = markup;
        state.markup = markup;
      }
    }
    host.onclick = event => {
      const button = event.target.closest("button[data-month]");
      if (!button) return;
      state.month = shiftCalendarMonth(state.month, Number(button.dataset.month));
      draw();
      host.querySelector(`[data-month="${button.dataset.month}"]`)?.focus({ preventScroll: true });
    };
    draw();
  }

  const options=(list,value)=>list.map(x=>`<option ${value===x?"selected":""}>${e(x)}</option>`).join("");
  function orderDay(o) {
    return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date(o.confirmedOn));
  }
  const sum=(items,key)=>items.reduce((acc,o)=>acc+(o.finance?.[key]||0),0);
  function analytics(orders,state) {
    const risks=allRisks(orders), total=sum(orders,"total"), billed=sum(orders,"billed");
    const paid=invoiceOnly?0:sum(orders,"paid");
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
    return `<div class="fo-metrics">${attr("订单金额",money(total))}
      ${invoiceOnly?"":attr("已收金额",money(paid))+attr("待收金额",money(total-paid))}
      ${attr("已开票金额",money(billed))}${invoiceOnly?attr("未开票金额",money(total-billed)):""}
      ${attr("已交付 / 订单",orders.filter(o=>o.stage==="closed").length+" / "+orders.length)}
      ${attr("风险订单",new Set(risks.map(r=>r.o.id)).size+" 单")}</div>
      ${state.focus==="risks"?alerts:""}
      ${card("订单分布",`<select aria-label="分析维度" data-filter="dimension">${options(["客户","销售人员","订单阶段","确认月份"],state.dimension)}</select>`,
        `<div class="fo-ranks">${ranking.map(([name,items])=>`<button type="button" data-drill="${e(name)}" aria-pressed="${state.drill===name}">
          <span>${e(caption(name))}</span><span>${items.length} 单</span><span class="fo-bar"><i style="width:${sum(items,"total")*100/max}%"></i></span>
          <b>${money(sum(items,"total"))}</b></button>`).join("")}</div>`)}
      ${card((groups.has(state.drill)?caption(state.drill)+" · ":"")+"订单明细 · "+chosen.length,
        state.drill?'<button type="button" class="ow-link" data-drill="">查看全部</button>':"",table(chosen),"details")}
      ${state.focus!=="risks"?alerts:""}`;
  }

  let queue=[], refreshQueue, generation=0;
  async function assignedOrders() {
    const res=await fetch("/api/workspace/order-work?assigned=1",{cache:"no-store"});
    if(!res.ok) throw Error("履约任务读取失败");
    return (await res.json()).orders;
  }

  async function tasks(host,reopen=[]) {
    const tick=++generation;
    const route=new URLSearchParams(location.search);
    const workQueue=route.get("workQueue");
    const workItem=route.get("project");
    const shipment=workQueue==="shipment" ? workItem : null;
    const operational=workQueue==="production" ? workItem : null;
    const ref=route.get("orderTask")?.slice("execution.".length);
    if ((!shipment&&!operational) || host.closest("[hidden]")) return;
    try {
      const fetched=await assignedOrders();
      if(tick!==generation||!host.isConnected||host.closest("[hidden]"))return;
      const expanded=new Set([...reopen,...openedTasks(host)]);
      queue=shipment ? fetched.filter(o=>o.id===shipment && o.work.roles.includes("发货"))
        : fetched.filter(o=>o.id===operational);
      if (!queue.length) {
        host.innerHTML='<p role="status">该订单已移出当前办理队列。</p>';
        return true;
      }
      host.innerHTML=queue.map(o=>`<details class="fo-assignment" data-queue="${e(o.id)}" ${expanded.has(o.id)?"open":""}>
        <summary>${e(o.id)}　${e(o.name)}　${badge(o.work.roles.join(" / "))}　${e(o.currentNode)}</summary>
        <div class="fo-stack">${shipment?"":production(o)}${delivery(o,true)}</div></details>`).join("");
      const item=host.querySelector("[data-queue]");
      item.open=true;
      if (!expanded.has(workItem)) {
        const batch=[...item.querySelectorAll("[data-focus]")].find(node=>node.dataset.focus===ref);
        (batch??item.querySelector("summary")).focus();
      }
      return true;
    } catch {
      if (!host.isConnected||host.closest("[hidden]")||tick!==generation) return;
      host.innerHTML='<p>履约任务读取失败，请刷新后重试。</p>';
      return false;
    }
  }
  function openedTasks(host) {
    return [...host.querySelectorAll(".fo-assignment[open]")].map(el=>el.dataset.queue);
  }
  function connectQueue(host,reopen=[]) {
    refreshQueue=()=>tasks(host);
    return tasks(host,reopen);
  }
  function assignedOrder(host, backHref, factoryTask) {
    const title = "订单办理";
    const reopen=openedTasks(host);
    host.innerHTML=`<header class="fo-title"><nav class="sales-record-path" aria-label="当前位置">
      <a href="${e(backHref)}" data-shipment-return>${e(history.state?.projectOrigin || "工作台")}</a>
      <span aria-hidden="true">›</span><h1 class="workspace-title" aria-current="page">${title}</h1>
      </nav></header><section data-queue-host></section>`;
    host.querySelector("[data-shipment-return]").onclick=event=>{
      if (!history.state?.projectOrigin || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      history.back();
    };
    host.oninput=host.onchange=host.onclick=null;
    const content=host.querySelector("[data-queue-host]");
    if (factoryTask) {
      refreshQueue=undefined;
      return kit.factoryQueue?.(content,factoryTask);
    }
    return connectQueue(content,reopen);
  }
  function hub(host,orders,mode,status,refresh,filterHost) {
    const route=new URLSearchParams(location.search);
    const returning=host.dataset.mode===mode && hubStates.has(host);
    if (!returning) hubStates.set(host,{dimension:"客户",focus:""});
    const state=hubStates.get(host);
    host.dataset.mode=mode;
    if (!returning || (route.get("focus")||"")!==state.focus) {
      Object.assign(state,{search:"",owner:"",from:"",to:"",risk:"",drill:null});
    }
    state.focus=route.get("focus")||"";
    const owners=new Map(orders.map(o=>[o.owner,o.ownerName||o.owner]));
    const controls=`<input type="search" aria-label="搜索履约订单" placeholder="订单、项目、客户" value="${e(state.search)}">
      <select aria-label="订单负责人" data-filter="owner"><option value="">全部订单负责人</option>
        ${[...owners].map(([id,name])=>`<option value="${e(id)}" ${state.owner===id?"selected":""}>${e(name)}</option>`).join("")}</select>
      <div class="quote-report-search-dates" role="group" aria-label="确认日期">
        <input data-filter="from" type="date" value="${state.from}" aria-label="起始日期"> 至
        <input data-filter="to" type="date" value="${state.to}" aria-label="结束日期">
      </div>
      <button type="button" class="ow-link" data-reset>重置</button>
      <button class="ow-btn" type="button" data-refresh>更新</button>`;
    host.innerHTML=`${filterHost?"":`<div class="fo-toolbar">${controls}</div>`}<div class="fo-results fo-stack"></div>`;
    if(filterHost) filterHost.innerHTML=controls;
    function draw() {
      const rows=orders.filter(o=>(!state.owner||state.owner===o.owner)&&
        (!state.from||orderDay(o)>=state.from)&&(!state.to||orderDay(o)<=state.to)&&
        state.search.trim().toLowerCase().split(/\s+/).every(word=>[o.id,o.name,o.customer].join(" ").toLowerCase().includes(word)));
      const content=status==="loading"?"正在读取订单…":status==="unavailable"?"读取失败，请更新数据。":
        state.from&&state.to&&state.from>state.to?"起始日期不能晚于结束日期。":
        !rows.length?"没有匹配的订单":analytics(rows,state);
      host.querySelector(".fo-results").innerHTML=content.startsWith("<")?content:`<p role="status">${content}</p>`;
    }
    function onInput(ev) {
      if(ev.target.type==="search"){state.search=ev.target.value;state.drill=null;draw();}
    }
    function onChange(ev) {
      const key=ev.target.dataset.filter;
      if(key){
        state[key]=ev.target.value;state.drill=null;draw();
        ev.currentTarget.querySelector('[data-filter="'+key+'"]')?.focus({preventScroll:true});
      }
    }
    async function onClick(ev) {
      const b=ev.target.closest("button");
      if(!b||b.dataset.fo)return;
      if(b.hasAttribute("data-refresh")){
        b.disabled=true; const ok=await refresh();if(ok===false)notify("刷新失败，请检查连接。");b.disabled=false;return;
      }
      if(b.hasAttribute("data-reset")){
        Object.assign(state,{owner:"",search:"",from:"",to:"",drill:null,risk:""});
        return hub(host,orders,mode,status,refresh,filterHost);
      }
      if(b.hasAttribute("data-drill")) state.drill=b.dataset.drill===state.drill?null:b.dataset.drill;
      draw();
      if(b.hasAttribute("data-drill")) host.querySelector('[data-focus="details"]')?.focus();
    }
    for(const region of filterHost?[host,filterHost]:[host]){
      region.oninput=onInput;
      region.onchange=onChange;
      region.onclick=onClick;
    }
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
  function caseFields() {
    return field("title","问题摘要","","text",'required maxlength="180"')+
      select("channel","来源渠道",["客户反馈","电话","邮件","即时通讯","现场","其他"],"",true,"客户反馈")+
      select("severity","严重度",["低","中","高"],"",true,"中")+
      dates("due","处理截止时间",today(),'min="'+today()+'"')+info("客户反馈","note",true)+pickFile(false);
  }

  function registerInvoice(orders, customer) {
    if (!orders.length) return;
    if (orders.length === 1) {
      return handle(orders[0], "invoice", "");
    }
    const allocations = orders.map(order => ({
      id: order.id, version: order.work.version, balance: order.finance.total - order.finance.billed
    }));
    function collect(data) {
      return {
        number: data.get("number"), date: data.get("date"), note: data.get("note"),
        orders: allocations.map(({ id, version, balance }) => ({ id, version, money: (balance / 100).toFixed(2) }))
      };
    }
    const rows = orders.map((order, index) => `<tr>
      <th scope="row">${e(order.id)}<small>${e(order.name)}</small></th>
      <td class="tabular">${money(allocations[index].balance)}</td></tr>`).join("");
    const total = allocations.reduce((sum, item) => sum + item.balance, 0);
    return openForm(orders[0],"invoiceBatch",
      field("number","发票号码","","text","required maxlength=100")+actual("date","开票日期")+
      `<div class="fo-table ow-wide" tabindex="0" role="region" aria-label="已勾选的开票订单"><table>
        <thead><tr><th scope="col">订单 / 项目</th><th scope="col">本单开票金额</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <div class="ow-hint ow-wide"><span>系统按每张订单的未开票余额一次登记。</span>
        <span>已选 ${orders.length} 张 · 合计 ${money(total)}</span></div>`+info("备注"),
      {title:"登记开票",submit:"确认登记",subtitle:customer,collect});
  }

  function newCase(orders, customers) {
    const choices = orders.filter(order => access(order, "complaint"));
    const fallback = {id:"", name:"", customerOnly:true, work:{actor:kit.account.id}};
    const entries = customers.filter(customer => !customer.pendingOwner && !customer.poolTeam);
    if (!entries.length) return notify("当前没有可关联的客户，请先建档或分配负责人。");
    const form = openForm(fallback, "complaint",
      select("customerId", "关联客户", entries.map(customer => ({id:customer.id,
        name:[customer.name, customer.code].filter(Boolean).join(" · ")})), "请选择客户", true) +
      select("complaintOrder", "关联订单（选填）", [], "不关联订单") + caseFields(),
      {title:"登记客诉", submit:"登记客诉", orderChoices:choices, subtitle:""});
    if (!form) return;
    form.querySelector("header small").remove();
    const {customerId, complaintOrder} = form.elements;
    function syncOrders() {
      const customer = entries.find(item => item.id === customerId.value);
      const matching = customer ? choices.filter(order => order.customerId ? order.customerId === customer.id
        : order.customer === customer.name && entries.filter(item => item.name === customer.name).length === 1) : [];
      complaintOrder.replaceChildren(new Option("不关联订单", ""), ...matching.map(order =>
        new Option([order.id, order.name].filter(Boolean).join(" · "), order.id)));
      complaintOrder.disabled = !customer;
    }
    customerId.addEventListener("change", syncOrders);
    syncOrders();
  }
  return {detail, locate, hub, home, shipmentSchedule, assignedOrder, assignedOrders, finance, complaints, agreement, orderLink, btn,newCase,caseNext,registerInvoice,
    refresh:()=>refreshQueue?.(), production, delivery, handle, shipmentTemplate:()=>shipmentDocument(), printShipment};
};
