// Loaded before the two workbench bundles. Never move business data between tabs.
(() => {
  "use strict";
  const build = document.currentScript?.dataset.build;
  const account = JSON.parse(document.getElementById("nodo-account")?.textContent || "null");
  if (!account?.id || !build || window.nodoUpdate) return;
  const key = "nodo.update.resume.v1";
  const scope = JSON.stringify([account.id, account.role, location.href]);
  const idle = 5000;
  const guards = new Map();
  let resume = {}, previous, target, checking = false, retry, leaving = false;
  let editing = 0, changed = performance.now(), composing = false, writes = 0;
  const pointers = new Set(), unknown = new Set();
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    sessionStorage.removeItem(key);
    if (saved && saved.scope === scope && Date.now() - saved.time < 120000) {
      previous = saved;
      // This contains navigation and camera state only. Drafts have their own stores.
      resume = saved.views;
    }
  } catch { /* A storage check below prevents unattended reloads. */ }

  window.nodoUpdate = {
    register(name, read) {
      guards.set(name, read);
      return () => { if (guards.get(name) === read) guards.delete(name); };
    },
    take(name) {
      const value = resume[name];
      delete resume[name];
      return value;
    },
  };

  const activity = () => {
    changed = performance.now();
    editing++;
    if (target && !checking) later(idle);
  };
  for (const event of ["keydown", "wheel", "input", "change", "click", "paste", "drop"]) {
    addEventListener(event, activity, { capture: true, passive: true });
  }
  addEventListener("pointerdown", e => { pointers.add(e.pointerId); activity(); }, true);
  for (const event of ["pointerup", "pointercancel"]) {
    addEventListener(event, e => { pointers.delete(e.pointerId); activity(); }, true);
  }
  addEventListener("blur", () => { pointers.clear(); activity(); });
  addEventListener("compositionstart", () => { composing = true; activity(); }, true);
  addEventListener("compositionend", () => { composing = false; activity(); }, true);
  function input(event) {
    const field = event.target;
    if (!(field instanceof Element) || !field.matches('input,textarea,select,[contenteditable]')) return;
    // Only explicitly recoverable fields may opt out. No copying passwords,
    // files, free-form business data or incomplete orders to shared storage.
    if (field.matches('[type="search"],[role="searchbox"]') ||
        field.closest(".eng-cabinet-fields,.cp-shell,.sel-page [data-spec]")) return;
    unknown.add(field);
  }
  addEventListener("input", input, true);
  addEventListener("change", input, true);

  // Observe uploads and mutations without consuming requests or their responses.
  const request = window.fetch.bind(window);
  window.fetch = function(resource, init) {
    const method = init?.method || resource?.method || "GET";
    if (/^(GET|HEAD|OPTIONS)$/i.test(method)) return request(resource, init);
    // The message feed long-polls with a POST. A sync wait is not a write.
    if (resource === "/api/workspace/messages" && typeof init?.body === "string" &&
        init.body.length < 1024) {
      try { if (JSON.parse(init.body).op === "sync") return request(resource, init); }
      catch { /* Count unknown request formats as writes. */ }
    }
    writes++;
    try { return request(resource, init).finally(() => { writes--; }); }
    catch (error) { writes--; throw error; }
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function(...args) {
    writes++;
    const done = () => { writes--; this.removeEventListener("loadend", done); };
    this.addEventListener("loadend", done);
    try { return send.apply(this, args); }
    catch (error) { done(); throw error; }
  };

  let status, currentMessage, warning;
  function paint() {
    if (!currentMessage || !status) return;
    const compact = status.parentElement.clientWidth < 180;
    const title = compact ? (warning ? "已暂停" : "待更新") : currentMessage;
    status.style.textAlign = compact ? "center" : "left";
    status.style.borderInlineStart = compact ? "" : "3px solid " + (warning ? "#d14343" : "#ce891d");
    status.style.padding = compact ? "3px 0" : "2px 0 2px 7px";
    if (status.textContent !== title) status.textContent = title;
  }
  function note(message, error = false) {
    if (!document.body || !status && !message) return;
    const rail = document.querySelector(".workspace-rail-tools");
    if (!rail) return;
    if (!status) {
      status = document.createElement("div");
      status.id = "nodo-update-status";
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      status.style.cssText = "font:500 12px/1.5 system-ui,sans-serif;min-width:0;color:var(--rail-text);overflow-wrap:anywhere";
      new ResizeObserver(paint).observe(status);
    }
    if (status.parentElement !== rail)
      rail.insertBefore(status, rail.querySelector(":scope > .workspace-account"));
    currentMessage = message;
    warning = error;
    status.hidden = !message;
    status.title = message;
    status.setAttribute("aria-label", message);
    paint();
  }
  function later(delay) {
    clearTimeout(retry);
    if (!document.hidden && !leaving) retry = setTimeout(check, delay);
  }
  function wait(reason, error = false, delay = 3000) {
    note(reason, error);
    later(delay);
  }
  function active() {
    return document.hidden || !navigator.onLine || composing || pointers.size > 0 ||
      performance.now() - changed < idle;
  }
  const visible = el => el.isConnected && el.getClientRects().length && !el.closest('[hidden],[inert]');
  function hold() {
    if (writes) return "正在处理，完成后更新";
    if (Array.from(document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-busy="true"],[role="progressbar"]'))
        .some(el => visible(el) && !(el.matches(".cp-drawer") && guards.has("picker"))))
      return "新版就绪，完成当前操作后更新";
    for (const field of unknown) {
      if (!field.isConnected) unknown.delete(field);
      else if (field.closest("dialog:not([open])")) unknown.delete(field);
      else return "新版就绪，等待完成编辑";
    }
    if (document.querySelector(".eng-cabinet") && !guards.has("cabinet") ||
        document.querySelector(".sel-page") && !guards.has("quote")) return "新版就绪，等待编辑器";
    return "";
  }
  async function probe() {
    const response = await request("/api/workspace/build", {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(9000),
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw Error();
    const data = await response.json();
    if (data.actor !== account.id || data.role !== account.role) return null;
    if (!/^[\da-f]{24}$/.test(data.build)) throw Error();
    return data.build;
  }

  let channel;
  try {
    channel = new BroadcastChannel("nodo.workspace.build.v1");
    channel.onmessage = event => {
      // A sibling may wake us up, but can never authorize a reload or a save.
      if (event.data !== build && event.data !== target) void check();
    };
  } catch { /* Visibility and the normal heartbeat also detect releases. */ }

  async function check() {
    if (checking || leaving || document.hidden) return;
    if (!navigator.onLine) { if (target) note("连接中断，已暂停更新", true); return; }
    checking = true;
    try {
      const next = await probe();
      if (!next) {
        target = undefined;
        return wait("登录状态已变化，已暂停更新", true, 60000);
      }
      if (next === build) { target = undefined; note(""); return; }
      if (target !== next) { target = next; channel?.postMessage(next); }
      if (previous?.to === next && previous.from === build && Date.now() - previous.time < 120000) {
        return wait("新版尚未就绪，稍后重试", true, 60000);
      }
      if (active()) return wait("新版就绪，空闲后更新", false, idle);
      const reason = hold();
      if (reason) return wait(reason);
      const here = location.href, serial = editing;
      const readers = [...guards];
      const unchanged = () => !active() && !writes && serial === editing && location.href === here &&
        readers.length === guards.size && readers.every(([name, read]) => guards.get(name) === read);
      const views = {}, checks = [];
      for (const [name, read] of readers) {
        const state = read();
        if (state.error) return wait(state.error, true, 15000);
        if (state.hold) return wait(state.hold);
        if (state.view) views[name] = state.view;
        if (state.verify) checks.push(state.verify);
      }
      for (const verify of checks) {
        const problem = await verify(AbortSignal.timeout(12000));
        if (!unchanged()) return wait("新版就绪，空闲后更新", false, idle);
        if (problem) return wait(problem, true, 15000);
      }
      // Repeat the server/actor check after asynchronous saves. A keystroke,
      // project change or new guard while waiting invalidates this whole pass.
      if (await probe() !== next || !unchanged() || hold()) return later(idle);
      for (const [name, read] of readers) {
        const state = read();
        if (state.hold || state.error || JSON.stringify(state.view) !== JSON.stringify(views[name])) return later(idle);
      }
      if (!dispatchEvent(new Event("beforeunload", {cancelable:true}))) return wait("新版就绪，等待草稿保存");
      const marker = JSON.stringify({scope:JSON.stringify([account.id,account.role,here]), time:Date.now(), from:build, to:next, views});
      try {
        sessionStorage.setItem(key, marker);
        if (sessionStorage.getItem(key) !== marker) throw Error();
      } catch { return wait("浏览器暂存不可用，已暂停更新", true, 30000); }
      leaving = true;
      location.reload();
    } catch {
      if (target) wait("暂时无法检查草稿，已暂停更新", true, 15000);
    } finally { checking = false; }
  }
  addEventListener("online", check);
  addEventListener("pageshow", () => { leaving = false; void check(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void check(); });
  setInterval(check, 60000);
})();
