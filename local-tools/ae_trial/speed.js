"use strict";
const $ = selector => document.querySelector(selector);
function add(parent, tag, value, cls) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (cls) node.className = cls;
  parent.append(node);
  return node;
}
const groups = [["", "全部"], ["L", "左开门"], ["R", "右开门"], ["D", "双门"]];
function display(data) {
  $("#date").textContent = data.date;
  $("#total").textContent = data.total;
  $("#intro").textContent = data.intro;
  $("#limits").textContent = data.limits;
  for (const [title, value, note] of data.metrics) {
    const entry = add($("#metrics"), "div");
    add(entry, "dt", title);
    add(entry, "dd", value);
    add(entry, "small", note);
  }
  const maximum = Math.max(...data.rows.flatMap(row => [row.before, row.after]));
  function show(key) {
    const records = data.rows.filter(r => r.key.startsWith(key));
    for (const b of document.querySelectorAll("nav button")) b.setAttribute("aria-pressed", String(b.dataset.key === key));
    const body = $("tbody");
    body.replaceChildren();
    let faster = 0;
    for (const row of records) {
      const line = add(body, "tr");
      add(line, "td", row.key + " · " + groups.find(g => g[0] === row.key[0])[1]);
      add(line, "td", row.size.join(" × "));
      add(line, "td", row.mesh.toFixed(1));
      add(line, "td", row.wait < .1 ? "–" : row.wait.toFixed(1));
      const plot = add(add(line, "td"), "div", undefined, "plot");
      for (const value of [row.before, row.after]) add(plot, "i").style.width = (100 * value / maximum) + "%";
      add(line, "td", row.before.toFixed(1));
      add(line, "td", row.after.toFixed(1));
      const delta = 100 * (row.after / row.before - 1);
      if (delta < 0) faster++;
      add(line, "td", (delta < 0 ? "快 " : "慢 ") + Math.abs(delta).toFixed(1) + "%", delta < 0 ? "up" : "down");
      add(line, "td", (row.after + row.wait).toFixed(1));
      add(line, "td", row.files);
    }
    $("#summary").textContent = records.length + " 组中有 " + faster + " 组出图至归档提速";
  }
  for (const [key, name] of groups) {
    const button = add($("nav"), "button", name);
    button.dataset.key = key;
    button.onclick = () => show(key);
  }
  show("");
  for (const [name, result] of data.tests) {
    const el = add($("#tests"), "p");
    add(el, "strong", name);
    el.append(document.createTextNode(result));
  }
  for (const note of data.methods) add($("#methods"), "p", note);
}
async function start() {
  const binary = Uint8Array.from(atob($("#payload").textContent), c => c.charCodeAt(0));
  const uncompressed = new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"));
  display(await new Response(uncompressed).json());
}
start().catch(() => { $("#intro").textContent = "读取报告失败，请刷新页面后重试。"; });
