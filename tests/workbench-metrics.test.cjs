const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const context = vm.createContext({ workbenchDay: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }) });
vm.runInContext(readFileSync(path.join(__dirname, "..", "workbench-home.js"), "utf8"), context);
vm.runInContext(readFileSync(path.join(__dirname, "..", "workbench-queue.js"), "utf8"), context);
const defaults = {
  now: Date.parse("2026-12-11T10:00:00+08:00"), available: true, complaintsAvailable: true, currentOwner: "lin"
};
const task = (id, activity, assignee, isExample = false) => ({
  id, activity, assignee, isExample, title: id, stageHref: "#" + id, label: activity
});
const metrics = inputs => Object.fromEntries(context.getHomeWorkbenchMetrics({ ...defaults, ...inputs }).map(row => [row.id, row]));
const counts = stats => [stats.revise.value, stats.dispatch.value, stats.followup.value, stats.complaints.value];

test("待办指标按所选范围统计未完成记录，并保留示例来源", () => {
  const inputs = {
    todoTasks: [task("returned", "revision", "lin"), task("dispatch", "approved", "another-sales"), {
      ...task("finished", "approved", "lin"), flow: { completed: 4, steps: ["a", "b", "c", "d"] }
    }],
    todoExamples: [task("reminder", "followup", "lin", true), task("complaint", "complaint", "lin", true)]
  };
  const all = metrics(inputs);
  assert.deepEqual(counts(all), ["1", "1", "1", "1"]);
  assert.equal(all.followup.exampleRows[0].href, "#reminder");
  assert.equal(all.complaints.exampleRows[0].href, "#complaint");
  assert.equal(all.followup.rows.length, 0);
  assert.deepEqual(counts(metrics({ ...inputs, todoScope: "mine" })), ["1", "0", "1", "1"]);
  assert.deepEqual(counts(metrics({ ...inputs, todoScope: "waiting" })), ["0", "1", "0", "0"]);
});

test("区分空列表和未接入的来源", () => {
  assert.deepEqual(counts(metrics({})), ["0", "0", "0", "0"]);
  assert.deepEqual(counts(metrics({ available: false, complaintsAvailable: false })), ["—", "—", "—", "—"]);
});

test("签单金额按北京时间当月汇总，交期临近与跟进逾期使用同一时间基准", () => {
  const stats = metrics({
    now: Date.parse("2026-12-01T01:00:00+08:00"),
    sentQuotes: [
      { id: "Q2", nextFollowup: { nextAt: "2026-11-30T16:30:00Z" } },
      { id: "Q3", nextFollowup: { nextAt: "2026-12-01T16:00:00Z" } }
    ],
    contracts: [{ signedOn: "2026-11-30", amount: 60000 }, { signedOn: "2026-12-01", amount: 20000 }],
    orders: [{ id: "SO1", due: "2026-12-04" }, { id: "SO2", due: "2026-12-05" }],
    quoteHref: quote => "?quote=" + quote.id
  });
  assert.equal(stats.signing.value, "2");
  assert.equal(stats.delivery.value, "1");
  assert.equal(stats.delivery.rows[0].id, "SO1");
  assert.equal(stats.overdue.value, "1");
  assert.equal(stats.overdue.rows[0].href, "?quote=Q2");
});
