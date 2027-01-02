"use strict";

function showSalesError(message) {
  const dialog = document.getElementById("sales-error-dialog");
  if (!dialog || !message) return;
  dialog.querySelector("p").textContent = message;
  if (dialog.open) return;
  // A parent form can hide sibling nodes from assistive technology.
  dialog.removeAttribute("aria-hidden");
  dialog.showModal();
}

const approvedQuoteExample = {
  id: "S00043", customer: "青汀成套", subject: "AE-202 光伏配电柜增补", stage: "approved",
  product: "AE-202 双门柜", version: "V2", quantity: 8, unitPrice: 5360, specification: "1200 × 350 × 900 mm",
  drawing: { file: "AE-202-B1.pdf", revision: "B1" }, updated: "2026-12-03T10:42:00"
};

const salesQuoteSteps = ["选型配置", "调价", "报价单", "审核", "报价中", "合同单", "订单"];
const salesDayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });

function isEmptySalesDraft(quote) {
  return quote?.intake?.kind === "quote" && ["selection", "costing"].includes(quote.stage)
    && !quote.selection?.review && !quote.selection?.draftQuoteGenerated
    && (quote.selection?.lines ?? quote.intake.lines)?.length === 0;
}

function quoteDraftStep(quote) {
  const selection = quote?.selection;
  const lines = selection?.lines ?? [];
  const sheet = selection?.draftQuoteGenerated;
  if (sheet) {
    const keys = new Set(selection.draftQuoteOutput?.batchLineKeys);
    const issued = keys.size ? lines.filter(line => keys.has(line.key)) : lines;
    const omitted = keys.size ? lines.filter(line => !keys.has(line.key)) : [];
    const match = (refs, rows) => refs.length === rows.length && refs.every((ref, index) =>
      ref.key === rows[index].key && ref.revision === rows[index].revision);
    if ((!sheet.lines || match(sheet.lines, issued)) && match(sheet.pendingLines ?? [], omitted) &&
        (sheet.outputRevision ?? 0) === (selection.draftQuoteOutput?.revision ?? 0)) return 2;
  }
  const active = lines.filter(line => !line.quoteDisposition);
  return active.length && active.every(line => line.status === "confirmed") ? 1 : 0;
}

// Keep the complete identifier for lookups and issued documents.
function salesContractCode(id) {
  return window.WorkbenchArcScope.contractCode(id);
}

function salesDocumentPath(step, quoteCode, version, order) {
  const orderId = order?.id || version?.salesOrderId;
  if (step === 6 && orderId) return { kind: "订单", code: orderId };
  if (step === 5 && version?.contractId) return { kind: "合同", code: salesContractCode(version.contractId), full: version.contractId };
  return { kind: "销售报价", code: quoteCode };
}

function getSalesQuoteFlow(stage, quote, page, linkedOrder = false) {
  const direct = quote?.selection?.directFlow;
  if (direct) {
    const steps = ["选型配置", "调价", ...(direct.kind === "contract" ? ["合同单", "订单"] : ["订单"])];
    const current = page === 1 ? 1 : 0;
    return { steps, current, completed: current };
  }
  const version = quote?.approved;
  const current = linkedOrder || version?.salesOrderId ? 6
    : version?.contractId ? 5
    : stage === "approval" ? 3
    : version || ["approved", "sent"].includes(stage) ? 4
    : page ?? (stage === "revision" ? 0 : quoteDraftStep(quote));
  return { steps: salesQuoteSteps, current, completed: current };
}

// An order created directly starts at 订单. Only a quote-backed order has quote history.
const quoteHistorySteps = ["selection", "pricing", "sheet", "approval", "followup", "contract"];

function contractHistoryLabels(record) {
  if (record?.selectionId) return salesQuoteSteps.slice(0, 2);
  return !record || record.origin === "direct" ? [] : salesQuoteSteps.slice(0, 5);
}

function orderProgress(order) {
  const stages = ["销售", "技术", "生产", "质量", "发货", "开票"];
  const phases = ["sales", "technical", "production", "quality", "delivery", "closed"];
  const shipped = order.delivery?.complete || order.stage === "closed";
  const billed = order.finance?.invoiceStatus === "已开票";
  const index = shipped ? 5 : Math.max(0, phases.indexOf(order.stage));
  return {
    current: shipped && billed ? null : stages[index],
    completed: stages.filter((_, i) => i < index || (i === 5 && billed)),
  };
}

function salesStepHelp(label, message) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sales-step-help";
  button.textContent = label;
  button.setAttribute("aria-label", label + "，查看进入条件");
  button.onclick = () => showSalesError(message);
  return button;
}

function blockedSalesStep(step, reached, hasProducts, journey = false) {
  if (step <= reached) return "";
  if (journey) return [
    hasProducts ? "请先完成产品选型，点击「保存并计算」。" : "先添加产品，选型后点「保存并计算」。",
    "完成价格调整，保存并计算后即可预览报价。", "核对报价单并提交后即可进入内部审核。",
    "内部审核通过后即可跟进报价。", "客户确认后，在报价跟进中生成合同。", "在销售合同中生成订单后即可查看。"
  ][reached] || "";
  if (!reached) return hasProducts ? "请在选型配置中完成至少一个产品的「保存并计算」，再进入调价。"
    : "请先添加产品，完成选型配置并点击「保存并计算」。";
  return ["", "请在调价页保存并计算，再点击「生成报价单」。", "请在报价单页确认并提交审核。",
    "请等待报价审核通过。", "客户确认报价后，请在报价中生成合同。", "请先在合同单中生成销售订单。"][reached] || "";
}

function reachedQuoteStep(stage, controls, canOpenRevision = false) {
  if (stage >= 3) return stage;
  if (controls?.draftOutput?.currentSheet || controls?.revisionSheet || canOpenRevision) return 2;
  return controls?.canCheck ? Math.max(stage, 1) : stage;
}

// The seven-step quote uses presentation labels only. Home, direct orders and
// contract history continue to use their own stage names and permission checks.
const quoteJourneyLabels = ["产品选型", "价格调整", "报价预览", "内部审核", "报价跟进", "销售合同", "销售订单"];

function mountQuoteJourney(rail, reduce) {
  const nav = rail.parentElement;
  const byline = nav.querySelector(".quote-status-meta");
  const lens = nav.querySelector(".quote-crystal");
  const tip = nav.querySelector("#quote-step-tip");
  let selected = -1, documentId, glide, gleam, anchor, delay, fade;
  let x, y, tx, ty, last = 0, frame = 0;

  function hideTip() {
    clearTimeout(delay);
    clearTimeout(fade);
    delay = fade = null;
    anchor?.removeAttribute("aria-describedby");
    anchor = null;
    tip.hidden = true;
  }

  function showTip(button, duration) {
    hideTip();
    if (!rail.offsetWidth || !rail.contains(button)) return;
    anchor = button;
    button.setAttribute("aria-describedby", tip.id);
    tip.firstElementChild.textContent = button.dataset.heading;
    tip.lastElementChild.textContent = button.dataset.hint;
    tip.hidden = false;
    const box = nav.getBoundingClientRect(), item = button.getBoundingClientRect();
    const left = item.x - box.x + (item.width - tip.offsetWidth) / 2;
    tip.style.left = Math.round(Math.max(0, Math.min(left, box.width - tip.offsetWidth))) + "px";
    if (duration) fade = setTimeout(hideTip, duration);
  }

  function waitForTip(button, ms) {
    hideTip();
    delay = setTimeout(() => showTip(button), ms);
  }

  function land() {
    glide?.cancel();
    gleam?.cancel();
    glide = gleam = null;
  }

  // Sample the in-flight position before cancelling, including reversals.
  function align(animate) {
    if (selected < 0 || !rail.offsetWidth) return;
    const item = rail.children[selected].getBoundingClientRect();
    // The 98px desktop step holds an 84px lens. Give space back to the
    // label on narrow rails, keeping hover and selection on the same edges.
    const pad = Math.max(1, Math.min((item.width - 80) / 2, 7 + (item.width - 98) * .32));
    const left = nav.getBoundingClientRect().left, box = lens.getBoundingClientRect();
    const offset = item.left - left + pad, width = item.width - 2 * pad;
    const from = box.left - left + (box.width - width) / 2, delta = offset - from;
    if (!animate && lens.style.width === width + "px" && lens.dataset.offset === String(offset)) return;
    land();
    lens.dataset.offset = String(offset);
    rail.style.setProperty("--cell", item.width + "px");
    rail.style.setProperty("--pad", pad + "px");
    lens.style.width = width + "px";
    const position = (at, sx = 1, sy = 1) => "translate3d(" + at + "px,0,0) scale(" + sx + "," + sy + ")";
    lens.style.transform = position(offset);
    if (!animate || reduce.matches || !box.width || Math.abs(delta) < .4) return;
    const dir = Math.sign(delta), steps = Math.abs(delta) / item.width;
    const bump = dir * Math.min(3, width * .03, .85 + steps * .7);
    const elasticity = Math.min(.095, .048 + .012 * steps);
    const duration = Math.round(350 * Math.min(1.18, .91 + .045 * steps));
    glide = lens.animate([
      { offset: 0, transform: position(from, Math.min(1.07, box.width / width), .985), easing: "cubic-bezier(.3,.05,.55,.95)" },
      { offset: .14, transform: position(from + delta * .048, .985, .959), easing: "cubic-bezier(.28,.19,.72,.64)" },
      { offset: .38, transform: position(from + delta * .57, 1 + elasticity, .965), easing: "cubic-bezier(.18,.58,.47,1)" },
      { offset: .706, transform: position(offset + bump, 1.006, 1.018), easing: "cubic-bezier(.31,0,.32,1)" },
      { offset: 1, transform: position(offset) }
    ], { duration });
    gleam = lens.firstElementChild.animate([
      { transform: "translateX(" + -dir * 83 + "%)", opacity: 0 },
      { offset: .36, opacity: .82 }, { offset: .72, opacity: .58 },
      { transform: "translateX(" + dir * 80 + "%)", opacity: 0 }
    ], { duration: Math.round(duration * 1.025), easing: "cubic-bezier(.29,.05,.33,1)" });
  }

  function dim() {
    cancelAnimationFrame(frame);
    frame = last = 0;
    nav.classList.remove("tracking");
  }

  function glint(time) {
    frame = 0;
    if (reduce.matches || selected < 0 || !rail.offsetWidth) return dim();
    const strength = last ? 1 - Math.exp(-Math.min(52, time - last) / 29) : 1;
    x += (tx - x) * strength;
    y += (ty - y) * strength;
    last = time;
    const bounds = rail.getBoundingClientRect(), glass = lens.getBoundingClientRect();
    const local = (x + bounds.left - glass.left) / glass.width;
    rail.style.setProperty("--sx", x.toFixed(2) + "px");
    rail.style.setProperty("--sy", y.toFixed(2) + "px");
    lens.style.setProperty("--lens-x", Math.round(Math.max(.05, Math.min(.95, local)) * 100) + "%");
    lens.style.setProperty("--lens-y", Math.round(y / bounds.height * 90) + "%");
    lens.style.setProperty("--near", Math.max(0, 1 - Math.abs(local - .5) * .84).toFixed(3));
    if (Math.abs(tx - x) + Math.abs(ty - y) > .25 || glide?.playState === "running") frame = requestAnimationFrame(glint);
  }

  function track(event) {
    if (selected < 0 || reduce.matches || event.pointerType === "touch") return;
    const bounds = rail.getBoundingClientRect();
    tx = event.clientX - bounds.left;
    ty = event.clientY - bounds.top;
    if (!last) {
      x = tx;
      y = ty;
      nav.classList.add("tracking");
    }
    if (!frame) frame = requestAnimationFrame(glint);
  }

  rail.addEventListener("pointermove", track);
  rail.addEventListener("pointerenter", track);
  rail.addEventListener("pointerleave", dim);
  rail.addEventListener("pointercancel", dim);
  rail.addEventListener("keydown", event => {
    if (selected < 0) return;
    const buttons = [...rail.querySelectorAll("button")], i = buttons.indexOf(event.target);
    const next = { ArrowRight: (i + 1) % buttons.length, ArrowLeft: (i + buttons.length - 1) % buttons.length,
      Home: 0, End: buttons.length - 1 }[event.key];
    if (i < 0 || !Number.isInteger(next)) return;
    event.preventDefault();
    event.stopPropagation();
    buttons[next].focus({ preventScroll: true });
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && (anchor || delay)) {
      hideTip();
      event.stopPropagation();
    }
  }, true);
  document.addEventListener("pointerdown", event => {
    if (!nav.contains(event.target)) hideTip();
  });
  reduce.addEventListener("change", () => {
    if (reduce.matches) { land(); dim(); }
  });
  new ResizeObserver(() => {
    if (selected < 0) return;
    hideTip();
    if (!rail.offsetWidth) { land(); dim(); }
    else align(false);
  }).observe(rail);

  return function paint(quote, items, index, reached, hints, returned) {
    const previousFocus = documentId === quote.id ? [...rail.children].findIndex(li => li.contains(document.activeElement)) : -1;
    const active = Boolean(hints);
    const move = active && documentId === quote.id && selected >= 0 && selected !== index;
    hideTip();
    nav.classList.toggle("quote-journey", active);
    nav.classList.toggle("quote-status-strip", !active);
    byline.className = active ? "quote-byline" : "quote-status-meta";
    lens.hidden = !active;
    selected = active ? index : -1;
    documentId = quote.id;
    if (active) {
      items.forEach((li, i) => {
        const label = quoteJourneyLabels[i], isReturn = returned && i === 3;
        const phase = i < reached ? "done" : i === reached ? "reached" : isReturn ? "returned" : "waiting";
        li.dataset.phase = phase;
        const action = li.querySelector("button");
        const button = action || document.createElement("button");
        button.type = "button";
        if (!action) {
          button.className = "sales-step-help";
          button.setAttribute("aria-label", label + (phase === "waiting" ? "，查看进入条件" : "，查看环节说明"));
        }
        const word = document.createElement("span"), bead = document.createElement("span");
        word.className = "quote-word";
        bead.className = "quote-bead";
        bead.setAttribute("aria-hidden", "true");
        word.append(bead, label);
        button.replaceChildren(word);
        if (!action) li.replaceChildren(button);
        const state = { done: "已完成", reached: "当前环节", waiting: "待解锁", returned: "审核退回" }[phase];
        button.dataset.heading = label + " · " + state;
        button.dataset.hint = hints[i];
        button.addEventListener("pointerenter", e => { if (e.pointerType !== "touch") waitForTip(button, 720); });
        button.addEventListener("pointerleave", hideTip);
        button.addEventListener("pointercancel", hideTip);
        button.addEventListener("focus", () => { if (button.matches(":focus-visible")) waitForTip(button, 180); });
        button.addEventListener("blur", hideTip);
        button.addEventListener("click", () => {
          if (action || (i === index && anchor === button)) hideTip();
          else showTip(button, isReturn ? 3800 : 3000);
        }, true);
      });
    } else { land(); dim(); }
    rail.replaceChildren(...items);
    if (active) {
      align(move);
      if (move && nav.classList.contains("tracking")) {
        if (!frame) frame = requestAnimationFrame(glint);
      }
      if (previousFocus >= 0) items[previousFocus]?.querySelector("button")?.focus({ preventScroll: true });
    }
  };
}

function legacyAEQuote(quote) {
  return Boolean(quote?.versionId ? quote.approved?.legacyAEQuote : quote?.selection?.legacyAEQuote);
}

function salesRecordUrl(quote, lineKey, followup = false, historical = false) {
  const url = new URL("?role=sales", location.href);
  url.searchParams.set("quote", quote.id);
  const requestId = quote.requestId ?? quote.intake?.requestId;
  if (requestId) url.searchParams.set("rid", requestId);
  if (quote.versionId) {
    url.searchParams.set("version", quote.version);
    if (followup) url.hash = "customer-followup";
  } else {
    const line = lineKey ?? firstOpenLine(selectionLines(quote))?.key;
    if (line) url.searchParams.set("line", line);
    if (!lineKey && !historical && !quote.selection?.review && quoteDraftStep(quote) === 2)
      url.searchParams.set("quoteStep", "sheet");
  }
  url.searchParams.set("task", "current");
  if (historical || legacyAEQuote(quote)) url.searchParams.set("quoteHistory", "1");
  return url;
}


function openDocumentRelations(current, branches, facts) {
  const dialog = document.getElementById("sales-output-related-dialog");
  const node = (label, { value, href }) => {
    const element = document.createElement(href ? "a" : "div");
    element.className = "sales-related-node";
    if (href) element.href = href;
    const kind = document.createElement("span");
    kind.textContent = label;
    const name = document.createElement("strong");
    name.textContent = value;
    element.append(kind, name);
    return element;
  };
  dialog.querySelector("#sales-related-root").replaceChildren(node(current.label, current));
  dialog.querySelector("#sales-related-branches").replaceChildren(...branches.map(({ label, records }) => {
    const branch = document.createElement("div");
    branch.className = "sales-related-branch";
    branch.append(...records.map(record => node(label, record)));
    return branch;
  }));
  const list = dialog.querySelector("#sales-output-related-facts");
  list.replaceChildren();
  for (const [name, value, href] of facts) {
    if (!value) continue;
    const row = document.createElement("div");
    const label = document.createElement("dt");
    const detail = document.createElement("dd");
    label.textContent = name;
    if (href) {
      const link = document.createElement("a");
      link.href = href;
      link.textContent = value;
      detail.append(link);
    } else {
      detail.textContent = value;
    }
    row.append(label, detail);
    list.append(row);
  }
  dialog.showModal();
}

const documentPicker = document.getElementById("document-picker");
let documentPickerTrigger;
documentPicker.addEventListener("beforetoggle", event => {
  if (event.newState !== "closed") return;
  documentPickerTrigger?.setAttribute("aria-expanded", "false");
  documentPickerTrigger = null;
});

documentPicker.addEventListener("keydown", event => {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    const trigger = documentPickerTrigger;
    documentPicker.hidePopover();
    trigger?.focus({ preventScroll: true });
    return;
  }
  if (!documentPicker.hasAttribute("data-quote-switcher") ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const search = documentPicker.querySelector("input");
  const choice = "li:not([hidden]) > .document-picker-entry";
  if (event.key === "Enter" && event.target === search) {
    event.preventDefault();
    documentPicker.querySelector(choice)?.click();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const entries = [...documentPicker.querySelectorAll(choice)];
  if (!entries.length) return;
  const index = entries.indexOf(event.target);
  const next = event.key === "ArrowDown" ? entries[index + 1]
    : index < 0 ? entries.at(-1) : entries[index - 1];
  (next || search).focus({ preventScroll: true });
  next?.scrollIntoView({ block: "nearest" });
});

function setDocumentPicker(trigger, records, { disabled = false } = {}) {
  trigger.disabled = disabled || !records.length;
  trigger.onclick = () => {
    if (documentPicker.matches(":popover-open")) {
      const sameTrigger = documentPickerTrigger === trigger;
      documentPicker.hidePopover();
      if (sameTrigger) return;
    }
    const label = trigger.getAttribute("aria-label");
    const search = documentPicker.querySelector("input");
    const list = documentPicker.querySelector("ul");
    documentPicker.setAttribute("aria-label", label);
    search.setAttribute("aria-label", "搜索" + label.replace("列表", ""));
    search.value = "";
    const switching = trigger.matches(".quote-compact #quote-record-picker");
    documentPicker.toggleAttribute("data-quote-switcher", switching);

    const items = records.map(record => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.className = "document-picker-entry";
      link.href = record.href;
      if (record.current) link.setAttribute("aria-current", "page");
      const label = document.createElement("strong");
      label.textContent = record.code;
      const subject = document.createElement("span");
      subject.textContent = record.subject || "";
      link.append(label, subject);
      if (record.context) {
        const context = document.createElement("small");
        context.textContent = record.context;
        link.append(context);
      }
      if (switching) link.title = [record.code, record.subject, record.context].filter(Boolean).join(" · ");
      link.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        documentPicker.hidePopover();
        trigger.focus({ preventScroll: true });
        if (switching && record.current && !record.select) {
          // Keep the current product, unsaved edits and scroll position intact.
          event.preventDefault();
          return;
        }
        if (record.select) {
          event.preventDefault();
          record.select();
        }
      });
      item.append(link);
      return item;
    });
    const empty = document.createElement("li");
    empty.className = "document-picker-empty";
    empty.textContent = "没有匹配的记录";
    empty.hidden = true;
    empty.setAttribute("role", "status");
    list.replaceChildren(...items, empty);
    const searchable = items.map((item, i) =>
      [item.textContent, records[i].project].filter(Boolean).join(" ").toLowerCase());
    search.oninput = () => {
      const terms = search.value.trim().toLowerCase().split(/\s+/);
      let matches = 0;
      items.forEach((item, i) => {
        item.hidden = !terms.every(term => searchable[i].includes(term));
        if (!item.hidden) matches++;
      });
      empty.hidden = matches > 0;
      list.scrollTop = 0;
    };
    documentPickerTrigger = trigger;
    trigger.setAttribute("aria-expanded", "true");
    documentPicker.showPopover({ source: trigger });
    search.focus({ preventScroll: true });
    const current = list.querySelector('[aria-current="page"]');
    if (current) list.scrollTop = current.offsetTop - list.offsetTop - current.offsetHeight;
    else list.scrollTop = 0;
  };
}

