// Loaded before the two workbench bundles. Never move business data between tabs.
(() => {
  "use strict";
  const build = document.currentScript?.dataset.build;
  const account = JSON.parse(document.getElementById("nodo-account")?.textContent || "null");
  if (!account?.id || !build || window.nodoUpdate) return;
  const key = "nodo.update.resume.v1";
  const scope = JSON.stringify([account.id, account.role, location.href]);
  const {workspace, preference} = document.currentScript.dataset;
  const guards = new Map();
  let resume = {}, leaving = false;
  let editing = 0, composing = false, writes = 0;
  const pointers = new Set(), unknown = new Set();
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    sessionStorage.removeItem(key);
    if (saved && saved.scope === scope && saved.to === build && Date.now() - saved.time < 120000) {
      // This contains navigation and camera state only. Drafts have their own stores.
      resume = saved.views;
    }
  } catch { /* Installation checks storage before switching. */ }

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

  const activity = () => { editing++; };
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
    // The business list's header and row checkboxes are a transient selection, never draft edits.
    if (field.matches('#home-todo-table table[data-selectable] input[type="checkbox"]:is([data-nav="head"],[data-nav="row"])')) return;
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

  const visible = el => el.isConnected && el.getClientRects().length && !el.closest('[hidden],[inert]');
  function hold() {
    if (writes) return "操作正在处理，请完成后重试。";
    if (Array.from(document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-busy="true"],[role="progressbar"]'))
        .some(el => visible(el) && !(el.matches(".cp-drawer") && guards.has("picker"))))
      return "请先完成当前操作，再点击立即更新。";
    for (const field of unknown) {
      if (!field.isConnected) unknown.delete(field);
      else if (field.closest("dialog:not([open])")) unknown.delete(field);
      else return "请先保存或结束本页编辑。";
    }
    if (document.querySelector(".eng-cabinet") && !guards.has("cabinet") ||
        document.querySelector(".sel-page") && !guards.has("quote")) return "编辑器正在加载，请稍后重试。";
    return "";
  }
  // Detection may only display an offer. The two actions below are user gestures.
  let trigger, panel, main, message, meter, phase = "offer", progress = 0, hint = "", error = false;
  let target = null, checking = false, channel;
  const busy = () => phase === "download" || phase === "verify";
  const ready = () => phase === "ready" || phase === "verify";
  const compactVersion = data => data.version || data.build.slice(0, 8);
  const open = () => {
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    position();
  };
  function close(focus = false) {
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (focus) trigger.focus();
  }
  function position() {
    if (!panel || panel.hidden || !trigger?.isConnected) return;
    const rect = trigger.getBoundingClientRect();
    panel.style.left = Math.max(10, Math.min(rect.left, innerWidth - panel.offsetWidth - 10)) + "px";
    panel.style.bottom = Math.max(10, Math.min(innerHeight - rect.top + 8, innerHeight - panel.offsetHeight - 10)) + "px";
  }
  function mount(rail) {
    if (!trigger) {
      trigger = document.createElement("button");
      trigger.type = "button";
      trigger.id = "nodo-update-status";
      trigger.setAttribute("aria-controls", "nodo-update-panel");
      trigger.setAttribute("aria-expanded", "false");
      trigger.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg><span></span>';
      panel = document.createElement("section");
      panel.id = "nodo-update-panel";
      panel.hidden = true;
      panel.setAttribute("aria-label", "软件更新");
      panel.innerHTML = '<div class="nu-title"><strong>软件更新</strong><button type="button" aria-label="关闭软件更新">×</button></div>'
        + '<p class="nu-edition"></p><div class="nu-subject"></div><div class="nu-notes"></div>'
        + '<progress aria-label="下载进度" max="100" hidden></progress>'
        + '<p class="nu-message" role="status" aria-live="polite"></p>'
        + '<div class="nu-actions"><button type="button">稍后更新</button><button type="button"></button></div>';
      document.body.append(panel);
      main = panel.querySelector(".nu-actions button:last-child");
      message = panel.querySelector(".nu-message");
      meter = panel.querySelector("progress");
      trigger.addEventListener("click", () => { if (panel.hidden) { open(); main.focus(); } else close(); });
      panel.querySelector(".nu-title button").addEventListener("click", () => close(true));
      panel.querySelector(".nu-actions button").addEventListener("click", () => close(true));
      main.addEventListener("click", () => { if (!busy()) void (ready() ? install() : download()); });
      document.addEventListener("pointerdown", e => {
        if (!panel.contains(e.target) && !trigger.contains(e.target)) close();
      }, true);
      document.addEventListener("keydown", e => {
        if (e.key === "Escape" && !panel.hidden) { e.stopPropagation(); close(true); }
      }, true);
      addEventListener("resize", position);
    }
    if (trigger.parentElement !== rail)
      rail.insertBefore(trigger, rail.querySelector(":scope > .workspace-account"));
  }
  function paint() {
    const rail = document.querySelector(".workspace-rail-tools");
    if (!target || !rail) {
      close();
      if (trigger) trigger.hidden = true;
      return;
    }
    mount(rail);
    trigger.hidden = false;
    const label = phase === "download" ? "正在下载 " + progress + "%" : ready() ? "新版已下载" : "发现新版本";
    trigger.querySelector("span").textContent = label;
    trigger.title = label + " · " + compactVersion(target);
    trigger.setAttribute("aria-label", trigger.title);
    panel.querySelector(".nu-edition").textContent = "当前 " + (target.installed || build.slice(0, 8)) + "   →   " + compactVersion(target);
    panel.querySelector(".nu-subject").textContent = target.title || "工作台有可用更新";
    panel.querySelector(".nu-notes").textContent = target.detail || "";
    main.disabled = busy();
    main.textContent = phase === "verify" ? "正在核对…" : phase === "download" ? "下载中…" : ready() ? "立即更新" : "下载更新";
    meter.hidden = phase !== "download";
    meter.value = progress;
    message.textContent = hint || (ready() ? "校验完成。更新将重新载入当前标签页。" : "下载时可继续工作，点击立即更新后才会切换。");
    message.classList.toggle("nu-error", error);
    position();
  }
  function state(step, text = "", failed = false) {
    phase = step;
    hint = text;
    error = failed;
    paint();
  }
  function accept(data) {
    const next = data.build === build ? null : data;
    const changed = target?.build !== next?.build;
    target = next;
    if (changed) state("offer");
    else paint();
    if (changed && next) channel?.postMessage(next.build);
  }
  const sameActor = data => data.actor === account.id && data.role === account.role;
  async function readJSON(url) {
    const response = await request(url, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "X-NODO-Update": "manual" },
    });
    if (!response.ok) throw Error();
    const data = await response.json();
    if (!sameActor(data) || !/^[a-f0-9]{24}$/.test(data.build)) throw Error();
    return data;
  }
  const probe = () => readJSON("/api/workspace/build?from=" + build);
  function current(data) {
    if (target && data.build === target.build) return true;
    accept(data);
    if (target) state("offer", "版本已变化，请下载当前新版。", true);
    return false;
  }
  async function check() {
    if (checking || leaving || document.hidden || busy()) return;
    if (!navigator.onLine) {
      if (target) state(phase, "连接中断，恢复后可重试。", true);
      return;
    }
    checking = true;
    try {
      const data = await probe();
      if (!busy() && !leaving) {
        if (error && hint.startsWith("连接中断")) { hint = ""; error = false; }
        accept(data);
      }
    } catch {
      if (!busy() && target) state(phase, "暂时无法检查版本，请核对网络和登录状态。", true);
    } finally { checking = false; }
  }
  async function download() {
    if (!target || leaving || busy()) return;
    const version = target.build;
    progress = 0;
    state("download", "正在核对更新内容…");
    try {
      const pkg = await readJSON("/api/workspace/update-package?workspace=" + workspace + "&build=" + version);
      if (!current(pkg)) return;
      if (!Array.isArray(pkg.files) || !pkg.files.length || pkg.files.length > 128) throw Error();
      let done = 0;
      const total = pkg.files.reduce((sum, f) => sum + f.size, 0);
      // Immutable versioned URLs are the exact script and style URLs used after reload.
      // Fetch integrity is enforced by the browser on HTTP LAN deployments as well.
      for (const file of pkg.files) {
        const url = new URL(file.url, location.href);
        if (url.origin !== location.origin || !/\.(css|js)$/.test(url.pathname) ||
            url.searchParams.get("nodo") !== version || !Number.isSafeInteger(file.size) || file.size < 1 ||
            !/^sha256-[\da-zA-Z+/]{43}=$/.test(file.integrity)) throw Error();
        const res = await request(url.href, {
          integrity: file.integrity, redirect: "error", signal: AbortSignal.timeout(45000),
        });
        if (!res.ok || res.headers.get("X-Nodo-Build") !== version ||
            (await res.arrayBuffer()).byteLength !== file.size) throw Error();
        done += file.size;
        progress = Math.floor(100 * done / total);
        state("download", "已下载 " + progress + "% · 共 " + (total/1048576).toFixed(1) + " MB");
      }
      if (current(await probe())) state("ready");
    } catch {
      state("offer", "下载或校验未完成，当前页面已保留。请重试。", true);
      void check();
    }
  }
  async function install() {
    if (!target || leaving || phase !== "ready") return;
    const pause = reason => state("ready", reason, true);
    const reason = hold();
    if (reason) return pause(reason);
    const here = location.href, serial = editing, readers = [...guards];
    const unchanged = () => !document.hidden && navigator.onLine && !composing && !pointers.size &&
      !writes && editing === serial && location.href === here && readers.length === guards.size &&
      readers.every(([name, read]) => guards.get(name) === read);
    if (!unchanged()) return pause("请联网并在当前操作完成后重试。");
    state("verify", "正在核对本页草稿和版本…");
    try {
      const views = {}, checks = [];
      for (const [name, read] of readers) {
        const s = read();
        if (s.error || s.hold) return pause(s.error || s.hold);
        if (s.view) views[name] = s.view;
        if (s.verify) checks.push(s.verify);
      }
      for (const verify of checks) {
        const problem = await verify(AbortSignal.timeout(12000));
        if (problem) return pause(problem);
        if (!unchanged()) return pause("页面已变化，请完成编辑后重试。");
      }
      if (!current(await probe())) return;
      if (!unchanged() || hold()) return pause("操作尚未完成，请稍后再点立即更新。");
      for (const [name, read] of readers) {
        const s = read();
        if (s.hold || s.error || JSON.stringify(s.view) !== JSON.stringify(views[name]))
          return pause(s.error || s.hold || "页面状态已变化，请重试。");
      }
      if (!dispatchEvent(new Event("beforeunload", {cancelable:true}))) return pause("请先完成当前编辑。");
      const marker = JSON.stringify({scope:JSON.stringify([account.id,account.role,here]), time:Date.now(), from:build, to:target.build, views});
      sessionStorage.setItem(key, marker);
      if (sessionStorage.getItem(key) !== marker) throw Error();
      if (preference) {
        const pin = preference + "=" + target.build;
        document.cookie = pin + "; Path=/; SameSite=Lax; Max-Age=2592000";
        if (!document.cookie.split(/;\s*/).includes(pin)) throw Error();
      }
      leaving = true;
      location.reload();
    } catch {
      try { sessionStorage.removeItem(key); } catch { /* No storage, no switch. */ }
      leaving = false;
      pause("更新已暂停，请核对网络、登录状态和浏览器暂存。");
    }
  }
  try {
    channel = new BroadcastChannel("nodo.workspace.build.v2");
    channel.onmessage = event => {
      if (event.data !== build && event.data !== target?.build) void check();
    };
  } catch { /* Older browsers will detect releases on the next foreground check. */ }
  addEventListener("online", check);
  addEventListener("pageshow", () => { leaving = false; void check(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void check(); });
  setInterval(check, 60000);
})();
