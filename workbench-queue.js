"use strict";

const queueDateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function formatQueueDate(value) {
  return queueDateFormat.format(new Date(value)).replaceAll("/", "-");
}

function fillQueueFields(container, fields) {
  for (const node of container.querySelectorAll("[data-field]")) {
    const name = node.dataset.field;
    if (Object.hasOwn(fields, name)) node.textContent = fields[name];
  }
}

function setQueueStatus(container, { label, tone }) {
  const badge = container.querySelector('[data-field="stage"]');
  badge.textContent = label;
  badge.classList.add(tone);
}

function setQueueRowSelection(row, selected) {
  row.dataset.selected = String(selected);
  row.querySelector(".queue-row-trigger").setAttribute("aria-pressed", String(selected));
}

function bindQueueRows(rows, trigger = ".queue-row-trigger") {
  rows.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
      event.target.closest("a, button, input, select, textarea, label, summary") ||
      window.getSelection()?.isCollapsed === false) return;
    event.target.closest("tr")?.querySelector(trigger)?.click();
  });
  rows.addEventListener("keydown", event => {
    if (event.defaultPrevented || (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
      !event.target.matches(trigger)) return;
    const row = event.target.closest("tr");
    const next = event.key === "ArrowUp" ? row?.previousElementSibling : row?.nextElementSibling;
    const nextTrigger = next?.querySelector(trigger);
    if (!nextTrigger) return;
    event.preventDefault();
    nextTrigger.focus();
  });
}
