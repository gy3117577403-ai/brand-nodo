const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const source = readFileSync(require.resolve("../sales-workbench/workbench-sales.js"), "utf8");
const poll = source.slice(source.indexOf("  function refreshOwnQuoteReviews("), source.indexOf("  function finishTeamReview("));

test("owner poll fetches only changed quotes once and leaves an opened editor untouched", async () => {
  const doc = { id:"q", ownerId:"sales-a", lines:["a","b"].map(key => ({ key, status:"confirmed", revision:2 })) };
  const state = { reviews:[], ownerId:doc.ownerId, engineeringChanges:[] };
  let reads=0, updates=0, openDuringFetch=false;
  const page = { hidden:true };
  const context = {
    officeSales:true, recordsLoaded:true, recordPage:page, restoreRun:0, intakeOptions:{ownerId:doc.ownerId},
    ownReviewsRequest:null, deletedDrafts:new Set(), quotes:[{selection:doc}],
    quoteWorkspaceJson:async()=>state,
    window:{WorkbenchArcScope:{getSelection:async id=>{
      reads++;
      if (openDuringFetch) page.hidden=false;
      return {...doc,id,lines:doc.lines.map(line=>{
        const task=state.engineeringChanges.find(item=>item.line===line.key);
        return {...line, engineering:task && {id:task.task, state:"working", inputRevision:task.inputRevision,
          change:{id:task.change,state:task.state}}};
      })};
    }}},
    acceptSelection:result=>{context.quotes[0].selection=result;}, onQuoteChanged:()=>updates++,
  };
  const refresh = vm.runInNewContext(poll+"\n() => { refreshOwnQuoteReviews(); return ownReviewsRequest; }",context);
  await refresh();
  assert.equal(reads,0);
  state.engineeringChanges=doc.lines.map(({key})=>({id:doc.id,line:key,task:"task"+key,inputRevision:2,change:key,state:"pending"}));
  await refresh();
  await refresh();
  assert.equal(reads,1);
  assert.equal(updates,1);
  state.engineeringChanges.pop();
  await refresh();
  assert.equal(updates,2);
  state.engineeringChanges[0].change="resubmitted";
  openDuringFetch=true;
  await refresh();
  assert.equal(updates,2);
  await refresh();
  assert.equal(reads,3);
  page.hidden=true; openDuringFetch=false;
  await refresh();
  assert.equal(updates,3);
  state.ownerId="sales-b";state.engineeringChanges=[];
  await refresh();
  assert.equal(reads,4);
});
