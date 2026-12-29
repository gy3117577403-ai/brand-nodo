const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");
const vm = require("node:vm");

const read = path => readFileSync(require.resolve("../" + path), "utf8");
const source = read("arc-segmented-control/src/portrait.tsx");
// Run the shared initializer and actual avatar lookup before the React component definitions.
const portraits = stripTypeScriptTypes(source.slice(source.indexOf("const palette"), source.indexOf("declare global")))
  .replace(/^export /gm, "");
const sales = read("sales-workbench/workbench-sales.js");
const ledger = read("sales-workbench/workbench-quote-ledger.js");
const discussion = sales.slice(sales.indexOf("    const ref = quote && ledgerQuoteId(quote);"), sales.indexOf("    const current = preview ?"));
const drawer = ledger.slice(ledger.indexOf("  const discuss = document.createElement"), ledger.indexOf("  const approve ="));

test("both anonymous workbench templates start with a default avatar and preserve supplied portraits", () => {
  const photo = "data:image/jpeg;base64,AA==";
  for (const page of ["project-workbench.html", "sales-workbench/project-workbench.html"]) {
    const text = read(page).match(/id="nodo-account">([^<]+)</)[1];
    assert.equal(JSON.parse(text), null);
    for (const value of [text, undefined, "{}", JSON.stringify({portraits:{user:photo}})]) {
      const document = {getElementById: () => value === undefined ? null : {textContent:value}};
      const src = vm.runInNewContext(portraits + '\nportraitSource("user", "测试")', {document});
      if (value?.includes("portraits")) assert.equal(src, photo);
      else assert.match(src, /^data:image\/svg\+xml/);
    }
  }
});

test("quote and ledger discussion require messaging even on a matching quote route", () => {
  const quote = {id:"S1", requestId:"ref"};
  for (const workspaceAccount of [null, {messages:false}, {messages:true}]) {
    const document = {getElementById:()=>({textContent:JSON.stringify(workspaceAccount)}), createElement:()=>({dataset:{}})};
    const discuss = {dataset:{chatRef:"previous", chatKind:"quote"}};
    vm.runInNewContext(discussion, {workspaceAccount, document, discuss, quote, code:quote.id, preview:false,
      path:{kind:"销售报价"}, location:{search:"?rid=ref"}, URLSearchParams, ledgerQuoteId:q=>q.requestId, currentQuotes:()=>[quote]});
    const enabled = workspaceAccount?.messages === true;
    assert.equal(discuss.hidden, !enabled);
    assert.equal(discuss.dataset.chatRef, enabled ? "ref" : undefined);
    let attached = false;
    vm.runInNewContext(drawer, {workspaceAccount, document, drawerNode:()=>({after:()=>{attached=true;}})});
    assert.equal(attached, enabled);
  }
});
