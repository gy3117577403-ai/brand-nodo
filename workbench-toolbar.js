"use strict";

(() => {
  const openDialogs = "dialog[open], [role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']";
  const actions = "button, a[href], summary, input[type='button'], input[type='submit'], [role='button']";
  const owners = new Map();
  let activation;

  function toolbarAction(element) {
    return element instanceof HTMLElement &&
      getComputedStyle(element).getPropertyValue("--nodo-toolbar-control").trim() === "1";
  }

  function select(dialog, trigger) {
    if (owners.has(dialog) || !toolbarAction(trigger)) return;
    owners.set(dialog, trigger);
    trigger.setAttribute("data-nodo-toolbar-open", "");
  }

  function release(dialog) {
    const trigger = owners.get(dialog);
    owners.delete(dialog);
    if (trigger && !Array.from(owners.values()).includes(trigger)) {
      trigger.removeAttribute("data-nodo-toolbar-open");
    }
  }

  document.addEventListener("click", event => {
    const trigger = event.target instanceof Element && event.target.closest(actions);
    activation = toolbarAction(trigger) ? { trigger } : undefined;
    if (!activation) return;
    const current = activation;
    setTimeout(() => { if (activation === current) activation = undefined; }, 0);
  }, true);

  document.addEventListener("beforetoggle", event => {
    if (!(event.target instanceof HTMLDialogElement)) return;
    if (event.newState === "open") {
      const trigger = event.source ?? activation?.trigger ?? document.activeElement;
      const controls = trigger?.getAttribute("aria-controls")?.split(/\s+/);
      if (event.source || activation || controls?.includes(event.target.id)) select(event.target, trigger);
    } else {
      release(event.target);
    }
  }, true);

  document.addEventListener("close", event => release(event.target), true);

  // Portaled dialogs can mount after the click handler returns. Tie the highlighted action to that dialog's lifetime.
  new MutationObserver(changes => {
    for (const dialog of owners.keys()) {
      if (!dialog.isConnected || !dialog.matches(openDialogs)) release(dialog);
    }
    if (!activation) return;
    for (const change of changes) {
      if (change.type === "attributes" && change.target.matches(openDialogs)) {
        select(change.target, activation.trigger);
      }
      for (const node of change.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(openDialogs)) select(node, activation.trigger);
        for (const dialog of node.querySelectorAll(openDialogs)) select(dialog, activation.trigger);
      }
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "data-state"] });
})();
