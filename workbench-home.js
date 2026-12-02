"use strict";

function mountHomeWorkbench(page, { projects, people, currentOwner, quote, framePreview }) {
  const claimProject = projects.find(project => project.id === "PRJ-0025");
  const returnedProject = projects.find(project => project.id === "PRJ-0012");
  const items = [
    {
      id: quote.id, title: "AE-202 报价待发出", context: quote.customer + " · " + quote.subject,
      module: "销售报价", label: "已批准待发出", tone: "green", assignee: currentOwner, updated: quote.updated,
      next: "核对 " + quote.version + " 报价和 " + quote.drawing.revision + " 原图。发送后在原报价登记发出。",
      handoff: "已批准对客报价 " + quote.version, from: "批准岗",
      source: quote.id + " / " + quote.version, sourceContext: quote.drawing.file,
      href: "?role=sales&quote=" + quote.id, action: "打开原报价"
    },
    {
      id: claimProject.id, title: "柜体图纸待技术接收", context: claimProject.name,
      module: "技术任务", label: "待技术接收", tone: "blue",
      assignee: claimProject.owner, updated: "2026-12-03T10:26:00",
      next: "等待技术岗接收柜体图纸，并核对安装空间和接线要求。",
      handoff: "已提交柜体图纸及现场尺寸", from: people[currentOwner].name + " · 销售",
      source: claimProject.id, sourceContext: claimProject.name,
      href: "?role=eng&project=" + claimProject.id, action: "打开技术任务"
    },
    {
      id: returnedProject.id, title: "交接退回补件", context: returnedProject.name,
      module: "销售报价", label: "待补件", tone: "amber", needsAttention: true,
      assignee: returnedProject.owner, updated: "2026-12-03T10:08:00",
      next: "补齐最新版柜体原图和现场接线说明，再交给技术复核。",
      handoff: "图纸版本与接线说明缺失，已退回", from: people.xu.name + " · 技术",
      source: returnedProject.id, sourceContext: returnedProject.name,
      href: "?project=" + returnedProject.id, action: "打开原项目"
    }
  ];

  const categories = {
    mine: item => item.assignee === currentOwner,
    waiting: item => item.assignee !== currentOwner,
    attention: item => Boolean(item.needsAttention)
  };
  const cards = [...page.querySelectorAll("[data-home-filter]")];
  const rows = page.querySelector("#home-rows");
  const count = page.querySelector("#home-count");
  const clear = page.querySelector("#home-clear");
  const empty = page.querySelector("#home-empty");
  const detail = page.querySelector("#home-detail");
  const status = page.querySelector("#home-selection-status");
  const rowTemplate = page.querySelector("#home-row-template").content;
  const detailTemplate = page.querySelector("#home-detail-template").content;
  let filter = null;
  let selected;

  function makeRow(item) {
    const row = rowTemplate.firstElementChild.cloneNode(true);
    row.dataset.task = item.id;
    fillQueueFields(row, { ...item, owner: people[item.assignee].name, date: formatQueueDate(item.updated) });
    row.querySelector("time").dateTime = item.updated;
    setQueueStatus(row, item);
    setQueueRowSelection(row, selected === item);
    return row;
  }

  function selectItem(item) {
    if (selected === item) return;
    selected = item;
    for (const row of rows.children) setQueueRowSelection(row, row.dataset.task === item?.id);
    if (!item) {
      const message = document.createElement("p");
      message.className = "queue-empty";
      message.textContent = "当前没有可查看的待办";
      detail.replaceChildren(message);
      status.textContent = "";
      return;
    }

    const content = detailTemplate.cloneNode(true);
    fillQueueFields(content, { ...item, owner: people[item.assignee].name, date: formatQueueDate(item.updated) });
    setQueueStatus(content, item);
    content.querySelector("time").dateTime = item.updated;
    const target = new URL(item.href, location.href);
    if (framePreview) target.searchParams.set("layout", "frame");
    content.querySelector("[data-home-source]").href = target.href;
    detail.replaceChildren(content);
    status.textContent = "已打开" + item.title + "的详情";
  }

  function renderQueue() {
    const matching = filter ? items.filter(categories[filter]) : items;
    rows.replaceChildren(...matching.map(makeRow));
    count.textContent = matching.length + " 条";
    empty.hidden = matching.length > 0;
    clear.hidden = filter === null;
    for (const card of cards) {
      card.setAttribute("aria-pressed", String(card.dataset.homeFilter === filter));
    }
    selectItem(matching.includes(selected) ? selected : matching[0] ?? null);
  }

  for (const card of cards) {
    const key = card.dataset.homeFilter;
    card.querySelector(".home-metric-count").textContent = items.filter(categories[key]).length;
    card.addEventListener("click", () => {
      filter = filter === key ? null : key;
      renderQueue();
    });
  }
  clear.addEventListener("click", () => {
    const previous = cards.find(card => card.dataset.homeFilter === filter);
    filter = null;
    renderQueue();
    previous?.focus({ preventScroll: true });
  });
  bindQueueRows(rows, row => selectItem(items.find(item => item.id === row.dataset.task)));
  renderQueue();
}