function projectApprovedQuote(approved) {
  const first = approved.firstLine;
  const single = approved.lineCount === 1;
  return {
    id: approved.code, requestId: approved.quoteId, versionId: approved.id, version: approved.version,
    customer: approved.customer, subject: approved.subject, owner: approved.owner, ownerId: approved.ownerId,
    isTask: true, isExample: Boolean(approved.isExample),
    stage: approved.dispatch ? "sent" : "approved", updated: approved.dispatch?.occurredAt ?? approved.approvedAt,
    lastPendingUpdate: approved.approvedAt, issuedAt: approved.dispatch?.occurredAt,
    quantity: single ? first.quantity : null, unit: single ? first.unit : undefined,
    quantityLabel: single ? first.quantity + " " + first.unit : approved.lineCount + " 项明细",
    product: first.name, specification: first.specification, drawing: { file: first.drawing, revision: first.revision },
    unitPrice: single ? first.unitPriceCents / 100 : null, amountCents: approved.amountCents,
    material: approved.material, process: approved.process, validUntil: approved.validUntil,
    nextFollowup: approved.nextFollowup, customerOutcome: approved.customerOutcome, approved,
  };
}

function previewQuoteVersion(quote) {
  const approvedAt = quote.stage === "sent" ? "2026-11-27T11:00:00+08:00" : quote.updated + "+08:00";
  const requestId = "preview-" + quote.id;
  const amountCents = quote.quantity * quote.unitPrice * 100;
  const firstLine = {
    lineId: requestId + "-1", name: quote.product ?? quote.subject, specification: quote.specification,
    quantity: quote.quantity, unit: "件", unitPriceCents: quote.unitPrice * 100, amountCents,
    drawing: quote.drawing?.file ?? "", revision: quote.drawing?.revision ?? "", fileId: null
  };
  const dispatch = quote.stage === "sent"
    ? { occurredAt: quote.updated, channel: "wecom", recipient: "企业微信模拟会话" } : null;
  const nextFollowup = dispatch ? {
    id: requestId + "-followup", lineId: null, outcome: "received", note: "确认客户对本版报价的反馈。",
    nextAt: salesDayFormat.format(Date.now()) + "T23:59:00+08:00", recordedAt: "2026-12-09T15:00:00+08:00"
  } : null;
  const detail = {
    id: requestId + "-" + quote.version, quoteId: requestId, number: Number(quote.version.slice(1)),
    code: quote.id, version: quote.version, customer: quote.customer, subject: quote.subject,
    owner: quote.owner, ownerId: quote.ownerId, amountCents, validUntil: null,
    material: quote.material ?? "", process: quote.process ?? "",
    approvedAt, approvedBy: "销售主管", approvalRef: "DEMO-" + quote.id, firstLine, lineCount: 1,
    dispatch, nextFollowup, lines: [firstLine], followups: nextFollowup ? [nextFollowup] : []
  };
  const preview = window.WorkbenchArcScope.restoreQuoteSimulation?.(detail) ?? detail;
  return { ...projectApprovedQuote(preview), isExample: true, previewRecord: detail };
}

function salesQuoteAmount(quote) {
  if (quote.amountCents !== undefined) return quote.amountCents / 100;
  return quote.unitPrice === null || quote.quantity === null ? null : quote.unitPrice * quote.quantity;
}

function selectionLines(quote) {
  return quote.intake?.kind === "quote" && (quote.selection?.review || ["selection", "costing"].includes(quote.stage))
    ? quote.selection?.lines ?? quote.intake.lines : null;
}

function firstOpenLine(lines) {
  return lines?.find(line => !line.quoteDisposition && !["confirmed", "submitted"].includes(line.status))
    ?? lines?.find(line => !line.quoteDisposition) ?? lines?.[0];
}

function exampleRequestId(code) {
  return "f5e21d49-9249-4b4a-a90e-" + code.slice(1).padStart(12, "0");
}

// Preview-only cleanup of old browser drafts. Leave the underlying records accessible
// in the quote list, and never suppress a synced, assigned or ambiguous set of tasks.
function previewDraftTodos(tasks, ownerId, archive) {
  if (!ownerId || !archive || typeof archive.customer !== "string" || !archive.customer.trim() ||
      !Number.isSafeInteger(archive.count) || archive.count < 1) return tasks;
  const from = Date.parse(archive.from), until = Date.parse(archive.until);
  const matches = new Set(tasks.filter(task => {
    const entry = task.intake;
    if (!entry || entry.kind !== "quote" || entry.ownerId !== ownerId || entry.customer !== archive.customer ||
        task.stage !== "selection" || task.selection || task.version || entry.officialCode || task.id !== "待同步") return false;
    const created = Date.parse(entry.createdAt);
    return created >= from && created < until;
  }));
  return matches.size === archive.count ? tasks.filter(task => !matches.has(task)) : tasks;
}

