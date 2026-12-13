/* Shared order controls for the sales record and the engineering task list. */
(() => {
  "use strict";
  const endpoint = "/api/workspace/order-work";
  const byId = id => document.getElementById(id);
  const account = JSON.parse(byId("nodo-account")?.textContent || "null");
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
  const discuss = (kind,ref,task="",label="发起讨论") => account?.messages ?
    `<button type="button" class="ow-btn" data-chat-kind="${kind}" data-chat-ref="${esc(ref)}" data-chat-task="${esc(task)}">${label}</button>` : "";
  const portrait = (id,name)=>window.NodoPortrait?.(id,name,22)||"";
  const date = value => value ? new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai", year:"numeric", month:"2-digit", day:"2-digit",
    hour:"2-digit", minute:"2-digit", hour12:false
  }) : "—";
  const today = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date());
  const labels = {
    edit:"编辑订单", due:"确认交期", submit:"提交评审", review:"审批订单", approve:"审批通过",
    reject:"退回修改", change:"申请变更", decide:"审批变更", acceptChange:"同意变更", denyChange:"退回变更",
    handoff:"发起技术交接", assign:"调整经办人", issue:"下发整改单", supplement:"补充资料",
    take:"接收任务", return:"退回补资料", finish:"完成技术处理", verify:"验收整改", rework:"退回整改",
    comment:"添加评论", upload:"上传附件", records:"查看办理记录", files:"动态与附件",
    mark:"标为已读", tasks:"查看处理进度", details:"查看任务"
  };
  const btn = (key, text = labels[key], primary = false, id = "") =>
    `<button type="button" class="ow-btn${primary ? " ow-primary" : ""}" data-ow="${key}" data-ref="${esc(id)}">${esc(text)}</button>`;
  const field = (key, label, value = "", type = "text", attrs = "") =>
    `<label class="ow-field"><span>${esc(label)}</span><input type="${type}" name="${key}" value="${esc(value)}" ${attrs}></label>`;
  const note = (label, key = "note", value = "", required = true) =>
    `<label class="ow-field ow-wide"><span>${esc(label)}</span>
    <textarea name="${key}" rows="3" maxlength="1500" ${required ? "required" : ""}>${esc(value)}</textarea></label>`;
  const select = (key, label, list, empty = "", required = false, value = "") =>
    `<label class="ow-field"><span>${esc(label)}</span><select name="${key}" ${required ? "required" : ""}>
    ${empty ? `<option value="">${esc(empty)}</option>` : ""}
    ${list.map(x => `<option value="${esc(x.id ?? x)}" ${(x.id ?? x) === value ? "selected" : ""}>${esc(x.name ?? x)}</option>`).join("")}
    </select></label>`;
  const lineName = (l, i) => `${Number(i) + 1} · ${l.name || l.specification || "产品"} ${l.specification || ""}  × ${l.quantity ?? "—"}${l.unit || ""}`;
  const lineOptions = order => (order.lines || []).map((l,i) => ({id:String(i), name:lineName(l,i)}));
  const member = (work, id) => [...(work.sales || []), ...(work.engineering || [])].find(p => p.id === id)?.name || id || "待分配";
  let api, current, formState, pending = false, toastTimeout;
  const dialog = document.createElement("dialog");
  dialog.className = "ow-dialog arc-workbench-theme";
  dialog.setAttribute("aria-labelledby","ow-title");
  const toast = document.createElement("div");
  toast.className = "ow-toast";
  toast.setAttribute("role","status");
  toast.hidden = true;
  document.body.append(dialog, toast);

  const fulfillment = window.NodoFulfillment({discuss,esc,today,date,openForm,field,note,select,notify,account,
    tab:key=>api.tab(key),pickFile:required=>pickFile(required),orders:()=>api?.orders?.()||[]});
  function notify(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => { toast.hidden = true; }, 3400);
  }

  async function request(body) {
    const res = await fetch(endpoint, body ? {method:"POST", headers:{
      "Content-Type":"application/json", "X-NODO-Request":"sales-workspace"
    }, body:JSON.stringify(body)} : {cache:"no-store"});
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) throw Error(result?.error || "无法连接订单服务，请检查登录状态后重试。");
    return result;
  }

  async function save(order, action, data, nonce = crypto.randomUUID()) {
    const {actor, version} = order.work;
    if (!account || actor !== account.id) throw Error("账号已切换，请刷新页面。");
    const body = {...data, id:order.id, actor, version, action, nonce};
    if (data.content) await sendAttachment(body);
    else await request(body);
    const refreshed = await api.refresh().catch(() => false);
    if (order.work.roles) await fulfillment.refresh();
    notify(refreshed === false ? "已保存，列表更新失败，请刷新查看。" :
      ({comment:"评论已发送",upload:"附件已保存",submit:"已提交主管评审",handoff:"已交给技术岗",issue:"整改单已下发",
        reject:"已退回修改",approve:"评审通过",change:"已提交变更申请",finish:"处理结果已提交",
        verify:"整改已验收",rework:"已退回整改",take:"任务已接收",return:"已退回补资料",mark:"已标为已读"})[action] || "订单已更新");
  }

  function closeForm(force = false) {
    if (!formState) { dialog.close(); return true; }
    if (!force && (pending || formState.dirty && !confirm("放弃本次未保存的内容？"))) return false;
    const {form, trigger} = formState;
    formState = null;
    if (dialog.open) dialog.close();
    form.remove();
    if (trigger?.isConnected) trigger.focus({preventScroll:true});
    else document.querySelector("#ow-actions .ow-primary")?.focus({preventScroll:true});
    return true;
  }

  function openForm(order, action, content, {title = labels[action], submit = "确认", extra = "",
                    ref = "", inline = false, fields = {}, readOnly = false} = {}) {
    if (formState && !closeForm()) return;
    const trigger = document.activeElement?.closest(".ow-menu") ? byId("ow-actions").querySelector("[data-ow=more]") : document.activeElement;
    const form = document.createElement("form");
    form.className = "ow-form" + (inline ? " ow-inline" : "");
    form.innerHTML = `<header><div><h2 id="ow-title">${esc(title)}</h2>
      <small>${esc(order.id)}　${esc(order.name)}</small></div>
      <button type="button" data-ow="close" class="ow-close" aria-label="关闭">×</button></header>
      <section class="ow-fields">${content}</section>
      <div role="alert" class="ow-error" hidden></div>
      <footer><small class="ow-unsaved" role="status"></small>${btn("close",readOnly?"关闭":"取消")}
      ${extra}${readOnly?"":`<button type="submit" class="ow-btn ow-primary">${esc(submit)}</button>`}</footer>`;
    formState = {order, action, ref, trigger, form, fields, dirty:false, nonce:crypto.randomUUID()};
    if (inline) {
      const body = api.body();
      byId("order-record").scrollIntoView({block:"start"});
      body.prepend(form);
      body.scrollTop = 0;
    } else {
      dialog.classList.toggle("ow-compact",["due","assign","comment","upload","change"].includes(action));
      dialog.replaceChildren(form);
      if (!dialog.open) dialog.showModal();
    }
    const drop = form.querySelector(".ow-drop");
    if (drop) {
      drop.ondragover = e => { e.preventDefault(); drop.dataset.hover = "true"; };
      drop.ondragleave = () => delete drop.dataset.hover;
      drop.ondrop = e => {
        e.preventDefault();
        delete drop.dataset.hover;
        const error = form.querySelector(".ow-error");
        if (e.dataTransfer.files.length !== 1) {
          error.hidden = false;
          error.textContent = "请每次选择一个文件。";
          return;
        }
        error.hidden = true;
        const input = drop.querySelector("input");
        input.files = e.dataTransfer.files;
        input.dispatchEvent(new Event("input",{bubbles:true}));
      };
    }
    form.addEventListener("input", () => {
      if (!formState || readOnly) return;
      formState.dirty = true;
      form.querySelector(".ow-unsaved").textContent = "尚未保存";
    });
    form.addEventListener("submit", e => { e.preventDefault(); if (!readOnly) sendForm(); });
    form.querySelector("input:not([readonly]),select,textarea,button[type=submit]")?.focus({preventScroll:true});
    return form;
  }

  async function sendForm(alternative) {
    if (!formState || pending) return;
    const {form, action, order, nonce, ref, fields} = formState;
    const error = form.querySelector(".ow-error");
    error.hidden = true;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    pending = true;
    const buttons = [...form.querySelectorAll("button, input, select, textarea")].filter(x => !x.disabled);
    buttons.forEach(b => { b.disabled = true; });
    form.setAttribute("aria-busy","true");
    form.querySelector(".ow-unsaved").textContent = "正在提交…";
    try {
      const values = {...fields, ...Object.fromEntries(data), ref};
      for (const key of ["lines","files"]) if (data.has(key)) values[key] = data.getAll(key);
      if (action === "edit") {
        values.fields = Object.fromEntries(data);
        if (!values.fields.due) delete values.fields.due;
      }
      if (data.has("file")) await prepareUpload(values, form);
      await save(order, alternative || action, values, nonce);
      closeForm(true);
    } catch (e) {
      error.hidden = false;
      error.textContent = e.message || "提交失败，请重试。";
      form.querySelector(".ow-unsaved").textContent = "尚未提交";
    } finally {
      buttons.forEach(b => { b.disabled = false; });
      form.removeAttribute("aria-busy");
      pending = false;
    }
  }

  dialog.addEventListener("cancel", e => { e.preventDefault(); closeForm(); });
  window.addEventListener("beforeunload", e => {
    if (formState?.dirty || pending) { e.preventDefault(); e.returnValue = ""; }
  });
  document.addEventListener("keydown", e => {
    if (!formState) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="s" && formState.action === "edit") {
      e.preventDefault(); formState.form.requestSubmit();
    }
    if (e.key === "Escape" && !dialog.open) { e.preventDefault(); e.stopImmediatePropagation(); closeForm(); }
    else if (e.key === "Escape") e.stopPropagation();
  },true);

  function primary(order) {
    const actions = order.work.actions;
    return ["decide","review","supplement","verify","due","submit","handoff","tasks","edit"]
      .find(a => actions.includes(a)) || "records";
  }

  function detail(order, tab, host) {
    current = order;
    const w = order.work, main = primary(order);
    const toolbar = byId("ow-actions");
    const other = ["edit","assign","change","issue","comment","upload","tasks","files","records"]
      .filter(key => key !== main && (w.actions.includes(key) || ["files","records"].includes(key)));
    toolbar.innerHTML = `<span class="ow-node">${esc(order.currentNode || "订单详情")}</span>
      ${discuss("order",order.id)}
      ${btn("more","更多操作　⌄")}${btn(main, main === "submit" && w.phase === "returned" ? "重新提交" : labels[main], true)}`;
    toolbar.querySelector("[data-ow=more]").setAttribute("aria-expanded","false");
    toolbar.more = other;
    if (tab === "overview") {
      const facts = host.querySelector(".order-facts");
      facts?.insertAdjacentHTML("beforeend",`<div><dt>当前处理人</dt><dd>${esc(w.delivered ? "已交付" : w.phase==="done" && !w.production && !w.change ? "待指派" : (w.operatorNames?.[Object.keys(w.operators||{}).find(k=>w.operators[k]===order.currentOwner)] || member(w,order.currentOwner)))}</dd></div>
        <div><dt>办理期限</dt><dd>${esc(order.deadline || "—")}</dd></div>
        <div><dt>交货方式</dt><dd>${esc(order.shipping || "—")}</dd></div>`);
      if (order.currentNode === "交期待确认") facts?.querySelector(".order-current-node")?.remove();
      const hint = (w.change ? "变更尚未生效，请核对前后差异。" : w.phase==="returned" ? w.reason : "") ||
        ({due:"请核实客户承诺交期，完成后由销售经办人提交评审。", submit:"请核对订货数量、交期及合同资料。",
          review:"请核对本次提交的内容和相关附件。",handoff:"评审已通过，请按产品明细交接图纸和要求。",edit:w.phase==="draft" ? "请完善订单资料，由销售经办人提交评审。" : ""})[main];
      if (hint) facts?.insertAdjacentHTML("afterend",`<div class="ow-hint" data-warn="${!!w.reason}">
        <span>${esc(hint)}</span>${btn(main)}</div>`);
      facts?.parentElement.insertAdjacentHTML("beforeend", summary(order));
    }
    if (tab === "agreement") host.insertAdjacentHTML("afterbegin",reviewSummary(order));
    if (["overview","execution","updates"].includes(tab)) {
      const tasks = taskCards(order);
      if (tasks) host.insertAdjacentHTML(tab === "overview" ? "beforeend" : "afterbegin", tasks);
    }
    if (tab === "updates") host.insertAdjacentHTML("afterbegin",filePanel(order));
    fulfillment.detail(order,tab,host);
    renderSide(order);
    for (const item of document.querySelectorAll("#order-record li[data-stage] > .order-record-stage-label")) {
      item.tabIndex = 0;
      item.setAttribute("role","button");
      item.dataset.ow = "stage";
      item.dataset.ref = item.parentElement.dataset.stage;
      item.onkeydown = e => { if (["Enter"," "].includes(e.key)) { e.preventDefault(); item.click(); } };
    }
  }

  function records(order, stage = "") {
    const events = (order.work.events || []).filter(e => e.flow && (!stage || e.stage === stage));
    const imported = (order.activity || []).filter(e => !stage || e.label.includes(stage));
    const items = [...events, ...imported.map(e => ({title:e.label, at:e.completedAt || e.startedAt,
      name:e.owner, note:e.note || e.action}))].sort((a,b) => Date.parse(b.at)-Date.parse(a.at));
    const p=order.work.production;
    const status=p && ["生产","质量"].includes(stage) ?
      `<div class="fo-hint ow-wide">生产 · ${esc(order.work.operatorNames.factory)}　质检 · ${esc(order.work.operatorNames.inspector)}
      <br>计划 ${p.start} 至 ${p.end}　完成 ${p.steps.length*25}%<br>接收 ${date(p.started)}　完成 ${date(p.finished)}</div>` :
      stage==="交付" && order.work.operators?.dispatcher ? `<div class="fo-hint ow-wide">发货经办人 · ${esc(order.work.operatorNames.dispatcher)}
      <br>计划 ${order.delivery.batches.length} 批，已登记 ${order.delivery.shipments.length} 张发货单</div>`:"";
    openForm(order, "records", status+`<div class="ow-stack ow-wide">${items.map(eventRow).join("") ||
      "当前阶段暂无办理记录。"} </div>`, {readOnly:true, title:stage ? stage+"办理记录" : "办理记录"});
  }

  function more(trigger) {
    const menu = document.createElement("div");
    menu.className = "ow-menu";
    menu.popover = "auto";
    menu.innerHTML = trigger.parentElement.more.map(key => btn(key)).join("");
    document.body.append(menu);
    menu.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.stopPropagation(); menu.hidePopover(); trigger.focus(); }
      if (!["ArrowDown","ArrowUp","Home","End"].includes(e.key)) return;
      e.preventDefault();
      const items = [...menu.querySelectorAll("button")];
      const next = items.indexOf(document.activeElement) + (e.key === "ArrowUp" ? -1 : 1);
      items[e.key==="Home" ? 0 : e.key==="End" ? items.length-1 : (next+items.length)%items.length].focus();
    });
    const rect = trigger.getBoundingClientRect();
    menu.style.top = (rect.bottom + 5) + "px";
    menu.style.left = Math.max(8, rect.right - 154)+"px";
    menu.onbeforetoggle = e => {
      trigger.setAttribute("aria-expanded", String(e.newState==="open"));
      if (e.newState==="closed") setTimeout(() => menu.remove(), 0);
    };
    menu.showPopover();
    menu.querySelector("button")?.focus();
  }

  const fields = {name:"项目名称",type:"订单类型",contact:"联系人",phone:"联系电话",address:"交货地址",
    shipping:"交货方式",batchesAllowed:"分批交付",deadline:"办理期限",due:"承诺交期",
    packaging:"包装及运输",technicalNotes:"技术要求",notes:"内部备注"};
  const protectedKeys = ["name","type","address","shipping","batchesAllowed","packaging","technicalNotes"];
  const changeFields = {...Object.fromEntries([...protectedKeys, "due"].map(k => [k,fields[k]])),
    quantity:"订货数量",amount:"订单金额",specification:"产品规格",drawing:"生效图纸"};
  function summary(order) {
    const values = Object.keys(fields).filter(k => order[k] && !["name","due","deadline","shipping"].includes(k));
    if (!values.length) return "";
    return `<details class="ow-box"><summary>交付要求与联系资料</summary>
      ${values.map(k => `<p><small>${fields[k]}</small>　${esc(order[k])}</p>`).join("")}</details>`;
  }
  function edit(order) {
    if (byId("tab-overview").getAttribute("aria-selected") !== "true") api.tab("overview");
    const locked = !["draft","returned"].includes(order.work.phase);
    const inputs = Object.entries(fields).filter(([k]) =>
      !(k === "due" && order.due || locked && protectedKeys.includes(k))).map(([key,label]) => {
        if (key === "batchesAllowed") return select(key,label,["是","否"],"尚未约定",false,order[key]);
        if (["packaging","technicalNotes","notes"].includes(key)) return note(label,key,order[key],false);
        return field(key,label,order[key],["deadline","due"].includes(key) ? "date" : "text",
          key === "name" ? "required maxlength=200" : "maxlength=200");
      }).join("");
    openForm(order,"edit", `<small class="ow-wide">已确认交期和生效条款请通过「申请变更」修改。按 Ctrl + S 保存。</small>`+inputs,
      {inline:true,submit:"保存订单"});
  }

  function change(order) {
    const form = openForm(order,"change",
      select("key","变更字段",Object.entries(changeFields).map(([id,name]) => ({id,name})), "",true,"due")+
      select("line","对应明细",lineOptions(order),"请选择明细")+
      `<div class="ow-wide ow-box" id="ow-before"></div><div class="ow-wide" id="ow-value"></div>`+
      note("变更原因及影响"), {submit:"提交变更申请"});
    if (!form) return;
    const update = () => {
      const key = form.elements.key.value, line = form.elements.line;
      const byLine = ["quantity","drawing","specification"].includes(key);
      line.closest("label").hidden = !byLine;
      line.required = byLine;
      const before = (byLine ? order.lines?.[line.value] : order)?.[key === "drawing" ? "drawingVersion" : key];
      byId("ow-before").textContent = "原值　"+ (before ?? "未记录") +
        (byLine || key === "amount" ? "　核准后需在业务系统执行，原单不会自动冲销。":"");
      byId("ow-value").innerHTML = key === "batchesAllowed" ? select("value","变更为",["是","否"]) :
        field("value","变更为","",key === "due" ? "date" : ["quantity","amount"].includes(key) ? "number" : "text",
        "required step=any maxlength=200");
    };
    form.elements.key.onchange = update;
    form.elements.line.onchange = update;
    update();
  }

  function diff(changes) {
    return (changes || []).map(([label,before,after]) => `<div class="ow-diff">
      <small>${esc(label)}</small><span>${esc(before ?? "—") || "—"}</span><b>→</b><strong>${esc(after ?? "—") || "—"}</strong></div>`).join("");
  }

  function editing(order, key) {
    if (key === "edit") edit(order);
    if (key === "due") openForm(order,key,field("due","首次承诺交期","","date","required")+
      "<small class='ow-wide'>确认后如需调整，请提交变更申请，由主管审批。</small>",
      {submit:"确认交期"});
    if (key === "change") change(order);
    if (key === "assign") openForm(order,key,select("person","销售经办人",order.work.sales,"请选择本组经办人",true)+
      `<small class="ow-wide">经办人将获得本单办理权限，订单销售归属保持不变。</small>`+note("交办说明","note","",false),{submit:"确认指派"});
  }

  function reviewSummary(order) {
    const w = order.work, decision = w.reviewed;
    const decisions = w.change || w.externalChanges?.length || w.round || decision;
    if (!decisions) return "";
    return `<section class="ow-box ow-stack">
      ${w.round ? `<strong>订单评审 · 第 ${w.round} 次提交</strong>
        <small>${esc(member(w,w.submittedBy))}　${date(w.submittedAt)}</small>` : ""}
      ${w.phase === "review" ? "<b>等待主管评审</b>" : ""}
      ${decision ? `<p>${esc(decision.name)} · ${date(decision.at)}　${decision.approved ? "通过" : "退回"}</p>
        <p>${esc(decision.note)}</p>`:""}
      ${diff(w.differences)}
      ${w.change ? `<b>待审批变更</b>${diff(w.change.changes)}<p>${esc(w.change.note)}</p>` : ""}
      ${(w.externalChanges || []).map(x => `<b>已核准，待业务系统执行</b>${diff(x.changes)}`).join("")}
    </section>`;
  }

  function reviewForm(order, key) {
    const w = order.work, change = key === "decide", submit = key === "submit";
    const previous = (w.events || []).filter(e => /评审|提交|变更/.test(e.title));
    const contract = order.contract || {};
    const context = `<div class="ow-wide ow-stack ow-box">
      <strong>${esc(order.customer)} · ${esc(order.sourceQuote.code)} ${esc(order.sourceQuote.version)}</strong>
      <p>${esc(order.contractNumber || "未关联合同")}　交期 ${esc(order.due || "未填写")}</p>
      ${Object.entries({付款方式:contract.payment,税价口径:contract.taxBasis,交货地址:order.address,
        交货方式:order.shipping,技术要求:order.technicalNotes,包装及运输:order.packaging}).filter(([,v])=>v)
        .map(([k,v])=>`<p>${k}　${esc(v)}</p>`).join("")}
      ${(order.lines || []).map((l,i) => `<p>${esc(lineName(l,i))}</p>`).join("")}
      <b>${order.amount == null ? "订单金额未记录" : esc(order.amount.toLocaleString("zh-CN",{style:"currency",currency:"CNY"}))}</b>
      ${fileLinks((w.files || []).filter(f=>f.current))}
      </div>`;
    const body = change ? `<div class="ow-box ow-wide"><b>${esc(member(w,w.change.by))} · 变更申请</b>
      ${diff(w.change.changes)}<p>${esc(w.change.note)}</p>${w.change.external ? "<p>核准仅记录审批结论，需另行执行业务变更。</p>" : ""}</div>` :
      `<div class="ow-wide">${reviewSummary(order)}</div>`;
    openForm(order,submit ? "submit" : change ? "acceptChange" : "approve",
      body + context + (previous.length ? `<details class="ow-wide ow-box"><summary>评审历史 · ${previous.length}</summary>
        ${previous.map(eventRow).join("")}</details>` : "") +
      (submit || change ? "" : select("line","关联明细",lineOptions(order),"整张订单")) +
      note(submit ? "提交说明" : "审批意见（退回时必填）","note","",false),
      {title:labels[key], submit:submit ? "确认提交" : change ? "同意变更" : "审批通过",
        extra:submit ? "" : btn(change ? "denyChange" : "reject")});
  }

  function pickLines(order, handoff) {
    const used = handoff ? (order.work.tasks || []).filter(t=>t.type==="handoff").flatMap(t=>t.lines) : [];
    return `<fieldset class="ow-wide ow-checks"><legend>${handoff?"本次交接明细":"关联产品明细"}</legend>
      ${(order.lines || []).map((l,i) => used.includes(i) ? "" : `<label><input type="checkbox" name="lines"
      value="${i}" ${handoff?"checked":""}><span>${esc(lineName(l,i))}　${esc(l.drawingVersion)}　${esc(handoff ? order.work.drawings?.[i] : "")}</span></label>`).join("")}
      ${handoff && Object.keys(order.work.drawings || {}).length ? `<label>
      <input type="checkbox" name="originals" checked><span>附上勾选明细能核实的批准版原图</span></label>` : ""}
      </fieldset>`;
  }
  function pickFiles(order) {
    const files = (order.work.files || []).filter(f=>f.current && ["技术资料","整改资料"].includes(f.category));
    return `<fieldset class="ow-wide ow-checks"><legend>随任务交给技术岗的附件</legend>
      ${files.map(f=>`<label><input name="files" type="checkbox" value="${esc(f.id)}">
      <span>${esc(f.name)} · V${f.version}</span></label>`).join("") ||
        "<small>暂无可交接附件，可先在「动态与附件」上传技术或整改资料。</small>"}</fieldset>`;
  }
  function issue(order, key) {
    const handoff = key === "handoff";
    const form = openForm(order,key,
      `<div class="ow-wide ow-box">${esc(order.customer)}　承诺交期 ${esc(order.due || "待确认")}　
        ${handoff?esc(order.technicalNotes || ""):"接收部门 · 技术"}</div>`+
      (handoff ? "" : select("source","整改来源",["客户新要求","部门工作差错"],"请选择来源",true)+
        field("issue","整改事项","","text","required maxlength=200"))+
      pickLines(order,handoff)+select("person","技术负责人",order.work.engineering,"技术待接收队列")+
      field("deadline","办理期限",order.deadline || order.due || "","date","required")+
      note(handoff?"交接说明及技术注意事项":"整改要求")+pickFiles(order),
      {submit:handoff?"确认交接":"确认下发"});
    if (form && !order.work.engineering.length) {
      form.querySelector(".ow-error").hidden = false;
      form.querySelector(".ow-error").textContent = "本组暂无可接收的技术人员。";
      form.querySelector("[type=submit]").disabled = true;
    }
  }

  function taskBody(order, task) {
    const files = (order.work.files || []).filter(f=>task.files.includes(f.id));
    const lines = (order.lines || []).map((line,i) => task.lines.includes(line.index ?? i) ?
      `<p>${esc(lineName(line,line.index ?? i))}　${esc(line.drawingVersion)}　${esc(line.material)} ${esc(line.color)}</p>` : "").join("");
    return `<div class="ow-wide ow-stack">
      <div class="ow-box ow-stack"><b>${esc(task.title)} · ${esc(task.stateLabel)}</b>
      <small>${esc(task.id)}　${esc(task.issuerName)} 发起　${esc(task.source || "")}</small>
      <p>${esc(order.customer)}　承诺交期 ${esc(order.due || "未记录")}</p>
      <p>${portrait(task.person,task.personName)}${esc(task.personName)}　办理期限 ${esc(task.deadline)}</p>${lines}</div>
      ${[["技术要求",task.requirements],["办理说明",task.instructions],["退回原因",task.reason],["补充说明",task.supplement],
         ["处理结果",task.result],["验收意见",task.acceptance]].filter(([,value])=>value)
        .map(([title,value])=>`<p><small>${title}</small>　${esc(value)}</p>`).join("")}
      ${fileLinks(files)}
      <details class="ow-box"><summary>交接记录</summary>${order.work.events.filter(e=>e.task===task.id).map(eventRow).join("")}</details></div>`;
  }
  function taskCards(order) {
    const w = order.work;
    if (!w.tasks?.length) return "";
    return `<section class="ow-stack ow-task-cards"><h3>技术交接与整改</h3>${w.tasks.map(task=>
      `<div class="ow-row ow-box"><div><b>${esc(task.title)}</b>　${esc(task.stateLabel)}
      <small>${portrait(task.person,task.personName)}${esc(task.personName)} · ${task.deadline} · ${task.lines.length} 项</small></div>
      ${discuss("handoff",order.id,task.id,"讨论")}
      ${btn("details","查看",false,task.id)}
      ${task.state === "returned" && w.actions.includes("supplement") ? btn("supplement",undefined,true,task.id) : ""}
      ${task.state === "verify" && (task.issuer===w.actor || w.reviewer) && w.actions.includes("verify")
        ? btn("verify",undefined,true,task.id) : ""}</div>`).join("")}</section>`;
  }
  function processTask(order, key, ref) {
    const task = order.task || order.work.tasks.find(t=> t.id===ref || !ref &&
      (key==="supplement" ? t.state==="returned" : t.state==="verify" && (order.work.reviewer || t.issuer===order.work.actor)));
    if (!task) return;
    const ctx = taskBody(order,task);
    const options = {ref:task.id};
    if (key === "supplement") return openForm(order,key, ctx+note("补件说明")+pickFiles(order),{...options,submit:"重新提交"});
    if (key === "verify") return openForm(order,key,ctx+note("验收意见"),{...options,submit:"验收通过",extra:btn("rework")});
    if (order.task && task.state === "waiting") return openForm(order,"take",ctx,{...options,submit:"接收任务"});
    if (order.task && task.state === "active") {
      const rectification = task.type === "issue";
      return openForm(order,"finish",ctx+note("办理结果或退回原因"),{...options, title:task.title,
        submit:rectification?"提交验收":"完成处理",extra:btn("return")});
    }
    openForm(order,"details",ctx,{...options,readOnly:true});
  }

  function engineering(host) {
    if (account?.role !== "engineering") return;
    let items = [], filter = "open", query = "", seq = 0;
    host.hidden = false;
    host.innerHTML = `<section class="ow-box ow-stack"><div class="ow-row"><h2>订单技术任务</h2>
      <input type="search" placeholder="订单、客户、型号" aria-label="搜索订单任务">
      <select aria-label="订单任务状态"><option value="open">在办任务</option><option value="waiting">待接收</option>
      <option value="active">处理中</option><option value="returned">待补资料</option>
      <option value="verify">待验收</option><option value="done">已完成</option></select>
      ${btn("reload","刷新")}</div><div class="ow-eng-list" aria-live="polite">正在读取订单任务…</div></section>`;
    const assigned=document.createElement("section");
    assigned.hidden=true;
    host.prepend(assigned);
    fulfillment.connectQueue(assigned);
    const target = host.querySelector(".ow-eng-list");
    const entry = new URLSearchParams(location.search);
    let jump = entry.get("workTask");
    function draw() {
      const rows = items.map(({task:t,id,customer,lines},i)=>{
        const text = [id,customer,t.title,...lines.flatMap(l=>[l.name,l.specification])].join(" ").toLowerCase();
        if ((filter==="open" ? t.state==="done" : t.state!==filter) ||
            !query.toLowerCase().split(/\s+/).every(word=>text.includes(word))) return "";
        return `<div class="ow-row" data-work-index="${i}"><div><b>${esc(t.title)}</b>　${esc(id)}
          <small>${esc(customer)}　${esc(lines.map(l=>l.specification||l.name).join("、"))}</small></div>
          <span>${esc(t.stateLabel)}</span><time data-late="${t.deadline<today() && t.state!=="done"}">${t.deadline}</time>
          ${t.person===account.id?discuss("handoff",id,t.id,"讨论"):""}
          ${t.state==="active"?btn("taskFile","上传资料",false,i):""}
          ${btn("engTask",t.state==="waiting"?"查看并接收":t.state==="active"?"办理":"查看",false,i)}</div>`;
      }).join("");
      target.innerHTML = rows || "<small>当前范围暂无订单技术任务</small>";
    }
    async function refresh() {
      const run = ++seq;
      try {
        const result = await request();
        if (!host.isConnected || run !== seq) return false;
        items = result.items;
        const index = jump ? items.findIndex(row=>row.id===entry.get("workItem") && row.task.id===jump) : -1;
        if (index>=0) host.querySelector("select").value=filter=items[index].task.state;
        draw();
        if(index>=0){
          jump=null;
          const row=target.querySelector(`[data-work-index="${index}"]`);
          row?.querySelector("[data-ow=engTask]")?.focus();
          row?.scrollIntoView({block:"center"});
        }
        return true;
      } catch (error) {
        target.textContent = error.message;
        return false;
      }
    }
    host.querySelector("select").onchange = e => {filter=e.target.value; draw();};
    host.querySelector("input").oninput = e => {query=e.target.value.trim(); draw();};
    host.onclick = event => {
      const trigger = event.target.closest("button[data-ow]");
      if (!trigger) return;
      event.stopPropagation();
      if (trigger.dataset.ow === "reload") { fulfillment.refresh(); return refresh(); }
      const order = items[Number(trigger.dataset.ref)];
      if (!order) return;
      if (trigger.dataset.ow === "taskFile") uploadForm(order,order.task.id);
      else processTask(order, "details",order.task.id);
    };
    api = {refresh};
    const update = () => {
      if (formState || document.hidden) return;
      refresh();
      if (!assigned.contains(document.activeElement)) fulfillment.refresh();
    };
    window.addEventListener("focus",update);
    const interval = setInterval(update,60000);
    refresh();
    return () => { window.removeEventListener("focus",update); clearInterval(interval); };
  }

  function eventRow(event) {
    return `<article class="ow-event"><b>${esc(event.title)}</b><small>${portrait(event.actor,event.name)}${esc(event.name)} · ${date(event.at)}</small>
      ${event.note ? `<p>${esc(event.note)}</p>` : ""}${diff(event.changes)}</article>`;
  }

  const categories = ["客户资料","合同资料","技术资料","交付资料","整改资料","其他附件"];
  const pickFile = required => `<label class="ow-drop ow-wide">${required?"点击或拖入附件":"添加附件（可选）"}
    <input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.dwg,.dxf,.step,.stp,.zip,.txt"
      ${required?"required":""}><small>单个文件不超过 10 MB · 图片、PDF、文档、图纸或压缩包</small></label>`;

  function sendAttachment(body) {
    const status = formState.form.querySelector(".ow-unsaved");
    return new Promise((resolve,reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST",endpoint);
      xhr.setRequestHeader("Content-Type","application/json");
      xhr.setRequestHeader("X-NODO-Request","sales-workspace");
      xhr.responseType = "json";
      xhr.upload.onprogress = e => {
        if (e.lengthComputable) status.textContent = "已上传 "+Math.round(e.loaded*100/e.total)+"%";
      };
      xhr.onload = () => {
        if (xhr.status===200 && xhr.response?.saved) resolve();
        else reject(Error(xhr.response?.error || "上传未完成，请检查后重试。"));
      };
      xhr.onerror = () => reject(Error("连接中断，请使用原文件重试。"));
      xhr.send(JSON.stringify(body));
    });
  }
  function prepareUpload(values, form) {
    const file = values.file;
    delete values.file;
    if (!file?.name) return;
    if (!file.size || file.size > 10*1024*1024) throw Error("文件不能为空或超过 10 MB。");
    values.filename = file.name;
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      const status = form.querySelector(".ow-unsaved");
      reader.onprogress = e => { if (e.lengthComputable) status.textContent = "读取 "+Math.round(e.loaded*100/e.total)+"%"; };
      reader.onerror = () => reject(Error("读取文件失败，请重试。"));
      reader.onload = () => {
        values.content = reader.result.split(",")[1];
        status.textContent = "正在上传…";
        resolve();
      };
      reader.readAsDataURL(file);
    });
  }

  function uploadForm(order,ref="") {
    const category = order.task?.type === "issue" ? "整改资料" : "技术资料";
    openForm(order,"upload",(order.task ? `<b>${category}</b>` : select("category","资料分类",categories,"",true,category))+
      pickFile(true)+`<small class="ow-wide">同类同名文件保留历史版本。上传新版本不会替换已交接的图纸。</small>`,
      {ref,submit:"上传",fields:order.task ? {category} : {}});
  }
  function fileLinks(files) {
    return files.map(f=>{
      const url = endpoint+"?file="+encodeURIComponent(f.id);
      return `<div class="ow-row ow-file"><div>${esc(f.name)} · ${esc(f.revision || "V"+f.version)}${f.current?"":" （历史）"}
        <small>${esc(f.by)}　${date(f.at)} · ${Math.max(1,Math.round(f.size/1024))} KB</small></div>
        ${f.preview ? `<a class="ow-link" href="${url}&amp;preview=1" target="_blank" rel="noopener">预览</a>` : ""}
        <a class="ow-link" href="${url}" download>下载</a></div>`;
    }).join("");
  }
  function filePanel(order) {
    const files = order.work.files || [];
    return `<section class="ow-stack ow-box"><div class="ow-row"><h3>订单附件 · ${files.length}</h3>
      ${order.work.actions.includes("upload")?btn("upload"):""}</div>
      ${categories.map(name=>{
        const list = files.filter(f=>f.category===name).reverse();
        if (!list.length) return "";
        const old = list.filter(f=>!f.current);
        return `<b>${name}</b>${fileLinks(list.filter(f=>f.current))}
          ${old.length ? `<details><summary>历史版本 · ${old.length}</summary>${fileLinks(old)}</details>` : ""}`;
      }).join("") || "<small>暂无上传记录</small>"}</section>`;
  }
  function comment(order, ref) {
    const parent = order.work.comments?.find(c=>c.id===ref);
    openForm(order,"comment",(parent ? `<div class="ow-box ow-wide">回复 ${esc(parent.name)}　${esc(parent.text)}</div>`:"")+
      note("内部评论")+select("mention","@ 提醒",order.work.contacts,"不指定人员")+
      select("line","引用明细",lineOptions(order),"整张订单")+pickFile(false),{ref,submit:"发送"});
  }
  function renderSide(order) {
    const w = order.work;
    const panel = byId("order-side-comments"), logs = byId("order-side-log");
    panel.querySelector(".ow-comments")?.remove();
    logs.querySelector(".ow-events")?.remove();
    const comments = w.comments || [], events = w.events || [];
    const tab = byId("order-side-tab-comments");
    tab.textContent = "评论" + (w.unread.length ? " "+w.unread.length:"");
    const canComment = w.actions.includes("comment");
    panel.insertAdjacentHTML("afterbegin", `<div class="ow-comments ow-stack"><div class="ow-row">
      ${canComment ? btn("comment","写评论") : ""}${w.unread.length ? btn("mark") : ""}</div>
      ${comments.map(c=>{
        const parent = comments.find(p=>p.id===c.parent);
        return `<article class="ow-event" data-comment="${esc(c.id)}" data-unread="${w.unread.includes(c.id)}">
          <b>${portrait(c.actor,c.name)}${esc(c.name)}</b><small>${date(c.at)}</small>
          ${parent?`<blockquote>${esc(parent.name)}　${esc(parent.text)}</blockquote>`:""}
          ${c.line != null ? `<small>第 ${c.line+1} 项 · ${esc(order.lines?.[c.line]?.name)}</small>`:""}
          <p>${c.mention ? `<b>@${esc(c.mention)} </b>` : ""}${esc(c.text)}</p>
          ${fileLinks((w.files||[]).filter(f=>f.id===c.attachment))}
          ${canComment?btn("comment","回复",false,c.id):""}</article>`;
      }).join("")}</div>`);
    if (comments.length) panel.querySelector(".order-flow-empty")?.remove();
    if (events.length) {
      logs.querySelector(".order-flow-empty")?.remove();
      const choices = key => [...new Set(events.map(e=>e[key]))];
      logs.insertAdjacentHTML("afterbegin", `<div class="ow-events ow-stack">
        ${select("author","操作人",choices("name"),"全部人员")}${select("kind","操作类型",choices("title"),"全部操作")}
        ${field("when","操作日期","","date")}<div class="ow-log-list"></div></div>`);
      const box = logs.querySelector(".ow-events");
      const show = () => {
        const val = name => box.querySelector("[name="+name+"]").value;
        box.querySelector(".ow-log-list").innerHTML = events.filter(e =>
          (!val("author") || e.name===val("author")) && (!val("kind") || e.title===val("kind")) &&
          (!val("when") || new Date(Date.parse(e.at)+8*3600000).toISOString().slice(0,10)===val("when")))
          .map(eventRow).join("") || "<small>没有匹配记录</small>";
      };
      box.onchange = show;
      show();
    }
  }

  document.addEventListener("click", e => {
    const trigger = e.target.closest("button,[data-ow],a");
    if (!trigger) return;
    const key = trigger.dataset.ow, ref = trigger.dataset.ref;
    if (formState && !dialog.open && !formState.form.contains(trigger) && !closeForm()) {
      e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (!key || trigger.closest(".ow-engineering")) return;
    e.stopPropagation();
    if (key==="close") return closeForm();
    if (["denyChange","reject","return","rework"].includes(key)) return sendForm(key);
    const order = current;
    if (!order || api?.selected?.() !== order.id) return;
    trigger.closest(".ow-menu")?.hidePopover();
    if (key==="more") return more(trigger);
    if (key==="stage" || key==="records") return records(order,ref);
    if (key==="files") return api.tab("updates");
    if (key==="tasks") {
      api.tab("execution");
      document.querySelector(".ow-task-cards button")?.focus();
      return;
    }
    if (key==="comment") return comment(order,ref);
    if (key==="upload") return uploadForm(order);
    if (key==="mark") return save(order,"mark",{}).catch(err=>notify(err.message));
    if (["handoff","issue"].includes(key)) return issue(order,key);
    if (["details","verify","supplement"].includes(key)) return processTask(order,key,ref);
    if (["submit","review","decide"].includes(key)) return reviewForm(order,key);
    editing(order,key);
  },true);

  function todos(orders) {
    return (orders || []).flatMap(order=>(order.work?.todos || []).map(item=>{
      const href = new URL(location.pathname,location.href);
      href.searchParams.set("project",order.id);
      href.searchParams.set("orderTask",item.key);
      const updated = item.at || order.confirmedOn, deadline = item.deadline;
      return {id:"order:"+order.id+":"+(item.uid||item.key), docCode:order.id, title:item.label, customer:order.customer,
        context:order.name, module:"订单管理",category:"订单",activity:item.approval?"approval":"order",
        label:item.label,tone:deadline && deadline<today() ? "amber":"blue",
        updated,updatedAt:Date.parse(updated)||0,deadlineAt:deadline ? Date.parse(deadline+"T23:59:00+08:00"):undefined,
        date:date(updated), assignee:item.person,owner:item.personName,next:item.note || item.label,
        href:href.href,stageHref:href.href};
    }));
  }
  let lastLocation = "";
  function approvals(orders, visible) {
    const el = byId("ow-approvals");
    if (!el) return;
    const rows = visible ? todos(orders).filter(row=>row.activity==="approval") : [];
    el.hidden = !rows.length;
    el.innerHTML = rows.length ? `<b>订单待审批 · ${rows.length}</b>
      <div>${rows.map(row=>`<a class="ow-row" href="${esc(row.href)}"><b>${esc(row.docCode)}</b>
      <span>${esc(row.customer)} · ${esc(row.context)}</span><small>${esc(row.date)}</small>
      <strong>${esc(row.label)}　›</strong></a>`).join("")}</div>` : "";
  }
  function locate(order) {
    const key = new URLSearchParams(location.search).get("orderTask");
    if (!key || lastLocation === location.href) return;
    lastLocation = location.href;
    requestAnimationFrame(() => {
      if (api.selected() !== order.id) return;
      if (fulfillment.locate(key)) return;
      if (key === "comments") {
        api.side("comments");
        const comment = document.querySelector("[data-unread=true]");
        comment?.scrollIntoView({block:"nearest"});
      } else if (key === "review") api.tab("agreement");
      else if (key.startsWith("RC-") || key.startsWith("TH-")) {
        api.tab("execution");
        const button = [...document.querySelectorAll(".ow-task-cards [data-ref]")].find(b=>b.dataset.ref===key);
        button?.focus();
        button?.scrollIntoView({block:"center"});
      } else if (key === "assign" && order.work.actions.includes("assign")) editing(order,"assign");
    });
  }
  function connect(callbacks) {
    api = callbacks;
    if (!account) return;
    const poll = () => {
      if (document.hidden || pending || formState) return;
      const route = new URLSearchParams(location.search);
      if (!document.querySelector("#home-workbench-todos")?.getClientRects().length && route.get("queue")!=="approval") return;
      api.refresh().catch(()=>{});
    };
    window.addEventListener("focus",poll);
    setInterval(poll,60000);
    let lastURL = "", lastState = null;
    window.addEventListener("popstate",event=>{
      if (formState && !closeForm()) {
        event.stopImmediatePropagation();
        history.pushState(lastState, "", lastURL || location.href);
        return;
      }
      lastLocation="";
    });
    dialog.addEventListener("beforetoggle", () => { lastURL = location.href; lastState = history.state; });
    document.addEventListener("input",e => {
      if (formState?.form.contains(e.target)) { lastURL = location.href; lastState = history.state; }
    });
  }
  window.NodoOrders = {fulfillment,connect,approvals,save,detail,engineering,todos,locate,reset:()=>{lastLocation="";}};
})();
