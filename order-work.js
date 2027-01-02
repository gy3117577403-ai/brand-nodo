/* Shared order controls for the sales record and the engineering task list. */
(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const account = JSON.parse(byId("nodo-account")?.textContent || "null");
  const workspaceBase = account?.flowTrial?.prefix || "";
  const endpoint = workspaceBase + "/api/workspace/order-work";
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
  const discuss = (kind,ref,task="",label="发起讨论") => account?.messages ?
    `<button type="button" class="ow-btn" data-chat-kind="${kind}" data-chat-ref="${esc(ref)}" data-chat-task="${esc(task)}">${label}</button>` : "";
  let orderUnread = {};
  const chatEvent = detail => window.dispatchEvent(new CustomEvent("nodo:order-chat",{detail}));
  const chatBadge = ref => `<i data-order-unread="${esc(ref)}" ${orderUnread[ref] ? "" : "hidden"}>${Number(orderUnread[ref]) || ""}</i>`;
  const orderButton = (id, task="", title="发起讨论") => account?.messages ?
    `<button type="button" class="ow-btn ow-chat-open" data-order-room="${esc(id)}" data-order-task="${esc(task)}">${title}${chatBadge(id)}</button>` : "";
  window.addEventListener("nodo:order-unread", event => {
    orderUnread=event.detail || {};
    for (const badge of document.querySelectorAll("[data-order-unread]")) {
      const n=Number(orderUnread[badge.dataset.orderUnread]) || 0;
      badge.textContent=n>99?"99+":String(n);
      badge.hidden=!n;
    }
  });
  document.addEventListener("click",event=>{
    const button=event.target.closest("[data-order-room]");
    if (button) chatEvent({ref:button.dataset.orderRoom,task:button.dataset.orderTask || undefined});
  });
  const portrait = (id,name)=>window.NodoPortrait?.(id,name,22)||"";
  const date = value => value ? new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai", year:"numeric", month:"2-digit", day:"2-digit",
    hour:"2-digit", minute:"2-digit", hour12:false
  }) : "—";
  const today = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date());
  const drawingDate = value => String(value || "—").replace("T", " ");
  const drawingLate = value => Boolean(value) && (value.includes("T")
    ? Date.parse(value + "+08:00") < Date.now() : value < today());
  const labels = {
    edit:"编辑订单", submit:"提交审核", review:"审批订单", approve:"审批通过",
    reject:"退回修改", change:"申请变更", decide:"审批变更", acceptChange:"同意变更", denyChange:"退回变更",
    assign:"调整经办人", issue:"下发整改单", supplement:"补充资料",
    acceptTechnical:"接收技术任务", assignTechnical:"分配技术任务", question:"标记疑问",
    take:"接收任务", return:"退回补资料", finish:"完成技术处理", verify:"验收整改", rework:"退回整改",
    decideEngineering:"审批工程变更",
    comment:"添加评论", upload:"上传附件", records:"查看办理记录", files:"动态与附件",
    mark:"标为已读", details:"查看任务"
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
  dialog.id = "ow-dialog";
  dialog.className = "ow-dialog arc-workbench-theme";
  dialog.setAttribute("aria-labelledby","ow-title");
  const toast = document.createElement("div");
  toast.className = "ow-toast";
  toast.setAttribute("role","status");
  toast.hidden = true;
  document.body.append(dialog, toast);

  let refreshFactoryQueue;
  // Older engineering shells load order controls separately from the sales bundle.
  function contractCode(id) {
    if (window.WorkbenchArcScope?.contractCode) return window.WorkbenchArcScope.contractCode(id);
    return String(id || "").replace(/^(HT-[0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "$1");
  }
  // Fulfillment renders these two numbers as text. Leave the source and all action IDs intact.
  function fulfillmentView(order) {
    const production = order.work?.productionOrder;
    const code = contractCode(order.contractNumber);
    const productionCode = contractCode(production?.contractNumber);
    if (code === (order.contractNumber || "") && productionCode === (production?.contractNumber || "")) return order;
    return { ...order, contractNumber: code,
      work: production ? { ...order.work, productionOrder: { ...production, contractNumber: productionCode } } : order.work };
  }
  const fulfillment = window.NodoFulfillment({discuss,esc,today,date,openForm,field,note,select,notify,account,
    factoryQueue:mountFactoryQueue,
    tab:key=>api.tab(key),pickFile:required=>pickFile(required),orders:()=>(api?.orders?.()||[]).map(fulfillmentView)});
  function reportOrderError(message) {
    window.dispatchEvent(new CustomEvent("nodo:sales-error", { detail: message }));
  }

  function notify(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => { toast.hidden = true; }, 3400);
  }

  async function request(body, query = "", signal) {
    const res = await fetch(endpoint + query, body ? {method:"POST", headers:{
      "Content-Type":"application/json", "X-NODO-Request":"sales-workspace"
    }, body:JSON.stringify(body)} : {cache:"no-store", signal});
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) {
      const error = Error(result?.error || "无法连接订单服务，请检查登录状态后重试。");
      error.status = res.status;
      throw error;
    }
    return result;
  }

  async function save(order, action, data, nonce = crypto.randomUUID()) {
    const {actor, version} = order.work;
    if (!account || actor !== account.id) throw Error("账号已切换，请刷新页面。");
    const body = {...data, id:order.id, actor, version, action, nonce, ...(order.customerOnly ? {customerOnly:true} : {})};
    if (data.content) await sendAttachment(body);
    else await request(body);
    if (action === "verifyComplaint") {
      const updated = await refreshVerifications();
      notify(updated ? (data.result === "pass" ? "客诉已结案，已抄送相关部门。" : "已退回处理。")
        : "结果已保存，待办暂未更新，请刷新。");
      return;
    }
    const refreshed = await api?.refresh?.().catch(() => false);
    if (order.customerOnly || action === "caseStep") await refreshVerifications();
    if (order.work.roles && !action.endsWith("Drawings")) await fulfillment.refresh();
    if (order.task?.department === "工厂" || action === "issue") await refreshFactoryQueue?.();
    notify(refreshed === false ? "已保存，列表更新失败，请刷新查看。" :
      ({complaint:"已登记客诉",caseStep:"客诉处理记录已保存",comment:"评论已发送",upload:"附件已保存",invoice:"已完成开票登记。",invoiceBatch:"已完成开票登记。",
        rescheduleDue:action === "rescheduleDue" ? "已更新 "+data.orders.length+" 张订单的交货日期。" : "",submit:"已提交销售主管审核。",handoff:"已交给技术岗",issue:"整改单已下发到工厂",
        reject:"已退回修改",approve:"评审通过",change:"已提交变更申请",
        decideEngineering:data.decision==="approve"?(data.stage==="sales"&&data.impacts?.length?"已提交销售主管复核":"变更已批准，等待工程生效"):"已退回技术修改",
        finish:order.task?.projects?.length ? "已提交技术主管审图" : "处理结果已提交",
        acceptTechnical:"任务已接收，可继续分配",assignTechnical:"已分配给技术人员",question:"已将疑问提交给销售",
        verify:"整改已验收",rework:"已退回整改",take:"任务已接收",return:"已退回补资料",mark:"已标为已读"})[action] || "订单已更新");
  }

  let verifications = [], customerCases = [], closureNotices = [], managedVersion, verificationRequest, stopVerificationPoll;
  const verificationListeners = new Set();
  function refreshVerifications() {
    if (!account) return Promise.resolve(false);
    verificationRequest ??= request(null, "?verification=1").then(async result => {
      const changed = managedVersion !== undefined && managedVersion !== result.managedVersion;
      const next = result.tasks;
      const changedTasks = JSON.stringify(next) !== JSON.stringify(verifications);
      const notices = result.notices ?? [];
      const nextCases = result.customerCases ?? [];
      const changedCases = JSON.stringify(nextCases) !== JSON.stringify(customerCases);
      customerCases = nextCases;
      const changedNotices = JSON.stringify(notices) !== JSON.stringify(closureNotices);
      verifications = next;
      closureNotices = notices;
      managedVersion ??= result.managedVersion;
      if (!changed && !changedTasks && !changedNotices && !changedCases) return true;
      const refreshed = await Promise.all([...verificationListeners].map(update => update(next, changed, notices, customerCases)));
      const synced = refreshed.every(value => value !== false);
      if (synced) managedVersion = result.managedVersion;
      return synced;
    }).catch(() => false).finally(() => { verificationRequest = null; });
    return verificationRequest;
  }

  function observeVerifications(update) {
    if (!account) return () => {};
    verificationListeners.add(update);
    update(verifications, false, closureNotices, customerCases);
    const poll = () => { if (!document.hidden && !pending && !formState) void refreshVerifications(); };
    if (!stopVerificationPoll) {
      const interval = setInterval(poll, 5000);
      window.addEventListener("focus", poll);
      document.addEventListener("visibilitychange", poll);
      stopVerificationPoll = () => {
        clearInterval(interval);
        stopVerificationPoll = null;
        window.removeEventListener("focus", poll);
        document.removeEventListener("visibilitychange", poll);
      };
    }
    void refreshVerifications();
    return () => {
      verificationListeners.delete(update);
      if (!verificationListeners.size) stopVerificationPoll?.();
    };
  }
  function verificationForm(ref) {
    const item = verifications.find(record => record.id === ref);
    if (!item) return notify("这条客诉已办理或已改派，请查看最新待办。");
    const responsibility = item.verification;
    const cutoff = typeof complaintWarning === "function" ? complaintWarning(item, Date.now()).deadlineAt : undefined;
    const deadline = Number.isFinite(cutoff)
      ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" }).format(cutoff)
      : item.due || "—";
    const handling = [["根因分析",item.rootCause],["责任部门",item.responsibleDepartment],["纠正 / 预防措施",item.measures]]
      .filter(([,value])=>value).map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join("");
    const evidence = (item.materials || []).map(file =>
      `<li><a download href="${endpoint}?file=${encodeURIComponent(file.id)}">${esc(file.name)}</a></li>`).join("");
    const form = openForm({id:item.orderId || item.id, name:item.id, customerOnly:item.customerOnly, work:{actor:account.id, version:item.version}}, "verifyComplaint",
      `<div class="fo-hint ow-wide"><strong>${esc(item.issue)}</strong>
        <p>${esc(item.description || item.issue)}</p>
        <small>${esc(responsibility.department)} / ${esc(responsibility.personName)}　处理截止时间 ${esc(deadline)}</small></div>` +
      (handling ? '<dl class="complaint-facts ow-wide">' + handling + '</dl>' : "") +
      (evidence ? '<div class="ow-wide"><strong>客诉证据</strong><ul>' + evidence + '</ul></div>' : "") +
      select("result","客户确认结果",[{id:"pass",name:"客户已确认，同意结案"},{id:"return",name:"退回继续处理"}],"请选择",true) +
      field("confirmedBy","客户确认人","","text",'maxlength="100"') +
      field("confirmedOn","客户确认日期",today(),"date",'max="'+today()+'" min="'+esc(item.openedOn || "")+'"') +
      select("confirmedVia","客户确认方式",["电话","邮件","微信","书面签收","其他"],"请选择") +
      note("客户确认依据或退回原因"), {ref,title:"确认结案",submit:"提交结果"});
    if (!form) return;
    const {result, confirmedBy, confirmedOn, confirmedVia} = form.elements;
    function syncConfirmation() {
      const close = result.value === "pass";
      for (const input of [confirmedBy, confirmedOn, confirmedVia]) {
        input.disabled = input.parentElement.hidden = !close;
        input.required = close;
      }
      form.querySelector('[type="submit"]').textContent = close ? "确认结案" : "提交结果";
    }
    result.addEventListener("change", syncConfirmation);
    syncConfirmation();
  }

  async function openComplaintVerification(ref) {
    if (await refreshVerifications()) verificationForm(ref);
    else notify("暂时无法读取客诉待办，请重试。");
  }

  document.addEventListener("click", async event => {
    const button = event.target.closest("[data-complaint-verify]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      await openComplaintVerification(button.dataset.complaintVerify);
    } finally {
      button.disabled = false;
    }
  });

  function closeForm(force = false) {
    if (!formState) { dialog.close(); return true; }
    if (!force && (pending || formState.dirty && !confirm("放弃本次未保存的内容？"))) return false;
    const {form, trigger} = formState;
    formState.viewer?.destroy();
    formState = null;
    if (dialog.open) dialog.close();
    form.remove();
    if (trigger?.isConnected) trigger.focus({preventScroll:true});
    else document.querySelector("#order-review-actions .ow-primary, #ow-actions .ow-primary")?.focus({preventScroll:true});
    return true;
  }

  function openForm(order, action, content, {title = labels[action], submit = "确认", extra = "",
                    ref = "", inline = false, fields = {}, readOnly = false, orderChoices, collect,
                    subtitle = order.id + "　" + order.name} = {}) {
    if (formState && !closeForm()) return;
    const trigger = document.activeElement;
    const form = document.createElement("form");
    form.className = "ow-form" + (inline ? " ow-inline" : "");
    if (action === "submit" || action === "approve") form.dataset.orderReview = "";
    form.innerHTML = `<header><div><h2 id="ow-title">${esc(title)}</h2>
      <small>${esc(subtitle)}</small></div>
      <button type="button" data-ow="close" class="ow-close" aria-label="关闭">×</button></header>
      <section class="ow-fields">${content}</section>
      <div role="alert" class="ow-error" hidden></div>
      <footer><small class="ow-unsaved" role="status"></small>${btn("close",readOnly?"关闭":"取消")}
      ${extra}${readOnly?"":`<button type="submit" class="ow-btn ow-primary">${esc(submit)}</button>`}</footer>`;
    formState = {order, action, ref, trigger, form, fields, orderChoices, collect, dirty:false, nonce:crypto.randomUUID()};
    if (inline) {
      const body = api.body();
      byId("order-record").scrollIntoView({block:"start"});
      body.prepend(form);
      body.scrollTop = 0;
    } else {
      dialog.classList.toggle("ow-technical",Boolean(form.querySelector("[data-tech-body]")));
      dialog.classList.toggle("ow-compact",["assign","comment","upload","change","submit"].includes(action));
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
          reportOrderError(error.textContent);
          return;
        }
        error.hidden = true;
        const input = drop.querySelector("input");
        input.files = e.dataTransfer.files;
        input.dispatchEvent(new Event("input",{bubbles:true}));
      };
    }
    form.addEventListener("input", event => {
      if (!formState || readOnly || event.target.closest("[data-order-chat-host], .ow-sheet-threads")) return;
      formState.dirty = true;
      form.querySelector(".ow-unsaved").textContent = "尚未保存";
    });
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (!readOnly && !document.activeElement?.closest("[data-order-chat-host], .ow-sheet-threads")) sendForm(undefined,e.submitter);
    });
    const reviewDocs = form.querySelector("[data-review-documents]");
    if (reviewDocs) void api.reviewDocuments(order, reviewDocs);
    form.querySelector("input:not([readonly]),select,textarea,button[type=submit]")?.focus({preventScroll:true});
    return form;
  }

  async function sendForm(alternative,submitter) {
    if (!formState || pending || busyQuestion) return;
    const {form, action, order, nonce, ref, fields, orderChoices, collect} = formState;
    const error = form.querySelector(".ow-error");
    error.hidden = true;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    pending = true;
    const buttons = [...form.querySelectorAll("button, input, select, textarea")].filter(x => !x.disabled);
    buttons.forEach(b => { b.disabled = true; });
    form.setAttribute("aria-busy","true");
    const began = performance.now(), status=form.querySelector(".ow-unsaved");
    const elapsed = () => { status.textContent = "正在提交 · " + ((performance.now()-began)/1000).toFixed(1) + " 秒"; };
    elapsed();
    const timer = setInterval(elapsed,250);
    try {
      const values = {...fields, ...(collect ? collect(data,submitter) : Object.fromEntries(data)), ref};
      for (const key of ["lines","files"]) if (data.has(key)) values[key] = data.getAll(key);
      if (action === "edit") {
        values.fields = Object.fromEntries(data);
        if (!values.fields.due) delete values.fields.due;
      }
      if (data.has("file")) await prepareUpload(values, form);
      const target = orderChoices && values.complaintOrder ? orderChoices.find(item => item.id === values.complaintOrder) : order;
      if (!target) throw Error("请重新选择关联订单。");
      if (orderChoices) delete values.complaintOrder;
      await save(target, alternative || action, values, nonce);
      closeForm(true);
      if (action === "acceptTechnical" || action === "take") {
        const next = api?.handoff?.(ref);
        if (next?.task.state === "awaitingAssignment" || (next?.task.state === "active" && next.task.projects?.length))
          processTask(next,"details",ref);
      }
    } catch (e) {
      if (action === "verifyComplaint" && (e.status === 404 || e.status === 409)) {
        await refreshVerifications();
        const latest = verifications.find(item => item.id === ref);
        if (latest) order.work.version = latest.version;
      }
      if (action === "rescheduleDue" && e.status === 409) void api.refresh();
      error.hidden = false;
      error.textContent = e.message || "提交失败，请重试。";
      reportOrderError(error.textContent);
      form.querySelector(".ow-unsaved").textContent = "尚未提交";
    } finally {
      clearInterval(timer);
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

  const toolPaths = {
    edit: "M14 5l5 5M4 20l4-1L21 6l-3-3L5 16z",
    assign: "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 9h6m-3-3v6",
    change: "M3 7h17l-4-4m5 14H4l4 4",
    issue: "M14 2H5v20h14V7l-5-5Zm0 0v6h5M12 11v4m0 3v.1",
    comment: "M21 16a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM7 9h10M7 13h6",
    upload: "M12 16V3m-5 5 5-5 5 5M3 15v6h18v-6",
    files: "M21 11 11 21a6 6 0 0 1-8-8L14 2a4 4 0 0 1 6 6L9 19a2 2 0 0 1-3-3L16 6",
    records: "M3 4v6h6M3 10a9 9 0 1 1 2.6 9M12 7v5l3 2"
  };
  const tool = (key, primary = false) => `<button type="button" class="button icon-button ow-tool${primary ? " ow-primary" : ""}" data-ow="${key}" data-ref=""
    title="${labels[key]}" aria-label="${labels[key]}"${key === "records" ? ' aria-haspopup="dialog"' : ""}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${toolPaths[key]}"/></svg></button>`;

  function primary(order) {
    const actions = order.work.actions;
    const action = ["decide","review","supplement","verify","due","submit","tasks","edit"]
      .find(a => actions.includes(a));
    return action === "tasks" ? null : action || "records";
  }

  function detail(order, tab, host) {
    current = order;
    const w = order.work, main = primary(order);
    const toolbar = byId("ow-actions");
    const discussion = byId("order-record-discussion");
    const chat = order.work.tasks?.some(t=>t.type==="handoff") ? orderButton(order.id) : discuss("order",order.id);
    const review = byId("order-review-actions");
    const reviewAction = main === "submit" || main === "review";
    const mainButton = !main ? "" : main === "records" ? tool(main, true) :
      btn(main, main === "submit" && w.phase === "returned" ? "重新提交审核" : labels[main], true);
    if (discussion) {
      discussion.innerHTML = chat;
      discussion.querySelector("button")?.classList.replace("ow-btn", "button");
      discussion.hidden = !discussion.firstElementChild;
    }
    if (review) {
      review.innerHTML = reviewAction ? mainButton : "";
      review.hidden = !reviewAction;
    }
    const other = ["edit","assign","change","issue","comment","upload","files","records"]
      .filter(key => key !== main && (w.actions.includes(key) || ["files","records"].includes(key)));
    toolbar.innerHTML = `${discussion ? "" : chat}
      ${reviewAction && review ? "" : mainButton}
      ${other.length ? `<details><summary>更多操作</summary>
        <div class="ow-tools" role="group" aria-label="订单工具">${other.map(key => tool(key)).join("")}</div></details>` : ""}`;
    if (tab === "overview") {
      const facts = host.querySelector(".order-facts");
      facts?.insertAdjacentHTML("beforeend",`<div><dt>当前处理人</dt><dd>${esc(w.delivered ? "全部发货" : (w.operatorNames?.[Object.keys(w.operators||{}).find(k=>w.operators[k]===order.currentOwner)] || member(w,order.currentOwner)))}</dd></div>
        <div><dt>办理期限</dt><dd>${esc(order.deadline || "—")}</dd></div>
        <div><dt>交货方式</dt><dd>${esc(order.shipping || "—")}</dd></div>`);
      const hint = (w.change ? "变更尚未生效，请核对前后差异。" : w.phase==="returned" ? w.reason : "") ||
        ({handoff:"订单审核已通过，请按产品明细交接图纸和要求。",
          edit:w.phase==="draft" ? "请按当前环节补齐订单缺少的资料。" : ""})[main];
      if (hint) facts?.insertAdjacentHTML("afterend",`<div class="ow-hint" data-warn="${!!w.reason}">
        <span>${esc(hint)}</span>${!main || reviewAction ? "" : btn(main)}</div>`);
      facts?.parentElement.insertAdjacentHTML("beforeend", summary(order));
    }
    if (tab === "overview") host.insertAdjacentHTML("beforeend", reviewSummary(order));
    if (["overview","execution","updates"].includes(tab)) {
      const tasks = taskCards(order);
      if (tasks) host.insertAdjacentHTML(tab === "overview" ? "beforeend" : "afterbegin", tasks);
    }
    if (tab === "design") {
      const handoffs = w.tasks?.filter(task => task.type === "handoff");
      if (handoffs?.length) {
        if (!order.handoff) host.replaceChildren();
        host.insertAdjacentHTML("afterbegin",taskCards(order, handoffs, "设计任务分配"));
      }
    }
    if (tab === "updates" || (tab === "contract" && w.files?.length)) host.insertAdjacentHTML("afterbegin",filePanel(order));
    fulfillment.detail(fulfillmentView(order),tab,host);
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
    const events = (order.work.events || []).filter(e => {
      const name = e.title?.includes("开票") ? "开票" : e.stage === "交付" ? "发货" : e.stage;
      return e.flow && (!stage || name === stage);
    });
    const imported = (order.activity || []).filter(e => !stage || e.label.includes(stage));
    const items = [...events, ...imported.map(e => ({title:e.label, at:e.completedAt || e.startedAt,
      name:e.owner, note:e.note || e.action}))].sort((a,b) => Date.parse(b.at)-Date.parse(a.at));
    const p=order.work.production;
    const status=p && ["生产","质量"].includes(stage) ?
      `<div class="fo-hint ow-wide">生产 · ${esc(order.work.operatorNames.factory)}　质检 · ${esc(order.work.operatorNames.inspector)}
      <br>计划 ${p.start} 至 ${p.end}　完成 ${p.steps.length*25}%<br>接收 ${date(p.started)}　完成 ${date(p.finished)}</div>` :
      stage==="发货" && order.work.operators?.dispatcher ? `<div class="fo-hint ow-wide">发货经办人 · ${esc(order.work.operatorNames.dispatcher)}
      <br>计划 ${order.delivery.batches.length} 批，已登记 ${order.delivery.shipments.length} 张发货单</div>`:"";
    openForm(order, "records", status+`<div class="ow-stack ow-wide">${items.map(eventRow).join("") ||
      "当前阶段暂无办理记录。"} </div>`, {readOnly:true, title:stage ? stage+"办理记录" : "办理记录"});
  }

  const fields = {name:"项目名称",type:"订单类型",contact:"联系人",phone:"联系电话",address:"交货地址",
    shipping:"交货方式",batchesAllowed:"分批交付",deadline:"办理期限",due:"交货日期",
    packaging:"包装及运输",technicalNotes:"技术要求",notes:"内部备注"};
  const protectedKeys = ["name","type","address","shipping","batchesAllowed","packaging","technicalNotes"];
  const changeFields = {...Object.fromEntries([...protectedKeys, "due"].map(k => [k,fields[k]])),
    quantity:"订货数量",amount:"订单金额",specification:"产品规格",drawing:"生效图纸"};
  function rescheduleDue(orders, currentId) {
    if (!orders.length) return;
    const minimum = today();
    const quantity = new Intl.NumberFormat("zh-CN", {maximumFractionDigits:6});
    const rows = orders.map((order, index) => {
      const remaining = new Map();
      order.delivery.items.forEach((item,i) => {
        if (item.sent >= item.ordered) return;
        const unit = order.lines[i]?.unit || "";
        remaining.set(unit, (remaining.get(unit) || 0) + item.ordered - item.sent);
      });
      const amounts = [...remaining].map(([unit, amount]) =>
        quantity.format(amount/order.delivery.scale) + (unit ? " " + unit : "")).join(" · ");
      const reasons = (order.work.dueOverdueReasons ?? []).map(reason =>
        "<small>" + esc([reason.kind, reason.kind === "发货批次逾期" ? reason.ref : "", reason.due].filter(Boolean).join(" · ")) + "</small>").join("");
      return `<tr><td><input type="checkbox" name="dueOrder" value="${index}" aria-label="选择订单 ${esc(order.id)}"
        ${order.id === currentId ? "checked" : ""}></td>
        <th scope="row"><strong>${esc(order.id)}</strong><small>${esc(order.name)}</small></th>
        <td>${esc(order.customer || "—")}</td>
        <td><div class="ow-due-reasons">${reasons || "—"}</div></td><td>${esc(amounts || "—")}</td><td>${esc(order.due || "—")}</td>
        <td><span data-due-preview>—</span><small data-due-conflict hidden></small></td></tr>`;
    }).join("");
    const form = openForm(orders[0],"rescheduleDue",
      field("due","新的交货日期","","date",`required min="${minimum}"`)+note("改期原因")+
      `<div class="fo-table ow-wide ow-due-table" tabindex="0" role="region" aria-label="可改期的订单"><table>
        <thead><tr><th scope="col">选择</th><th scope="col">订单编号</th><th scope="col">客户</th><th scope="col">延期提示</th><th scope="col">待发货</th>
          <th scope="col">原交货日期</th><th scope="col">新交货日期</th></tr></thead><tbody>${rows}</tbody></table></div>`,
      {title:"修改交货日期",submit:"确认修改",subtitle:"确认后立即更新所选订单的交货日期。",
        collect: values => ({
          due:values.get("due"), note:values.get("note"),
          orders:values.getAll("dueOrder").map(index => ({id:orders[index].id, version:orders[index].work.version}))
        })});
    if (!form) return;
    const boxes = [...form.querySelectorAll('input[name="dueOrder"]')];
    const due = form.elements.namedItem("due");
    const submit = form.querySelector('[type="submit"]');
    function preview() {
      let count = 0, invalid = false;
      for (const box of boxes) {
        const row = box.closest("tr");
        const order = orders[box.value];
        const dateCell = row.querySelector("[data-due-preview]");
        const warning = row.querySelector("[data-due-conflict]");
        const conflict = box.checked && due.value && order.delivery.batches.find(batch => !batch.complete && batch.due > due.value);
        dateCell.textContent = box.checked && due.value ? due.value : "—";
        warning.hidden = !conflict;
        warning.textContent = conflict ? `${conflict.id} 批次计划于 ${conflict.due} 发货` : "";
        if (box.checked) count++;
        if (conflict) invalid = true;
      }
      submit.disabled = !count || invalid;
      submit.textContent = count ? `确认修改 ${count} 张` : "确认修改";
    }
    form.addEventListener("input", preview);
    preview();
  }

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
    const help = order.work.canRescheduleDue ? "请通过操作栏的「修改交货日期」调整交货日期。"
      : "已登记的交货日期和生效条款请通过「申请变更」修改。";
    const reason = order.work.phase === "returned" && (order.work.reason || order.work.reviewed?.note);
    const feedback = reason ? `<div class="ow-box ow-wide"><b>退回原因</b><p>${esc(reason)}</p></div>` : "";
    openForm(order,"edit", feedback + `<small class="ow-wide">${help}按 Ctrl + S 保存。</small>`+inputs,
      {inline:true,submit:"保存订单"});
  }

  function change(order) {
    const options = Object.entries(changeFields)
      .filter(([id]) => id !== "due" || !order.work.canRescheduleDue)
      .map(([id,name]) => ({id,name}));
    const form = openForm(order,"change",
      select("key","变更字段",options, "",true,order.work.canRescheduleDue ? options[0].id : "due")+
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
    if (key === "change") change(order);
    if (key === "assign") openForm(order,key,select("person","销售经办人",order.work.sales,"请选择本组经办人",true)+
      `<small class="ow-wide">经办人将获得本单办理权限，订单销售归属保持不变。</small>`+note("交办说明","note","",false),{submit:"确认指派"});
  }

  function reviewSummary(order) {
    const w = order.work, decision = w.phase === "review" ? null : w.reviewed;
    const decisions = w.change || w.changeHistory?.length || w.externalChanges?.length || w.round || decision;
    if (!decisions) return "";
    return `<section class="ow-box ow-stack">
      ${w.round ? `<strong>订单审核 · 第 ${esc(w.round)} 次提交</strong>
        <small>${esc(member(w,w.submittedBy))}　${date(w.submittedAt)}</small>` : ""}
      ${w.phase === "review" ? "<b>待主管审核</b>" : ""}
      ${decision ? `<p>${esc(decision.name)} · ${date(decision.at)}　${decision.approved ? "通过" : "退回"}</p>
        <p>${esc(decision.note)}</p>`:""}
      ${diff(w.differences)}
      ${w.change ? `<b>待审批变更</b>${diff(w.change.changes)}<p>${esc(w.change.note)}</p>` : ""}
      ${(w.changeHistory || []).slice(-1).map(x => `<b>${esc(x.result)} · ${date(x.at)}</b>${diff(x.changes)}<p>${esc(x.reason)}</p>`).join("")}
      ${(w.externalChanges || []).filter(x => x.approvedAt !== w.changeHistory?.at(-1)?.at).map(x => `<b>已核准，待业务系统执行</b>${diff(x.changes)}`).join("")}
    </section>`;
  }

  function reviewForm(order, key) {
    const w = order.work;
    const handoff = w.productionOrder?.status === "未下单"
      ? "审核通过后，订单负责人需在「生产与交付」中点击「确认技术交接」，填写资金条件和依据后，订单才会进入技术主管待办。"
      : "审核通过后，订单自动进入技术主管待办。";
    if (key === "submit") {
      openForm(order, "submit",
        '<p class="ow-wide">此订单将进入销售主管的「待审批」。' + handoff + '</p>' +
        note("交接说明（选填）", "note", "", false),
        { title: labels.submit, submit: "确认提交" });
      return;
    }
    const previous = (w.events || []).filter(e => /评审|提交|变更/.test(e.title));
    const contract = order.contract || {};
    const context = `<div class="ow-wide ow-stack ow-box">
      <strong>${esc([order.customer, order.sourceQuote?.code, order.sourceQuote?.version].filter(Boolean).join(" · "))}</strong>
      <p>${esc(contractCode(order.contractNumber) || "未关联合同")}　交货日期 ${esc(order.due || "未填写")}</p>
      ${Object.entries({付款方式:contract.payment,税价口径:contract.taxBasis,交货地址:order.address,
        交货方式:order.shipping,技术要求:order.technicalNotes,包装及运输:order.packaging}).filter(([,v])=>v)
        .map(([k,v])=>`<p>${k}　${esc(v)}</p>`).join("")}
      ${(order.lines || []).map((l,i) => `<p>${esc(lineName(l,i))}</p>`).join("")}
      ${api.reviewDocuments && (order.contractNumber || order.sourceQuote?.versionId) ?
        '<div class="ow-stack" data-review-documents role="status"></div>' : ""}
      <b>${order.amount == null ? "订单金额未记录" : esc(order.amount.toLocaleString("zh-CN",{style:"currency",currency:"CNY"}))}</b>
      ${fileLinks((w.files || []).filter(f=>f.current))}
      </div>`;
    if (key === "review") {
      openForm(order, "approve",
        context + '<div class="ow-box ow-wide">' +
        '<b>第 ' + esc(w.round || 1) + ' 次提交 · ' + esc(member(w,w.submittedBy)) + '</b>　' + date(w.submittedAt) +
        '<p>' + esc(previous.find(event=>event.at===w.submittedAt && event.title.includes("提交"))?.note) + '</p>' +
        diff(w.differences) + '</div><p class="ow-wide">' + handoff + '</p>' +
        select("line", "关联明细", lineOptions(order), "整张订单") +
        note("审批意见（退回时必填）", "note", "", false),
        { title: labels.review, submit: "审批通过", extra: btn("reject") });
      return;
    }
    const body = `<div class="ow-box ow-wide"><b>${esc(member(w,w.change.by))} · 变更申请</b>
      ${diff(w.change.changes)}<p>${esc(w.change.note)}</p>${w.change.external ? "<p>核准仅记录审批结论，需另行执行业务变更。</p>" : ""}</div>`;
    openForm(order, "acceptChange",
      body + context + (previous.length ? `<details class="ow-wide ow-box"><summary>评审历史 · ${previous.length}</summary>
        ${previous.map(eventRow).join("")}</details>` : "") +
      note("审批意见（退回时必填）", "note", "", false),
      { title: labels[key], submit: "同意变更", extra: btn("denyChange") });
  }


  function pickLines(order) {
    return `<fieldset class="ow-wide ow-checks"><legend>关联产品明细</legend>
      ${(order.lines || []).map((l,i) => `<label><input type="checkbox" name="lines" value="${i}">
      <span>${esc(lineName(l,i))}　${esc(l.drawingVersion)}</span></label>`).join("")}
      </fieldset>`;
  }
  function pickFiles(order,task) {
    const handoff=task?.type==="handoff";
    const files = (order.work.files || []).filter(f=>f.current && (handoff ?
      f.category==="技术资料" && !task.files.includes(f.id) && (!f.task || f.task===task.id) :
      ["技术资料","整改资料"].includes(f.category)));
    if (handoff && !files.length) return '<small class="ow-wide">如需补图，请先在「动态与附件」上传技术资料。</small>';
    return `<fieldset class="ow-wide ow-checks"><legend>随任务发送的附件</legend>
      ${files.map(f=>`<label><input name="files" type="checkbox" value="${esc(f.id)}">
      <span>${esc(f.name)} · V${f.version}</span></label>`).join("") ||
        "<small>暂无可交接附件，可先在「动态与附件」上传技术或整改资料。</small>"}</fieldset>`;
  }

  function issue(order, complaint) {
    if (!order.work?.actions.includes("issue")) return notify("当前订单不能下发整改单。");
    openForm(order,"issue",
      `<div class="ow-wide ow-box">${esc(order.customer)}　交货日期 ${esc(order.due || "待确认")}　接收部门 · 工厂</div>`+
      select("source","整改来源",["客户新要求","部门工作差错"],"请选择来源",true)+
      field("issue","整改事项",complaint?.issue || "","text","required maxlength=200")+
      pickLines(order)+select("person","工厂接收人",order.work.factoryPeople || [],"工厂待接收队列",false,order.work.operators?.factory)+
      field("deadline","办理期限",order.deadline || order.due || "","date","required")+note("整改要求")+pickFiles(order),
      {submit:"下发工厂",fields:complaint?{complaintId:complaint.id}:{}});
  }

  function technicalTaskLines(order, task) {
    // A task can contain just a few nonconsecutive indices of the original order.
    const included = new Set(task.lines || []);
    return (order.lines || []).map((line,i) => ({...line,index:line.index ?? i}))
      .filter(line => included.has(line.index));
  }

  const modelPending = project => project.state==="queued" || project.state==="waiting";
  function modelStage(project) {
    const change=project.change?.state;
    if (change==="pending") return project.change.stage==="supervisor"?"待销售主管复核":"待销售确认";
    if (project.state==="failed") return "建模失败";
    if (change==="approved" && !modelPending(project)) return "变更待应用";
    if (modelPending(project)) return project.stage || (project.state==="queued"?"建模中":"等待建模");
    if (project.checked) return "自检完成";
    if (change==="returned") return project.change.withdrawn?"变更已撤回":"变更已退回";
    if (project.drawings) return "待自检";
    if (project.holes) return "待出图";
    if (project.assembly) return "待核对孔位";
    return project.stage || "模型就绪";
  }
  function projectSummary(task) {
    const projects=task.projects || [];
    if (task.state!=="active" || !projects.length) return task.stateLabel;
    if (task.canSubmit) return "待提交审图";
    const first=projects.find(p=>p.change?.state==="pending") || projects.find(p=>p.state==="failed")
      || projects.find(p=>!p.checked) || projects[0];
    return modelStage(first);
  }
  function modelElapsed(since) {
    const seconds=Math.max(0,Math.floor((Date.now()-since)/1000));
    return seconds<60?seconds+" 秒":Math.floor(seconds/60)+" 分 "+seconds%60+" 秒";
  }
  function modelBadge(project) {
    if (!project) return "";
    const busy=modelPending(project);
    const revision=project.revision>0 && !busy ? "V"+String(project.revision).padStart(2,"0") : "";
    const progress=busy && Number.isFinite(project.progress) ? " "+Math.round(project.progress)+"%" : "";
    const since=Date.parse(project.started);
    const tone=project.state==="failed"||project.change?.state==="returned"?"warn":busy?"busy":"ready";
    return `<small class="ow-model-stage" data-tone="${tone}">${esc(modelStage(project))}${progress}
      ${revision?`<b>${esc(revision)}</b>`:""}
      ${busy && Number.isFinite(since)?`<time data-model-start="${since}">${modelElapsed(since)}</time>`:""}</small>`;
  }
  function modelDetails(project,editable) {
    if (!project) return "";
    const links=(project.results || []).map(file=>{
      if (!file.url || !file.url.startsWith("/") || new URL(file.url,location.href).origin!==location.origin) return "";
      return `<a class="ow-link" download href="${esc(workspaceBase + file.url)}">${esc(file.name)}</a>`;
    }).join("");
    const flags=project.state==="ready" ? [
      [project.assembly,"装配"],[!!project.holes,project.holes==="none"?"无需开孔":"开孔"],
      [project.drawings,"出图"],[project.checked,"自检"]
    ].map(([done,title])=>`<span data-done="${!!done}">${done?"✓ ":""}${title}</span>`).join("") : "";
    const change=project.change;
    const pendingChange=change && change.state!=="applied";
    if (!flags && !links && !project.error && !pendingChange && project.state!=="failed") return "";
    return `<section class="ow-model-progress">
      ${flags?`<div class="ow-model-steps">${flags}</div>`:""}
      ${pendingChange?`<p>${esc(change.summary || change.reason)}</p>
        ${change.note?`<small>${esc(change.note)}</small>`:""}`:""}
      ${project.error?`<p class="ow-model-error">${esc(project.error)}</p>`:""}
      ${editable && project.projectId && project.state==="failed" && project.canRetry!==false?
        '<button class="ow-link" type="button" data-model-retry>重试建模</button>':""}
      ${links?`<details><summary>工程成果 · ${project.results.length} 份</summary>
        <div class="ow-model-links">${links}</div></details>`:""}
    </section>`;
  }

  function technicalFacts(rows) {
    const facts = rows.filter(([,value]) => value != null && String(value).trim());
    return facts.length ? `<dl class="ow-tech-facts">${facts.map(([name,value]) =>
      `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : "";
  }

  function technicalParts(parts, quantity) {
    if (!parts?.length) return "";
    // Show the frozen rows, including kits and per-cabinet quantities, exactly once.
    const children = new Map(), seen = new Set();
    for (const row of parts) {
      if (!row.parent) continue;
      const candidates = parts.filter(item => item !== row && item.name === row.parent);
      const parent = candidates.find(item => item.location === row.location) ??
        (candidates.length === 1 ? candidates[0] : undefined);
      if (!parent) continue;
      if (!children.has(parent)) children.set(parent,[]);
      children.get(parent).push(row);
    }
    const nested = new Set([...children.values()].flat());
    const render = (row, parent) => {
      if (seen.has(row)) return "";
      seen.add(row);
      const branch = (children.get(row) || []).map(child => render(child,row)).join("");
      const prefix = [parent && row.kind === "optional" && parent.kind !== row.kind ? "选配" : "",
        row.location && row.location !== parent?.location ? row.location : ""].filter(Boolean).join(" · ");
      return `<li><div>${prefix ? `<small>${esc(prefix)}</small>` : ""}<span>${esc(row.name)}</span>
        <span>${esc(row.quantity ?? "—")} ${esc(row.unit)}</span></div>${branch ? `<ul>${branch}</ul>` : ""}</li>`;
    };
    const group = (title,items) => {
      const rows = items.map(item => render(item)).join("");
      return rows ? `<section class="ow-tech-parts"><h4>${title}${Number(quantity)>1 ? "<small>每台</small>" : ""}</h4>
        <ul>${rows}</ul></section>` : "";
    };
    const roots = parts.filter(row => !nested.has(row));
    return group("标配", roots.filter(row => row.kind === "standard")) +
      group("选配", roots.filter(row => row.kind === "optional")) +
      group("联动件", parts.filter(row => !seen.has(row)));
  }

  function technicalConfiguration(line) {
    const c = line.config || {};
    const names = { AE_SINGLE:"AE-101", AE_DOUBLE:"AE-202", SINGLE:"单门", DOUBLE:"双开门", PANEL:"后背板",
      LEFT_SINGLE:"左单门", RIGHT_SINGLE:"右单门", left:"左侧", right:"右侧", stock:"标准锁",
      "MS813-pair":"MS813 双锁", none:"不装锁", stainless:"不锈钢板", galvanized:"镀锌板", cold_rolled:"冷轧板" };
    const label = value => Object.hasOwn(names,value) ? names[value] : value;
    const mm = value => value != null && String(value).trim() ? String(value).trim().replace(/\s*mm$/i,"") + " mm" : "";
    const size = [c.width,c.height,c.depth];
    const complete = size.every(value => value != null && String(value).trim());
    const dimensions = complete
      ? [["宽 × 高 × 深",size.join(" × ")+" mm"]] : [["宽",mm(c.width)],["高",mm(c.height)],["深",mm(c.depth)]];
    const structure = label(c.structure);
    const facts = technicalFacts([
      ["产品系列",c.series],["型号",label(c.model)],["规格",complete ? "" : line.specification], ...dimensions,
      ["结构",structure !== label(c.frontDoor) && structure !== label(c.rearDoor) ? structure : ""],
      ["底座高度",mm(c.baseHeight)],["柜体材质",label(c.cabinetMaterial || c.material || line.material)],
      ["箱体料厚",mm(c.thickness)],["安装板材质",label(c.mountMaterial)],["前门",label(c.frontDoor)],
      ["铰链方向",label(c.doorHinge)],["后门",label(c.rearDoor)],["外门锁",label(c.doorLock)],
      ["门限位器",c.stayPosition],["表面处理",c.finish],["色号",c.color || line.color]
    ]);
    return facts + technicalParts(line.parts,line.quantity) || '<p class="ow-tech-empty">未记录选型配置</p>';
  }

  function technicalRequirements(order, task, line) {
    const seen = new Set();
    const notes = [["产品要求",line.config?.requirements],["技术要求",task.requirements],["技术备注",order.technicalNotes],
      ["办理说明",task.instructions],["分配说明",task.assignmentNote],
      ["退回原因",task.returnLine == null || task.returnLine === line.index ? task.reason : ""],["补充说明",task.supplement]]
      .filter(([,value]) => value && !seen.has(value) && seen.add(value));
    const questions = (task.questions || []).filter(item => item.line == null || item.line === line.index);
    const content = notes.map(([title,value]) => `<section><h4>${title}</h4><p>${esc(value)}</p></section>`).join("");
    const doubts = questions.map(item => `<article class="ow-event"><small>${esc(item.by)} · ${esc(date(item.at))}</small>
      <p>${esc(item.note)}</p>${item.answer ? `<p>销售回复 · ${esc(item.answer)}</p>` : ""}
      ${item.id && account?.messages ? `<button type="button" class="ow-link" data-question-id="${esc(item.id)}">${item.status==="resolved"?"已解决":item.status==="review"?"待技术复核":"待销售确认"} · 查看讨论</button>` : ""}</article>`).join("");
    const changes=(order.technicalChanges || []).filter(row=>row.line==null || row.line===line.index)
      .map(row=>`<article class="ow-event"><b>${esc(row.label)} · ${row.pending?"待业务系统执行":"已生效"}</b>
        <p>${esc(row.before ?? "未填写")} → ${esc(row.after)}</p><small>${esc(date(row.at))}</small></article>`).join("");
    return (changes ? `<section><h4>订单变更</h4>${changes}</section>` : "") + content + (doubts ? `<section><h4>技术疑问</h4>${doubts}</section>` : "") ||
      '<p class="ow-tech-empty">暂无技术要求</p>';
  }

  function technicalOrderInfo(order, task, line) {
    const events = (order.work.events || []).filter(event => event.task === task.id);
    const info = technicalFacts([["订单名称",order.name],["来源报价",[order.quoteCode,order.quoteVersion].filter(Boolean).join(" · ")],
      ["订单交期",task.commitmentDue && task.commitmentDue !== order.due ? order.due : ""],
      ["产品名称",line.name],["图号",line.config?.drawingNo],["图纸版本",line.drawingVersion],
      ["产品配置备注",line.config?.requirements],
      ["任务编号",task.id],["发起人",task.issuerName],["当前处理人",task.personName],
      ["发起时间",task.created && date(task.created)],["处理结果",task.result],["验收意见",task.acceptance]]);
    return info + `<section><h4>任务记录</h4>${events.map(event =>
      `<article class="ow-event"><b>${esc(event.title)}</b><small>${esc(event.name)} · ${esc(date(event.at))}</small>
        ${event.note ? `<p>${esc(event.note)}</p>` : ""}</article>`).join("") || "<small>暂无办理记录</small>"}</section>`;
  }

  function questionFlag(task, index) {
    const list=(task.questions || []).filter(item=>item.line===index && item.status!=="resolved");
    if (!list.length) return "";
    const flag=list.some(q=>q.pause) ? "已暂停" : list.some(q=>q.status==="review") ? "待复核" : list.some(q=>q.id) ? "待销售确认" : "有疑问";
    return `<em data-issue>${flag}${list.length>1 ? " "+list.length : ""}</em>`;
  }

  function technicalTaskBody(order, task) {
    const lines = technicalTaskLines(order,task);
    const originals = new Set(lines.map(line => line.fileId).filter(Boolean));
    const files = (order.work.files || []).filter(file => task.files?.includes(file.id) && !originals.has(file.id));
    const summary = [["订单号",order.id],["客户",order.customer],["销售",order.salesperson],
      [task.commitmentDue ? "产品交期" : "订单交期",task.commitmentDue || order.due],
      ["图纸截止",task.drawingDeadline ? drawingDate(task.drawingDeadline) : "未分配"],["状态",task.stateLabel]];
    const tabs = [["config","选型配置"],["notes",order.technicalChanges?.length ? "技术要求 · 有变更" : "技术要求"],["order","订单信息"]];
    return `<div class="ow-wide ow-tech-body" data-tech-body>
      <dl class="ow-tech-summary">${summary.map(([key,value],index) =>
        `<div><dt>${key}</dt><dd>${esc(value || "—")}${!index && account?.messages ?
          `<button type="button" class="ow-chat-trigger" aria-label="订单群聊" title="订单群聊" aria-expanded="false" data-open-chat>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M20 15a4 4 0 0 1-4 4h-5l-6 3v-4a4 4 0 0 1-2-3V8a4 4 0 0 1 4-4h9a4 4 0 0 1 4 4zM8 10h7m-7 4h4"/></svg>
          ${chatBadge(order.id)}</button>` : ""}</dd></div>`).join("")}</dl>
      <div class="ow-tech-workspace">
        <aside class="ow-tech-rail" aria-label="任务产品">
          <h3>产品<small>${lines.length} 项</small></h3>
          <div class="ow-tech-list">${lines.map(line => {
            const issue = questionFlag(task,line.index);
            return `<button type="button" data-tech-line="${esc(line.index)}" aria-pressed="false">
              <strong>${esc(line.name || line.specification || "产品")}</strong>
              <span>第 ${Number(line.index)+1} 项 · ${esc(line.quantity ?? "—")} ${esc(line.unit)}
                ${!line.fileId ? "<em>缺图</em>" : ""}${issue}</span>
              <small data-tech-stage>${modelBadge(task.projects?.find(p=>p.line===line.index))}</small></button>`;
          }).join("") || "<small>暂无产品</small>"}</div>
          ${files.length ? `<h3>补充附件<small>${files.length} 项</small></h3>
            <div class="ow-tech-list">${files.map(file => `<button type="button" data-tech-file="${esc(file.id)}"
              aria-pressed="false">${esc(file.name)}</button>`).join("")}</div>` : ""}
        </aside>
        <div data-tech-viewer></div>
        <section class="ow-tech-detail" aria-label="产品详情">
          <div role="tablist" aria-label="任务详情">${tabs.map(([key,name],i) =>
            `<button type="button" role="tab" id="ow-tech-tab-${key}" aria-controls="ow-tech-section"
              data-tech-tab="${key}" tabindex="${i ? -1 : 0}" aria-selected="${!i}">${name}</button>`).join("")}</div>
          <div id="ow-tech-section" role="tabpanel" tabindex="0"></div>
        </section>
        <section data-order-chat-host aria-label="订单讨论" hidden></section>
      </div>
    </div>`;
  }

  function wireTechnicalTask(body, order, task, startLine) {
    const form=body.closest("form");
    const host=body.querySelector("[data-order-chat-host]"), detail=body.querySelector(".ow-tech-detail");
    const trigger=body.querySelector("[data-open-chat]");
    const allowCrop=trigger && !task.superviseOnly && !task.reviewOnly && ["awaitingSupervisor","awaitingAssignment","waiting","active"].includes(task.state);
    const preview = initTechnicalViewer(body.querySelector("[data-tech-viewer]"),order,task,allowCrop ? (region,thumb)=>{
      if (current?.fileId===region.fileId) openChat({ask:true,region,preview:thumb});
    } : null);
    const lines = technicalTaskLines(order,task);
    const products = [...body.querySelectorAll("[data-tech-line]")];
    const files = [...body.querySelectorAll("[data-tech-file]")];
    const tabs = [...body.querySelectorAll("[data-tech-tab]")];
    const panel = body.querySelector('[role="tabpanel"]');
    let current, activeTab = tabs[0], shown;
    const events=new AbortController();
    const on=(name,callback)=>window.addEventListener(name,callback,{signal:events.signal});
    const launch=form.querySelector("[data-model-open]"), submit=form.querySelector('[data-decision="finish"]');
    const projectFor=line=>task.projects?.find(project=>project.line===line);
    let polling=false, retrying=false;
    function elapsed() {
      for (const time of body.querySelectorAll("[data-model-start]")) {
        time.textContent=modelElapsed(Number(time.dataset.modelStart));
      }
    }
    function actions() {
      const project=projectFor(current?.index);
      if (launch) {
        launch.hidden=!project?.projectId;
        launch.disabled=retrying;
        launch.classList.toggle("ow-primary",!task.canSubmit);
      }
      if (submit && task.projects?.length) submit.hidden=!task.canSubmit;
      elapsed();
    }
    if (launch) launch.onclick=()=>{
      const project=projectFor(current?.index);
      if (!project?.projectId || pending || busyQuestion || retrying) return;
      const url=new URL(location.pathname,location.href);
      url.searchParams.set("view","models");
      url.searchParams.set("cabinetProject",project.projectId);
      location.assign(url);
    };
    function update(latest) {
      if (!latest || latest.id!==order.id || latest.task.id!==task.id || !body.isConnected) return;
      if (latest.task.state!==task.state) return;
      const previous=projectFor(current?.index);
      Object.assign(order,latest,{task:Object.assign(task,latest.task)});
      for (const button of products) {
        const span=button.querySelector("span"), index=Number(button.dataset.techLine);
        span.querySelector("[data-issue]")?.remove();
        span.insertAdjacentHTML("beforeend",questionFlag(task,index));
        button.querySelector("[data-tech-stage]").innerHTML=modelBadge(projectFor(index));
      }
      actions();
      if (activeTab?.dataset.techTab==="notes") render();
      else if (activeTab?.dataset.techTab==="config" &&
          JSON.stringify(previous)!==JSON.stringify(projectFor(current?.index))) {
        const slot=panel.querySelector("[data-model-details]");
        if (slot) slot.innerHTML=modelDetails(projectFor(current.index),!!launch);
      }
    }
    async function refreshModel(force=false) {
      if (polling || events.signal.aborted || pending || busyQuestion || document.hidden || document.querySelector(".ow-feedback[open]") ||
          !task.projects?.length || (!force && !task.projects.some(p=>modelPending(p)||p.change?.state==="pending"))) return;
      polling=true;
      try {
        const data=await request(null,"",events.signal);
        const rows=task.superviseOnly ? data.supervising : data.items;
        const latest=rows?.find(row=>row.id===order.id && row.task.id===task.id);
        if (events.signal.aborted || formState?.order!==order || pending || busyQuestion) return;
        if (!latest || latest.task.state!==task.state) {
          closeForm(true);
          void api?.refresh?.();
          notify("任务已变更，请查看最新进度。");
          return;
        }
        update(latest);
      } catch {
        if (force && !events.signal.aborted) notify("工程进度暂时无法更新，请稍后重试。");
      } finally { polling=false; }
    }
    if (task.projects?.length && task.state==="active") {
      const clock=setInterval(elapsed,1000), poll=setInterval(()=>void refreshModel(),3500);
      events.signal.addEventListener("abort",()=>{clearInterval(clock);clearInterval(poll);},{once:true});
      on("focus",()=>void refreshModel(true));
      on("pageshow",event=>{if(event.persisted) void refreshModel(true);});
    }
    panel.addEventListener("click",async event=>{
      const button=event.target.closest("[data-model-retry]"), project=projectFor(current?.index);
      if (!button || !launch || !project?.projectId || project.canRetry===false || retrying || pending || busyQuestion) return;
      const error=form.querySelector(".ow-error");
      error.hidden=true;retrying=true;actions();button.disabled=true;
      const started=performance.now();
      const ticking=()=>{button.textContent="正在重试 · "+((performance.now()-started)/1000).toFixed(1)+" 秒";};
      ticking();
      const timer=setInterval(ticking,250);
      try {
        const response=await fetch("/api/engineering/model-projects/"+encodeURIComponent(project.projectId)+"/order",{
          method:"POST", headers:{"Content-Type":"application/json","X-NODO-Request":"engineering"},
          body:JSON.stringify({action:"retry",revision:project.revision})
        });
        if (!response.ok) throw Error((await response.json().catch(()=>({}))).error || "建模重试失败。");
        await refreshModel(true);
      } catch (failure) {
        error.hidden=false;error.textContent=failure.message || "建模重试失败。";
      } finally {
        clearInterval(timer);retrying=false;
        button.textContent="重试建模";button.disabled=false;actions();
      }
    });
    function openChat(options={}) {
      if (!trigger) return;
      detail.hidden=true;host.hidden=false;trigger.setAttribute("aria-expanded","true");
      const lock=(current?.parts || []).find(item=>item.location==="外门" && /^MS\d+/.test(item.name||""));
      chatEvent({ref:order.id,task:task.id,line:current?.index,host,current:lock?.name,...options});
    }
    function closeChat(){
      if (host.hidden) return;
      host.hidden=true;detail.hidden=false;trigger.setAttribute("aria-expanded","false");
      chatEvent({host:null});
      trigger.focus({preventScroll:true});
    }
    if(trigger) {
      trigger.onclick=()=>host.hidden ? openChat() : closeChat();
      on("nodo:order-chat-close",closeChat);
      on("nodo:order-filter",e=>{
        const item=lines.find(l=>l.index===e.detail.line);
        if(e.detail.ref===order.id && e.detail.task===task.id && item) selectLine(item);
      });
      on("nodo:order-crop",e=>{
        const item=lines.find(l=>l.index===e.detail.line);
        if (e.detail.ref===order.id && e.detail.task===task.id && item?.fileId && allowCrop) {
          selectLine(item);
          preview.crop();
        }
      });
      body.addEventListener("click",event=>{
        const id=event.target.closest("[data-question-id]")?.dataset.questionId;
        if(id) openChat({question:id});
      });
    }
    function render() {
      for (const tab of tabs) {
        tab.setAttribute("aria-selected",String(tab === activeTab));
        tab.tabIndex = tab === activeTab ? 0 : -1;
      }
      panel.setAttribute("aria-labelledby",activeTab.id);
      panel.innerHTML = !current ? "" : activeTab.dataset.techTab === "notes" ? technicalRequirements(order,task,current)
        : activeTab.dataset.techTab === "order" ? technicalOrderInfo(order,task,current)
          : `<div data-model-details>${modelDetails(projectFor(current.index),!!launch)}</div>`+technicalConfiguration(current);
      panel.scrollTop = 0;
    }
    function display(id, lineChanged = false) {
      if (shown === id && !lineChanged) return;
      shown = id;
      for (const button of files) button.setAttribute("aria-pressed",String(button.dataset.techFile === id));
      preview.show(id);
      preview.allowCrop(Boolean(current?.fileId && current.fileId===id));
    }
    function selectLine(line) {
      const changed = current !== line;
      if (changed) {
        current = line;
        body.dataset.activeLine = String(line.index);
        for (const button of products) button.setAttribute("aria-pressed",String(button.dataset.techLine === body.dataset.activeLine));
        actions();
        render();
        body.dispatchEvent(new CustomEvent("technical-line-change",{bubbles:true,detail:{line:line.index}}));
      }
      display(line.fileId || "",changed);
      if(changed && !host.hidden) openChat();
    }
    function navigation(buttons, selectItem, vertical) {
      buttons.forEach((button,index) => {
        button.onclick = () => selectItem(button,index);
        button.onkeydown = event => {
          const last = buttons.length-1;
          const next = event.key === "Home" ? 0 : event.key === "End" ? last
            : event.key === "ArrowRight" || vertical && event.key === "ArrowDown" ? index === last ? 0 : index+1
            : event.key === "ArrowLeft" || vertical && event.key === "ArrowUp" ? index === 0 ? last : index-1
            : -1;
          if (next < 0 || event.altKey || event.ctrlKey || event.metaKey || buttons[next].disabled) return;
          event.preventDefault();
          buttons[next].focus();
          buttons[next].click();
        };
      });
    }
    navigation(products,(_,index) => selectLine(lines[index]),true);
    navigation(files,button => display(button.dataset.techFile),true);
    navigation(tabs,tab => { if (activeTab !== tab) { activeTab = tab; render(); } },false);
    if (lines.length) selectLine(lines.find(line=>line.index===startLine) || lines[0]);
    else { render(); display(""); }
    return {
      destroy() { events.abort();closeChat();preview.destroy(); },
      slice:preview.slice,
      locate(target) {
        const line=lines.find(l=>l.index===target.line && l.fileId===target.region.fileId);
        if (!line || target.task!==task.id || target.ref!==order.id) return false;
        selectLine(line);
        preview.locate(target.region);
        return true;
      },
      focusQuestion(question) {
        const line=lines.find(l=>l.index===question.line);
        if (line) selectLine(line);
        openChat({question:question.id});
      },
      update
    };
  }

  function taskBody(order, task) {
    const files = (order.work.files || []).filter(f=>task.files.includes(f.id));
    const lines = (order.lines || []).map((line,i) => task.lines.includes(line.index ?? i) ?
      `<p>${esc(lineName(line,line.index ?? i))}　${esc(line.drawingVersion)}　${esc(line.material)} ${esc(line.color)}</p>` : "").join("");
    return `<div class="ow-wide ow-stack">
      <div class="ow-box ow-stack"><b>${esc(task.title)} · ${esc(task.stateLabel)}</b>
      <small>${esc(task.id)}　${esc(task.issuerName)} 发起　${esc(task.source || "")}</small>
      <p>${esc(order.customer)}　${task.commitmentDue ? "该产品最近承诺交期 " + esc(task.commitmentDue) : "交货日期 " + esc(order.due || "未记录")}</p>
      <p>${portrait(task.person || task.supervisor,task.personName)}${esc(task.personName)}　${task.type==="handoff"?"画图截止时间":"办理期限"} ${esc(task.type==="handoff" && !task.drawingDeadline ? "未分配" : drawingDate(task.drawingDeadline || task.deadline))}</p>${lines}</div>
      ${task.projects?.length?`<section class="ow-box ow-stack"><h4>工程进度</h4>
        <ul class="ow-model-changes">${task.projects.map(project=>`<li>
          <strong>${esc(project.name)}</strong>${modelBadge(project)}
          ${project.change?`<p>${esc(project.change.summary)} ${esc(project.change.note)}</p>`:""}
          ${engineeringDecisionButton(order,task,project)}${engineeringCostButton(project)}
        </li>`).join("")}</ul></section>`:""}
      ${(task.questions || []).map(q=>`<div class="ow-tech-question"><b>${esc(order.lines?.[q.line]?.name)} · 技术疑问</b>
        <p>${esc(q.note)}</p><small>${esc(q.by)} · ${esc(date(q.at))}</small></div>`).join("")}
      ${task.returnLine != null && task.state==="returned" ? `<p><small>需补资料的产品</small>　${esc(order.lines?.[task.returnLine]?.name)}</p>` : ""}
      ${[["技术要求",task.requirements],["办理说明",task.instructions],["退回原因",task.reason],["补充说明",task.supplement],
         ["分配说明",task.assignmentNote],["处理结果",task.result],["验收意见",task.acceptance]].filter(([,value])=>value)
        .map(([title,value])=>`<p><small>${title}</small>　${esc(value)}</p>`).join("")}
      ${fileLinks(files)}
      <details class="ow-box"><summary>办理记录</summary>${order.work.events.filter(e=>e.task===task.id).map(eventRow).join("")}</details></div>`;
  }
  function engineeringCostButton(project) {
    const current=project.effective;
    if (!current) return "";
    return `<button type="button" class="ow-btn" data-ow="engineeringCost" data-project="${esc(project.projectId)}"
      data-version="${esc(current.revision)}">${current.canCost?"生效配置与成本":"生效配置"}</button>`;
  }

  function costGroups(result) {
    const yuan = amount => amount == null ? "待补" :
      amount.toLocaleString("zh-CN",{style:"currency",currency:"CNY"});
    const entry = item => `<li>
      <span>${esc(item.name)}${item.position?` · ${esc(item.position)}`:""}
      ${item.quantity!=null?`<small>${item.unitPrice!=null&&item.unit==="米"?esc(item.unitPrice)+" 元/米 × ":""}${esc(item.quantity)} ${esc(item.unit)}</small>`:""}
      ${item.paths?.length?`<small>${item.paths.map(p=>esc(p.name)+" "+esc(p.mm)+" mm").join(" · ")}</small>`:""}
      ${item.fittedSpec?`<small>${esc(item.fittedSpec)}</small>`:""}
      ${item.stockKind?`<small>${item.stockKind==="accessory"?"自制件":"采购件"}${item.costComponents?.length
        ?" · 每"+esc(item.unit)+" "+item.costComponents.map(c=>esc(c.name)+" "+yuan(c.amount)).join(" · "):""}</small>`:""}
      ${item.issue&&item.issue!=="待补单价"?`<small>${esc(item.issue)}</small>`:""}</span>
      <span>${item.issue==="待补单价"?"待补单价":yuan(item.amount)}</span></li>`;
    const group = (name,items,amount) => items.length ?
      `<details data-breakdown="${esc(name)}"><summary>${esc(name)}<b>${esc(amount)}</b></summary>
        <ul>${items.map(entry).join("")}</ul></details>` : "";
    return `<header><strong>已核算小计</strong><b>${yuan(result.subtotal)} / 台</b></header>
      ${result.rows.map(row=>group(row.name,row.items,row.pending
        ? (row.amount ? yuan(row.amount)+" · " : "")+"待补 "+row.pending+" 项" : yuan(row.amount))).join("")}
      ${result.pending?`<small>待补 ${esc(result.pending)} 项</small>`:""}
      ${group("选配销售价参考",result.salesItems,"")}`;
  }

  function engineeringCost(order,id,number) {
    const project=order.work.tasks.flatMap(t=>t.projects||[]).find(p=>p.projectId===id);
    const active=project?.effective;
    if (!active || String(active.revision)!==number) return notify("配置已更新，请刷新订单。");
    const label="V"+number.padStart(2,"0");
    openForm(order,"engineeringCost",`<div class="ow-wide ow-stack ow-effective">
      <details ${active.canCost?"":"open"}><summary>装配清单 · ${esc(label)}</summary>
        ${technicalConfiguration(active)}</details>
      ${active.canCost?`<section data-cost></section><small data-clock role="status"></small><button type="button" data-recost hidden>重新核算</button>`:""}</div>`,
      {title:active.canCost?"生效配置与成本":"生效配置",subtitle:order.id+"　"+project.name,readOnly:true});
    const state=formState;
    if (!active.canCost || state?.action!=="engineeringCost") return;
    const controller=new AbortController(), body=state.form.querySelector("[data-cost]");
    const clock=state.form.querySelector("[data-clock]"), again=state.form.querySelector("[data-recost]");
    let timer, repeat, start=performance.now();
    const elapsed=()=>clock.textContent="正在核算 · "+((performance.now()-start)/1000).toFixed(1)+" 秒";
    const load=async()=>{
      try {
        const query=new URLSearchParams({engineeringCost:id,revision:number});
        const result=await request(null,"?"+query,controller.signal);
        if (formState!==state) return;
        const expanded=new Set([...body.querySelectorAll("details[open]")].map(d=>d.dataset.breakdown));
        body.innerHTML=costGroups(result);
        body.querySelectorAll("details").forEach(d=>d.open=expanded.has(d.dataset.breakdown));
        if (result.loading && performance.now()-start<90000) {
          repeat=setTimeout(load,2800);
          return;
        }
        clearInterval(timer);
        clock.textContent=result.loading?"板件仍在核算，稍后可重新查看。":"";
        again.hidden=false;
      } catch(error) {
        clearInterval(timer);
        if (!controller.signal.aborted) { clock.textContent=error.message;again.hidden=false; }
      }
    };
    state.viewer={destroy(){ controller.abort();clearInterval(timer);clearTimeout(repeat); }};
    const recost=()=>{
      if (formState!==state || controller.signal.aborted) return;
      again.hidden=true;
      start=performance.now();
      elapsed();
      timer=setInterval(elapsed,250);
      void load();
    };
    again.onclick=recost;
    recost();
  }

  function canDecideEngineering(order,task,project) {
    return task?.type==="handoff" && task.state==="active" && project?.change?.state==="pending"
      && project.change.canDecide!==false && order.work.actions?.includes("decideEngineering");
  }
  function engineeringDecisionButton(order,task,project) {
    return canDecideEngineering(order,task,project) ? `<button type="button" class="ow-btn ow-primary"
      data-ow="decideEngineering" data-ref="${esc(task.id)}" data-project="${esc(project.projectId)}"
      data-change-id="${esc(project.change.id)}" data-stage="${esc(project.change.stage)}"
      data-version="${esc(project.change.version)}">审批变更</button>` : "";
  }
  function engineeringDecision(order,ref,id,version,changeId,stage) {
    const task=order.work.tasks?.find(t=>t.id===ref);
    const project=task?.projects?.find(p=>p.projectId===id);
    if (!canDecideEngineering(order,task,project) || String(project.change.version)!==String(version)
        || changeId && changeId!==project.change.id || stage && stage!==project.change.stage) {
      notify("该版本已处理或不在当前办理范围，请查看最新进度。");
      return;
    }
    const change=project.change;
    if(change.id&&account?.messages){
      if(!formState||closeForm())chatEvent({ref:order.id,task:ref,line:project.line,change:change.id});
      return;
    }
    const labels={price:"成交价",due:"交期",agreement:"客户约定"};
    const secondary=change.stage==="supervisor";
    openForm(order,"decideEngineering",
      `<section class="ow-box ow-wide ow-stack"><strong>${esc(project.name)}</strong>
        <div>${esc(task.personName)} · V${esc(project.revision)}</div>
        <small>变更内容</small><p>${esc(change.summary)}</p>
        <small>变更原因</small><p>${esc(change.reason)}</p>
        <small>影响范围</small><div>${Object.entries(labels).map(([key,label])=>
          `<label><input type="checkbox" name="impact" value="${key}" ${change.impacts?.includes(key)?"checked disabled":secondary?"disabled":""}> ${label}</label>`).join("　")}</div>
        ${change.salesName?`<small>销售确认 · ${esc(change.salesName)} ${esc(change.salesNote)}</small>`:""}</section>`+
      note("审批意见（退回时必填）","note","",false), {
        ref,submit:"批准变更",extra:'<button type="submit" value="return" class="ow-btn">退回修改</button>',
        collect:(data,button)=>{
          const decision=button?.value==="return" ? "return" : "approve";
          const note=String(data.get("note") || "").trim();
          if (decision==="return" && !note) throw Error("请填写退回原因。");
          return {projectId:id,draftVersion:change.version,decision,note,changeId:change.id,stage:change.stage,
            impacts:secondary||decision==="return"?undefined:[...(change.impacts||[]),...data.getAll("impact")]};
        }
      });
  }
  function taskCards(order, tasks = order.work.tasks, heading = "技术交接与工厂整改") {
    const w = order.work;
    if (!tasks?.length) return "";
    return `<section class="ow-stack ow-task-cards"><h3>${esc(heading)}</h3>${tasks.map(task=>
      `<div class="ow-row ow-box"><div><b>${esc(task.title)}</b>　${esc(projectSummary(task))}
      <small>${portrait(task.person,task.personName)}${esc(task.personName)} · ${task.deadline} · ${task.lines.length} 项</small></div>
      ${task.type==="handoff" ? orderButton(order.id,task.id,"讨论") : discuss("handoff",order.id,task.id,"讨论")}
      ${btn("details","查看",false,task.id)}
      ${task.state === "returned" && w.actions.includes("supplement") ? btn("supplement",undefined,true,task.id) : ""}
      ${task.state === "verify" && (task.issuer===w.actor || w.reviewer) && w.actions.includes("verify")
        ? btn("verify",undefined,true,task.id) : ""}</div>
      ${(task.projects || []).filter(p=>canDecideEngineering(order,task,p)).map(p=>
        `<div class="ow-row ow-box"><strong>${esc(p.name)}</strong>${engineeringDecisionButton(order,task,p)}</div>`).join("")}`).join("")}</section>`;
  }
  function technicalPrompt(action, order, task, body) {
    const index = Number(body.dataset.activeLine);
    const line = order.lines.find(l=>l.index===index);
    const feedback = action==="question" || action==="return";
    if (pending || (feedback && !line)) return;
    const assigning = action==="assignTechnical", reviewing=action==="approveDrawings";
    const submitting=action==="finish" && task.projects?.length;
    if (submitting && !task.canSubmit) return;
    const noteLabel = {return:"退回原因",question:"需要销售确认的内容",finish:"办理结果",approveDrawings:"审核意见或退回原因"};
    const submit = {return:"退回补资料",question:"提交疑问",finish:"完成处理",assignTechnical:"确认分配",approveDrawings:"审核通过"};
    const content = submitting ? `<section class="ow-box ow-stack ow-wide">${task.projects.map(project=>
      `<div class="ow-row"><strong>${esc(project.name)}</strong><small>V${esc(project.revision)} · 已自检</small></div>`
    ).join("")}</section>` : assigning ? select("person","技术人员",order.work.designers || [],"选择技术人员",true)+
      field("drawingDeadline","画图截止时间",task.drawingDeadline || "","datetime-local",
        task.commitmentDue ? 'required max="'+esc(task.commitmentDue)+'T23:59"' : "required")+
      note("分配说明","note","",false) :
      (reviewing?'<label><input type="checkbox" name="customerConfirmed" value="yes"> 客户已确认图纸与 BOM</label>':"")+
      note(noteLabel[action],"note","",!reviewing);
    const modal = document.createElement("dialog");
    modal.className="ow-dialog ow-feedback arc-workbench-theme";
    modal.setAttribute("aria-labelledby","ow-decision-title");
    modal.innerHTML='<form class="ow-form"><header><div><h2 id="ow-decision-title">'+esc(submitting?"提交主管审图":reviewing?"审核图纸":labels[action])+
      '</h2><small>'+esc(order.id+" · "+(feedback?line.name:order.customer))+'</small></div></header>'+
      '<section class="ow-fields">'+content+'</section><div role="alert" class="ow-error" hidden></div>'+
      '<footer><small class="ow-unsaved" role="status"></small><button type="button" class="ow-btn">取消</button>'+
      (reviewing?'<button type="submit" value="returnDrawings" class="ow-btn">退回修改</button>':"")+
      '<button type="submit" class="ow-btn ow-primary">'+(submitting?"确认提交":submit[action])+'</button></footer></form>';
    const form=modal.querySelector("form"), error=form.querySelector(".ow-error");
    const original=formState, nonce=crypto.randomUUID();
    let dirty=false;
    function cancel() {
      if (pending || (dirty && !confirm("放弃本次未保存的内容？"))) return;
      modal.close();
    }
    form.oninput=()=>{dirty=true;original.dirty=true;};
    form.querySelector('button[type=button]').onclick=cancel;
    modal.oncancel=e=>{e.preventDefault();cancel();};
    modal.onclose=()=>{original.dirty=false;modal.remove();};
    form.onsubmit=async event=>{
      event.preventDefault();
      if (pending || formState!==original) return;
      const cmd=event.submitter?.value || action;
      const values=Object.fromEntries(new FormData(form));
      if (feedback) values.line=index;
      if (submitting) values.note="工程已自检，提交主管审图";
      if (cmd==="returnDrawings" && !values.note.trim()) {
        error.textContent="请填写图纸退回原因。";error.hidden=false;return;
      }
      pending=true;error.hidden=true;
      for (const el of form.elements) el.disabled=true;
      const started=performance.now();
      const showTime=()=>{form.querySelector(".ow-unsaved").textContent="正在提交 · "+((performance.now()-started)/1000).toFixed(1)+" 秒";};
      showTime();
      const timer=setInterval(showTime,200);
      try {
        await save(order,cmd,{...values,ref:task.id},nonce);
        modal.close();
        const latest=api?.handoff?.(task.id);
        if (cmd==="question" && latest && latest.task.state===task.state &&
            JSON.stringify(order.lines)===JSON.stringify(latest.lines) &&
            JSON.stringify(order.work.files)===JSON.stringify(latest.work.files)) {
          Object.assign(order,latest,{task:Object.assign(task,latest.task)});
          original.dirty=false;
          original.nonce=crypto.randomUUID();
          body.querySelector('[data-tech-tab="notes"]').click();
          const panel=body.querySelector('[role="tabpanel"]');
          panel.innerHTML=technicalRequirements(order,task,line);
          const flags=body.querySelector('[data-tech-line="'+index+'"] span');
          if (flags && !flags.textContent.includes("有疑问")) flags.insertAdjacentHTML("beforeend","<em>有疑问</em>");
        } else closeForm(true);
      } catch (err) {
        error.textContent=err.message || "提交失败，请重试。";error.hidden=false;
      } finally {
        clearInterval(timer);pending=false;
        form.querySelector(".ow-unsaved").textContent="";
        for (const el of form.elements) el.disabled=false;
      }
    };
    document.body.append(modal);modal.showModal();
    form.querySelector("select,textarea,button[type=button]")?.focus();
  }

  function openTechnicalHandoff(order, task, reviewing=false, startLine) {
    const state=task.state;
    const tracking=Boolean(task.superviseOnly);
    const receiving=!reviewing && !tracking && (state==="awaitingSupervisor" || state==="waiting");
    const dispatch=!tracking && state==="awaitingAssignment";
    const action=state==="awaitingSupervisor"?"acceptTechnical":"take";
    const ask=!reviewing && !tracking && (receiving || dispatch || state==="active");
    const command=(key,name,primary=false)=>'<button type="button" class="ow-btn'+(primary?" ow-primary":"")+
      '" data-decision="'+key+'">'+name+'</button>';
    const tools=[];
    if (!account?.messages && ask) tools.push(command("question","标记疑问"));
    if (ask && state!=="waiting") tools.push(command("return","退回补资料"));
    if (reviewing) tools.push(command("approveDrawings","审核图纸",true));
    else if (dispatch) tools.push(order.work.designers?.length ? command("assignTechnical","继续分配",true):
      '<small>暂无可分配的技术人员</small>');
    else if (!tracking && state==="active") {
      if (task.projects?.length) tools.push(
        '<button type="button" class="ow-btn ow-primary" data-model-open>进入三维建模</button>',
        command("finish","提交主管审图",true));
      else tools.push(btn("engUpload","上传技术资料"),command("finish","完成技术处理",true));
    }
    const title = tracking?"查看技术任务":reviewing?"审核图纸":receiving?labels[action]:dispatch?labels.assignTechnical:"订单技术交接";
    const form=openForm(order,receiving?action:"details",technicalTaskBody(order,task),{
      title,ref:task.id,submit:"确认接收",readOnly:!receiving,extra:tools.join("")
    });
    if (!form) return;
    const body=form.querySelector("[data-tech-body]");
    if (state==="active" && task.projects?.length && !tracking) form.querySelector('footer [data-ow="close"]').remove();
    formState.viewer=wireTechnicalTask(body,order,task,startLine);
    form.querySelector("[data-ow=engUpload]")?.addEventListener("click",()=>uploadForm(order,task.id));
    for (const command of form.querySelectorAll("[data-decision]"))
      command.onclick=()=>technicalPrompt(command.dataset.decision,order,task,body);
    form.querySelector('[data-tech-line][aria-pressed=true]')?.focus({preventScroll:true});
  }

  function processTask(order, key, ref, startLine) {
    const task = order.task || order.work.tasks.find(t=> t.id===ref || !ref &&
      (key==="supplement" ? t.state==="returned" : t.state==="verify" && (order.work.reviewer || t.issuer===order.work.actor)));
    if (!task) return;
    if (order.task && task.type==="handoff") return openTechnicalHandoff(order,task,false,startLine);
    const ctx = taskBody(order,task);
    const options = {ref:task.id};
    if (key === "supplement") return openForm(order,key, ctx+note("补件说明")+pickFiles(order,task),{...options,submit:"重新提交"});
    if (key === "verify") return openForm(order,key,ctx+note("验收意见"),{...options,submit:"验收通过",extra:btn("rework")});
    if (order.task && task.state === "waiting") return openForm(order,"take",ctx,{...options,submit:"接收任务"});
    if (order.task && task.state === "active") {
      const rectification = task.type === "issue";
      return openForm(order,"finish",ctx+note("办理结果或退回原因"),{...options, title:task.title,
        submit:rectification?"提交验收":"完成处理",extra:btn("return")});
    }
    openForm(order,"details",ctx,{...options,readOnly:true});
  }

  function mountFactoryQueue(host, taskId) {
    if (!host || !account || !taskId) return;
    let items = [];
    let pendingTask = taskId;
    host.hidden = true;
    async function refresh() {
      try {
        const result = await request(null,"?factory=1");
        if (!host.isConnected) return;
        items = result.items.filter(order=>order.task.id===taskId && order.task.state!=="done");
        host.hidden = false;
        host.innerHTML = items.length ? `<section class="ow-box ow-stack"><div class="ow-row"><h2>整改处理</h2>
          <button type="button" class="ow-btn" data-factory-refresh>刷新</button></div>
          ${items.map((order,index)=>`<div class="ow-row"><div><b>${esc(order.task.title)}</b>
          <small>${esc(order.id)} · ${esc(order.task.stateLabel)} · 期限 ${esc(order.task.deadline)}</small></div>
          ${order.task.state==="active"?`<button type="button" class="ow-btn" data-factory-file="${index}">上传资料</button>`:""}
          <button type="button" class="ow-btn" data-factory-item="${index}">${order.task.state==="waiting"?"查看并接收":order.task.state==="active"?"办理":"查看"}</button></div>`).join("")}</section>` : '<p role="status">该整改单已移出当前办理队列。</p>';
        const index = pendingTask ? items.findIndex(item=>item.task.id===pendingTask) : -1;
        if (index>=0) {
          pendingTask=null;
          host.querySelector(`[data-factory-item="${index}"]`)?.focus();
          host.scrollIntoView({block:"nearest"});
        }
      } catch {
        host.hidden=false;
        host.textContent="工厂整改待办暂时无法读取，请更新页面。";
      }
    }
    host.onclick = event => {
      const button = event.target.closest("button");
      if (!button || !host.contains(button)) return;
      event.stopPropagation();
      if (button.hasAttribute("data-factory-refresh")) return refresh();
      if (button.hasAttribute("data-factory-file")) {
        const order=items[Number(button.dataset.factoryFile)];
        if (order) uploadForm(order);
      } else if (button.hasAttribute("data-factory-item")) {
        const order=items[Number(button.dataset.factoryItem)];
        if (order) processTask(order,"details",order.task.id);
      }
    };
    refreshFactoryQueue = refresh;
    return refresh();
  }


  function openDrawingApproval(order, handoffs) {
    const rows=handoffs?.filter(row=>row.id===order.id && row.task.reviewOnly);
    if (!rows || rows.some(row=>row.work.version!==order.work.version ||
        row.task.projects?.some(project=>!project.checked || !project.results?.length))) {
      notify("审图资料未同步，请刷新后核对送审版本。");
      void api?.refresh?.();
      return;
    }
    if (rows.length) {
      const first=rows[0], unique=items=>Array.from(new Map(items.map(i=>[i.id,i])).values());
      const lines=rows.flatMap(row=>row.lines).sort((a,b)=>a.index-b.index);
      const attachments=order.work.technicalFiles || [], originals=rows.flatMap(row=>row.work.files);
      // Trial review needs the handoff's verified preview flag and revision. The
      // production summary of the same file contains only its ID and name.
      const files=unique(workspaceBase ? [...attachments,...originals] : [...originals,...attachments]);
      const task={...first.task,stateLabel:"待审核图纸",files:files.map(f=>f.id),lines:lines.map(l=>l.index),
        projects:rows.flatMap(row=>row.task.projects || []),questions:rows.flatMap(row=>row.task.questions || [])};
      const work={...order.work,files,events:rows.flatMap(row=>row.work.events)};
      return openTechnicalHandoff({...first,task,lines,work},task,true);
    }
    const materials = (order.work.technicalFiles || []).map(file=>
      `<a class="ow-link" href="${endpoint}?file=${encodeURIComponent(file.id)}" download>${esc(file.name)}</a>`).join(" ");
    const lines = (order.lines || []).map(line=>
      `<p>${[line.name,line.specification,line.drawingVersion].filter(Boolean).map(esc).join(" · ")}</p>`).join("");
    openForm(order,"approveDrawings",`<div class="ow-box ow-wide">${lines}${materials || "<p>暂无技术附件</p>"}</div>`+
      '<label class="ow-field ow-wide"><span>客户已确认图纸与 BOM</span><input type="checkbox" name="customerConfirmed" value="yes"></label>'+
      note("审核意见或退回原因","note","",false),
      {title:"审核图纸",submit:"审核通过",extra:btn("returnDrawings","退回修改")});
  }

  function engineering(host, publish) {
    if (account?.role !== "engineering") return;
    let tasks = [], reviews = [], productionTasks = [], complaints = [], supervisor = account.technicalSupervisor, failure = "", run = 0;
    const handoffs=new Map();
    const categories = {waiting:"pending", awaitingSupervisor:"assignment", awaitingAssignment:"assignment",
      active:"working", returned:"supplement", done:"done"};
    const reviewOps = order => order.work.ops.includes("approveDrawings");
    function update() {
      publish({supervisor, failure, rows:[...tasks, ...reviews, ...productionTasks, ...complaints]});
    }
    const stopVerifications = observeVerifications(records => {
      complaints = records.map(item => ({
        id: "complaint:" + item.id, reference: item.id, name: item.issue, customer: "", relatedOrder: item.orderId,
        status: "complaint", phase: "待客户确认", due: item.due || "",
        assignee: item.verification.personName, assignedToMe: true,
        open: () => void openComplaintVerification(item.id)
      }));
      update();
    });
    async function refresh() {
      const current = ++run;
      const [orders, assigned, complaintResult] = await Promise.allSettled([
        request(), fulfillment.assignedOrders(), refreshVerifications()
      ]);
      if (current !== run || !host.isConnected) return false;
      failure = orders.status==="rejected" || assigned.status==="rejected"
        || complaintResult.status==="rejected" || complaintResult.value===false
        ? "部分技术待办读取失败，请刷新重试。" : "";
      if (assigned.status === "fulfilled") {
        reviews = assigned.value.filter(reviewOps).map(order=>({
          id:"drawings:"+order.id, name:order.name, customer:order.customer, reference:order.id,
          status:"review", phase:"待审核图纸", due:order.work.drawingDeadline || "", assignedToMe:true,
          open:()=>openDrawingApproval(order,orders.status==="fulfilled" ? orders.value.items : null)
        }));
        productionTasks = assigned.value.flatMap(order => {
          const action = ["scheduleProduction","receiveProduction","step","receiveQuality","inspect","stock","recordMaterials"]
            .find(key => order.work.ops.includes(key));
          if (!action) return [];
          return [{id:"production:"+order.id, name:order.name, customer:order.customer, reference:order.id,
            status:"working", phase:order.currentNode, due:order.work.production?.end || order.due || "",
            assignedToMe:true, open:()=>fulfillment.handle(fulfillmentView(order),action)}];
        });
      }
      handoffs.clear();
      if (orders.status === "fulfilled") {
        const result = orders.value;
        supervisor = Boolean(result.supervisor || account.technicalSupervisor);
        tasks = [...result.items,...(result.supervising || [])].filter(item=>categories[item.task.state] && !item.task.reviewOnly).map(item=>{
          const task = item.task;
          const order = {...item,work:{...item.work,designers:result.designers || []}};
          if (task.type==="handoff") handoffs.set(task.id,order);
          const question=task.questions?.find(q=>q.canReview && q.status==="review");
          // An archived drawing stays read-only in the viewer, but belongs to
          // 办理记录 and must never raise the active 协同跟进 badge.
          const tracking=!!item.superviseOnly && !item.archived;
          return {id:task.id, tracking,reviewQuestion:!!question,name:task.commitmentDue ? task.title : item.name, customer:item.customer, reference:item.id,
            searchText:item.lines.flatMap(line=>[line.name,line.specification,line.drawingVersion]).join(" "),
            status:categories[task.state], phase:question ? "销售已回复 · 待复核" : projectSummary(task), due:task.drawingDeadline || task.deadline || "",
            assignedToMe:!tracking && (!task.person || task.person===account.id), assignee:task.personName,
            open:startLine=>{
              processTask(order,"details",task.id,startLine);
              if (task.type==="handoff") {
                if (question && !Number.isInteger(startLine) && formState?.order===order) formState.viewer?.focusQuestion(question);
                return;
              }
              if (task.state==="active") formState?.form.querySelector("footer")?.insertAdjacentHTML("afterbegin",
                btn("engUpload","上传技术资料"));
              formState?.form.querySelector("[data-ow=engUpload]")?.addEventListener("click",()=>uploadForm(order,task.id));
            }};
        });
      }
      update();
      const route=new URL(location.href);
      if (route.searchParams.get("view")==="dashboard" && route.searchParams.has("workLine") && !formState) {
        const linked=tasks.find(row=>row.reference===route.searchParams.get("workItem") && row.id===route.searchParams.get("workTask"));
        if (linked) {
          linked.open(Number(route.searchParams.get("workLine")));
          route.searchParams.delete("workLine");
          history.replaceState(history.state,"",route);
        }
      }
      return !failure;
    }
    const controller = {refresh, handoff:ref=>handoffs.get(ref), dispose:()=>{
      ++run;
      if (api === controller) api = undefined;
      stopVerifications();
      window.removeEventListener("focus",poll);
      clearInterval(interval);
    }};
    api = controller;
    const poll = () => { if (!formState && !document.hidden && !host.closest("[hidden]")) void refresh(); };
    window.addEventListener("focus",poll);
    const interval = setInterval(poll,15000);
    void refresh();
    return controller;
  }

  function engineeringReport(host) {
    host.innerHTML = `<section class="fo-card" aria-labelledby="technical-report-title">
      <header><h3 id="technical-report-title">订单出图报表</h3><button type="button" class="ow-btn">更新</button></header>
      <div aria-live="polite" data-technical-report>正在读取出图数据…</div>
    </section>`;
    const result = host.querySelector("[data-technical-report]");
    const reload = host.querySelector("button");
    async function loadReport() {
      reload.disabled = true;
      try {
        const {items,supervisor} = await request(null,"?technicalReport=1");
        const open = items.filter(item=>!item.finished);
        const overdue = open.filter(item=>drawingLate(item.deadline));
        const rows = items.map(item=>`<tr><th scope="row">${esc(item.order)}<small>${esc(item.name)}</small></th>
          <td>${esc(item.person)}</td><td>${esc(item.state)}</td>
          <td>${esc(drawingDate(item.deadline))}${!item.finished && drawingLate(item.deadline)?" · 逾期":""}</td>
          <td>${esc(date(item.finished))}</td></tr>`).join("");
        result.innerHTML = `<p>${supervisor?"本办理组":"我负责的"} · 在办 ${open.length} · 出图完成 ${items.length-open.length} · 逾期 ${overdue.length}</p>
          <div class="fo-table"><table><thead><tr><th>订单 / 项目</th><th>经办人</th><th>状态</th>
          <th>画图截止时间</th><th>完成时间</th></tr></thead><tbody>
          ${rows || '<tr><td colspan="5">暂无出图记录</td></tr>'}</tbody></table></div>`;
      } catch (error) {
        result.textContent = error.message;
        reportOrderError(result.textContent);
      } finally {
        reload.disabled = false;
      }
    }
    reload.onclick = loadReport;
    void loadReport();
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
  // The stand-alone handoff dialog also works without the quotation editor bundle.
  // Use the same frame and title-block criteria as drawing-orientation.ts. Keep
  // embedded rotation if there is no unambiguous lower right corner.
  async function sheetOrientation(page, signal) {
    const size=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:640/Math.max(size.width,size.height)});
    if (Math.min(viewport.width,viewport.height)<160 || signal.aborted) return 0;
    const canvas=document.createElement("canvas");
    const w=canvas.width=Math.ceil(viewport.width), h=canvas.height=Math.ceil(viewport.height);
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    const job=page.render({canvas,viewport,background:"white"});
    const cancel=()=>job.cancel();
    signal.addEventListener("abort",cancel,{once:true});
    try {
      await job.promise;
      if (signal.aborted) return 0;
      const pixels=ctx.getImageData(0,0,w,h).data;
      const ink=new Uint8Array(w*h);
      for (let i=0,p=0; i<ink.length; i++,p+=4)
        ink[i]=Number(Math.min(pixels[p],pixels[p+1],pixels[p+2])<232);
      const border=(start,across,along,distance,length)=>{
        for (let i=3;i<distance*.16;i++) {
          let hits=0;
          for (let j=0,p=start+i*across;j<length;j++,p+=along) hits+=ink[p];
          if (hits>=length*.60) return i;
        }
        return -1;
      };
      const gaps=[border(0,1,w,w,h),border((h-1)*w,-w,1,h,w),border(w-1,-1,w,w,h),border(0,w,1,h,w)];
      if (gaps.includes(-1)) return 0;
      const [left,bottom,right,top]=gaps, x=w-right-1, y=h-bottom-1;
      const short=Math.min(x-left,y-top);
      const [first,second]=[...gaps].sort((a,b)=>b-a);
      const binding=first-second>short*.04;
      const positions=[[y*w+x,-1,-w,x-left],[top*w+x,w,-1,y-top],
        [top*w+left,1,w,x-left],[y*w+left,-w,1,y-top]];
      const titles=positions.map(([origin,a,b,width],index)=>{
        if (binding && first!==gaps[index]) return false;
        function rules(dx,dy,depth,length,min) {
          let last=0,count=0,longest=0;
          for (let i=4;i<depth;i++) {
            let edge=0;
            for (let j=3;j<length && j-edge<=4;j++) if (ink[origin+i*dx+j*dy]) edge=j;
            if (edge<min) continue;
            if (i-last>2) count++;
            last=i;longest=Math.max(edge,longest);
          }
          return count>=(binding?2:3)?longest:0;
        }
        const rows=rules(b,a,short*.35,width*.65,width*.16);
        const columns=rules(a,b,width*.65,short*.35,short*.045);
        if (!columns || rows<Math.max(width*.24,columns*1.4)) return false;
        let strokes=0;
        const dx=Math.min(rows,width*.4),dy=Math.min(columns,short*.18);
        for (let r=4;r<dy;r++) for (let i=4,p=origin+r*b+i*a;i<dx;i++,p+=a)
          if (ink[p] && !ink[p-a] && !(ink[p+3*b] && ink[p-3*b])) strokes++;
        return strokes>dx*dy*.005;
      });
      return titles.filter(Boolean).length===1 ? titles.indexOf(true)*90 : 0;
    } finally {
      signal.removeEventListener("abort",cancel);
      canvas.width=canvas.height=0;
    }
  }

  async function loadDrawing(v,controller) {
    const assets = workspaceBase + "/api/selection/pdf-assets/";
    const response = await fetch(endpoint+"?file="+encodeURIComponent(v.file.id)+"&preview=1",
      {signal:controller.signal,cache:"no-store"});
    if (!response.ok) throw Error("读取失败");
    const blob = await response.blob();
    if (blob.type==="application/pdf" || /\.pdf$/i.test(v.file.name)) {
      const pdf = await import(assets+"build/pdf.min.mjs");
      if (controller.signal.aborted) return;
      pdf.GlobalWorkerOptions.workerSrc = assets+"build/pdf.worker.min.mjs";
      const data = new Uint8Array(await blob.arrayBuffer());
      if (controller.signal.aborted) return;
      v.loading = pdf.getDocument({data, useSystemFonts:true, cMapUrl:assets+"cmaps/",cMapPacked:true,
        standardFontDataUrl:assets+"standard_fonts/",iccUrl:assets+"iccs/",wasmUrl:assets+"wasm/"});
      v.pdf = await v.loading.promise;
      v.count = v.pdf.numPages;
    } else {
      v.image = await createImageBitmap(blob);
      if (controller.signal.aborted) v.image.close();
    }
  }
  // One original drawing. A selection stores relative page coordinates, never another public file.
  function sheetSlice(source, region, scale=1) {
    const width=source.width*region.w, height=source.height*region.h;
    const ratio=Math.min(scale,900/width,410/height);
    const thumb=document.createElement("canvas");
    thumb.width=Math.max(1,Math.ceil(width*ratio));
    thumb.height=Math.max(1,Math.ceil(height*ratio));
    thumb.getContext("2d").drawImage(source,source.width*region.x,source.height*region.y,
      width,height,0,0,thumb.width,thumb.height);
    return thumb.toDataURL("image/png");
  }

  async function drawingThumbnail(ref, region) {
    const embedded=formState?.order?.id===ref && formState.viewer?.slice?.(region);
    if (embedded) return embedded;
    const v={file:{id:region.fileId}}, controller=new AbortController();
    try {
      await loadDrawing(v,controller);
      const rotation=region.rotation;
      if (v.pdf) {
        const page=await v.pdf.getPage(region.page);
        const full=page.getViewport({scale:1,rotation});
        const w=full.width*region.w, h=full.height*region.h;
        const scale=Math.min(10,900/w,410/h);
        const thumb=document.createElement("canvas");
        thumb.width=Math.max(1,Math.ceil(w*scale));thumb.height=Math.max(1,Math.ceil(h*scale));
        await page.render({canvasContext:thumb.getContext("2d"),viewport:page.getViewport({scale,rotation}),
          transform:[1,0,0,1,-full.width*scale*region.x,-full.height*scale*region.y]}).promise;
        return thumb.toDataURL("image/png");
      }
      const img=v.image,side=rotation%180;
      const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d");
      const w=side?img.height:img.width,h=side?img.width:img.height;
      const scale=Math.min(1,900/(region.w*w),410/(region.h*h));
      canvas.width=Math.ceil(region.w*w*scale);canvas.height=Math.ceil(region.h*h*scale);
      ctx.scale(scale,scale);ctx.translate(w*(.5-region.x),h*(.5-region.y));
      ctx.rotate(rotation*Math.PI/180);ctx.drawImage(img,-img.width/2,-img.height/2);
      return canvas.toDataURL("image/png");
    } finally {
      controller.abort();void v.loading?.destroy();v.image?.close();
    }
  }

  // Keep document bytes and each view's position only for the lifetime of this task.
  function initTechnicalViewer(host, order, task, onCrop) {
    const files = new Map((order.work.files || []).filter(f=>task.files.includes(f.id)).map(f=>[f.id,f]));
    const shapes = {
      prev:"m15 6-6 6 6 6", next:"m9 6 6 6-6 6", out:"M5 12h14", in:"M5 12h14M12 5v14",
      fit:"M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M8 9h8v6H8z",
      crop:"M9 4H5v4m10-4h4v4m0 8v4h-4m-6 0H5v-4M2 12h20",
      rotate:"M4 11a8 8 0 1 1 2.4 7M4 5v6h6",
      expand:"M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6",
      shrink:"M4 10h6V4m4 0v6h6m0 4h-6v6m-4 0v-6H4",
      download:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"
    };
    const icon = key=>'<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+shapes[key]+'"/></svg>';
    const control = (key,name)=>'<button type="button" data-sheet="'+key+'" aria-label="'+name+'" title="'+name+'">'+icon(key)+'</button>';
    host.innerHTML = '<div class="ow-sheet-head"><b></b><small></small><a download aria-label="下载原图" title="下载原图">'+icon("download")+'</a>'+(onCrop?control("crop","框选图纸"):"")+control("expand","全屏预览")+'</div>'+
      '<div class="ow-sheet-area" tabindex="0" aria-label="图纸预览"><div></div><p role="status"></p></div>'+
      '<div class="ow-sheet-bar" role="toolbar" aria-label="图纸操作" hidden><span>'+control("prev","上一页")+'<output></output>'+control("next","下一页")+'</span>'+
      control("rotate","顺时针旋转")+control("out","缩小")+'<output></output>'+control("in","放大")+control("fit","适应窗口")+'</div>';
    const head = host.querySelector(".ow-sheet-head"), area = host.querySelector(".ow-sheet-area");
    const stage = area.firstElementChild, status = area.lastElementChild, bar = host.querySelector(".ow-sheet-bar");
    const pager = bar.firstElementChild, download = head.querySelector("a");
    const cache = new Map(), button = key=>host.querySelector('[data-sheet="'+key+'"]');
    const controller = new AbortController();
    let view, render, timer, revision = 0, closed = false, drag, frame, selecting=false, startPoint;
    const threadsHost=document.createElement("div");
    threadsHost.className="ow-sheet-threads";
    host.append(threadsHost);
    const threads=window.WorkbenchArcScope?.mountDrawingThreads?.(threadsHost);
    function showThreads() {
      const v=view;
      if (!v?.file.sourceLine || !v.sheet) {threadsHost.hidden=true;return;}
      threadsHost.hidden=false;
      threads?.render({scope:"order",file:v.file.id,page:v.page,angle:v.relativeAngle,sheet:v.sheet,viewport:area,
        disabled:selecting,go(n){
          if (v!==view || n<1 || n>v.count) return;
          v.mark=null;v.page=n;v.zoom=1;resetPosition(v);void paint();
        }});
    }
    const marker=document.createElement("div");
    marker.className="ow-region";marker.setAttribute("aria-hidden","true");
    function highlight(region){
      const canvas=stage.querySelector("canvas");
      if (!canvas || !region) { marker.remove();return; }
      const box=canvas.getBoundingClientRect(),outer=stage.getBoundingClientRect();
      Object.assign(marker.style,{left:box.left-outer.left+box.width*region.x+"px",
        top:box.top-outer.top+box.height*region.y+"px",width:box.width*region.w+"px",height:box.height*region.h+"px"});
      stage.append(marker);
    }
    function crop(enabled=true) {
      if(!onCrop || (enabled && button("crop").hidden)) return;
      selecting=enabled;startPoint=null;drag=null;
      area.classList.toggle("ow-selecting",enabled);
      showThreads();
      button("crop").setAttribute("aria-pressed",String(enabled));
      button("crop").title=enabled ? "拖动框选，Esc 取消" : "框选图纸";
      if(enabled) {highlight(null);area.focus({preventScroll:true});}
      else if (view) highlight(view.mark);
    }
    function locate(region) {
      if(!files.has(region.fileId)) return;
      show(region.fileId);
      if(!view) return;
      view.mark=region;view.page=region.page;view.center=true;
      view.zoom=Math.min(6,Math.max(1,.66/Math.max(region.w,region.h)));
      void paint();
    }
    function slice(region){
      const canvas=stage.querySelector("canvas");
      if (view && canvas && view.file.id===region.fileId && view.page===region.page &&
          view.rotation===region.rotation && !render) return sheetSlice(canvas,region);
    }
    function stop() {
      revision++; clearInterval(timer); cancelAnimationFrame(frame); render?.cancel(); render = null;
    }
    function remember() {
      if (view && stage.childElementCount && !stage.hidden) {
        view.left = area.scrollLeft; view.top = area.scrollTop;
      }
    }
    function resetPosition(v) { v.left = v.top = 0; }
    async function paint() {
      stop();
      const n = revision, v = view;
      if (!v || closed || !area.clientWidth || !area.clientHeight) return;
      const start = performance.now();
      const progress = ()=>{
        status.hidden=false;
        status.textContent = "读取图纸中 · "+((performance.now()-start)/1000).toFixed(1)+" 秒";
      };
      if (!stage.childElementCount) progress();
      timer=setInterval(progress,200);
      try {
        await v.ready;
        if (n!==revision) return;
        const page = v.pdf && await v.pdf.getPage(v.page);
        if (n!==revision) return;
        if (page && !v.turns.has(v.page))
          v.turns.set(v.page,sheetOrientation(page,controller.signal).catch(()=>0));
        const automatic=page ? await v.turns.get(v.page) : 0;
        if (n!==revision) return;
        const base=(page?.rotate || 0)+automatic;
        if(v.mark) v.angle=(v.mark.rotation-base+720)%360;
        const rotation = (base+v.angle)%360;
        const landscape = rotation%180!==0;
        const size = page ? page.getViewport({scale:1,rotation}) : {
          width:landscape?v.image.height:v.image.width, height:landscape?v.image.width:v.image.height};
        const fit = Math.max(.01,Math.min((area.clientWidth-20)/size.width,(area.clientHeight-20)/size.height));
        const w = size.width*fit*v.zoom, h = size.height*fit*v.zoom;
        const ratio = Math.min(Math.max(devicePixelRatio,1.55),2.5,Math.sqrt(11000000/(w*h)),8192/Math.max(w,h));
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(w*ratio); canvas.height = Math.ceil(h*ratio);
        canvas.style.width=w+"px";canvas.style.height=h+"px";
        canvas.setAttribute("aria-label",v.file.name+" 第 "+v.page+" 页");
        const ctx=canvas.getContext("2d",{alpha:false});
        if (page) {
          render = page.render({canvasContext:ctx,viewport:page.getViewport({scale:fit*v.zoom*ratio,rotation})});
          await render.promise;
          if (n!==revision) return;
          render=null;
        } else {
          ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(rotation*Math.PI/180);
          const iw=landscape?canvas.height:canvas.width,ih=landscape?canvas.width:canvas.height;
          ctx.drawImage(v.image,-iw/2,-ih/2,iw,ih);
        }
        status.hidden = true;
        stage.replaceChildren(canvas);
        v.rotation=rotation;
        v.relativeAngle=(rotation-(page?.rotate || 0)+360)%360;
        v.sheet=canvas;
        showThreads();
        highlight(v.mark);
        if(v.center && v.mark){
          v.left=canvas.offsetLeft+(v.mark.x+v.mark.w/2)*w-area.clientWidth/2;
          v.top=canvas.offsetTop+(v.mark.y+v.mark.h/2)*h-area.clientHeight/2;
          v.center=false;
        }
        bar.hidden=false; pager.hidden=v.count===1;
        pager.querySelector("output").textContent=v.page+" / "+v.count;
        bar.querySelector(":scope > output").textContent=Math.round(v.zoom*100)+"%";
        button("prev").disabled=v.page<=1;button("next").disabled=v.page>=v.count;
        button("in").disabled=v.zoom>=6;button("out").disabled=v.zoom<=.5;
        area.scrollLeft=v.left;area.scrollTop=v.top;
      } catch (error) {
        if (n!==revision) return;
        cache.delete(v.file.id);
        void v.loading?.destroy(); v.image?.close();
        view=null;stage.replaceChildren(); bar.hidden=true;
        threadsHost.hidden=true;
        status.hidden=false;status.textContent="图纸读取失败，可下载原图或";
        const retry=document.createElement("button");retry.type="button";retry.className="ow-link";
        retry.textContent="重试";retry.onclick=()=>show(v.file.id);status.append(retry);
      } finally {
        if (n===revision) clearInterval(timer);
      }
    }
    function show(id) {
      if (closed || (id && id===view?.file.id)) return;
      crop(false);remember();stop();view=null;stage.replaceChildren();bar.hidden=true;
      threadsHost.hidden=true;
      const file = files.get(id);
      head.querySelector("b").textContent=file?.name || "客户图纸";
      head.querySelector("small").textContent=file ? file.revision || "V"+file.version : "";
      download.hidden=!file;
      download.href=file?endpoint+"?file="+encodeURIComponent(file.id):"";
      status.hidden=false;
      if (!file || !file.preview) {
        status.textContent=file?"此格式暂不支持预览，请下载查看":"本产品暂无已关联图纸";return;
      }
      if (!cache.has(id)) {
        const v={file, page:1,count:1,angle:0,zoom:1,left:0,top:0,turns:new Map()};
        v.ready=loadDrawing(v,controller);v.ready.catch(()=>{});
        cache.set(id,v);
      }
      view=cache.get(id);void paint();
    }
    function zoom(to,x=area.clientWidth/2,y=area.clientHeight/2) {
      const v=view;
      if (!v) return;
      const k = Math.max(.5,Math.min(6,to))/v.zoom;
      if (k===1) return;
      v.zoom*=k;
      v.left=Math.max(0,(area.scrollLeft+x)*k-x);
      v.top=Math.max(0,(area.scrollTop+y)*k-y);
      cancelAnimationFrame(frame); frame=requestAnimationFrame(paint);
    }
    function expand() {
      remember();
      const wide=host.classList.toggle("ow-sheet-wide");
      const label=wide?"退出全屏":"全屏预览";
      button("expand").innerHTML=icon(wide?"shrink":"expand");
      button("expand").title=label; button("expand").setAttribute("aria-label",label);
      button("expand").focus({preventScroll:true});
    }
    const owner=host.closest("dialog");
    const cancelWide=e=>{
      if(selecting) {e.preventDefault();e.stopImmediatePropagation();crop(false);return;}
      if (!host.classList.contains("ow-sheet-wide")) return;
      e.preventDefault();e.stopImmediatePropagation();expand();
    };
    owner.addEventListener("cancel",cancelWide,{capture:true,signal:controller.signal});
    host.onclick=e=>{
      const key=e.target.closest("[data-sheet]")?.dataset.sheet;
      if (!key) return;
      if (key==="expand") return expand();
      if (key==="crop") return crop(!selecting);
      if (!view) return;
      if (key==="in" || key==="out") return zoom(view.zoom*(key==="in"?1.25:.8));
      view.mark=null;
      if (key==="rotate") view.angle=(view.angle+90)%360;
      if (key==="fit") view.zoom=1;
      if (key==="prev" || key==="next") view.page=Math.min(view.count,Math.max(1,view.page+(key==="prev"?-1:1)));
      resetPosition(view);void paint();
    };
    area.onwheel=e=>{
      if (!view || !stage.firstChild || !e.deltaY) return;
      if(startPoint){e.preventDefault();return;}
      e.preventDefault();
      const r=area.getBoundingClientRect();
      zoom(view.zoom*(e.deltaY>0 ? .9 : 1.1),e.clientX-r.left,e.clientY-r.top);
    };
    function selection(e){
      const a=startPoint,b=a.box;
      const x=Math.min(b.right,Math.max(b.left,e.clientX));
      const y=Math.min(b.bottom,Math.max(b.top,e.clientY));
      return {fileId:view.file.id,page:view.page,rotation:view.rotation,
        x:(Math.min(a.x,x)-b.left)/b.width,y:(Math.min(a.y,y)-b.top)/b.height,
        w:Math.abs(a.x-x)/b.width,h:Math.abs(a.y-y)/b.height};
    }
    area.onpointerdown=e=>{
      if (e.button || !e.isPrimary || !e.target.closest("canvas")) return;
      e.preventDefault();area.setPointerCapture(e.pointerId);
      if(selecting){
        if (render || !view) return;
        startPoint={x:e.clientX,y:e.clientY,box:e.target.getBoundingClientRect(),rev:revision};
      } else drag={x:e.clientX+area.scrollLeft,y:e.clientY+area.scrollTop};
    };
    area.onpointermove=e=>{
      if(startPoint && e.isPrimary) highlight(selection(e));
      else if (drag) {area.scrollLeft=drag.x-e.clientX;area.scrollTop=drag.y-e.clientY;}
    };
    area.onpointerup=e=>{
      if(!startPoint || !e.isPrimary || !view) return;
      const region=selection(e), origin=startPoint;
      startPoint=null;
      if (origin.rev!==revision || region.w*origin.box.width<6 || region.h*origin.box.height<6) {
        highlight(null);return;
      }
      const thumb=slice(region);
      view.mark=region;
      crop(false);
      if(host.classList.contains("ow-sheet-wide")) expand();
      onCrop(region,thumb);
    };
    area.onlostpointercapture=()=>{drag=null;if(startPoint)crop(false);};
    const observer=new ResizeObserver(()=>{if (view) {remember();void paint();}});
    observer.observe(area);
    return {show,locate,crop,slice,allowCrop(enabled){
      if (onCrop) button("crop").hidden=!enabled || !view;
    },destroy(){
      closed=true;stop();observer.disconnect();controller.abort();
      threads?.dispose();
      for (const v of cache.values()) {void v.loading?.destroy();v.image?.close();}
      cache.clear();
    }};
  }

  function fileLinks(files) {
    return files.map(f=>{
      const url = endpoint+"?file="+encodeURIComponent(f.id);
      return `<div class="ow-row ow-file"><div>${esc(f.name)} · ${esc(f.revision || "V"+f.version)}${f.current?"":" （历史）"}
        <small>${esc(f.by)}　${date(f.at)} · ${Math.max(1,Math.round(f.size/1024))} KB</small></div>
        ${f.preview ? `<button class="ow-link" type="button" data-ow-preview="${esc(f.id)}">预览</button>` : ""}
        <a class="ow-link" href="${url}" download>下载</a></div>`;
    }).join("");
  }
  // Sales may open the technical file from the sales-side supplement form.
  // Keep its partially written explanation and the parent dialog intact.
  document.addEventListener("click",event=>{
    const id=event.target.closest("[data-ow-preview]")?.dataset.owPreview;
    const order=formState?.order || current;
    if (!id || !order?.work?.files?.some(f=>f.id===id && f.preview)) return;
    openSheet(order,id);
  });
  function openSheet(order,id,region) {
    const modal=document.createElement("dialog");
    modal.className="ow-dialog ow-sheet-modal arc-workbench-theme";
    modal.setAttribute("aria-label","附件预览");
    modal.innerHTML='<div data-tech-viewer></div><button type="button" class="ow-close" aria-label="关闭预览">×</button>';
    document.body.append(modal);
    modal.showModal();
    const preview=initTechnicalViewer(modal.firstElementChild,order,{files:[id]});
    modal.lastElementChild.onclick=()=>modal.close();
    modal.onclose=()=>{preview.destroy();modal.remove();};
    if (region) preview.locate(region);
    else preview.show(id);
  }
  window.addEventListener("nodo:order-region",event=>{
    const target=event.detail;
    if(!target?.region || formState?.viewer?.locate(target)) return;
    const id=target.region.fileId;
    // The attachment endpoint checks the current actor and current assignment on every read.
    openSheet({id:target.ref,work:{files:[{id,name:"图纸定位",preview:true,revision:"第 "+target.region.page+" 页"}]}},id,target.region);
  });
  let busyQuestion=false;
  window.NodoOrderDiscussion = {
    thumbnail:drawingThumbnail,
    async submit(id,version,action,values,nonce){
      if(pending || busyQuestion) throw Error("正在处理上一项操作，请稍后重试。");
      busyQuestion=true;
      try {
        await request({...values,id,actor:account.id,version,action,nonce});
        await api?.refresh?.().catch(()=>false);
        if (formState?.order?.id===id) formState.viewer?.update(api?.handoff?.(formState.ref));
      } finally {busyQuestion=false;}
    }
  };
  window.addEventListener("nodo:order-activity",event=>{
    const {ref,version}=event.detail;
    if(!formState?.viewer || formState.order.id!==ref || formState.order.work.version===version || busyQuestion) return;
    const opened=formState;
    api?.refresh?.().then(()=>{
      if(formState===opened) opened.viewer.update(api.handoff?.(opened.ref));
    }).catch(()=>{});
  });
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
    const comments = w.comments || [];
    const events = [...(w.events || []), ...(w.sourceEvents || [])].sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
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
    if (trigger.dataset.chatKind==="handoff" && formState?.form.contains(trigger) && dialog.classList.contains("ow-technical")) {
      closeForm();
      return;
    }
    const key = trigger.dataset.ow, ref = trigger.dataset.ref;
    if (formState && !dialog.open && !formState.form.contains(trigger) && !closeForm()) {
      e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (!key || trigger.closest(".ow-engineering")) return;
    e.stopPropagation();
    if (key==="close") return closeForm();
    if (["denyChange","reject","return","rework","returnDrawings"].includes(key)) return sendForm(key);
    const order = current;
    if (!order || api?.selected?.() !== order.id) return;
    if (key==="engineeringCost") return engineeringCost(order,trigger.dataset.project,trigger.dataset.version);
    if (key==="stage" || key==="records") return records(order,ref);
    if (key==="files") return api.tab("updates");
    if (key==="comment") return comment(order,ref);
    if (key==="upload") return uploadForm(order);
    if (key==="mark") return save(order,"mark",{}).catch(err=>{ notify(err.message); reportOrderError(err.message); });
    if (key==="issue") return issue(order);
    if (key==="decideEngineering") return engineeringDecision(order,ref,trigger.dataset.project,trigger.dataset.version,
      trigger.dataset.changeId,trigger.dataset.stage);
    if (["details","verify","supplement"].includes(key)) return processTask(order,key,ref);
    if (["submit","review","decide"].includes(key)) return reviewForm(order,key);
    editing(order,key);
  },true);

  function reviewRound(work) {
    return work.change ? "change:" + work.change.at : String(work.round || work.submittedAt || 1);
  }

  function todos(orders) {
    return (orders || []).flatMap(order=>(order.work?.todos || []).map(item=>{
      const href = new URL(location.pathname,location.href);
      href.searchParams.set("project",order.id);
      href.searchParams.set("orderTask",item.key);
      const work = order.work, review = item.key === "review";
      const returned = item.key === "order" && work.phase === "returned";
      if (review || returned) href.searchParams.set("reviewRound", reviewRound(work));
      const started = review ? work.change?.at || work.submittedAt : returned ? work.reviewed?.at : null;
      const updated = started || item.at || order.confirmedOn, deadline = item.deadline;
      const slot = review || returned ? item.key + ":" + reviewRound(work) : item.uid || item.key;
      const waitingFor = review && !item.approval && order.currentOwner !== work.actor && order.currentOwner;
      const reviewer = waitingFor && work.sales?.find(person => person.id === waitingFor);
      return {id:"order:"+order.id+":"+slot, orderTask:review || returned ? item.key : item.uid || item.key,
        docCode:order.id, title:item.label, customer:order.customer,
        context:order.name, module:"订单管理",category:"订单",activity:item.approval?"approval":"order",
        label:item.label,tone:deadline && deadline<today() ? "amber":"blue",
        updated,updatedAt:Date.parse(updated)||0,deadlineAt:deadline ? Date.parse(deadline+"T23:59:00+08:00"):undefined,
        date:date(updated), assignee:waitingFor || item.person,owner:reviewer?.name || item.personName,next:item.note || item.label,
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
    const route = new URLSearchParams(location.search), key = route.get("orderTask");
    if (!key) { lastLocation = ""; return; }
    const target = location.href;
    if (lastLocation === target || route.get("project") !== order.id) return;
    lastLocation = target;
    requestAnimationFrame(() => {
      if (location.href !== target || api.selected() !== order.id) return;
      if (fulfillment.locate(key)) return;
      if (key === "comments") {
        api.side("comments");
        const comment = document.querySelector("[data-unread=true]");
        comment?.scrollIntoView({block:"nearest"});
      } else if (key === "engineering-change") {
        api.tab("execution");
        if (!formState && !pending)
          engineeringDecision(order,route.get("ref"),route.get("projectId"),route.get("draftVersion"),
            route.get("changeId"),route.get("stage"));
      } else if (key === "order-question") {
        const ref=route.get("ref"),id=route.get("question");
        const task=order.work.tasks?.find(t=>t.id===ref && t.type==="handoff");
        const issue=task?.questions?.find(q=>q.id===id);
        if (account?.messages && issue) chatEvent({ref:order.id,task:ref,line:issue.line,question:id});
        else if (task) processTask(order,"details",ref);
      } else if (key === "supplement" || key === "technical-info") {
        api.tab("execution");
        const ref = route.get("ref");
        const task = order.work.tasks?.find(t=>t.id===ref && t.type==="handoff");
        if (!task || pending || formState) return;
        const supply = key === "supplement" && task.state === "returned" && order.work.actions.includes("supplement");
        processTask(order, supply ? "supplement" : "details", ref);
      } else if (key === "edit-returned" && order.work.phase === "returned" && order.work.actions.includes("edit")) {
        if (route.has("reviewRound") && route.get("reviewRound") !== reviewRound(order.work)) return api.tab("overview");
        edit(order);
      } else if (key === "approval-result" || key === "review") {
        api.tab("overview");
        const work = order.work;
        const action = work.change ? "decide" : work.phase === "review" ? "review" : "";
        if (key !== "review" || !action || !work.actions?.includes(action) || work.active === false ||
            order.cancelled || pending || formState) return;
        if (route.has("reviewRound") && route.get("reviewRound") !== reviewRound(work)) {
          notify("这轮审批已结束，请核对最新提交。");
          return;
        }
        reviewForm(order, action);
      }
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
    let polling = false;
    const poll = () => {
      if (document.hidden || pending || formState || polling) return;
      const route = new URLSearchParams(location.search);
      if (!api.watchOrderReviews && !document.querySelector("#home-workbench-todos")?.getClientRects().length &&
          route.get("queue")!=="approval") return;
      if (api.watchOrderReviews && (document.querySelector("dialog[open], [role=dialog][aria-modal=true]") ||
          document.activeElement?.matches("input, textarea, select, [contenteditable=true]"))) return;
      polling = true;
      Promise.resolve().then(() => api.refresh()).catch(()=>{}).finally(() => { polling = false; });
    };
    window.addEventListener("focus",poll);
    document.addEventListener("visibilitychange",poll);
    setInterval(poll,5000);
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
  window.NodoOrders = {notify,contractCode,fulfillment,connect,approvals,save,detail,engineering,engineeringReport,todos,locate,observeVerifications,factoryTasks:()=>request(null,"?factory=1"),
    rectify:issue,rescheduleDue,reset:()=>{lastLocation="";}};
})();