function mountSalesWorkbench(recordPage, salesperson, formatAmount, onDraftCreated, onQuoteChanged, intakeOptions) {
  const supervisor = Boolean(intakeOptions.supervisor);
  const canReviewOwn = supervisor && intakeOptions.canReviewOwnQuote === true;
  const canUseSales = intakeOptions.canUseSales !== false;
  const ownsQuote = quote => Boolean(quote) &&
    (quote.selection?.ownerId ?? quote.intake?.ownerId ?? quote.ownerId ?? intakeOptions.ownerId) === intakeOptions.ownerId;
  const stages = {
    selection: {
      label: "待选型", taskTitle: "报价选型", group: "mine", tone: "amber",
      processor: salesperson, amountLabel: "对客报价",
      next: "核对原图、柜体规格和选配，保存选型后进入调价。"
    },
    costing: {
      label: "待核算", taskTitle: "报价核算", group: "internal", tone: "blue",
      processor: salesperson, amountLabel: "拟报价（含税）",
      next: "在「调价」页核对折扣和运费，再计算报价。"
    },
    approval: {
      label: "待批准", taskTitle: "报价审批进度", group: "internal", tone: "blue",
      processor: "批准岗", amountLabel: "拟报价（含税）",
      next: "批准岗核对本版报价、规格和图纸，批准后进入待发出。"
    },
    revision: {
      label: "待修改", group: "mine", tone: "amber", amountLabel: "拟报价（含税）"
    },
    approved: {
      label: "已批准待发出", taskTitle: "报价发出登记", group: "mine", tone: "green",
      processor: salesperson, amountLabel: "对客报价（含税）",
      next: "核对批准版与原图，发送后在原报价登记发出。"
    },
    sent: {
      label: "已发出", taskTitle: "报价发出记录", group: "followup", tone: "green",
      processor: salesperson, amountLabel: "对客报价（含税）",
      next: "报价已登记发出，跟进客户反馈。"
    }
  };

  const trackedQuote = { ...approvedQuoteExample, isTask: true };
  const quotes = canUseSales && !intakeOptions.office ? [
    {
      id: "S00041", customer: "栖岚集成", subject: "AE-202 园区配电柜", stage: "selection",
      product: "AE-202 双门柜", version: null, quantity: 4, unitPrice: null, specification: "1000 × 300 × 801 mm，待核对",
      drawing: { file: "AE-202-A0.pdf", revision: "A0" }, updated: "2026-12-03T09:18:00"
    },
    {
      id: "S00042", customer: "砚屿机电", subject: "AE-202 设备控制柜配套", stage: "approval",
      product: "AE-202 双门柜", version: "V1", quantity: 6, unitPrice: 4780, specification: "1000 × 350 × 850 mm",
      drawing: { file: "AE-202-A0.pdf", revision: "A0" }, updated: "2026-12-03T10:16:00"
    },
    trackedQuote,
    {
      id: "S00039", customer: "临湾成套", subject: "机架钣金件", stage: "sent",
      version: "V1", quantity: 32, unitPrice: 2700, specification: "M-240 · 2.0 mm",
      material: "Q235B 碳钢", process: "激光切割、折弯、喷粉",
      updated: "2026-11-27T15:30:00+08:00", validUntil: "2026-12-04T18:00:00+08:00"
    },
    {
      id: "S00040", customer: "森浦工控", subject: "变频器散热罩", stage: "sent",
      version: "V1", quantity: 40, unitPrice: 2800, specification: "VF-180 · 1.5 mm",
      material: "5052 铝板", process: "冲孔、折弯、阳极氧化",
      updated: "2026-11-28T16:10:00+08:00", validUntil: "2026-12-05T18:00:00+08:00"
    }
  ] : [];
  for (const example of quotes) {
    example.isExample = true;
    example.owner = "林予安";
    example.ownerId = "lin";
  }
  if (canUseSales && intakeOptions.allowQuoteSimulation) {
    for (const code of ["S00043", "S00039"]) {
      const index = quotes.findIndex(quote => quote.id === code);
      quotes[index] = previewQuoteVersion(quotes[index]);
    }
  }
  const deletedDrafts = new Set();
  let published = [];
  let publishedRun = 0;
  let publishedSignature = "";
  let quoteServiceUnavailable = !canUseSales;

  function workingQuotes() {
    return quotes.filter(quote => !quote.selection?.directFlow && !quote.selection?.hasOfficialVersion && (quote.selection?.draftVersion || !published.some(version =>
      quote.isExample ? version.id === quote.id : version.requestId === quote.intake?.requestId && quote.stage !== "selection"
    )));
  }

  function currentQuotes() {
    const latest = new Map();
    for (const version of published) {
      const existing = latest.get(version.requestId);
      if (!existing || version.approved.number > existing.approved.number) latest.set(version.requestId, version);
    }
    const working = workingQuotes();
    for (const item of working) if (item.selection?.draftVersion) latest.delete(item.selection.id);
    return [...latest.values(), ...working];
  }

  function currentSentQuotes() {
    return workbenchRecords([...published, ...workingQuotes()])
      .filter(quote => quote.stage === "sent" && salesQuoteAmount(quote) !== null)
      .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
      .map(quote => ({ ...quote, issuedAt: quote.updated }));
  }

  const quoteSheetTemplate = recordPage.querySelector("#sales-quote-sheet-template").content;
  window.addEventListener("nodo:sales-error", event => showSalesError(event.detail));
  document.addEventListener("invalid", event => {
    const input = event.target;
    if (!input.closest("#sales-record, .business-action-dialog, #ow-dialog, #order-record, #order-contract-dialog, #contract-review-dialog, .sel-dialog")) return;
    event.preventDefault();
    const dialog = document.getElementById("sales-error-dialog");
    if (!dialog || dialog.open) return;
    const label = input.labels?.[0]?.querySelector("span")?.textContent || input.getAttribute("aria-label") || input.placeholder;
    showSalesError((label ? label + "：" : "") + (input.validity.valueMissing ? "请填写必填项。" : input.validationMessage));
    dialog.addEventListener("close", () => input.focus(), { once: true });
  }, true);
  const workspaceTemplate = recordPage.querySelector("#sales-workspace-template").content;
  const recordBody = recordPage.querySelector("#sales-record-body");
  new ResizeObserver(() => {
    recordPage.style.setProperty("--sales-record-scrollbar", (recordBody.offsetWidth - recordBody.clientWidth) + "px");
  }).observe(recordBody);
  const recordContent = recordPage.querySelector("#sales-record-content");
  const recordCustomer = recordPage.querySelector("#sales-record-customer");
  const recordCustomerSeparator = recordPage.querySelector("[data-record-customer-separator]");
  const recordCode = recordPage.querySelector("#sales-record-code");
  const recordCopy = recordPage.querySelector("#sales-record-copy");
  const copyStatus = recordPage.querySelector("#sales-record-copy-status");
  const recordStage = recordPage.querySelector("#sales-record-stage");
  const recordLine = recordPage.querySelector("#sales-record-line");
  const discuss = recordPage.querySelector("#sales-output-discuss");
  const quoteInfo = recordPage.querySelector(".quote-info");
  const stepActions = recordPage.querySelector(".quote-step-actions");
  const outputBar = recordPage.querySelector("#sales-output-bar");
  const outputGenerate = recordPage.querySelector("#sales-output-generate");
  const outputCheckFreight = recordPage.querySelector("#sales-output-check-freight");

  const outputReview = recordPage.querySelector("#sales-output-review");
  const outputReviewButton = outputReview.querySelector("button");
  const reviewDetailsButton = recordPage.querySelector("#sales-review-details");
  const approveQuote = recordPage.querySelector("#sales-review-approve");
  const returnQuote = recordPage.querySelector("#sales-review-return");
  const approvalDialog = recordPage.querySelector("#sales-approval-dialog");
  let approvalAction;
  let approvalPending = false;
  const outputSaveReview = recordPage.querySelector("#sales-output-save-review");
  const outputProgress = recordPage.querySelector("#sales-output-progress");

  const outputHistory = recordPage.querySelector("#sales-output-history");
  const outputContract = recordPage.querySelector("#sales-output-contract");
  const outputOrder = recordPage.querySelector("#sales-output-order");

  const outputRelated = document.getElementById("sales-output-related-dialog");
  const outputClear = recordPage.querySelector("#sales-output-clear");
  const clearDialog = recordPage.querySelector("#sales-output-clear-dialog");
  const clearCancel = clearDialog.querySelector("#sales-output-clear-cancel");
  const clearConfirm = clearDialog.querySelector("#sales-output-clear-confirm");
  const clearStatus = clearDialog.querySelector("#sales-output-clear-status");
  let clearTarget;
  let clearingDraft = false;
  const outputRefresh = recordPage.querySelector("#sales-output-refresh");
  let lastOutputFeedback = "";
  const selectionItems = [...recordPage.querySelectorAll("[data-selection-action]")];
  const outputDocument = recordPage.querySelector("#sales-output-document");
  const outputBack = recordPage.querySelector("#sales-output-back");
  const outputSend = recordPage.querySelector("#sales-output-send");
  const outputSave = recordPage.querySelector("#sales-output-save");
  const outputCopy = recordPage.querySelector("#sales-output-copy");
  const outputSaveStatus = recordPage.querySelector("#sales-output-save-status");
  function showOutputFailure(message) {
    outputSaveStatus.textContent = message;
    showSalesError(message);
  }
  const outputPrint = recordPage.querySelector("#sales-output-print");
  const outputExport = recordPage.querySelector("#sales-output-export");
  const outputNatureDialog = recordPage.querySelector("#sales-output-nature");
  const outputNatureForm = outputNatureDialog?.querySelector("form");
  const outputNatureMessage = outputNatureDialog?.querySelector("#sales-output-nature-message");
  const outputNatureConfirm = outputNatureDialog?.querySelector("#sales-output-nature-confirm");
  const outputNatureCancel = outputNatureDialog?.querySelector("#sales-output-nature-cancel");
  const outputTitle = recordPage.querySelector("#sales-output-title");
  const outputMeta = recordPage.querySelector("#sales-output-meta");
  const outputLines = recordPage.querySelector("#sales-output-lines");
  const outputTotal = recordPage.querySelector("#sales-output-total");
  const documentSheet = createQuoteSheet();
  let activeRecordKey = null;
  let activeReviewStatus;
  let reviewControls;
  let selectionControls;
  let importReceipt;
  let quoteFlowControls;
  let disposeRecord;
  let outputQuote = null;
  let outputPrecheck;
  let outputError = "";
  let outputScrollTop = 0;
  let outputSheet;
  let outputEditors = [];
  let outputNatureAction;
  let savingOutput = false;
  let exportingOutput = false;
  // Selection drafts belong to this tab. The update coordinator must never
  // invoke a quote's save, confirm, review or submit action.
  const draftFields = new Set();
  recordContent.addEventListener("input", e => {
    if (e.target.closest(".sel-page [data-spec]")) draftFields.add(e.target);
  }, true);
  window.nodoUpdate?.register("quote", () => {
    if (savingOutput || exportingOutput || outputSheet) return { hold: "完成报价操作后更新" };
    const selection = recordContent.querySelector(".sel-page");
    if (!selection) return {};
    if (!selectionControls) return { hold: "正在读取报价" };
    if (selectionControls.actions?.reload || selectionControls.feedback?.error || reviewControls?.feedback?.error)
      return { error: "请先核对报价，已保留本页" };
    const route = new URLSearchParams(location.search);
    const id = route.get("rid"), line = route.get("line");
    if (!id || !line || !activeRecordKey?.startsWith(id + ".")) return {hold: "等待报价定位"};
    const actor = JSON.parse(document.getElementById("nodo-account").textContent);
    const key = "nodo.selection.edit." + id + (actor.previewAccountSwitch ? "." + actor.id : "");
    let raw, edits;
    try {
      raw = sessionStorage.getItem(key);
      edits = JSON.parse(raw || "{}");
    } catch { return {error:"报价暂存不可用，已暂停更新"}; }
    const current = edits[line];
    if (selectionControls.actions?.save && !current) return {error:"报价未暂存，已暂停更新"};
    for (const field of draftFields) {
      if (!field.isConnected) { draftFields.delete(field); continue; }
      const keys = field.closest("[data-spec]")?.dataset.spec?.split(" ");
      if (!keys || !current) return {hold:"等待报价编辑完成"};
      const values = keys.map(k => String(current.fields[k] ?? ""));
      const value = field.value;
      const same = keys.length > 1 ? values.every(Boolean) && values.join("×") === value.replace(/[\sxX*]/g, c => c.trim() ? "×" : "")
        : keys[0] === "quantity" ? value.trim() && Number(value.replaceAll(",", "")) === Number(values[0])
        : value === values[0];
      if (!same || field.validity?.badInput) return {hold:"等待当前输入完成"};
    }
    if (!Object.keys(edits).length) return {};
    return {
      verify: async signal => {
        const response = await fetch("/api/selection/quotes/" + encodeURIComponent(id),
          {cache:"no-store",redirect:"error",signal});
        if (!response.ok) return "无法核对报价，已保留本页";
        const doc = await response.json();
        if (doc.id !== id || doc.hasOfficialVersion || doc.review?.status === "approval" ||
            Object.entries(edits).some(([k, row]) => !doc.lines.some(l =>
              l.key === k && l.revision === row.revision && (l.status !== "submitted" || doc.review))))
          return "另一页已更新报价，已保留本页";
        if (sessionStorage.getItem(key) !== raw) return "报价正在变化，已暂停更新";
      },
    };
  });
  let recordPath = { code: "", label: "" };
  let disposeDrawing;
  const stagedPreviewByQuote = new Map();
  let recordsLoaded = !canUseSales;
  let restoreFailed = false;
  let teamReviews = [];
  let teamReviewsRequest;
  let ownReviewsRequest;
  const officeSales = Boolean(intakeOptions.office && canUseSales);

  let checkedFileLocation;
  function useLocalQuoteService(noticeHost) {
    if (location.protocol !== "file:" || checkedFileLocation === location.href) return;
    const source = new URL(location.href);
    if (source.searchParams.has("layout")) return;
    checkedFileLocation = source.href;
    const local = new URL("http://127.0.0.1:53252/project-workbench.html");
    local.search = source.search;
    local.hash = source.hash;

    // Probe a public page before navigating. Quote data is fetched only from the app's own origin.
    fetch(local, { method: "HEAD", mode: "no-cors", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(2500) })
      .then(() => {
        if (location.href === source.href) location.replace(local.href);
      })
      .catch(() => {
        if (location.href !== source.href) return;
        if (noticeHost.querySelector("[data-local-quote-service-notice]")) return;
        const note = document.createElement("p");
        note.className = "sales-sent-range";
        note.dataset.localQuoteServiceNotice = "";
        note.textContent = "当前显示文件预览。启动本地服务后即可查看实时报价。";
        const link = document.createElement("a");
        link.href = local.href;
        link.textContent = "打开本地报价";
        note.append(" ", link);
        noticeHost.prepend(note);
      });
  }

  function listStage(quote) {
    if (isEmptySalesDraft(quote)) return { label: "待添加产品", tone: "amber" };
    const step = getSalesQuoteFlow(quote.stage, quote).current;
    if (step === 6) return { label: "已转订单", tone: "teal" };
    if (step === 5) return { label: "已生成合同", tone: "teal" };
    if (step === 2) return { label: "待核对报价单", tone: "violet" };
    if (step === 1) return { label: "待调价", tone: "blue" };
    if (quote.stage === "selection") return { label: "草稿", tone: "gray" };
    if (quote.stage === "approval") return { label: "审核中", tone: "violet" };
    if (quote.stage === "approved") return { label: quote.approved?.approvalRequired === false ? "已定稿待发出" : stages.approved.label, tone: "teal" };
    if (quote.stage === "sent") return { label: "已发送报价单", tone: "teal" };
    return stages[quote.stage];
  }

  function quoteFields(quote) {
    const stage = stages[quote.stage];
    const amount = salesQuoteAmount(quote);
    return {
      customer: quote.customer, subject: quote.subject,
      version: quote.version ?? (quote.selection?.draftQuoteGenerated ? "未送审" : "草稿"),
      drawing: quote.drawing?.file ?? "未上传原图",
      specification: quote.specification, product: quote.product || (isEmptySalesDraft(quote) ? "待添加产品" : "待选型"),
      amountLabel: stage.amountLabel,
      amount: amount === null ? "待核算" : formatAmount(amount),
      unitPrice: quote.unitPrice === null ? (amount === null ? "待核算" : "见报价明细") : formatAmount(quote.unitPrice)
    };
  }

  function appendIntakeContext(panel, record) {
    if (record.customerId) {
      const masterLink = document.createElement("a");
      masterLink.href = workspaceDestination({ role:"sales", view:"customers", customer:record.customerId });
      masterLink.textContent = "查看客户档案";
      panel.append(masterLink);
    }
    const context = document.createElement("p");
    const customerContact = record.customerSnapshot?.contact;
    context.textContent = [customerContact && "本单联系人 " + [customerContact.name, customerContact.phone].filter(Boolean).join(" · "),
      record.project && "关联项目 " + record.project.id + " · " + record.project.name,
      record.source && "来源 " + record.source, record.due && "期望交期 " + record.due].filter(Boolean).join("　/　");
    if (context.textContent) panel.append(context);
  }

  function addIntakeDetails(panel, record) {
    panel.hidden = !record;
    panel.replaceChildren();
    if (!record) return;
    const title = document.createElement("h3");
    title.textContent = "需求明细与原图";
    panel.append(title);
    appendIntakeContext(panel, record);
    const list = document.createElement("ul");
    for (const line of record.lines) {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = String(line.number).padStart(2, "0") + "　" + line.name + "　·　" + line.quantity + " " + line.unit;
      row.append(name);
      const specs = [line.material, line.thickness && line.thickness + " mm", line.requirements,
        line.revision && "图版 " + line.revision].filter(Boolean);
      if (specs.length) {
        const note = document.createElement("small");
        note.textContent = specs.join(" · ");
        row.append(note);
      }
      for (const file of line.files) {
        const download = document.createElement("button");
        download.type = "button";
        download.textContent = "下载 " + file.name;
        download.addEventListener("click", () => {
          const link = document.createElement("a");
          link.href = file.remoteFileId ? window.WorkbenchArcScope.selectionFileUrl(file.remoteFileId) : URL.createObjectURL(file);
          link.download = file.name;
          link.click();
          if (!file.remoteFileId) setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        });
        row.append(download);
      }
      list.append(row);
    }
    panel.append(list);
  }

  function ledgerQuoteId(quote) {
    return quote.requestId ?? quote.intake?.requestId;
  }

  function findQuote(id, requestId, version = null) {
    if (version) {
      const matches = item => item.id === id && item.version === version && (!requestId || item.requestId === requestId);
      return published.find(matches) ?? workingQuotes().find(item =>
        item.previewRecord && matches(item) && (supervisor || ownsQuote(item)));
    }
    const direct = findDraft(id, requestId);
    if (direct?.selection?.directFlow) return direct;
    return currentQuotes().find(item => requestId ? (item.requestId ?? item.intake?.requestId) === requestId : item.id === id);
  }
  function findDraft(id, requestId) {
    return quotes.find(item => requestId ? item.intake?.requestId === requestId : item.id === id);
  }

  function createQuoteSheet() {
    const element = quoteSheetTemplate.firstElementChild.cloneNode(true);
    const message = element.querySelector("[data-sales-dispatch-status]");

    function render(quote) {
      const stage = stages[quote.stage];
      const fields = quoteFields(quote);
      if (quote.drawing?.revision) fields.drawing += " · 图版 " + quote.drawing.revision;
      fillQueueFields(element, { ...fields, id: quote.id, stageLabel: stage.label,
        quantityTitle: quote.intake ? "需求数量" : "柜体数量", quantity: quote.quantityLabel ?? (quote.quantity === null ? "—" : quote.quantity + " 台") });
      addIntakeDetails(element.querySelector("[data-intake-summary]"), quote.intake);
      for (const field of ["product", "specification", "drawing"]) {
        const value = element.querySelector('[data-field="' + field + '"]');
        value.parentElement.hidden = Boolean(quote.intake);
        if (quote.intake) value.textContent = "";
      }
      const isInquiry = quote.intake?.kind === "inquiry";
      element.querySelector('[data-field="id"]').previousElementSibling.textContent = "报价编号";
      element.querySelector('[data-field="version"]').parentElement.hidden = isInquiry;
      element.querySelector('[data-field="subject"]').previousElementSibling.textContent = quote.intake ? "需求主题" : "商机";
      element.querySelector("[data-sales-record-title]").textContent = isInquiry ? "报价选型" : stage.taskTitle;
      message.textContent = ["approved", "sent"].includes(quote.stage) ? "此报价尚无可核验的服务端批准版本。" : stage.next;
    }

    return { element, render };
  }

  function mountWorkspaceDrawings(element, quote, addProduct, canAdd, openSavedQuote) {
    const api = window.WorkbenchArcScope;
    // Example quotes have no intake UUID. Give them a stable identity distinct from saved drafts.
    const drawingKey = quote.intake?.requestId ?? exampleRequestId(quote.id);
    const choose = element.querySelector("[data-workspace-drawing-choose]");
    const importer = element.querySelector("[data-workspace-folder-import]");
    const emptyDraft = isEmptySalesDraft(quote);
    const input = element.querySelector("[data-workspace-drawing-input]");
    const download = element.querySelector("[data-workspace-drawing-download]");
    const replace = element.querySelector("[data-workspace-drawing-replace]");
    const history = element.querySelector("[data-workspace-drawing-history]");
    const select = element.querySelector("[data-workspace-drawing-select]");
    const status = element.querySelector("[data-workspace-drawing-status]");
    const label = element.querySelector("[data-workspace-drawing-label]");
    const empty = element.querySelector("[data-workspace-drawing-empty]");
    const notice = empty.querySelector("[data-field=drawingNotice]");
    const pdf = element.querySelector("[data-workspace-drawing-pdf]");
    const drawingView = empty.parentElement;
    const image = element.querySelector("[data-workspace-drawing-image]");
    const types = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
    let drawings = [];
    let replacement;
    let objectUrl;
    let preview;
    let disposePdf;
    let disposeImage;
    let disposed = false;
    let loading = true;
    let uploading = false;
    let importing = false;
    let disposeImport;
    let productObserver;

    function updateDrawingControls() {
      if (disposed) return;
      const adding = emptyDraft && addProduct.getAttribute("aria-expanded") === "true";
      const busy = uploading || importing;
      addProduct.disabled = busy || !canAdd;
      choose.disabled = busy || loading || adding || (emptyDraft && !canAdd);
      if (replace) replace.disabled = choose.disabled;
      importer.disabled = uploading || adding;
    }

    function showHistory(files) {
      if (!history) return;
      history.hidden = files.length === 0;
      history.querySelector("ul").replaceChildren(...[...files].reverse().map(file => {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = api.selectionFileUrl(file.id);
        link.download = file.name;
        link.textContent = [file.name, file.revisionLabel].filter(Boolean).join(" · ");
        item.append(link);
        return item;
      }));
    }

    function showPdf(file) {
      pdf.hidden = false;
      drawingView.hidden = true;
      disposePdf = api.mountDraftDrawingPreview(pdf, file, notice.textContent);
    }

    function report(message, error = false) {
      status.textContent = message;
      status.toggleAttribute("data-error", error);
      if (error) showSalesError(message);
    }

    function clearPreview() {
      preview?.abort();
      disposePdf?.();
      disposePdf = undefined;
      disposeImage?.();
      disposeImage = undefined;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
      pdf.hidden = true;
      drawingView.hidden = false;
      image.hidden = true;
      image.removeAttribute("src");
    }

    async function showDrawing(file) {
      clearPreview();
      stagedPreviewByQuote.set(drawingKey, file.id);
      label.textContent = file.name;
      download.href = api.selectionFileUrl(file.id);
      download.download = file.name;
      download.hidden = false;
      if (replace) replace.hidden = false;
      const ext = file.name.split(".").pop().toLowerCase();
      if (ext === "pdf") {
        showPdf(file);
        return;
      }
      const load = new AbortController();
      preview = load;
      empty.hidden = false;
      notice.textContent = "正在载入图纸…";
      try {
        const response = await fetch(api.selectionFileUrl(file.id), { signal: load.signal });
        if (!response.ok) throw new Error("图纸读取失败");
        const blob = await response.blob();
        if (load.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob.slice(0, blob.size, types[ext]));
        image.src = objectUrl;
        await image.decode();
        if (load.signal.aborted) return;
        image.hidden = false;
        disposeImage = api.attachDraftImageNavigation(image);
        empty.hidden = true;
      } catch {
        if (!load.signal.aborted) notice.textContent = "图纸已保存，暂时无法预览。";
      }
    }

    function setDrawings(files, selected = files.at(-1)?.id) {
      drawings = files;
      select.replaceChildren(...files.map(file => new Option(file.name, file.id)));
      select.hidden = files.length < 2;
      if (selected) {
        select.value = selected;
        void showDrawing(files.find(file => file.id === selected));
      } else {
        download.hidden = true;
        download.removeAttribute("href");
        if (replace) replace.hidden = true;
      }
    }

    const fileTypes = input.accept;
    if (emptyDraft) {
      const available = canAdd && Boolean(quote.intake.officialCode);
      choose.hidden = true;
      importer.hidden = false;
      if (available) notice.textContent = "拖入文件夹或多份 PDF，每份图纸生成一个产品。";
      else if (canAdd) importer.title = "请先同步报价草稿。";
      disposeImport = api.mountQuoteFolderImport(importer, {
        id: drawingKey,
        disabled: !available,
        onBusy(busy) { importing = busy; updateDrawingControls(); },
        onImage() {
          if (choose.disabled) return;
          replacement = undefined;
          input.accept = ".png,.jpg,.jpeg,.webp";
          input.click();
        },
        async onComplete(counts) {
          const doc = await api.getSelection(drawingKey);
          if (disposed) return;
          if (doc.id !== drawingKey || !doc.lines.some(line => line.key === counts.firstKey)) {
            throw new Error("产品已发生变化，请重新读取报价。");
          }
          importReceipt = { id: doc.id, message: counts.detail, time: Date.now() };
          openSavedQuote(doc, counts.firstKey);
        }
      });
      productObserver = new MutationObserver(updateDrawingControls);
      productObserver.observe(addProduct, { attributes: true, attributeFilter: ["aria-expanded"] });
      showPdf();
    }
    updateDrawingControls();
    void api.draftQuoteDrawings(drawingKey).then(files => {
      if (!disposed) setDrawings(files);
    }).catch(() => {
      if (!disposed) report("暂时无法读取已上传的图纸。", true);
    }).finally(() => { loading = false; updateDrawingControls(); });
    void api.draftDrawingHistory(drawingKey).then(files => { if (!disposed) showHistory(files); }).catch(() => {});
    select.addEventListener("change", () => void showDrawing(drawings.find(file => file.id === select.value)));
    choose.addEventListener("click", () => { replacement = undefined; input.accept = fileTypes; input.click(); });
    replace?.addEventListener("click", () => {
      replacement = drawings.find(file => file.id === select.value);
      input.accept = fileTypes;
      if (replacement) input.click();
    });
    input.addEventListener("change", async () => {
      const file = input.files[0];
      const previous = replacement;
      replacement = undefined;
      input.value = "";
      if (!file || choose.disabled) return;
      if (emptyDraft && !previous && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
        report("请选择一张图片。导入 PDF 请使用「选择 PDF 文件」。", true);
        return;
      }
      uploading = true;
      updateDrawingControls();
      report(previous ? "正在替换图纸…" : "正在上传图纸…");
      try {
        const result = await (previous ? api.replaceDraftDrawing(drawingKey, previous, file) : api.uploadDraftQuoteDrawing(drawingKey, file));
        if (!disposed) {
          setDrawings(result.files, result.uploaded);
          if (result.previousDrawings) showHistory(result.previousDrawings);
          report(previous ? "已替换图纸，旧版可从历史图纸下载。" :
            quote.intake ? "图纸已保存。添加产品后可在图纸窗口关联。" : "图纸已保存到当前报价。");
        }
      } catch (error) {
        if (!disposed) report(error.message || "图纸上传失败，请重试。", true);
      } finally {
        uploading = false;
        updateDrawingControls();
      }
    });
    return () => {
      disposed = true;
      productObserver?.disconnect();
      disposeImport?.();
      clearPreview();
    };
  }

  function showLegacyWorkspace(quote, openAccessoryInitially) {
    const api = window.WorkbenchArcScope;
    const element = workspaceTemplate.firstElementChild.cloneNode(true);
    const tabs = [...element.querySelectorAll("[role=tab]")];
    const panels = tabs.map(tab => element.querySelector("#" + tab.getAttribute("aria-controls")));
    const base = quoteFields(quote);
    const emptyDraft = isEmptySalesDraft(quote);
    const dimensions = quote.specification?.match(/(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*mm/i);
    const model = quote.product?.match(/\bAE-(101|202)\b/)?.[1];
    const editableExample = quote.isExample && quote.stage === "selection" && Boolean(model);
    const calculation = element.querySelector("[data-legacy-calculation]");
    if (calculation) calculation.hidden = !emptyDraft && !editableExample;
    const initialSelection = {
      kind: model ? "cabinet" : "", model: model ? "AE-" + model : "",
      width: dimensions?.[1] ?? "", depth: dimensions?.[2] ?? "", height: dimensions?.[3] ?? "",
      quantity: String(quote.quantity ?? 1), unit: quote.unit ?? "台",
      material: quote.material ?? "", thickness: quote.thickness || "1.5", finish: "", color: "", frontDoor: "", rearDoor: "",
      drawingNo: "", baseHeight: "", structure: "", requirements: "", evidence: {}, extras: [],
    };
    const amount = salesQuoteAmount(quote);
    const fields = { ...base, lineCount: emptyDraft ? "0 项" : "1 项", owner: quote.owner ?? salesperson,
      stageLabel: emptyDraft ? listStage(quote).label : stages[quote.stage].label,
      quantity: quote.quantityLabel ?? (quote.quantity === null ? "—" : quote.quantity + " " + (quote.unit ?? "台")),
      drawing: base.drawing + (quote.drawing?.revision ? " · 图版 " + quote.drawing.revision : ""),
      drawingNotice: quote.drawing?.file ? "当前记录只有图纸名称，文件待接入。" : "暂无图纸",
      series: model ? "AE（历史产品）" : "—", configQuantity: quote.quantity ?? "—",
      width: dimensions?.[1] ?? "—", depth: dimensions?.[2] ?? "—", height: dimensions?.[3] ?? "—",
      configMaterial: quote.material || "—",
      thickness: quote.specification?.match(/·\s*(\d+(?:\.\d+)?)\s*mm/i)?.[1] ?? "—",
      configColor: quote.color || "—", configFrontDoor: "—", configRearDoor: "—",
      finish: quote.process?.split("、").find(step => /^(喷粉|喷塑|喷漆)$/.test(step)) ?? "—",
      quoteTotal: amount === null ? "—" : formatAmount(amount) };
    fillQueueFields(element, fields);
    const emptyConfig = emptyDraft && element.querySelector("#sales-workspace-config");
    if (emptyConfig) emptyConfig.querySelector("[data-workspace-config-readout]").hidden = true;
    element.querySelector("#sales-workspace-pricing-tab").disabled = emptyDraft || !Number.isFinite(amount);
    element.querySelector("[data-workspace-product]").hidden = emptyDraft;
    const addProduct = element.querySelector("[data-workspace-add-product]");
    const canAdd = ownsQuote(quote) && (emptyDraft || editableExample) && quote.stage !== "approval"
      && recordPage.dataset.quoteHistory !== "true";
    addProduct.parentElement.hidden = !canAdd;
    if (emptyConfig) emptyConfig.hidden = !canAdd;
    let productEntry;
    let disposeConfig;
    const originalKey = "ab81ab67-1462-451f-a81d-" + quote.id.slice(1).padStart(12, "0");
    const openSavedQuote = (doc, lineKey, picker) => {
      const saved = acceptSelection(doc);

      onQuoteChanged();
      onDraftCreated(saved.id, doc.id, "quote", lineKey, picker);
      try { localStorage.setItem(selectionSignal, crypto.randomUUID()); }
      catch { /* Other tabs can refresh from the service. */ }
    };
    if (canAdd) {
      const host = element.querySelector("[data-workspace-product-entry]");
      element.querySelector(".sales-workspace-products-heading").after(host);
      if (emptyConfig) {
        const tip = document.createElement("p");
        tip.className = "sales-workspace-product-hint";
        tip.textContent = "从产品栏添加柜体，或上传图纸开始选型。";
        emptyConfig.prepend(tip);
      }
      productEntry = api.mountQuoteProductEntry(host, async product => {
        if (addProduct.disabled) throw new Error("请等待当前图纸上传完成。");
        const doc = await (emptyDraft ? api.openSelection({
          id: quote.id, customer: quote.customer, subject: quote.intake.project?.name || product.name,
          intake: { ...quote.intake, drawingAssignments: [],
            lines: [{ ...product, number: 1, revision: "", files: [] }],
          },
        }) : prepareExample(initialSelection));
        const saved = doc.lines.some(item => item.key === product.key) ? doc : await api.appendQuoteProduct(doc.id, product);
        openSavedQuote(saved, product.key);
      });
    }
    function prepareExample(configuration) {
      const requestId = exampleRequestId(quote.id);
      return api.openSelection({
        id: quote.id, customer: quote.customer, subject: quote.subject,
        intake: {
          requestId, kind: "quote", companyId: intakeOptions.companyId, ownerId: intakeOptions.ownerId,
          owner: salesperson, company: intakeOptions.company, customer: quote.customer,
          createdAt: quote.updated, source: "", project: null, due: "",
          lines: [{
            key: originalKey, number: 1, name: quote.product, quantity: String(quote.quantity), unit: initialSelection.unit,
            material: initialSelection.material, thickness: initialSelection.thickness, requirements: "",
            revision: quote.drawing?.revision ?? "", files: [], selectionFields: configuration,
          }],
        },
      });
    }
    if (editableExample) {
      element.querySelector("[data-workspace-config-readout]").hidden = true;
      async function saveConfiguration(configuration, picker) {
        const doc = await prepareExample(configuration);
        const saved = doc.lines.find(line => line.key === originalKey);
        if (!saved || (!openAccessoryInitially && Object.entries(configuration).some(([field, value]) =>
          typeof value === "string" && (saved.fields[field] ?? "") !== value.trim()))) {
          throw new Error("这张报价已有选型记录，请刷新后继续编辑。");
        }
        openSavedQuote(doc, originalKey, picker);
      }
      const accessoryHref = location.protocol === "file:" ? new URL("/project-workbench.html", "http://127.0.0.1:53252") : null;
      if (accessoryHref) {
        accessoryHref.search = salesRecordUrl(quote).search;
        accessoryHref.searchParams.set("picker", "accessory");
      }
      disposeConfig = api.mountInlineQuoteSelection(element.querySelector("[data-workspace-config-editor]"), initialSelection, {
        onSave: configuration => saveConfiguration(configuration),
        onAddAccessory: configuration => saveConfiguration(configuration, "accessory"),
        accessoryHref: accessoryHref?.href,
        openAccessoryInitially: openAccessoryInitially && !accessoryHref,
      });
    }
    addProduct.addEventListener("click", () => {
      productEntry?.open(addProduct);
    });

    const quoteKey = quote.discountScope ?? quote.intake?.requestId ?? "example-" + quote.id;
    const productType = api.productDiscountType(initialSelection);
    const lineDetails = element.querySelector("[data-workspace-line-details]");
    const details = window.WorkbenchArcScope.mountQuoteDetailTabs(lineDetails, {
      salesDetail: { costStatus: "未记录", renderFactor: row => window.WorkbenchArcScope.discountLabel(row.discountFactor ?? 1) },
      lines: emptyDraft ? [] : [{
        id: quote.id, name: quote.product || quote.subject, specification: window.WorkbenchArcScope.cabinetSpecification(quote.specification, initialSelection.kind),
        material: initialSelection.material || quote.material,
        unit: quote.unit ?? "台", quantity: quote.quantity ?? undefined,
        type: productType?.label, discountFactor: quote.discountFactor ?? 1,
        unitPrice: quote.unitPrice ?? undefined, amount: amount ?? undefined,
      }],
      total: amount ?? undefined, formatAmount,
    });
    disposeRecord = () => {
      productEntry?.dispose();
      disposeConfig?.();
      details.dispose();
    };
    disposeDrawing = mountWorkspaceDrawings(element, quote, addProduct, canAdd, openSavedQuote);

    const selectWorkspaceTab = active => {
      lineDetails.hidden = active.id !== "sales-workspace-pricing-tab";
      element.classList.toggle("is-data-check", !lineDetails.hidden);
      active.parentElement.hidden = !lineDetails.hidden;
      renderQuoteProgress(quote);
      tabs.forEach((tab, index) => {
        const selected = tab === active;
        tab.setAttribute("aria-selected", selected);
        tab.tabIndex = selected ? 0 : -1;
        panels[index].hidden = !selected || (panels[index] === emptyConfig && !canAdd);
      });
    };
    tabs.forEach(tab => {
      tab.addEventListener("click", () => selectWorkspaceTab(tab));
    });
    bindWorkspaceTabKeys(tabs[0].parentElement);
    recordContent.append(element);
    element.querySelector(".sales-workspace-products h2").focus({ preventScroll: true });
    renderOutputAvailability();
  }

  function rememberDraft(draft) {
    if (deletedDrafts.has(draft.intake.requestId)) return false;
    const existing = quotes.find(item => item.intake?.requestId === draft.intake.requestId);
    if (existing) {
      if (existing.intake.lines.length || !draft.intake.lines.length) return false;
      Object.assign(existing, draft);
      return true;
    }
    quotes.unshift(draft);
    return true;
  }

  function acceptSelection(doc) {
    let quote = quotes.find(item => item.intake?.requestId === doc.id);
    const lines = doc.lines.map(line => ({ ...line, revision:line.revisionLabel,
      files:line.files.map(file=>({ ...file, remoteFileId:file.id })) }));
    if (!quote) {
      const example = quotes.find(item => item.isExample && item.stage === "selection" && exampleRequestId(item.id) === doc.id);
      const first = lines[0] ?? { name: "", files: [] };
      const sameUnit = lines.length > 0 && lines.every(l=>l.unit===first.unit);
      const quantity = sameUnit ? lines.reduce((n,l)=>n+Number(l.quantity),0) : null;
      quote = { id:doc.code,isTask:true,customer:doc.customer,subject:doc.subject,product:first.name,version:null,unitPrice:null,
        quantity, quantityLabel:sameUnit?quantity+" "+first.unit:lines.length+" 项明细",
        drawing:first.files[0]?{file:first.files[0].name,revision:first.revision}:null, specification:[first.material,first.thickness&&first.thickness+" mm"].filter(Boolean).join(" · ") || "待确认",
        intake:{ ...doc,requestId:doc.id,kind:"quote" }, stage:"selection",updated:doc.createdAt };
      if (example) {
        Object.assign(example, quote, { isExample: false, discountScope: "example-" + example.id });
        quote = example;
      } else {
        rememberDraft(quote);
      }
    }
    if (quote.id !== doc.code && quote.intake.key) {
      void window.WorkbenchArcScope.rememberQuoteCode(quote.intake, doc.code).catch(() => {});
    }
    quote.id = doc.code;
    Object.assign(quote.intake, { officialCode:doc.code, createdAt:doc.createdAt,
      inquiryType:doc.inquiryType, bid:doc.bid, customerCreatedForQuote:doc.customerCreatedForQuote });
    quote.customer = doc.customer;
    quote.subject = doc.subject;
    quote.product = lines[0]?.name ?? "";
    if (doc.quoteFamily && lines.length) {
      const oneUnit = lines.every(item => item.unit === lines[0].unit);
      quote.quantity = oneUnit ? lines.reduce((sum, item) => sum + Number(item.quantity), 0) : null;
      quote.quantityLabel = oneUnit ? quote.quantity + " " + lines[0].unit : lines.length + " 项明细";
      const first = lines[0];
      quote.drawing = first.files[0] ? { file: first.files[0].name, revision: first.revision } : null;
    }
    if (!lines.length) {
      quote.drawing = null;
      quote.quantity = 0;
      quote.quantityLabel = "0 项明细";
    }
    if (doc.customerId) Object.assign(quote.intake, { customer:doc.customer, customerId:doc.customerId,
      contactId:doc.contactId, customerSnapshot:doc.customerSnapshot });
    quote.intake.lines = lines;
    quote.owner = doc.owner;
    quote.ownerId = doc.ownerId;
    quote.selection = doc;
    quote.version = doc.review?.version ?? doc.draftVersion ?? null;
    quote.amountCents = doc.review?.totalCents ?? undefined;
    quote.stage = doc.review?.status ?? (doc.lines.length && doc.lines.every(l=>l.status==="submitted") ? "costing" : "selection");
    quote.updated = doc.lines.reduce((time,l)=>Date.parse(l.updated)>Date.parse(time)?l.updated:time,doc.createdAt);
    if (doc.review) {
      quote.version = doc.review.version;
      quote.amountCents = doc.review.totalCents ?? undefined;
      quote.updated = [doc.review.submittedAt, doc.review.returnedAt].reduce((time, stamp) =>
        Date.parse(stamp) > Date.parse(time) ? stamp : time, quote.updated);
      quote.isExample = ["本地演示", "本地退回示例"].includes(doc.source);
    }
    return quote;
  }
  const draftSignal = "brand-nodo.intake.changed";
  const intake = canUseSales ? window.WorkbenchArcScope.mountQuoteIntake(document.getElementById("quote-intake-root"), {
    company: intakeOptions.company, companyId: intakeOptions.companyId,
    owner: salesperson, ownerId: intakeOptions.ownerId,
    getProjects: intakeOptions.getProjects,
    onCreated(draft, selection) {
      rememberDraft(draft);
      const created = selection ? acceptSelection(selection) : draft;

      onQuoteChanged();
      onDraftCreated(created.id, created.intake.requestId, created.intake.kind);
      try { localStorage.setItem(draftSignal, draft.intake.requestId); }
      catch { /* The draft has already been saved. */ }
    }
  }) : null;

  const selectionSignal = "brand-nodo.selection.changed";
  let restoreRun = 0;
  let orderRun = 0;
  let orderSignature;
  let orderSourceState = canUseSales ? "loading" : "restricted";

  let orderRead, lastOrderRead = 0, failures = 0, nextOrderRead = 0;
  async function refreshOrders(background = false) {
    if (!canUseSales || (background === true && orderRead)) return false;
    const run = ++orderRun;
    orderRead?.abort();
    const controller = orderRead = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let changed = false;
    try {
      const { orders } = await window.WorkbenchArcScope.listSalesOrders(controller.signal);
      if (run !== orderRun) return false;
      const nextState = orders === null ? "unconnected" : "ready";
      const signature = JSON.stringify(orders);
      changed = orderSourceState !== nextState || orderSignature !== signature;
      if (changed) workbenchData.salesOrders = orders?.map(salesInvoiceOrder) ?? null;
      orderSignature = signature;
      orderSourceState = nextState;
      lastOrderRead = Date.now();
      failures = 0;
    } catch (error) {
      if (run !== orderRun) return false;
      failures++;
      // Never reuse a revoked account's order records or leave live actions on a stale view.
      if (error?.status === 401 || error?.status === 403) {
        workbenchData.salesOrders = null;
        orderSignature = "";
        lastOrderRead = 0;
      } else if (background === true && orderSourceState === "ready") return false;
      changed = orderSourceState !== "unavailable" || !lastOrderRead;
      orderSourceState = "unavailable";
    } finally {
      clearTimeout(timeout);
      if (run === orderRun) {
        orderRead = null;
        nextOrderRead = Date.now() + Math.min(120000, 30000 * Math.pow(2, Math.min(failures, 2)));
      }
    }
    if (changed) {
      if (outputQuote) renderOutputAvailability();
      intakeOptions.onOrdersChanged?.(background === true);
    }
    return orderSourceState !== "unavailable";
  }

  async function readPublished() {
    if (!canUseSales) return false;
    const run = ++publishedRun;
    try {
      const versions = await window.WorkbenchArcScope.listQuoteVersions();
      if (run !== publishedRun) return false;
      const signature = JSON.stringify(versions);
      const changed = quoteServiceUnavailable || signature !== publishedSignature;
      quoteServiceUnavailable = false;
      if (changed) {
        publishedSignature = signature;
        published = versions.map(projectApprovedQuote);
      }
      return changed;
    } catch {
      if (run !== publishedRun || quoteServiceUnavailable) return false;
      quoteServiceUnavailable = true;
      return true;
    }
  }

  function publishChange(detail) {
    const { lines, followups, ...summary } = detail;
    ++publishedRun;
    publishedSignature = "";
    quoteServiceUnavailable = false;
    const changed = projectApprovedQuote(summary);
    published = published.map(quote => quote.versionId === changed.versionId ? changed :
      quote.requestId === changed.requestId ? { ...quote, customerOutcome: changed.customerOutcome,
        approved: { ...quote.approved, customerOutcome: changed.customerOutcome,
          customerOutcomeNote: changed.approved.customerOutcomeNote, customerOutcomeAt: changed.approved.customerOutcomeAt,
          customerHold: changed.approved.customerHold, customerRecovery: changed.approved.customerRecovery,
          firstFeedbackAt: changed.approved.firstFeedbackAt } } : quote);

    if (activeRecordKey === changed.versionId) {
      setRecordPath(changed.id, changed.version + " · " + listStage(changed).label, changed);
      showOutputActions(changed);
    }
    onQuoteChanged();
  }

  function refreshTeamReviews() {
    if (!officeSales || !supervisor) return Promise.resolve(true);
    if (teamReviewsRequest) return teamReviewsRequest.result;

    const controller = new AbortController();
    const result = quoteWorkspaceJson("/api/workspace/supervisor", {
      query: { queue: "approval" }, signal: controller.signal,
    }).then(({ reviews }) => {
      if (controller.signal.aborted) return false;
      const current = reviews.filter(review => review.status === "approval" && (canReviewOwn || review.ownerId !== intakeOptions.ownerId))
        .map(review => ({
          id: review.code, requestId: review.id, customer: review.customer, subject: review.subject,
          quoteFamily: review.quoteFamily,
          owner: review.owner, ownerId: review.ownerId, stage: "approval", teamRead: true, selfReview: canReviewOwn && review.ownerId === intakeOptions.ownerId,
          version: review.version, amountCents: review.amountCents, updated: review.submittedAt,
          reviewHref: workspaceDestination({ role: "sales", quote: review.code, rid: review.id, review: "1", task: "current" }),
        }));
      if (JSON.stringify(current) !== JSON.stringify(teamReviews)) {
        teamReviews = current;
        onQuoteChanged();
      }
      return true;
    }).catch(() => false).finally(() => {
      if (teamReviewsRequest?.controller === controller) teamReviewsRequest = undefined;
    });
    teamReviewsRequest = { controller, result };
    return result;
  }

  function refreshOwnQuoteReviews() {
    if (!officeSales || !recordsLoaded || ownReviewsRequest || !recordPage.hidden) return;
    const run = restoreRun;
    const current = () => recordPage.hidden && run === restoreRun;
    ownReviewsRequest = quoteWorkspaceJson("/api/selection/quotes", { query: { review: "status", engineering: "1" } })
      .then(async ({ reviews, ownerId, engineeringChanges }) => {
        if (!current() || (ownerId !== undefined && ownerId !== intakeOptions.ownerId)) return;
        const selections = new Map(quotes.filter(quote => quote.selection).map(quote => [quote.selection.id, quote.selection]));
        const changed = reviews.some(({ id, round, status }) => {
          const selection = selections.get(id);
          return status === "approved" ? !selection?.hasOfficialVersion
            : selection?.review?.round !== round || selection.review.status !== status;
        });
        if (changed) return restoreDrafts();
        if (!Array.isArray(engineeringChanges)) return; // Older compatible server.
        // Compare both directions: a return removes a pending change, a resubmission has a new id.
        const key = ({id, line, task, inputRevision, change, state}) =>
          JSON.stringify([id, line, task, inputRevision, change, state]);
        const remaining = new Map(engineeringChanges.map(item => [key(item), item.id]));
        const refresh = new Set();
        for (const doc of selections.values()) {
          if (doc.ownerId !== ownerId) continue;
          for (const line of doc.lines ?? []) {
            const task = line.engineering;
            if (task?.state !== "working" || line.status !== "confirmed" || task.inputRevision !== line.revision ||
                !["pending", "applying"].includes(task.change?.state)) continue;
            if (!remaining.delete(key({ id:doc.id, line:line.key, task:task.id, inputRevision:task.inputRevision,
              change:task.change.id, state:task.change.state }))) refresh.add(doc.id);
          }
        }
        for (const id of remaining.values()) refresh.add(id);
        if (!refresh.size) return;
        const results = await Promise.allSettled([...refresh].map(id => window.WorkbenchArcScope.getSelection(id)));
        if (!current()) return;
        let updated = false;
        for (const result of results) {
          if (result.status !== "fulfilled") continue;
          const doc = result.value;
          if (doc.ownerId !== ownerId || !refresh.has(doc.id) || deletedDrafts.has(doc.id)) continue;
          acceptSelection(doc);
          updated = true;
        }
        if (updated) onQuoteChanged();
      }).catch(() => {}).finally(() => { ownReviewsRequest = undefined; });
  }

  function finishTeamReview(id) {
    teamReviewsRequest?.controller.abort();
    teamReviewsRequest = undefined;
    teamReviews = teamReviews.filter(review => review.requestId !== id);
    onQuoteChanged();
    return restoreDrafts();
  }

  // Older browsers saved the blank quote locally and only its customer link on the server.
  // Match the original request and account first. A display number is never a record identity.
  async function recoverLinkedDrafts(local, shared, run) {
    const present = new Set(shared.map(doc => doc.id));
    for (const item of local) {
      if (run !== restoreRun) return;
      const record = item.intake;
      const { requestId, customerId, contactId, key } = record;
      if (record.kind !== "quote" || !customerId || record.officialCode || record.pendingLink ||
          !Number.isSafeInteger(key) || record.lines.length || present.has(requestId) || deletedDrafts.has(requestId) ||
          record.ownerId !== intakeOptions.ownerId || record.companyId !== intakeOptions.companyId) continue;
      try {
        const link = await quoteWorkspaceJson("/api/customers/quote/" + encodeURIComponent(requestId));
        if (run !== restoreRun || link.customerId !== customerId || link.code) continue;
        const { inquiryType, bid, project, due, source, originOpportunityId, originInquiryId } = record;
        const receipt = await quoteWorkspaceJson("/api/customers/quote", { customerWrite: {
          requestId, customerId, contactId, recover:true, legacyKey:key,
          draft:{ inquiryType, bid, project, due, source, originOpportunityId, originInquiryId }
        } });
        if (receipt.selection?.id === requestId && receipt.customerId === customerId) {
          shared.push(receipt.selection);
          present.add(requestId);
        }
      } catch { /* Keep the local draft pending for the next successful refresh. */ }
    }
  }

  async function restoreDrafts({ deskReadOnly = false } = {}) {
    if (!intake) return false;
    const run = ++restoreRun;
    const [local, shared, releases, deleted, orders, team] = await Promise.allSettled([
      intake.load(), window.WorkbenchArcScope.selectionQuotes(), readPublished(),
      window.WorkbenchArcScope.deletedQuoteDrafts(), refreshOrders(),
      refreshTeamReviews()
    ]);
    if (run !== restoreRun) return;
    let added = releases.status === "fulfilled" && releases.value;
    if (deleted.status === "fulfilled") {
      deletedDrafts.clear();
      for (const id of deleted.value) deletedDrafts.add(id);
      for (let i = quotes.length - 1; i >= 0; i--) {
        if (!deletedDrafts.has(draftDeletionId(quotes[i]))) continue;
        quotes.splice(i, 1);
        added = true;
      }
    }
    if (!deskReadOnly && officeSales && local.status === "fulfilled" && shared.status === "fulfilled" && deleted.status === "fulfilled") {
      await recoverLinkedDrafts(local.value, shared.value, run);
      if (run !== restoreRun) return;
    }
    if (local.status === "fulfilled") {
      for (const draft of local.value.reverse()) if (rememberDraft(draft)) added = true;
    }
    if (shared.status === "fulfilled") {
      for (const doc of shared.value) {
        if (deletedDrafts.has(doc.id)) continue;
        acceptSelection(doc);
        added = true;
      }
    }
    restoreFailed = shared.status === "rejected" || local.status === "rejected";
    recordsLoaded = true;
    if (added) onQuoteChanged();
    if (deskReadOnly) {
      if (!added) onQuoteChanged();
    } else intakeOptions.onRestored();
    renderOutputAvailability();
    return !restoreFailed && !quoteServiceUnavailable && orders.status === "fulfilled" && orders.value
      && team.status === "fulfilled" && team.value;
  }

  const header = recordPage.querySelector(".sales-record-top");
  const kindLabel = header.querySelector(".sales-record-kind");
  const recordPicker = header.querySelector("#quote-record-picker");
  const revision = header.querySelector("#sales-record-version");
  const card = recordPage.querySelector("#quote-header-card");
  const customerButton = document.createElement("button");
  customerButton.type = "button";
  customerButton.popoverTargetElement = card;
  customerButton.setAttribute("aria-haspopup", "dialog");
  customerButton.setAttribute("aria-controls", card.id);
  customerButton.setAttribute("aria-expanded", "false");
  let peekTimer, leaveTimer, peeking = false;

  new ResizeObserver(() => {
    if (card.matches(":popover-open")) positionCard();
  }).observe(header);

  function clearPeek() {
    clearTimeout(peekTimer);
    clearTimeout(leaveTimer);
  }
  function resetHeader() {
    clearPeek();
    if (card.matches(":popover-open")) card.hidePopover();
    if (documentPickerTrigger === recordPicker) documentPicker.hidePopover();
  }
  function positionCard() {
    const box = customerButton.getBoundingClientRect();
    const left = Math.max(10, Math.min(box.left - 10, document.documentElement.clientWidth - card.offsetWidth - 10));
    card.style.left = left + "px";
    card.style.top = box.bottom + 6 + "px";
    card.style.transformOrigin = (box.left + box.width / 2 - left) + "px 0";
  }
  function showCustomer(preview) {
    clearPeek();
    const { quote } = recordPath;
    if (!quote || !customerButton.getClientRects().length) return;
    const intake = quote.intake;
    const customerId = intake?.customerId || quote.approved?.customerId;
    const contact = intake?.customerSnapshot?.contact;
    card.querySelector("strong").textContent = customerButton.textContent;
    const rows = card.querySelector("dl");
    rows.replaceChildren();
    for (const [label, value] of [
      ["报价单号", recordCode.textContent], ["报价负责人", quote.owner || quote.approved?.owner],
      ["本单联系人", contact?.name], ["联系电话", contact?.mobile || contact?.phone],
      ["关联项目", intake?.project?.name], ["期望交期", intake?.due]
    ]) {
      if (!value) continue;
      const key = document.createElement("dt"), detail = document.createElement("dd");
      key.textContent = label;
      detail.textContent = value;
      rows.append(key, detail);
    }
    const link = card.querySelector("a");
    link.hidden = !customerId || !canUseSales || quote.isExample;
    if (link.hidden) link.removeAttribute("href");
    else link.href = workspaceDestination({ role: "sales", view: "customers", customer: customerId });
    peeking = preview;
    if (!card.matches(":popover-open")) card.showPopover({ source: customerButton });
    positionCard();
    customerButton.setAttribute("aria-expanded", "true");
    if (!preview) card.querySelector("button").focus({ preventScroll: true });
  }
  function leaveCustomer() {
    clearPeek();
    if (peeking) leaveTimer = setTimeout(() => {
      if (peeking && !card.matches(":hover, :focus-within")) card.hidePopover();
    }, 180);
  }
  card.addEventListener("beforetoggle", event => {
    if (event.newState === "closed") {
      peeking = false;
      clearPeek();
      customerButton.setAttribute("aria-expanded", "false");
    }
  });
  customerButton.addEventListener("pointerenter", event => {
    clearPeek();
    if (event.pointerType !== "touch" && !card.matches(":popover-open"))
      peekTimer = setTimeout(() => {
        if (customerButton.matches(":hover") && !document.querySelector(":popover-open, dialog[open]")) showCustomer(true);
      }, 1000);
  });
  customerButton.addEventListener("pointerleave", leaveCustomer);
  card.addEventListener("pointerenter", clearPeek);
  card.addEventListener("pointerleave", leaveCustomer);
  customerButton.addEventListener("click", event => {
    event.preventDefault();
    if (!peeking && card.matches(":popover-open")) card.hidePopover();
    else showCustomer(false);
  });

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const paintJourney = mountQuoteJourney(outputProgress, reduceMotion);
  header.addEventListener("pointermove", event => {
    if (reduceMotion.matches || !header.classList.contains("quote-compact")) return;
    const button = event.target.closest("button");
    if (!button || button === customerButton || button.closest("[popover]")) return;
    const rect = button.getBoundingClientRect();
    button.style.setProperty("--glint-x", (event.clientX - rect.left) / rect.width * 100 + "%");
    button.style.setProperty("--glint-y", (event.clientY - rect.top) / rect.height * 100 + "%");
  }, { passive: true });

  let copyFeedbackTimer;
  function clearCopyFeedback() {
    clearTimeout(copyFeedbackTimer);
    copyStatus.textContent = "";
    recordCopy.classList.remove("copied");
  }
  recordCopy.addEventListener("click", async () => {
    const source = recordPath;
    const code = recordCode.textContent;
    if (!code) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      if (recordPath !== source || recordCode.textContent !== code) return;
      // The office workbench can run over HTTP without the Clipboard API.
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(recordCode);
      selection?.removeAllRanges();
      selection?.addRange(range);
      try { copied = document.execCommand("copy"); } catch { /* Leave the code selected. */ }
      if (copied) selection?.removeAllRanges();
    }
    if (recordPath !== source || recordCode.textContent !== code) return;
    clearTimeout(copyFeedbackTimer);
    recordCopy.classList.toggle("copied", copied);
    copyStatus.textContent = copied ? "已复制" : "请手动复制单号";
    copyFeedbackTimer = setTimeout(clearCopyFeedback, copied ? 1500 : 2200);
  });

  function quoteType(quote) {
    const requestId = ledgerQuoteId(quote);
    const source = quote.intake ?? (requestId && findDraft(quote.id, requestId)?.intake);
    return source?.inquiryType || quote.selection?.inquiryType || quote.approved?.inquiryType
      || (source?.bid || quote.selection?.bid || quote.approved?.bidResult ? "投标" : "常规");
  }

  function setRecordPath(code, label, quote, stage = "") {
    resetHeader();
    clearCopyFeedback();
    recordPath = { code, label, quote, stage };
    renderRecordPath();
  }

  function renderRecordPath() {
    const { code, label, quote, stage } = recordPath;
    const preview = !outputDocument.hidden;
    const customer = quote?.customer || quote?.intake?.customer || "";
    const direct = quote?.selection?.directFlow;
    const path = direct ? { kind: direct.kind === "contract" ? "新建合同" : "新建订单", code }
      : salesDocumentPath(preview ? 2 : recordPath.step, code, quote?.approved, linkedSalesOrder(quote));
    const kind = path.kind === "销售报价" ? "报价" : path.kind;
    const compact = path.kind === "销售报价" && quote?.intake?.kind !== "inquiry";
    const codeSeparator = header.querySelector("[data-code-separator]");
    header.classList.toggle("quote-compact", compact);
    if (compact) {
      kindLabel.htmlFor = "sales-record-back";
      if (recordCode.parentElement !== recordPicker) {
        recordPicker.prepend(recordCode, revision);
        recordCustomer.after(recordPicker, recordCopy);
      }
      if (customerButton.textContent !== customer) {
        resetHeader();
        customerButton.textContent = customer;
      }
      if (!recordCustomer.contains(customerButton)) recordCustomer.replaceChildren(customerButton);
      recordCustomer.removeAttribute("title");
    } else {
      resetHeader();
      kindLabel.removeAttribute("for");
      // Contracts, orders and inquiries still use the original breadcrumb.
      if (recordCode.parentElement !== recordCopy) {
        recordCopy.prepend(recordCode, revision);
        codeSeparator.after(recordCopy);
        discuss.after(recordPicker);
      }
      recordCustomer.textContent = direct ? customer + " · " + direct.orderType : customer;
      recordCustomer.title = customer;
    }
    kindLabel.textContent = path.kind;
    recordCustomer.hidden = !customer;
    recordCustomerSeparator.hidden = !customer;
    recordPage.querySelector(".sales-record-path").setAttribute("aria-label", kind + "位置");
    recordPage.setAttribute("aria-label", path.kind + "原单");
    if (recordCode.textContent !== path.code) clearCopyFeedback();
    recordCode.textContent = path.code;
    recordCode.title = path.code || "";
    revision.textContent = path.kind === "销售报价" ? quote?.selection?.draftVersion ?? "" : "";
    revision.hidden = !revision.textContent;
    codeSeparator.hidden = compact || !path.code;
    recordCopy.hidden = !path.code;
    recordCopy.disabled = path.code === "待同步";
    recordCopy.title = recordCopy.disabled ? "等待服务器确认单号" : "复制" + kind + (kind === "报价" ? "单号" : "编号");
    recordCopy.setAttribute("aria-label", recordCopy.title);
    // Only an inquiry needs a separate product label below the breadcrumb.
    const inquiry = !preview && quote?.intake?.kind === "inquiry";
    recordStage.textContent = inquiry ? stage : "";
    recordStage.hidden = !recordStage.textContent;
    recordLine.textContent = inquiry ? label : "";
    recordLine.title = recordLine.textContent;
    recordLine.hidden = !recordLine.textContent;
    const ref = quote && ledgerQuoteId(quote);
    discuss.hidden = path.kind !== "销售报价" || preview || !ref || ref !== new URLSearchParams(location.search).get("rid") ||
      !workspaceAccount?.messages ||
      !currentQuotes().some(q => q.id === code && !q.isExample && ledgerQuoteId(q) === ref);
    if (!discuss.hidden) {
      discuss.dataset.chatKind = "quote";
      discuss.dataset.chatRef = ref;
    } else {
      delete discuss.dataset.chatKind;
      delete discuss.dataset.chatRef;
    }
    recordPicker.title = compact ? "切换报价" : "报价列表";
    if (compact) recordPicker.setAttribute("aria-description", [path.code, revision.textContent].filter(Boolean).join(" · "));
    else recordPicker.removeAttribute("aria-description");
    const current = preview ? ["报价单", sheetVersionLabel(outputSheet)].filter(Boolean).join(" · ") : label;
    document.title = [path.kind === "销售报价" ? current : "", customer, path.code, path.kind, "NODO"].filter(Boolean).join(" · ");
  }

  function sheetVersionLabel(sheet) {
    const round = sheet?.round && (sheet.status === "revision-preview" || sheet.status === "review-history");
    const state = { approval: "待主管审核", "revision-preview": "待审核", "review-history": "已送审记录" }[sheet?.status];
    return [sheet?.version, round ? "第 " + sheet.round + " 轮" : "", state].filter(Boolean).join(" · ");
  }

  function linkedSalesOrder(quote) {
    if (!quote?.versionId) return;
    return workbenchData.salesOrders?.find(order => !order.cancelled && order.sourceQuote?.versionId === quote.versionId);
  }

  let newOrderRequest = 0;
  function openDirect(kind, alternate) {
    if (!officeSales || document.querySelector("#order-create-dialog, #contract-create-dialog")) return;
    const drafts = quotes.filter(item => item.selection?.directFlow?.kind === kind && ownsQuote(item))
      .map(item => ({ id: item.id, label: [item.customer, item.selection.directFlow.orderType, item.product || item.id].join(" · "),
        href: salesRecordUrl(item).href }));
    window.WorkbenchArcScope.openDirectEntry(document.getElementById("direct-sales-order-root"), {
      kind, alternate, drafts,
      created(doc) {
        const draft = acceptSelection(doc);
        onDraftCreated(draft.id, doc.id, "quote");
      }
    });
  }
  function openNewContract(merge) {
    openDirect("contract", merge);
  }
  function openNewOrder() {
    openDirect("order", () => {
      const dialog = document.getElementById("new-sales-order-dialog");
      dialog.showModal();
      void loadNewOrderQuotes(dialog);
    });
  }

  async function loadNewOrderQuotes(dialog) {
    const request = ++newOrderRequest;
    const search = dialog.querySelector("input");
    const list = dialog.querySelector("ul");
    const status = dialog.querySelector('[role="status"]');
    search.value = "";
    search.oninput = null;
    search.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
    list.replaceChildren();
    status.textContent = "正在读取可转单报价…";
    status.hidden = false;
    search.focus();
    await readPublished();
    if (!dialog.open || request !== newOrderRequest) return;
    if (quoteServiceUnavailable) {
      status.textContent = "暂时无法读取报价，请关闭后重试。";
      return;
    }
    const records = published.filter(quote => ownsQuote(quote) && !legacyAEQuote(quote) &&
      !quote.approved.salesOrderId && !linkedSalesOrder(quote) &&
      window.WorkbenchArcScope.quoteConfirmedForOrder(quote.approved));
    const items = records.map(quote => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const destination = salesRecordUrl(quote);
      destination.searchParams.set("action", "convert");
      link.href = destination.href;
      link.className = "document-picker-entry";
      const code = document.createElement("strong");
      const subject = document.createElement("span");
      const customer = document.createElement("small");
      code.textContent = quote.id + " · " + quote.version;
      subject.textContent = quote.subject;
      customer.textContent = quote.customer;
      link.append(code, subject, customer);
      link.addEventListener("click", event => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) dialog.close();
      });
      item.append(link);
      return item;
    });
    list.replaceChildren(...items);
    const filter = () => {
      const terms = search.value.trim().toLowerCase().split(/\s+/);
      for (const item of items) item.hidden = !terms.every(term => item.textContent.toLowerCase().includes(term));
      status.hidden = items.some(item => !item.hidden);
      status.textContent = items.length ? "没有匹配的报价" : "暂无已确认且未转单的报价";
    };
    search.oninput = filter;
    filter();
  }

  function renderQuoteProgress(quote) {
    if (!quote) return;
    const version = quote.approved;
    const checkingData = selectionControls?.checkingData ??
      Boolean(recordContent.querySelector(".sales-workspace.is-data-check"));
    const preview = !outputDocument.hidden && outputSheet?.status !== "review-history";
    const { steps, current } = getSalesQuoteFlow(quote.stage, quote,
      preview ? 2 : checkingData ? 1 : 0, Boolean(linkedSalesOrder(quote)));
    const journey = !quote.selection?.directFlow && quote.intake?.kind !== "inquiry";
    const labels = journey ? quoteJourneyLabels : steps;
    const stage = selectionControls?.pendingRevision ? 3 : current;
    const inspecting = selectionControls?.inspectStep;
    const index = preview ? (version ? 2 : stage) : inspecting ?? stage;
    if (recordPath.quote === quote && recordPath.step !== index) {
      recordPath.step = index;
      renderRecordPath();
    }
    const product = recordPage.querySelector("#quote-current-product");
    product.textContent = index === 0 ? selectionControls?.currentProduct ?? "" : "";
    product.title = product.textContent;
    product.hidden = !product.textContent;
    const draft = selectionControls?.draftOutput;
    const legacy = !preview && recordContent.querySelector("#sales-workspace-pricing-tab:not(:disabled)");
    const canOpenRevision = quote.stage === "revision" && Boolean(selectionControls?.revisionSheet ?? reviewControls?.generate);
    const enabled = labels.map((_, i) => {
      if (legacy) return i === (checkingData ? 0 : 1);
      if (i === index || outputPrecheck || savingOutput || !selectionControls?.switchStep) return false;
      if (i === 0) return true;
      if (i === 1) return selectionControls.canCheck;
      if (quote.selection?.directFlow) return false;
      if (i === 2 && selectionControls.revisionSheet !== undefined) return selectionControls.revisionSheet;
      if (i === 2 && quote.stage === "revision") return canOpenRevision;
      if (i === 2) return Boolean(version || (draft?.currentSheet && draft.generate));
      return i === stage && stage >= 3 || Boolean(version && i < stage &&
        (i === 3 || i === 4 || (i === 5 && version.contractId)));
    });
    // Viewing an earlier step does not undo progress on the document.
    const reached = reachedQuoteStep(stage, selectionControls, canOpenRevision);
    const hasProducts = Boolean((quote.selection?.lines ?? quote.intake?.lines)?.length);
    const owner = quote.owner || quote.selection?.owner || quote.intake?.owner || (ownsQuote(quote) ? salesperson : "");
    const person = recordPage.querySelector("#quote-owner");
    person.hidden = !owner;
    person.querySelector("strong").textContent = owner;
    person.title = owner ? "负责人 " + owner : "";
    const returned = quote.stage === "revision" && reached < 3;
    const stamp = JSON.stringify([labels, index, reached, enabled, Boolean(legacy), quote.id, hasProducts, returned,
      version?.contractId, version?.salesOrderId, quote.version]);
    if (outputProgress.dataset.state !== stamp) {
      outputProgress.dataset.state = stamp;
      const hints = journey && [
        hasProducts ? "核对各产品的图纸、规格和附件。" : "添加产品或上传图纸，开始选型。",
        "核对各产品价格和项目总运费。", "核对报价内容，确认后提交审核。",
        returned ? "本版已退回，请根据审核意见修改后重新提交。" : reached > 3 ? "本版报价已通过审核。" : "等待销售主管审核。",
        "跟进客户反馈，确认后生成合同。",
        version?.contractId ? "合同编号 · " + salesContractCode(version.contractId) : "核对合同和签章信息。",
        version?.salesOrderId ? "订单编号 · " + version.salesOrderId : "查看销售订单和办理进度。"
      ];
      const items = labels.map((text, i) => {
        const item = document.createElement("li");
        if (i === index) item.setAttribute("aria-current", "step");
        else if (i <= reached) item.className = "complete";
        if (enabled[i]) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = text;
          button.addEventListener("click", () => {
            if (legacy) {
              const tab = recordContent.querySelector(i === 0 ? "#sales-workspace-config-tab" : "#sales-workspace-pricing-tab");
              tab?.click();
              recordContent.querySelector(i === 0 ? "#sales-workspace-config-tab" : "#sales-workspace-pricing")?.focus();
              return;
            }
            if (outputPrecheck || savingOutput || !selectionControls?.switchStep) return;
            if (!outputDocument.hidden) {
              returnToQuoteDetails();
              if (!outputDocument.hidden) return;
            }
            if (i === 2 && selectionControls.revisionSheet) return selectionControls.switchStep(2);
            if (i === 2) {
              if (!outputQuote?.approved) selectionControls.switchStep(1);
              void generateOutput();
            } else if (i === 6 && linkedSalesOrder(outputQuote)) {
              location.assign(workspaceDestination({ project: linkedSalesOrder(outputQuote).id }, location.pathname));
            } else selectionControls.switchStep(i);
          });
          item.append(button);
        } else if (i > reached && i !== index) {
          const tip = quote.selection?.directFlow && i > 1
            ? (i === 3 ? "请先完成合同办理。" : "请在调价页保存并计算后生成单据。")
            : blockedSalesStep(i, reached, hasProducts, journey);
          if (!journey) item.append(salesStepHelp(text, tip));
          else if (!returned || i !== 3) hints[i] = tip;
        } else item.textContent = text;
        return item;
      });
      paintJourney(quote, items, index, reached, hints, returned);
    }
  }

  function editQuoteCustomer(quote) {
    if (!intake || quote !== outputQuote || !ownsQuote(quote)) return;
    intake.editCustomer(quote.intake, quote.id, party => {
      Object.assign(quote.intake, party);
      quote.customer = party.customer;
      if (quote.selection) Object.assign(quote.selection, party, { draftQuoteGenerated:false });
      if (recordPath.quote === quote) renderRecordPath();
      renderOutputAvailability();
      onQuoteChanged();
      try { localStorage.setItem(draftSignal, quote.intake.requestId); } catch { /* Same-tab view is current. */ }
      const message = "已同步到客户管理和本单";
      if (selectionControls?.notify) selectionControls.notify({ message });
      else window.NodoOrders.notify(message);
    });
  }

  function renderOutputAvailability() {
    const approved = Boolean(outputQuote?.versionId && outputQuote.approved.lineCount > 0 &&
      (!outputQuote.previewRecord || intakeOptions.allowQuoteSimulation));
    const draft = !outputQuote?.versionId && outputQuote?.intake?.kind === "quote" &&
      !outputQuote.selection?.review && !outputQuote.selection?.hasOfficialVersion
      ? selectionControls?.draftOutput : undefined;
    const revising = outputQuote?.stage === "revision";
    const revision = revising ? reviewControls : undefined;
    const readable = approved || Boolean(draft?.generate || revision?.generate);
    const generateReason = readable || !outputQuote ? "" : outputQuote.previewRecord ? "本地演示报价，发出与反馈均为模拟操作。" : draft?.reason
      || revision?.generateReason
      || (outputQuote.stage === "approval" ? "本版正在审核，批准后可生成正式报价单。"
        : outputQuote.stage === "revision" ? "本版已退回，请修改并重新提交审核。"
        : outputQuote.intake?.kind === "quote" && !outputQuote.intake.lines.length ? "请先添加产品，再提交报价核算。"
        : "当前还没有可生成报价单的整单核算结果或批准版本。");
    const busy = Boolean(outputPrecheck);
    const historical = recordPage.dataset.quoteHistory === "true";
    const writable = ownsQuote(outputQuote) && !historical && !outputQuote?.teamRead;
    const canApprove = supervisor && !historical && (!ownsQuote(outputQuote) || (canReviewOwn && outputQuote?.teamRead))
      && outputQuote?.selection?.review?.status === "approval";
    if (approveQuote) approveQuote.hidden = returnQuote.hidden = !canApprove;
    if (reviewDetailsButton) {
      const canViewDetails = canApprove && outputSheet?.status === "approval";
      const detailsOpen = Boolean(canViewDetails && outputDocument.hidden);
      reviewDetailsButton.hidden = !canViewDetails;
      reviewDetailsButton.textContent = detailsOpen ? "返回报价单" : "报价详情";
      reviewDetailsButton.setAttribute("aria-expanded", String(detailsOpen));
    }
    outputBar.hidden = !outputQuote;
    quoteInfo.hidden = outputBar.hidden;
    const preview = !outputDocument.hidden;
    renderQuoteProgress(outputQuote);
    const clearReason = draftClearReason(outputQuote);
    outputClear.disabled = historical || Boolean(clearReason) || clearingDraft;
    outputClear.title = clearReason || "清空报价内容";
    outputClear.hidden = preview || outputClear.disabled;
    outputGenerate.disabled = !readable || busy || !outputDocument.hidden;
    if (outputCheckFreight) {
      outputCheckFreight.hidden = !draft?.checkFreight || !writable || !outputDocument.hidden;
      outputCheckFreight.title = generateReason;
    }
    outputGenerate.title = generateReason || (revising ? "按已保存的修改重新生成待审核报价单"
      : approved ? "生成已批准的报价单" : "生成未审核的报价单草稿");
    outputSaveReview.hidden = !revising || !writable || preview || !reviewControls?.save;
    outputSaveReview.disabled = !reviewControls?.save;
    outputReview.hidden = !preview || !writable || !(draft || revision) || outputSheet?.status === "review-history";
    const viewingPriorReview = outputSheet?.status === "review-history";
    outputSave.hidden = !preview || !outputSheet || !writable || viewingPriorReview ||
      outputSheet.status === "approval" || (outputSheet.status === "revision-preview" && !revising);
    outputSave.disabled = busy || savingOutput;
    outputReviewButton.disabled = busy || savingOutput || !writable || viewingPriorReview || (revising ? !reviewControls?.open : !draft?.submit);
    outputReview.title = revising ? reviewControls?.reason ?? "正在读取退回报价。"
      : outputQuote?.stage === "approval" ? "本版已提交，等待销售主管审核。"
        : !outputQuote?.versionId
          ? draft?.submitReason || (draft ? "提交审核" : "正在读取报价。")
          : "当前版本已批准。";
    outputGenerate.hidden = selectionControls?.revisionSheet !== undefined || preview || !readable || !revising || !selectionControls?.checkingData;
    outputGenerate.textContent = busy ? "正在生成…" : "重新生成并核对";
    outputBack.hidden = !preview || outputSheet?.status === "approval"
      || (approved && !viewingPriorReview && Boolean(outputProgress.querySelector("button:not(.sales-step-help)")));
    outputBack.textContent = viewingPriorReview || approved || !writable ? "返回报价详情" : "返回修改";
    if (preview) outputPrint.hidden = outputExport.hidden = !approved;
    const editCustomer = recordPage.querySelector("#sales-output-customer-edit");
    const customerCreatedForQuote = outputQuote?.selection?.customerCreatedForQuote ?? outputQuote?.intake?.customerCreatedForQuote;
    editCustomer.hidden = preview || !(writable && customerCreatedForQuote && outputQuote?.intake?.customerId && outputQuote.stage === "selection" &&
      !outputQuote.versionId && !outputQuote.selection?.review && !outputQuote.selection?.hasOfficialVersion &&
      !outputQuote.selection?.lines.some(line => line.status === "submitted" || line.receipt));
    editCustomer.disabled = busy;
    editCustomer.onclick = editCustomer.hidden ? null : () => editQuoteCustomer(outputQuote);
    const order = linkedSalesOrder(outputQuote);
    const version = outputQuote?.approved;
    outputHistory.hidden = Boolean(outputQuote?.selection?.directFlow) || !quoteDetails || !outputQuote || outputQuote.isExample || !ledgerQuoteId(outputQuote);
    const locked = !writable || busy || !version || Boolean(order || version.contractId);
    if (outputSend) {
      outputSend.disabled = locked || !quoteFlowControls?.dispatch || !outputSheet?.id || Boolean(version?.dispatch);
      outputSend.hidden = outputSend.disabled;
      outputSend.title = version?.dispatch ? "本版报价已发出" : outputSend.disabled
        ? "请在报价跟进中登记实际发出信息" : "发送报价单 · 企业微信模拟";
    }
    const demonstration = outputQuote?.isExample || outputQuote?.previewRecord;
    outputContract.disabled = !quoteFlowControls?.contract || busy;
    outputContract.textContent = version?.contractId ? "查看合同" : "生成合同";
    outputContract.parentElement.title = version?.contractId ? "查看合同和审核状态"
      : !ownsQuote(outputQuote) ? "仅报价负责人可生成合同"
      : demonstration ? "演示报价不能生成合同"
      : "客户确认本版报价后可生成合同";
    const receipt = selectionControls?.inspectStep;
    recordPage.querySelector("#sales-upload-contract").disabled = outputContract.disabled;
    outputContract.parentElement.hidden = Boolean(version?.contractId) || receipt != null || selectionControls?.pendingRevision === true || preview || outputContract.disabled;
    outputGenerate.classList.toggle("primary", revising);
    outputContract.classList.toggle("primary", Boolean(version?.dispatch && !order));
    outputOrder.classList.toggle("primary", Boolean(order));
    outputOrder.parentElement.hidden = receipt != null || preview || !order;
    outputOrder.disabled = !order || busy;
    renderOutputNavigation(busy);
    const inReview = Boolean(outputQuote?.selection?.review);
    for (const item of selectionItems) {
      const key = item.dataset.selectionAction;
      const action = selectionControls?.actions[key];
      item.hidden = preview || !action;
      item.disabled = !action;
    }
    stepActions.hidden = !outputQuote || !stepActions.querySelector(":scope > :is(button,span):not([hidden])");
    const feedback = inReview ? reviewControls?.feedback : selectionControls?.feedback;
    const message = outputError || feedback?.text || "";
    if (message && message !== lastOutputFeedback && outputQuote) {
      if (outputError || feedback?.error) showSalesError(message);
      else if (selectionControls?.notify) selectionControls.notify({ message, tone: "success" });
      else window.NodoOrders.notify(message);
    }
    lastOutputFeedback = message;
  }

  function activeQuotes() {
    return currentQuotes().filter(quote => !legacyAEQuote(quote) && !quote.approved?.salesOrderId
      && !linkedSalesOrder(quote) && quote.customerOutcome !== "lost" && !quote.approved?.customerHold);
  }

  function renderOutputNavigation(busy) {
    const direct = outputQuote?.selection?.directFlow;
    const available = (direct ? quotes.filter(item => item.selection?.directFlow?.kind === direct.kind) : activeQuotes())
      .filter(quote => quote.intake?.kind !== "inquiry")
      .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
    const requestId = outputQuote?.requestId ?? outputQuote?.intake?.requestId;
    const index = available.findIndex(quote => requestId
      ? (quote.requestId ?? quote.intake?.requestId) === requestId
      : quote.id === outputQuote?.id);
    setDocumentPicker(recordPicker, available.map((quote, position) => ({
      code: [quote.id, quote.version].filter(Boolean).join(" · "),
      subject: isEmptySalesDraft(quote) ? [quote.intake.project?.name, listStage(quote).label].filter(Boolean).join(" · ") : quote.subject,
      context: quote.customer, project: quote.intake?.project?.name, current: position === index,
      href: salesRecordUrl(quote).href
    })), { disabled: busy });
  }

  function showOutputActions(quote) {
    outputQuote = quote.intake?.kind === "inquiry" ? null : quote;
    renderOutputAvailability();
  }

  outputReviewButton.addEventListener("click", () => {
    if (!outputDocument.hidden) {
      try {
        if (outputHasChanges()) {
          showOutputFailure("请先保存报价单修改，再提交审核。");
          outputSave.focus();
          return;
        }
      } catch (error) {
        showOutputFailure(error.message);
        return;
      }
    }
    if (outputQuote?.stage === "revision") reviewControls?.open?.(outputReviewButton);
    else selectionControls?.draftOutput?.submit?.(outputReviewButton);
  });
  outputSaveReview.addEventListener("click", () => reviewControls?.save?.());
  outputHistory.addEventListener("click", () => {
    if (!outputQuote || outputHistory.hidden) return;
    void quoteDetails.showHistory(ledgerQuoteId(outputQuote));
  });
  recordPage.querySelector("#sales-upload-contract").addEventListener("click", () => quoteFlowControls?.contract?.(true));
  outputContract.addEventListener("click", () => quoteFlowControls?.contract?.());
  outputOrder.addEventListener("click", () => {
    const order = linkedSalesOrder(outputQuote);
    if (order) location.assign(workspaceDestination({ project: order.id }));
  });

  if (approvalDialog) {
    const form = approvalDialog.querySelector("form");
    const reason = form.elements.namedItem("reason");
    const summary = approvalDialog.querySelector("#sales-approval-summary");
    const confirmation = approvalDialog.querySelector("#sales-approval-confirm");
    const cancel = approvalDialog.querySelector("#sales-approval-cancel");
    const error = approvalDialog.querySelector("#sales-approval-error");
    const openApproval = decision => {
      const review = outputQuote?.selection?.review;
      if (!supervisor || (ownsQuote(outputQuote) && !(canReviewOwn && outputQuote?.teamRead)) ||
          recordPage.dataset.quoteHistory === "true" || review?.status !== "approval" || approvalPending) return;
      approvalAction = { id: outputQuote.selection.id, round: review.round, decision };
      const returning = decision === "return";
      approvalDialog.querySelector("#sales-approval-title").textContent = returning ? "退回修改" : "批准报价";
      summary.textContent = outputQuote.id + " · " + review.version + " · " + outputQuote.customer;
      reason.closest("label").hidden = !returning;
      reason.required = returning;
      reason.value = error.textContent = "";
      confirmation.textContent = returning ? "确认退回" : "确认批准";
      confirmation.disabled = returning;
      approvalDialog.showModal();
      (returning ? reason : cancel).focus();
    };
    approveQuote.addEventListener("click", () => openApproval("approve"));
    returnQuote.addEventListener("click", () => openApproval("return"));
    cancel.addEventListener("click", () => { if (!approvalPending) approvalDialog.close(); });
    approvalDialog.addEventListener("cancel", event => { if (approvalPending) event.preventDefault(); });
    reason.addEventListener("input", () => { confirmation.disabled = !reason.value.trim() || approvalPending; });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const action = approvalAction;
      if (!action || approvalPending || (action.decision === "return" && !reason.value.trim())) return;
      approvalPending = confirmation.disabled = cancel.disabled = true;
      error.textContent = "";
      try {
        await window.WorkbenchArcScope.decideQuoteReview(action.id, action.round, action.decision, reason.value.trim());
        approvalDialog.close();
        try { localStorage.setItem(selectionSignal, crypto.randomUUID()); } catch { /* Other tabs can refresh manually. */ }
        await finishTeamReview(action.id);
        if (new URLSearchParams(location.search).get("review") === "1")
          location.assign(workspaceDestination({ view: "dashboard", todo: "approval" }) + "#home-workbench-todos");
      } catch (failure) {
        error.textContent = failure.message || "审批暂时无法提交，请重试。";
        showSalesError(error.textContent);
      } finally {
        approvalPending = confirmation.disabled = cancel.disabled = false;
      }
    });
  }

  function draftDeletionId(quote) {
    return quote.intake?.requestId ?? (quote.isExample ? exampleRequestId(quote.id) : null);
  }

  function draftDeletionReason(quote) {
    if (!quote) return "仅未使用的报价草稿可删除。";
    if (!ownsQuote(quote)) return "只能删除自己建立的报价草稿。";
    if (quote.intake?.requestId && (quote.selection?.lines.some(line => line.status === "submitted" || line.receipt)
      || quote.stage === "costing")) return "已有明细提交核算，不能删除整份报价。";
    const id = draftDeletionId(quote);
    if (quote.stage !== "selection" || quote.version || !id || published.some(item => item.requestId === id)) {
      return "仅未使用的报价草稿可删除。";
    }
    return "";
  }

  function draftClearReason(quote) {
    const doc = quote?.selection;
    if (!doc || quote.isExample) return "仅已保存的报价草稿可以清空内容。";
    if (draftDeletionReason(quote)) return "仅本人未提交的报价草稿可以清空内容。";
    if (!outputDocument.hidden) return "请返回报价详情后清空内容。";
    const { revision, edits, ...pricing } = doc.draftQuoteOutput ?? {};
    return doc.lines.length || doc.draftDrawings?.length || doc.previousDraftDrawings?.length ||
      Object.keys(edits ?? {}).length || Object.keys(pricing).length ? "" : "当前报价没有待清空的内容。";
  }

  outputClear.addEventListener("click", async () => {
    const quote = outputQuote;
    if (outputClear.disabled || clearDialog.open) return;
    const target = { id: draftDeletionId(quote), scope: quote.discountScope, lines: quote.selection.lines };
    clearTarget = target;
    clearStatus.textContent = "";
    clearConfirm.disabled = true;
    clearDialog.querySelector("#sales-output-clear-code").textContent = quote.id;
    clearDialog.showModal();
    try {
      const check = await window.WorkbenchArcScope.checkQuoteDraftDeletion(target.id);
      if (clearTarget !== target) return;
      if (check.lines.length !== target.lines.length || check.lines.some(({ key, revision }, index) =>
        key !== target.lines[index].key || revision !== target.lines[index].revision
      )) throw new Error("报价已更新，请刷新后重新确认清空。");
      target.token = check.token;
      clearConfirm.disabled = false;
    } catch (error) {
      if (clearTarget === target) {
        clearStatus.textContent = error.message;
        showSalesError(error.message);
      }
    }
  });

  clearCancel.addEventListener("click", () => clearDialog.close());
  clearDialog.addEventListener("close", () => { clearTarget = undefined; });
  clearDialog.addEventListener("cancel", event => {
    if (clearingDraft) event.preventDefault();
  });
  clearConfirm.addEventListener("click", async () => {
    const target = clearTarget;
    if (!target?.token || clearingDraft) return;
    clearingDraft = true;
    clearConfirm.disabled = clearCancel.disabled = true;
    clearConfirm.textContent = "正在清空…";
    clearStatus.textContent = "";
    let cleared;
    try {
      cleared = await quoteWorkspaceJson("/api/selection/quotes/" + encodeURIComponent(target.id) + "/clear-draft", {
        selectionWrite: { token: target.token },
      });
    } catch (error) {
      if (clearTarget === target) {
        clearStatus.textContent = error.message;
        showSalesError(error.message);
        clearConfirm.disabled = false;
      }
    } finally {
      clearingDraft = false;
      clearCancel.disabled = false;
      clearConfirm.textContent = "确认清空";
    }
    if (!cleared) return;

    const reopen = outputQuote?.selection?.id === target.id;
    if (reopen) closeRecord();
    stagedPreviewByQuote.delete(target.id);
    const editKey = "nodo.selection.edit." + target.id;
    try {
      sessionStorage.removeItem(editKey);
      sessionStorage.removeItem(editKey + "." + intakeOptions.ownerId);
      sessionStorage.removeItem("nodo.quote.calculation." + target.id);
      sessionStorage.removeItem("nodo.quote.sales-calculation." + target.id);
      localStorage.removeItem("nodo.quote.coefficients." + (target.scope ?? target.id));
      localStorage.setItem(selectionSignal, crypto.randomUUID());
    } catch { /* The service already cleared the quote. */ }
    const updated = acceptSelection(cleared);
    if (reopen) {
      const address = salesRecordUrl(updated);
      history.replaceState(history.state, "", address);
      openRecord(address.searchParams);
    }
    onQuoteChanged();
  });

  function outputHasChanges() {
    return collectQuoteOutputEdits().length > 0;
  }

  function quoteForDisplay(version) {
    return { ...version, lines: version.lines.map(line => ({
      ...line, specification: line.productKind === "accessory" || version.priceAudit?.[line.lineId]?.standalone
        ? line.specification : window.WorkbenchArcScope.cabinetSpecification(line.specification, line.productKind)?.replace(/(?<=\d)\s*mm\s*$/i, ""),
    })) };
  }

  function renderQuoteRows(root, outputLines, outputTotal, version, editRow) {
    outputTotal.textContent = formatAmount(version.amountCents / 100);
    const productFreight = version.productFreightCents ?? {};
    const unallocatedFreight = (version.freightCents ?? 0) - Object.values(productFreight).reduce((sum, cents) => sum + cents, 0);
    const freightRow = root.querySelector("#sales-output-freight-row");
    if (freightRow) {
      freightRow.hidden = unallocatedFreight <= 0;
      freightRow.querySelector("#sales-output-freight").textContent = formatAmount(unallocatedFreight / 100);
    }
    outputLines.replaceChildren();
    for (const [index, line] of version.lines.entries()) {
      const row = outputLines.insertRow();
      row.insertCell().textContent = index + 1;
      const product = document.createElement("th");
      product.scope = "row";
      product.textContent = line.name;
      row.append(product);
      row.insertCell().textContent = line.specification || "—";
      row.insertCell().textContent = line.quantity;
      row.cells[3].className = "tabular";
      row.insertCell().textContent = line.unit;
      const priceCell = row.insertCell();
      const amountCell = row.insertCell();
      const noteCell = row.insertCell();
      priceCell.className = amountCell.className = "tabular";
      const freightCents = productFreight[line.lineId ?? line.key] ?? 0;
      const delivered = deliveredUnit(line, freightCents);
      priceCell.textContent = formatAmount(delivered / 100);
      amountCell.textContent = formatAmount((line.amountCents + freightCents) / 100);
      noteCell.textContent = line.note || "—";
      editRow?.({ line, priceCell, amountCell, noteCell, delivered, freightCents, index });
    }
  }

  // Capture the empty sheet, so unsaved edits in the sales workspace cannot appear on an order.
  const orderSheetTemplate = outputDocument.querySelector(".sales-output-sheet")?.cloneNode(true);
  function orderQuoteSheet(version) {
    const sheet = orderSheetTemplate.cloneNode(true);
    const field = key => sheet.querySelector("#sales-output-" + key);
    field("code").textContent = [version.code, version.version].filter(Boolean).join(" · ");
    field("customer").textContent = version.customer;
    const date = new Date(version.approvedAt ?? "");
    field("date").textContent = Number.isFinite(date.getTime()) ? salesDayFormat.format(date) : "—";
    renderQuoteRows(sheet, field("lines"), field("total"), quoteForDisplay(version));
    for (const node of [sheet, ...sheet.querySelectorAll("[id], [aria-labelledby]")]) {
      if (node.id) node.id = "order-" + node.id;
      if (node.hasAttribute("aria-labelledby")) node.setAttribute("aria-labelledby", "order-" + node.getAttribute("aria-labelledby"));
    }
    return sheet;
  }

  function showGeneratedQuote(version, draft, reveal = true) {
    version = quoteForDisplay(version);
    outputSheet = version;
    outputEditors = [];
    const reviewCopy = version.status === "revision-preview" || version.status === "review-history";
    const working = !draft && version.quoteId && findDraft(version.code, version.quoteId);
    const nextVersion = working?.selection?.draftVersion;
    const canCopy = Boolean(outputCopy && canUseSales && !draft && !reviewCopy && !outputQuote.previewRecord &&
      version.id && version.customerId && version.selection?.length === version.lines.length &&
      version.ownerId === intakeOptions.ownerId);
    if (outputCopy) {
      outputCopy.hidden = !canCopy;
      outputCopy.disabled = savingOutput;
      outputCopy.textContent = nextVersion ? "打开 " + nextVersion : "另存为新版本草稿";
      outputCopy.title = nextVersion ? "继续办理现有版本" : "保留原报价和合同，可在新版本中补选附件";
    }
    const editableReturn = version.status === "revision-preview" && outputQuote?.stage === "revision"
      && ownsQuote(outputQuote) && recordPage.dataset.quoteHistory !== "true";
    if (outputExport) outputExport.hidden = reviewCopy;
    if (outputSaveStatus) outputSaveStatus.textContent = "";
    outputTitle.textContent = ["报价单详情", reviewCopy ? sheetVersionLabel(version) : version.version].filter(Boolean).join(" · ");
    recordPage.querySelector("#sales-output-code").textContent = version.code;
    recordPage.querySelector("#sales-output-customer").textContent = version.customer;
    const dateField = recordPage.querySelector("#sales-output-date");
    if (dateField) {
      const stamp = reviewCopy ? version.date : draft ? (outputQuote.selection?.createdAt ?? outputQuote.intake?.createdAt) : version.approvedAt;
      const date = new Date(stamp ?? "");
      dateField.textContent = Number.isFinite(date.getTime()) ? salesDayFormat.format(date) : "—";
    } else {
      // The archived workbench layouts use the same script with their original sheet.
      outputMeta.textContent = version.code + " · " + version.customer;
      const supplier = recordPage.querySelector("#sales-output-supplier");
      if (supplier) supplier.textContent = intakeOptions.company;
      const validUntil = recordPage.querySelector("#sales-output-valid-until");
      if (validUntil) validUntil.textContent = version.validUntil ? salesDayFormat.format(new Date(version.validUntil)) : "—";
      recordPage.querySelector(".sales-output-total > span").textContent = draft ? "整单报价合计" : "整单含税合计";
    }
    renderQuoteRows(recordPage, outputLines, outputTotal, version, ({ line, priceCell, amountCell, noteCell, delivered, freightCents, index }) => {
      if (editableReturn || (draft && outputNatureDialog) || (canCopy && !nextVersion)) {
        const price = document.createElement("input");
        price.type = "text";
        price.inputMode = "decimal";
        price.value = (delivered / 100).toFixed(2);
        const label = "第 " + (index + 1) + " 项 " + line.name;
        price.setAttribute("aria-label", label + "折扣单价");
        const total = document.createElement("input");
        total.type = "text";
        total.inputMode = "decimal";
        total.value = ((line.amountCents + freightCents) / 100).toFixed(2);
        total.setAttribute("aria-label", label + "折扣总价");
        const note = document.createElement("textarea");
        note.rows = 2;
        note.value = line.note ?? "";
        note.setAttribute("aria-label", "第 " + (index + 1) + " 项 " + line.name + "备注");
        const editor = { line, price, total, note, freightCents };
        total.addEventListener("input", () => { editor.priceSource = "total"; });
        price.addEventListener("input", () => {
          editor.priceSource = "unit";
        });
        const priceText = mountQuoteOutputEditor(priceCell, price);
        const totalText = mountQuoteOutputEditor(amountCell, total);
        const noteText = draft || editableReturn ? mountQuoteOutputEditor(noteCell, note) : noteCell;
        outputEditors.push(Object.assign(editor, { priceText, totalText, noteText }));
      }
    });
    if (!reveal) return;
    if (draft && !outputQuote?.selection?.review) setDraftPreviewAddress(true);
    outputScrollTop = recordBody.scrollTop;
    recordContent.hidden = true;
    outputDocument.hidden = false;
    renderRecordPath();
    recordBody.scrollTop = 0;
    outputTitle.focus({ preventScroll: true });
  }

  function sheetOpener() {
    if (!outputGenerate.hidden) return outputGenerate;
    return outputProgress.children[2]?.querySelector("button:not(.sales-step-help)")
      ?? recordContent.querySelector(".quote-generate-actions button:enabled")
      ?? recordContent.querySelector(".quote-pricing-actions .quote-primary-action");
  }

  async function generateOutput(action) {
    if (!outputQuote || outputGenerate.disabled) return;
    const quote = outputQuote;
    const revision = quote.stage === "revision";
    const draft = !revision && !quote.versionId;
    const draftControls = selectionControls?.draftOutput;
    const precheck = new AbortController();
    outputPrecheck = precheck;
    outputError = "";
    recordContent.inert = true;
    renderOutputAvailability();
    try {
      const requestId = quote.requestId ?? quote.intake?.requestId;
      const version = revision ? await reviewControls.generate()
        : draft ? await draftControls.generate()
        : quote.previewRecord ?? await window.WorkbenchArcScope.readQuoteVersion(quote.versionId, precheck.signal);
      if (outputPrecheck !== precheck) return;
      if ((!revision && !draft && version.id !== quote.versionId) ||
        version.quoteId !== requestId || !version.lines?.length) {
        throw new Error("未读取到本报价版本的完整明细。");
      }
      const invalid = version.lines.find(line => !line.name || !line.unit || !Number.isFinite(line.quantity) || line.quantity <= 0
        || !Number.isSafeInteger(line.unitPriceCents) || line.unitPriceCents < 0
        || !Number.isSafeInteger(line.amountCents) || line.amountCents < 0);
      if (invalid) throw new Error((invalid.name || "报价明细") + "的数量、单位或金额待核对。");
      if (version.lines.reduce((total, line) => total + line.amountCents, version.freightCents ?? 0) !== version.amountCents) {
        throw new Error("报价明细金额与整单合计不一致，请核对本版报价。");
      }
      if (draft && !draftControls.currentSheet) await draftControls.markGenerated(version);
      if (outputPrecheck !== precheck) return;
      showGeneratedQuote(version, draft, action !== "send");
      if (action === "print") printQuoteOutput();
      if (action === "send") {
        sendQuoteOutput();
        outputSheet = undefined;
        outputEditors = [];
      }
    } catch (error) {
      if (outputPrecheck === precheck) outputError = error instanceof Error ? error.message : "预检失败，请重试。";
    } finally {
      if (outputPrecheck === precheck) {
        outputPrecheck = undefined;
        recordContent.inert = false;
        renderOutputAvailability();
        if (outputError) sheetOpener()?.focus();
      }
    }
  }
  reviewDetailsButton?.addEventListener("click", () => {
    if (reviewDetailsButton.hidden) return;
    const showDetails = !outputDocument.hidden;
    outputDocument.hidden = showDetails;
    recordContent.hidden = !showDetails;
    renderRecordPath();
    renderOutputAvailability();
    recordBody.scrollTop = 0;
  });
  outputGenerate.addEventListener("click", () => void generateOutput());
  outputCheckFreight?.addEventListener("click", () => selectionControls?.draftOutput?.checkFreight?.());
  for (const item of selectionItems) {
    item.addEventListener("click", () => selectionControls?.actions[item.dataset.selectionAction]?.());
  }
  recordPage.querySelector("#sales-output-related").addEventListener("click", () => {
    if (!outputQuote) return;
    const intake = outputQuote.intake;
    const contact = intake?.customerSnapshot?.contact;
    const order = linkedSalesOrder(outputQuote);
    const version = outputQuote.approved;
    const contract = version?.contractId;
    const customerHref = intake?.customerId
      ? workspaceDestination({ role: "sales", view: "customers", customer: intake.customerId }) : null;
    openDocumentRelations(
      { label: version ? "报价单 · " + version.version : "报价单", value: outputQuote.id },
      [
        { label: "合同", records: [{
          value: salesContractCode(contract) || "未关联合同",
          href: contract && !version?.simulation
            ? workspaceDestination({ view: "order-contracts", contract, from: "quote" }) : null
        }] },
        { label: "销售订单", records: [{
          value: order?.id || "未转单",
          href: order ? workspaceDestination({ project: order.id }) : null
        }] }
      ],
      [["客户", outputQuote.customer, customerHref], ["项目", outputQuote.subject],
        ["负责人", outputQuote.owner ?? salesperson], ["需求来源", intake?.source],
        ["期望交期", intake?.due], ["本单联系人", contact && [contact.name, contact.phone].filter(Boolean).join(" · ")],
        ["报价类型", quoteType(outputQuote)], ["关联项目", intake?.project?.name]]
    );
  });
  outputRefresh.addEventListener("click", async () => {
    outputRefresh.disabled = true;
    try { await restoreDrafts(); }
    finally { outputRefresh.disabled = false; }
  });

  function setDraftPreviewAddress(preview) {
    const url = new URL(location.href);
    if (preview) url.searchParams.set("quoteStep", "sheet");
    else url.searchParams.delete("quoteStep");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }

  function returnToQuoteDetails() {
    if (savingOutput) return;
    try {
      if (outputHasChanges() && !window.confirm("尚未保存核对页的修改，放弃这些修改并返回吗？")) return;
    } catch (error) {
      if (!window.confirm(error.message + " 放弃核对页的修改并返回吗？")) return;
    }
    setDraftPreviewAddress(false);
    outputDocument.hidden = true;
    outputSheet = undefined;
    outputEditors = [];
    recordContent.hidden = false;
    renderRecordPath();
    renderOutputAvailability();
    recordBody.scrollTop = outputScrollTop;
    sheetOpener()?.focus({ preventScroll: true });
  }
  outputBack?.addEventListener("click", returnToQuoteDetails);
  outputSend?.addEventListener("click", sendQuoteOutput);
  outputPrint.addEventListener("click", printQuoteOutput);
  outputExport?.addEventListener("click", () => {
    if (!outputSheet || savingOutput || exportingOutput) return;
    try {
      if (outputHasChanges()) {
        const copy = outputCopy && !outputCopy.hidden;
        showOutputFailure(copy ? "请先另存为新版本草稿，或恢复原价后导出原报价。" : "请先保存修改，再导出 Excel。");
        (copy ? outputCopy : outputSave).focus();
        return;
      }
      if (outputSheet.quoteOutput?.orderNature) void exportQuoteOutput(outputSheet);
      else openOrderNature("export");
    } catch (error) {
      showOutputFailure(error.message);
    }
  });
  outputSave?.addEventListener("click", async () => {
    const sheet = outputSheet;
    if (sheet?.status !== "revision-preview") return openOrderNature("save");
    if (savingOutput || !reviewControls?.saveSheet || outputSave.hidden) return;
    const inputs = outputEditors.flatMap(({ price, total, note }) => [price, total, note]);
    try {
      const edits = collectQuoteOutputEdits();
      if (!edits.length) {
        outputSaveStatus.textContent = "报价单没有修改。";
        return;
      }
      savingOutput = true;
      inputs.forEach(input => { input.disabled = true; });
      renderOutputAvailability();
      const saved = await reviewControls.saveSheet(sheet.reviewSource, edits);
      if (outputSheet !== sheet) return;
      showGeneratedQuote(saved, false, false);
    } catch (error) {
      if (outputSheet === sheet) showOutputFailure(error.message);
    } finally {
      savingOutput = false;
      inputs.forEach(input => { input.disabled = false; });
      renderOutputAvailability();
    }
  });
  outputCopy?.addEventListener("click", async () => {
    const sheet = outputSheet;
    if (savingOutput || outputCopy.hidden || !sheet?.id) return;
    const working = findDraft(sheet.code, sheet.quoteId);
    if (working?.selection?.draftVersion && !outputEditors.length) {
      location.assign(salesRecordUrl(working).href);
      return;
    }
    try {
      const edits = collectQuoteOutputEdits();
      savingOutput = true;
      outputCopy.disabled = true;
      for (const { price, total } of outputEditors) price.disabled = total.disabled = true;
      // Reuse the same request ID after a lost response, but never for different prices.
      const signature = JSON.stringify(edits);
      if (sheet.copySignature !== signature) {
        sheet.copyRequestId = crypto.randomUUID();
        sheet.copySignature = signature;
      }
      const receipt = await quoteWorkspaceJson("/api/customers/quote-copy", {customerWrite: {
        requestId: sheet.copyRequestId, versionId: sheet.id,
        edits: edits.map(({ key, unitPriceCents }) => ({ key, unitPriceCents })),
      }});
      if (!receipt.code || receipt.selection?.id !== sheet.quoteId || !receipt.selection.draftVersion) throw new Error("请刷新工作台核对新报价草稿。");
      if (sheet === outputSheet) {
        const url = salesRecordUrl({ id: receipt.code, requestId: receipt.selection.id, selection: receipt.selection });
        if (!edits.length) url.searchParams.set("quoteStep", "configuration");
        location.assign(url.href);
      }
    } catch (error) {
      if (sheet === outputSheet) showOutputFailure(error.message || "未能另存为新版本草稿，请重试。");
    } finally {
      savingOutput = false;
      if (sheet === outputSheet) {
        outputCopy.disabled = false;
        for (const { price, total } of outputEditors) price.disabled = total.disabled = false;
      }
    }
  });
  outputNatureCancel?.addEventListener("click", () => outputNatureDialog.close());
  outputNatureDialog?.addEventListener("cancel", event => {
    if (savingOutput) event.preventDefault();
  });
  outputNatureForm?.addEventListener("submit", event => {
    event.preventDefault();
    if (!savingOutput) void confirmQuoteOutput();
  });

  function mountQuoteOutputEditor(cell, control) {
    const printValue = document.createElement("span");
    printValue.className = "sales-output-edit-value";
    printValue.textContent = cell.textContent;
    control.className = "sales-output-edit-control";
    cell.replaceChildren(control, printValue);
    control.addEventListener("input", updateQuoteOutputPreview);
    return printValue;
  }

  function updateQuoteOutputPreview() {
    outputSaveStatus.textContent = "";
    try {
      collectQuoteOutputEdits();
    } catch (error) {
      outputSaveStatus.textContent = error.message;
      outputTotal.textContent = "待核对";
    }
  }

  function readQuotePrice(input, label) {
    const value = input.value.trim();
    if (!/^(?:[0-9]{1,10}(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(value) || Number(value) > 1_000_000_000) {
      throw new Error(label + "无效，请输入最多两位小数的非负金额。");
    }
    return Math.round(Number(value) * 100);
  }

  function collectQuoteOutputEdits() {
    const edits = [];
    if (!outputEditors.length) return edits;
    const shares = outputSheet.productFreightCents ?? {};
    let total = outputSheet.freightCents ?? 0;
    const freightRow = recordPage.querySelector("#sales-output-freight-row");
    if (freightRow) freightRow.hidden = total <= Object.values(shares).reduce((sum, amount) => sum + amount, 0);
    for (const editor of outputEditors) {
      const { line, price, note } = editor;
      const key = line.lineId ?? line.key;
      const freightCents = shares[key] ?? 0;
      const change = { key, revision: line.revision };
      let cents = line.unitPriceCents;
      if (editor.priceSource === "unit") {
        const entered = readQuotePrice(price, line.name + "的折扣单价");
        cents = entered === deliveredUnit(line, editor.freightCents) ? line.unitPriceCents
          : entered - Math.round(editor.freightCents / line.quantity);
        if (cents < 0) throw new Error(line.name + "的折扣单价不能低于每件分摊的运费。");
      } else if (editor.priceSource === "total") {
        const entered = readQuotePrice(editor.total, line.name + "的折扣总价");
        const net = entered - freightCents;
        if (net < 0) throw new Error(line.name + "的折扣总价不能低于本行运费。");
        cents = net === line.amountCents ? line.unitPriceCents : Math.round(net / line.quantity);
        if (net !== line.amountCents && Math.round(cents * line.quantity) !== net) {
          throw new Error(line.name + "的总价扣除运费后无法按数量均分到分，请调整总价或填写折扣单价。");
        }
      }
      const amount = cents === line.unitPriceCents ? line.amountCents : Math.round(cents * line.quantity);
      const delivered = window.WorkbenchArcScope.quoteDeliveredUnitCents(cents, line.quantity, amount, freightCents);
      if (editor.priceSource !== "unit" || editor.freightCents !== freightCents) price.value = (delivered / 100).toFixed(2);
      editor.freightCents = freightCents;
      total += amount;
      if (editor.priceSource !== "total") editor.total.value = ((amount + freightCents) / 100).toFixed(2);
      if (cents !== line.unitPriceCents) change.unitPriceCents = cents;
      if (note.value !== (line.note ?? "")) change.note = note.value;
      if ("unitPriceCents" in change || "note" in change) edits.push(change);
    }
    if (!Number.isSafeInteger(total)) throw new Error("整单报价金额超出可保存范围，请核对单价。");
    outputTotal.textContent = formatAmount(total / 100);
    return edits;
  }

  function deliveredUnit(line, freightCents) {
    return window.WorkbenchArcScope.quoteDeliveredUnitCents(line.unitPriceCents, line.quantity, line.amountCents, freightCents);
  }

  function openOrderNature(action) {
    if (!outputSheet || !outputNatureDialog || outputNatureDialog.open || savingOutput) return;
    outputNatureAction = action;
    outputNatureMessage.textContent = "";
    const previous = outputSheet.quoteOutput?.orderNature;
    for (const option of outputNatureForm.elements.orderNature) option.checked = option.value === previous;
    outputNatureConfirm.textContent = { print: "确认并打印", export: "确认并导出" }[action] ?? "保存";
    outputNatureDialog.showModal();
  }

  function printQuoteOutput() {
    if (!outputSheet || savingOutput) return;
    try {
      if (outputCopy && !outputCopy.hidden && outputHasChanges()) {
        showOutputFailure("请先另存为新版本草稿，或恢复原价后打印原报价。");
        outputCopy.focus();
        return;
      }
      if (outputSheet.status === "revision-preview" && outputHasChanges()) {
        showOutputFailure("请先保存修改，再打印报价单。");
        outputSave.focus();
        return;
      }
      if (!outputNatureDialog || outputQuote?.previewRecord || recordPage.dataset.quoteHistory === "true" ||
          outputSheet.status === "revision-preview" || outputSheet.status === "review-history") {
        printQuoteSheet();
        return;
      }
      if (outputHasChanges()) {
        showOutputFailure("请先保存修改，再打印报价单。");
        outputSave.focus();
        return;
      }
      if (outputSheet.quoteOutput?.orderNature) printQuoteSheet();
      else openOrderNature("print");
    } catch (error) {
      showOutputFailure(error.message);
    }
  }

  function printQuoteSheet() {
    const markup = printableQuoteAttachment();
    recordPage.querySelector(".sales-quote-print-frame")?.remove();
    const frame = document.createElement("iframe");
    frame.className = "sales-quote-print-frame";
    frame.title = "报价单打印";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.addEventListener("load", () => {
      const printWindow = frame.contentWindow;
      if (!printWindow) {
        frame.remove();
        return;
      }
      printWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
      try {
        printWindow.focus();
        printWindow.print();
      } catch {
        frame.remove();
        showOutputFailure("暂时无法打开打印窗口，请重试。");
      }
    }, { once: true });
    frame.srcdoc = markup;
    recordPage.append(frame);
  }

  function printableQuoteAttachment() {
    const sheet = outputDocument.querySelector(".sales-output-sheet");
    const stylesheet = document.querySelector("#sales-output-styles, link[href*='workbench-sales.css']")?.sheet;
    const rules = Array.from(stylesheet?.cssRules ?? []);
    const print = rules.find(rule => rule instanceof CSSMediaRule && rule.conditionText === "print");
    const paper = rules.find(rule => /^@page\s+sales-quotation\b/.test(rule.cssText));
    if (!sheet || !print || !paper) throw new Error("无法读取报价单打印模板，请刷新后重试。");
    const sheetRule = rule => rule instanceof CSSStyleRule &&
      /\.sales-output-(sheet|parties|table|total|freight|edit)\b/.test(rule.selectorText);
    const layout = [...rules.filter(sheetRule), ...Array.from(print.cssRules).filter(sheetRule)]
      .map(rule => rule.cssText).join("\n");
    const typography = getComputedStyle(sheet);
    return [
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
      '<title>报价单</title><style>',
      ':root { font-family: ' + (typography.fontFamily || 'sans-serif') + '; font-size: ' + (typography.fontSize || '14px') +
        '; line-height: ' + (typography.lineHeight || '1.4') + '; font-synthesis: none;',
      '--workspace-caption-size: ' + typography.getPropertyValue("--workspace-caption-size") + ';',
      '--row-height: ' + typography.getPropertyValue("--row-height") + '; }',
      '*, *::before, *::after { box-sizing: border-box; }',
      'body { margin: 0; background: white; page: sales-quotation; }',
      '@media screen { body { max-width: 210mm; margin-inline: auto; padding-inline: 11mm; } }',
      'h2, h3, dl, dd { margin: 0; }',
      '.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }',
      '.tabular { font-variant-numeric: tabular-nums; }',
      'table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; }',
      'th, td { border-bottom: 1px solid var(--line); }',
      'th { height: 36px; line-height: 16px; font-weight: 500; }',
      'td { height: var(--row-height); vertical-align: middle; }',
      paper.cssText,
      layout,
      '</style></head><body><main id="sales-record"><div id="sales-output-document">' +
        sheet.outerHTML + '</div></main></body></html>',
    ].join("\n");
  }

  function sendQuoteOutput() {
    const quote = outputQuote;
    const dispatch = quoteFlowControls?.dispatch;
    if (!dispatch || !outputSheet?.id || outputSheet.id !== quote?.versionId ||
      !ownsQuote(quote) || quote.approved.dispatch || linkedSalesOrder(quote)) return;
    try {
      if (dispatch(printableQuoteAttachment()) && !outputDocument.hidden) outputSaveStatus.textContent = "已通过企业微信模拟发出。";
    } catch (error) {
      const message = error instanceof Error ? error.message : "暂时无法发送报价单，请重试。";
      if (outputDocument.hidden) outputError = message;
      else showOutputFailure(message);
    }
  }

  function downloadQuoteFile(data, type, filename) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const download = document.createElement("a");
    download.href = url;
    download.download = filename;
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  const quoteExcelMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  async function exportQuoteOutput(sheet) {
    exportingOutput = true;
    outputExport.disabled = true;
    outputSaveStatus.textContent = "正在导出 Excel…";
    const task = window.WorkbenchArcScope?.beginTask?.("导出报价 Excel", "加载工作簿");
    const date = recordPage.querySelector("#sales-output-date")?.textContent;
    const snapshot = { ...sheet, date, salesSizeOrder: "WHD" };
    try {
      const { buildQuoteExcel, quoteExcelFilename } = await import("./arc-segmented-control/dist/quote-excel.js?v=quote-prices-1228e");
      if (outputSheet !== sheet) return;
      task?.update(0, "整理报价与成本明细");
      const data = await buildQuoteExcel(snapshot);
      if (outputSheet !== sheet) return;
      downloadQuoteFile(data, quoteExcelMime, quoteExcelFilename(snapshot));
      outputSaveStatus.textContent = "已生成 Excel 文件。";
    } catch (error) {
      if (outputSheet === sheet) showOutputFailure("无法导出 Excel，请重试。");
      console.error("Quote Excel export failed", error);
    } finally {
      task?.end();
      exportingOutput = false;
      outputExport.disabled = false;
    }
  }

  async function confirmQuoteOutput() {
    const sheet = outputSheet;
    if (!sheet) return;
    const printing = outputNatureAction === "print";
    const exporting = outputNatureAction === "export";
    const data = new FormData(outputNatureForm);
    const orderNature = data.get("orderNature");
    savingOutput = true;
    const controls = [outputNatureConfirm, outputNatureCancel];
    controls.forEach(control => { control.disabled = true; });
    outputNatureMessage.textContent = "";
    try {
      const edits = collectQuoteOutputEdits();
      const result = await window.WorkbenchArcScope.saveQuoteOutput(sheet.quoteId, {
        versionId: sheet.id ?? null, revision: sheet.quoteOutput?.revision ?? 0, orderNature, edits,
      });
      if (outputSheet !== sheet) return;
      sheet.quoteOutput = result;
      if (result.projectFreightCents !== undefined) {
        sheet.freightCents = result.projectFreightCents;
        sheet.productFreightCents = result.productFreightCents ?? {};
      }
      const changes = new Map(edits.map(edit => [edit.key, edit]));
      for (const editor of outputEditors) {
        const { line, priceText, totalText, noteText } = editor;
        const edit = changes.get(line.key);
        if (edit?.unitPriceCents !== undefined) {
          if (line.unitPriceCents !== edit.unitPriceCents) line.amountCents = Math.round(edit.unitPriceCents * line.quantity);
          line.unitPriceCents = edit.unitPriceCents;
        }
        editor.priceSource = undefined;
        if (edit?.note !== undefined) line.note = edit.note;
        priceText.textContent = formatAmount(deliveredUnit(line, editor.freightCents) / 100);
        totalText.textContent = formatAmount((line.amountCents + editor.freightCents) / 100);
        noteText.textContent = line.note || "—";
      }
      if (outputEditors.length) sheet.amountCents = sheet.lines.reduce((sum, line) => sum + line.amountCents, sheet.freightCents ?? 0);
      if (!sheet.id) selectionControls?.draftOutput?.saved(result);
      outputNatureDialog.close();
      outputSaveStatus.textContent = "";
      if (printing) printQuoteSheet();
      if (exporting) void exportQuoteOutput(sheet);
    } catch (error) {
      if (outputSheet !== sheet) return;
      if (outputNatureDialog.open) outputNatureMessage.textContent = error instanceof Error ? error.message : "暂时无法保存报价单。";
      else showOutputFailure("暂时无法打开打印窗口，请重试。");
    } finally {
      savingOutput = false;
      controls.forEach(control => { control.disabled = false; });
    }
  }

  function closeRecord() {
    resetHeader();
    clearCopyFeedback();
    activeRecordKey = null;
    disposeRecord?.();
    disposeRecord = undefined;
    activeReviewStatus = undefined;
    reviewControls = undefined;
    selectionControls = undefined;
    quoteFlowControls = undefined;
    outputPrecheck?.abort();
    outputPrecheck = undefined;
    outputQuote = null;
    outputError = "";
    outputSheet = undefined;
    outputEditors = [];
    if (outputNatureDialog?.open) outputNatureDialog.close();
    if (approvalDialog?.open && !approvalPending) approvalDialog.close();
    disposeDrawing?.();
    disposeDrawing = undefined;
    if (outputRelated.open && !recordPage.hidden) outputRelated.close();
    if (clearDialog.open) clearDialog.close();
    lastOutputFeedback = "";
    if (!outputDocument.hidden) {
      outputDocument.hidden = true;
      renderRecordPath();
    }
    outputLines.replaceChildren();
    outputDocument.querySelector("[data-review-drawings]")?.remove();
    recordContent.hidden = false;
    recordContent.inert = false;
    recordContent.replaceChildren();
    renderOutputAvailability();
  }

  function openRecord(route) {
    useLocalQuoteService(recordBody);
    const id = route.get("quote");
    const requestId = route.get("rid");
    const version = route.get("version");
    if (route.get("review") === "1" && supervisor && requestId) {
      void openTeamApproval(id, requestId);
      return;
    }
    const official = requestId && published.find(item => item.requestId === requestId);
    const draft = route.has("line") && !version ? findDraft(id, requestId) : undefined;
    const quote = draft ? (draft.selection?.hasOfficialVersion ? official : draft) : findQuote(id, requestId, version);
    const lines = quote && selectionLines(quote);
    const line = route.has("line") ? lines?.find(item => item.key === route.get("line"))
      : firstOpenLine(lines);
    if (!quote || (route.has("line") && !line && !quote.versionId)) {
      closeRecord();
      setRecordPath("", "");
      const message = document.createElement("p");
      message.className = "sales-record-notice";
      message.setAttribute("role", "status");
      message.textContent = !canUseSales ? "当前账号无权查看销售报价"
        : !recordsLoaded ? "正在读取报价…" : !quote && (version ? quoteServiceUnavailable : restoreFailed)
        ? "暂时无法读取这张报价，请恢复连接后刷新。" : quote ? "这张报价中找不到指定明细。"
          : version ? "找不到指定的报价版本。" : "找不到这张报价。";
      recordContent.append(message);
      if (!canUseSales || recordsLoaded) showSalesError(message.textContent);
      return;
    }

    const hasOrder = quote.approved?.salesOrderId || linkedSalesOrder(quote);
    const historical = route.get("quoteHistory") === "1" || legacyAEQuote(quote) || Boolean(hasOrder);
    if (quote.versionId) {
      if (activeRecordKey === quote.versionId && recordPage.dataset.quoteHistory === String(historical)) return;
      closeRecord();
      activeRecordKey = quote.versionId;
      recordPage.dataset.quoteHistory = String(historical);
      if (historical && !route.has("quoteHistory")) {
        history.replaceState(history.state, "", salesRecordUrl(quote, undefined, location.hash === "#customer-followup", true));
      }
      setRecordPath(quote.id, historical ? quote.version + " · 历史报价" : quote.version, quote,
        historical ? "" : listStage(quote).label);
      recordBody.scrollTop = 0;
      showOutputActions(quote);
      let requestedStep = historical ? quoteHistorySteps.indexOf(route.get("quoteStep")) : -1;
      disposeRecord = window.WorkbenchArcScope.mountQuoteFlow(recordContent, {
        version: quote.approved,
        mountContract: intakeOptions.mountContract,
        orderLinked: Boolean(linkedSalesOrder(quote)),
        onSelectionControls(controls) {
          if (activeRecordKey !== quote.versionId) return;
          selectionControls = controls;
          renderOutputAvailability();
          // Use the same availability and version checks as the visible stage buttons.
          if (requestedStep >= 0 && controls?.switchStep) {
            const step = requestedStep;
            requestedStep = -1;
            requestAnimationFrame(() => {
              if (activeRecordKey !== quote.versionId) return;
              const address = new URL(location.href);
              address.searchParams.delete("quoteStep");
              history.replaceState(history.state, "", address);
              outputProgress.children[step]?.querySelector("button:not(.sales-step-help)")?.click();
            });
          }
        },
        previewRecord: quote.previewRecord,
        formatAmount, allowSimulation: Boolean(intakeOptions.allowQuoteSimulation),
        historical, readOnly: historical || !ownsQuote(quote),
        allowLinkedOrderContract: ownsQuote(quote) && !legacyAEQuote(quote) && Boolean(linkedSalesOrder(quote)),
        onSimulateDispatch() {
          if (activeRecordKey !== quote.versionId || !quoteFlowControls?.dispatch) return;
          if (outputDocument.hidden) void generateOutput("send");
          else sendQuoteOutput();
        },
        onActions(controls) {
          if (activeRecordKey !== quote.versionId) return;
          quoteFlowControls = controls;
          renderOutputAvailability();
          const next = new URL(location.href);
          if (controls?.contract && !linkedSalesOrder(quote) && next.searchParams.get("action") === "convert") {
            next.searchParams.delete("action");
            history.replaceState(history.state, "", next);
            controls.contract();
          }
        },
        onDestination(kind, id) {
          if (activeRecordKey !== quote.versionId) return;
          if (kind === "contract") {
            selectionControls?.switchStep?.(5);
            recordBody.scrollTop = 0;
            return;
          }
          location.assign(workspaceDestination({ project: id }, location.pathname));
        },
        onChanged(detail) {
          if (activeRecordKey !== quote.versionId) return;
          const projected = { ...quote, ...projectApprovedQuote(detail), isExample: Boolean(quote.isExample || detail.isExample) };
          if (detail.simulation && quote.previewRecord) {
            Object.assign(quote, projected);

            onQuoteChanged();
          }
          showOutputActions(projected);
          if (!detail.simulation) {
            if (detail.contractId) intakeOptions.onContractsChanged?.();
            publishChange(detail);
            if (!historical && detail.customerOutcome === "lost") {
              location.replace(workspaceDestination({ view: "order-sales", analysis: "quotes", quoteStatus: "lost" }, location.pathname));
            }
          }
        }
      });
      return;
    }

    const keyFor = lineKey => (quote.intake?.requestId ?? quote.id) + "." + (lineKey ?? "") + (historical ? ".history" : "");
    function syncAddress(currentLine) {
      const address = salesRecordUrl(quote, currentLine?.key, false, historical);
      if (address.href !== location.href) history.replaceState(history.state, "", address);
      const product = !historical && !quote.selection?.review && currentLine?.name;
      const stage = product ? (quoteDraftStep(quote) ? listStage(quote).label : salesLineStageLabel(currentLine))
        : quote.selection?.review || isEmptySalesDraft(quote) ? listStage(quote).label : stages[quote.stage].label;
      setRecordPath(quote.id, historical ? "历史报价" : product || stage, quote, product ? stage : "");
    }
    const openSheetInitially = route.get("quoteStep") === "sheet";
    const openAccessoryInitially = route.get("picker") === "accessory";
    const engineeringChange = !historical && ownsQuote(quote) && line && route.get("line") === line.key
      ? route.get("engineeringChange") : null;
    syncAddress(line);
    const reviewStatus = quote.selection?.review?.status;
    if (activeRecordKey === keyFor(line?.key) && activeReviewStatus === reviewStatus && !engineeringChange) return;
    closeRecord();
    recordPage.dataset.quoteHistory = String(historical);
    activeRecordKey = keyFor(line?.key);
    activeReviewStatus = reviewStatus;
    showOutputActions(quote);
    if (!line) {
      if (quote.intake?.kind !== "inquiry") {
        showLegacyWorkspace(quote, openAccessoryInitially);
        return;
      }
      documentSheet.render(quote);
      recordContent.append(documentSheet.element);
      documentSheet.element.querySelector("h1").focus({ preventScroll: true });
      return;
    }
    disposeRecord = window.WorkbenchArcScope.mountQuoteSelection(recordContent, {
      quote, initialLine: line.key, openAccessoryInitially, openSheetInitially,
      deskEntry: !historical && ownsQuote(quote) && !quote.teamRead && route.get("deskLine") === line.key
        ? { revision: route.get("deskRev"), scene: route.get("deskScene") === "1" } : undefined,
      openConfigInitially: route.get("quoteStep") === "configuration", formatAmount, discountScope: quote.discountScope ?? quote.intake.requestId,
      openTechnicalCostingInitially: route.get("technicalCosting") === "1",
      initialEngineeringChange: engineeringChange ?? undefined,
      readOnly: historical || !ownsQuote(quote), direct: !intakeOptions.office && supervisor && ownsQuote(quote),
      initialStagedDrawing: stagedPreviewByQuote.get(quote.intake.requestId),
      onStagedDrawing: id => stagedPreviewByQuote.set(quote.intake.requestId, id),
      onDirectCreated({ id, kind }) {
        location.assign(workspaceDestination(kind === "order" ? { project: id }
          : { view: "order-contracts", contract: id }, location.pathname));
      },
      onPreview: quote.selection?.directFlow ? undefined : () => {
        if (outputQuote?.intake?.requestId === quote.intake.requestId && outputDocument.hidden) void generateOutput();
      },
      onReviewControls(controls) {
        reviewControls = controls;
        renderOutputAvailability();
      },
      onSelectionControls(controls) {
        selectionControls = controls;
        if (controls && importReceipt?.id === quote.intake.requestId) {
          if (Date.now() - importReceipt.time < 15000) controls.notify({ message: importReceipt.message });
          importReceipt = undefined;
        }
        renderOutputAvailability();
      },
      onChanged(doc, notifyOtherTabs) {
        const updated = acceptSelection(doc);
        if (!outputDocument.hidden && (doc.review?.status === "approval" || doc.hasOfficialVersion)) {
          outputDocument.hidden = true;
          outputSheet = undefined;
          outputEditors = [];
          recordContent.hidden = false;
          recordBody.scrollTop = 0;
        }
        activeReviewStatus = doc.review?.status;
        const currentLine = doc.lines.find(item => keyFor(item.key) === activeRecordKey);
        syncAddress(currentLine ?? firstOpenLine(doc.lines));
        if (!doc.lines.length) {
          const emptyUrl = location.href;
          requestAnimationFrame(() => {
            if (location.href === emptyUrl) openRecord(new URL(emptyUrl).searchParams);
          });
        }
        showOutputActions(updated);

        onQuoteChanged();
        if (notifyOtherTabs) {
          try { localStorage.setItem(selectionSignal, crypto.randomUUID()); }
          catch { /* Other tabs can refresh from the service. */ }
        }
        if (doc.hasOfficialVersion || (doc.quoteFamily && doc.review?.status === "approval")) void restoreDrafts();
      },
      onLine(key) {
        const nextLine = selectionLines(quote)?.find(item => item.key === key);
        if (!nextLine) return;
        activeRecordKey = keyFor(key);
        syncAddress(nextLine);
      }
    });
  }

  async function openTeamApproval(code, id) {
    const key = "approval:" + id;
    if (activeRecordKey === key) return;
    closeRecord();
    recordPage.dataset.quoteHistory = "false";
    activeRecordKey = key;
    setRecordPath("", "待主管审核");
    const message = document.createElement("p");
    message.className = "sales-record-notice";
    message.setAttribute("role", "status");
    message.textContent = "正在读取送审报价…";
    recordContent.append(message);
    try {
      const review = await quoteWorkspaceJson("/api/workspace/reviews/" + encodeURIComponent(id));
      if (activeRecordKey !== key) return;
      if (review.code !== code || review.status !== "approval") throw new Error("该报价已处理，请返回待办。");
      const lines = review.lines.map(({ key, name, fields, unitPriceCents }) => ({
        key, name, unitPriceCents, productKind: fields.kind, unit: fields.unit,
        specification: [fields.width, fields.depth, fields.height].every(Boolean)
          ? [fields.width, fields.depth, fields.height].join(" × ") : fields.model || "",
        note: fields.quoteRemark, quantity: Number(fields.quantity),
        amountCents: Math.round(unitPriceCents * Number(fields.quantity)),
      }));
      outputQuote = { id: code, customer: review.customer, subject: review.subject, requestId: id, stage: "approval", teamRead: true,
        ownerId: review.ownerId, selection: { id, review: { round: review.round, version: review.version, status: "approval" } } };
      message.remove();
      setRecordPath(code, "报价详情 · " + review.version + " · 待主管审核", outputQuote);
      showGeneratedQuote({ ...review, quoteId: id, lines, approvedAt: review.submittedAt }, false);
      const detail = document.createElement("div");
      detail.className = "sales-quote-document";
      const table = document.createElement("div");
      detail.append(table);
      recordContent.append(detail);
      const savedAccessories = new Map((review.accessories ?? []).map(item => [item.id, item]));
      const accessories = review.lines.flatMap(({ key, fields }) => [
        ...(fields.extras ?? []).flatMap((part, index) => part.name?.trim()
          ? [{ id: key + ":" + index, name: part.name, type: "自制件" }] : []),
        ...["accessory", "auxiliary"].flatMap(kind => (fields.catalogParts?.[kind] ?? []).map(part => ({
          id: key + ":" + part.id, name: part.name, specification: part.specification,
          price: part.price == null || part.price === "" ? undefined : Number(part.price),
          type: kind === "accessory" ? "自制件" : "采购件",
        }))),
      ].map(part => ({ ...part, ...savedAccessories.get(part.id), lineId: key })));
      const { dispose } = window.WorkbenchArcScope.mountQuoteDetailTabs(table, {
        salesDetail: { audit: review.priceAudit, costStatus: "未记录",
          renderFactor: row => window.WorkbenchArcScope.discountLabel(row.discountFactor ?? 1) },
        formatAmount, total: review.amountCents / 100,
        lines: lines.map((line, index) => {
          const fields = review.lines[index].fields;
          return {
            id: line.key, name: line.name, specification: window.WorkbenchArcScope.cabinetSpecification(line.specification, fields.kind),
            material: fields.material, cabinetMaterial: fields.cabinetMaterial, mountMaterial: fields.mountMaterial,
            quantity: line.quantity, unit: line.unit,
            type: window.WorkbenchArcScope.productDiscountType({ ...fields, model: fields.model ?? "" }, line.name)?.label
              ?? fields.series,
            discountFactor: review.productDiscountFactors?.[line.key] ?? review.discountFactor ?? 1,
            unitPrice: line.unitPriceCents / 100, amount: line.amountCents / 100,
          };
        }),
        costs: review.costs ?? [], costEmptyMessage: "该送审版本未保存成本明细。",
        accessories, productFreightCents: review.productFreightCents,
        freight: Math.max(0, (review.freightCents ?? 0) -
          Object.values(review.productFreightCents ?? {}).reduce((sum, cents) => sum + cents, 0)) / 100,
      });
      disposeRecord = dispose;
      const files = review.lines.flatMap(item => item.files.map(file => {
        const link = document.createElement("a");
        link.className = "ow-link";
        link.href = (document.documentElement.dataset.trialPrefix || "") + "/api/workspace/reviews/" + encodeURIComponent(id) + "/drawings/" + encodeURIComponent(file.id);
        link.textContent = item.name + " · " + file.name;
        return link;
      }));
      if (files.length) {
        const section = document.createElement("section");
        section.className = "fo-stack";
        section.dataset.reviewDrawings = "";
        const heading = document.createElement("h2");
        heading.textContent = "送审原图";
        section.append(heading, ...files);
        outputDocument.append(section);
        detail.append(section.cloneNode(true));
      }
      renderOutputAvailability();
    } catch (error) {
      if (activeRecordKey === key) message.textContent = error.message;
    }
  }

  function openCreate({ customer, customerName, opportunity } = {}) {
    intake?.open(customer, customerName, opportunity);
  }
  window.addEventListener("nodo:quote-ledger-changed", () => {
    try { localStorage.setItem(selectionSignal, Date.now() + "." + Math.random()); }
    catch { /* Storage can be unavailable. This tab still reloads from the server. */ }
    void restoreDrafts();
  });
  window.addEventListener("storage", event => {
    if (event.key === draftSignal || event.key === selectionSignal) void restoreDrafts();
  });
  window.addEventListener("focus", async () => {
    if (officeSales && recordsLoaded) { void restoreDrafts(); return; }
    if (!recordsLoaded || !await readPublished()) return;

    onQuoteChanged();
    intakeOptions.onRestored();
  });
  const quoteDetails = officeSales ? mountQuoteDetails({
    ownerId: intakeOptions.ownerId, supervisor,
    onChanged: finishTeamReview,
    onClose: intakeOptions.onDetailClosed,
    original(record) {
      if (record.salesOrder && record.state === "active") {
        return { href: workspaceDestination({ project: record.salesOrder }), label: "查看销售订单" };
      }
      const quote = record.approved ? projectApprovedQuote(record.approved)
        : { id: record.code, requestId: record.id };
      return { href: salesRecordUrl(quote, record.firstLineId, record.stage === "sent",
        Boolean(record.approved?.salesOrderId || record.approved?.customerOutcome === "lost")), label: "查看报价原单" };
    }
  }) : null;
  void restoreDrafts();

  return {
    orderQuoteSheet, openCreate, openNewOrder, openNewContract, openRecord, closeRecord, syncDetails: id => quoteDetails?.sync(id),
    refresh: restoreDrafts, refreshOrders, refreshTeamReviews, refreshOwnQuoteReviews,
    get orderSourceState() { return orderSourceState; },
    get orderSync() { return { loading: !!orderRead, last:lastOrderRead, next:nextOrderRead,
      failed: failures > 0, stale: failures > 0 && !!lastOrderRead && orderSourceState === "ready" }; },
    get recordsLoaded() { return recordsLoaded; },
    get deskReadFailed() { return restoreFailed || quoteServiceUnavailable; },
    retryDesk: () => restoreDrafts({ deskReadOnly: true }),
    refreshDeskQuote: async (id, signal) => {
      const record = quotes.find(row => row.intake?.requestId === id && row.selection?.id === id && !row.versionId);
      const previous = record?.selection;
      if (!previous || !ownsQuote(record) || record.versionId || record.teamRead || record.previewRecord ||
          record.isExample || previous.hasOfficialVersion || previous.review || previous.directFlow) return false;
      const doc = await window.WorkbenchArcScope.getSelection(id, signal);
      if (signal.aborted || record.selection !== previous || !quotes.includes(record) ||
          doc.id !== id || doc.ownerId !== previous.ownerId || doc.hasOfficialVersion || !Array.isArray(doc.lines) ||
          doc.lines.some(row => !row.key || !row.fields || !Array.isArray(row.files))) return false;
      acceptSelection(doc);
      onQuoteChanged({ deskOnly: true });
      return true;
    },
    get quoteServiceUnavailable() { return quoteServiceUnavailable; },
    closeCreate: () => intake?.close(),
    get homeQuotes() {
      const reviewing = new Set(teamReviews.filter(item => item.selfReview).map(item => item.requestId));
      const projects = new Map();
      const own = workbenchRecords(activeQuotes()).filter(quote => {
        if (!quote.isTask) return false;
        const id = quote.requestId ?? quote.selection?.id ?? quote.intake?.requestId;
        if (quote.stage !== "approval" || !reviewing.has(id)) return true;
        if (quote.selection?.relatedQuotes) projects.set(id, quote.selection.relatedQuotes);
        return false;
      });
      const reviews = teamReviews.map(item => projects.has(item.requestId)
        ? { ...item, relatedQuotes: projects.get(item.requestId) } : item);
      return [...previewDraftTodos(own, intakeOptions.ownerId, intakeOptions.previewDraftArchive), ...reviews];
    },
    get localTodoQuotes() {
      return currentQuotes().filter(quote => quote.isExample && quote.isTask &&
        (quote.stage === "approved" || quote.stage !== "sent" && Boolean(quote.selection)));
    },
    get localTodoSentQuotes() { return currentQuotes().filter(quote => quote.isExample && quote.stage === "sent"); },
    get reportQuotes() {
      const sources = new Map(quotes.filter(quote => quote.selection?.id).map(quote => [quote.selection.id, quote.selection]));
      const records = new Map();
      const versions = new Map();
      for (const quote of workbenchRecords(published)) {
        const count = versions.get(quote.requestId) ?? 0;
        versions.set(quote.requestId, count + 1);
      }
      for (const quote of workbenchRecords(currentQuotes())) {
        const key = quote.requestId ?? quote.selection?.id;
        if (key && (quote.versionId || quote.selection) && !records.has(key)) records.set(key, quote);
      }
      return [...records].map(([key, quote]) => {
        const source = sources.get(key);
        const fields = source?.lines[0]?.fields;
        return { ...quote, reportProductKind: fields?.kind, reportProductSeries: fields?.series, reportProductModel: fields?.model,
          reportCustomerId: source?.customerId, reportCustomerIndustry: source?.customerIndustry,
          reportApprovedVersions: versions.get(key) };
      });
    },
    get pipelineQuotes() {
      const byRequest = new Map(workbenchRecords(currentQuotes()).map(quote => [
        quote.requestId ?? quote.intake?.requestId ?? quote.id, quote
      ]));
      return [...byRequest.values()].map(quote => ({
        ...quote, statusLabel: listStage(quote).label,
        statusTone: stages[quote.stage].tone,
        customerId: quote.intake?.customerId ?? quote.approved?.customerId ??
          (quote.requestId && findDraft(quote.id, quote.requestId)?.intake?.customerId)
      }));
    },
    get sentQuotes() { return currentSentQuotes().filter(quote => !legacyAEQuote(quote)); },
    get sentQuoteHistory() { return currentSentQuotes(); }
  };
}
