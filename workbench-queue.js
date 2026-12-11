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
}

function isPlainActivation(event) {
  return !event.defaultPrevented && event.button === 0 &&
    !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

function bindQueueRows(rows, triggerSelector = ".queue-row-trigger", onFocusRow) {
  rows.addEventListener("click", event => {
    if (!isPlainActivation(event) || event.target.closest("a, button, input, select, textarea, label, summary") ||
      window.getSelection()?.isCollapsed === false) return;
    event.target.closest("tr")?.querySelector(triggerSelector)?.click();
  });
  rows.addEventListener("keydown", event => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const row = event.target.closest("tr");
    const next = event.key === "ArrowUp" ? row?.previousElementSibling : row?.nextElementSibling;
    const trigger = next?.querySelector(triggerSelector);
    if (!trigger) return;
    event.preventDefault();
    trigger.focus();
    onFocusRow?.(next);
  });
}

function bindWorkspaceTabKeys(list) {
  list.addEventListener("keydown", event => {
    if (event.defaultPrevented || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = [...list.querySelectorAll('[role="tab"]')].filter(tab => !tab.hidden && !tab.disabled);
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const last = tabs.length - 1;
    const next = { ArrowLeft: index ? index - 1 : last, ArrowRight: index < last ? index + 1 : 0,
      Home: 0, End: last }[event.key];
    event.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  });
}
