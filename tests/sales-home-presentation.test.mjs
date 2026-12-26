import assert from "node:assert/strict";
import { test } from "node:test";
import {
  actionColumnWidth, expiryLabel, noteWidths, orderTableRow, ownerColumnWidth, todoColumnLayout,
  orderedTasks, quoteOrderLink, taskDeadline, todoWaitingTime, deliveryLabel, missingDueLabel,
} from "../arc-segmented-control/src/sales-home-presentation.ts";

const layout = (tableWidth, options = {}) => todoColumnLayout({
  tableWidth, technical: false, hasCollaborator: true, notesOpen: false, noteWidth: noteWidths.initial,
  ...options,
});

test("销售首页 · 窗口缩小时优先保留操作、时间和当前环节的可读宽度", () => {
  // 14px cell insets, 9px button insets, four 13px characters, gap and arrow.
  assert.ok(actionColumnWidth >= 2 * 14 + 2 * 9 + 4 * 13 + 5 + 14);
  for (const notesOpen of [true, false]) {
    for (const hasCollaborator of [true, false]) {
      for (let width = 522; width <= 980; width++) {
        const l = layout(width, { notesOpen, hasCollaborator, noteWidth: noteWidths.maximum });
        assert.ok(l.flowWidth >= 140 && l.titleWidth >= 144 && l.dateColumnWidth >= 118);
        assert.equal(l.visibleNoteWidth === 0, !l.showNoteColumn);
        if (l.showNoteColumn) assert.ok(l.visibleNoteWidth >= noteWidths.minimum);
        if (!hasCollaborator) assert.equal(l.showOwnerColumn, false);
        assert.equal(l.titleWidth + l.flowWidth + l.dateColumnWidth + l.stallWidth + actionColumnWidth +
          (l.showOwnerColumn ? ownerColumnWidth : 0) + l.visibleNoteWidth, width);
      }
    }
  }
});

test("销售首页 · 单个协作人也有处理人列，展开备注时按宽度回到行内", () => {
  assert.equal(layout(716).showOwnerColumn, true);
  const laptop = layout(716, { notesOpen: true });
  assert.equal(laptop.showNoteColumn, true);
  assert.equal(laptop.showOwnerColumn, false);
  assert.ok(laptop.maximumNoteWidth > noteWidths.minimum);
  const desktop = layout(922, { notesOpen: true });
  assert.equal(desktop.showNoteColumn && desktop.showOwnerColumn, true);
  assert.ok(desktop.visibleNoteWidth >= noteWidths.minimum);
  const compact = layout(620, { notesOpen: true });
  assert.equal(compact.showNoteColumn || compact.showOwnerColumn, false);
});

test("销售首页 · 停滞时间只按产生与办理时间计算", () => {
  const created = "2026-12-22T09:00:00+08:00";
  const handled = "2026-12-22T10:30:00+08:00";
  const later = Date.parse("2026-12-23T12:00:00+08:00");
  assert.equal(todoWaitingTime(created, undefined, Date.parse(created)).label, "不足1分钟");
  assert.equal(todoWaitingTime(created, undefined, later).label, "1天 3小时");
  assert.equal(todoWaitingTime(created, handled, later).label, "1小时 30分");
  assert.equal(todoWaitingTime(created, handled, later + 86_400_000).label, "1小时 30分");
  assert.equal(todoWaitingTime(undefined, handled, later).label, "—");
});

test("销售首页 · 预警显示北京时间，午夜与次日不省略分钟", () => {
  const midnight = Date.parse("2026-12-12T16:00:00Z");
  assert.equal(expiryLabel(1, midnight, "12月13日 00:00"), "明天 00:00 到期");
  assert.equal(expiryLabel(0, midnight + 60000, "12月13日 00:01"), "今天 00:01 到期");
  assert.equal(expiryLabel(2, midnight, "12月13日 00:00"), "12月13日 00:00 到期");
});

test("销售首页 · 尚无工序的流转订单保留看板信息，缺失进度与零进度分开", () => {
  for (const [lane, step] of [["sales", "销售"], ["technical", "技术"], ["quality", "质量"], ["工序待定", "工序待定"]]) {
    const card = { lane, id: "SO1", kind: "sales", label: "", amount: 125, due: "" };
    assert.deepEqual(orderTableRow(card), { ...card, step, progress: null });
  }
  const linked = { lane: "下料", label: "切割", production: { completed: 0, steps: ["切割", "焊接"] } };
  assert.equal(orderTableRow(linked).step, "切割");
  assert.equal(orderTableRow(linked).progress, 0);
  assert.equal(orderTableRow({ ...linked, production: { ...linked.production, completed: 1 } }).progress, .5);
});

test("销售待办 · 10、30、100 行切换四种排列，不丢行、不改变输入，缺时间置后", () => {
  for (const length of [10, 30, 100]) {
    const rows = Array.from({ length }, (_, id) => ({
      id, assignee: id % 3 ? "mine" : "others", updatedAt: id, deadlineAt: id % 2 ? length - id : undefined,
    }));
    for (const mode of ["recent", "oldest", "mine", "due"]) {
      const sorted = orderedTasks(rows, mode, "mine");
      assert.equal(new Set(sorted).size, length);
      assert.equal(rows[0].id, 0);
      assert.equal(rows.at(-1).id, length - 1);
      assert.equal(sorted.at(-1).id, 0);
      for (let i = 1; i < length; i++) {
        const a = sorted[i - 1], b = sorted[i];
        if (mode === "mine" && a.assignee !== b.assignee) assert.equal(a.assignee, "mine");
        else if (mode === "due" && a.deadlineAt !== b.deadlineAt) assert.ok(a.deadlineAt < (b.deadlineAt ?? Infinity));
        else if (b.updatedAt) assert.ok(mode === "oldest" ? a.updatedAt < b.updatedAt : a.updatedAt > b.updatedAt);
      }
    }
  }
  assert.equal(taskDeadline(undefined), "");
  assert.match(taskDeadline(Date.parse("2026-12-11T16:00:00Z")), /12.12.*00:00/);
});

test("到期提醒 · 仅关联同版本订单，少量、全量、缺明细和金额差异分开处理", () => {
  const line = { name: "控制柜", unit: "台", specification: "AE", quantity: 2 };
  const quote = { versionId: "v2", approved: { firstLine: line, lineCount: 1 } };
  const linked = { id: "o1", sourceQuote: { versionId: "v2" }, amount: 8 };
  const one = { ...linked, lines: [{ ...line, quantity: 1 }] };
  assert.equal(quoteOrderLink(quote, null).label, "");
  assert.equal(quoteOrderLink({}, [{ id: "x" }]).label, "");
  assert.equal(quoteOrderLink(quote, [{ ...one, sourceQuote: { versionId: "v1" } }]).label, "");
  assert.equal(quoteOrderLink(quote, [one]).label, "已关联订单 · 部分转单");
  for (const orders of [[linked], [{ ...linked, lines: [line] }], [one, { ...one, id: "o2" }],
      [one, { ...linked, id: "o2" }], [{ ...one, lines: [{ ...line, quantity: 1, unit: "套" }] }],
      [{ ...one, lines: [{ ...line, quantity: 1, specification: "BX" }] }]]) {
    assert.equal(quoteOrderLink(quote, orders).label, "已关联订单");
  }
});

test("订单 · 北京时间跨日、三天边界、缺失交期分开显示", () => {
  const date = "2026-12-12";
  assert.equal(deliveryLabel(date, Date.parse("2026-12-11T15:59:59Z")), "1 天后到期");
  assert.equal(deliveryLabel(date, Date.parse("2026-12-11T16:00:00Z")), "今天到期");
  assert.equal(deliveryLabel(date, Date.parse("2026-12-12T16:00:00Z")), "已逾期");
  assert.equal(deliveryLabel(date, Date.parse("2026-12-08T16:00:00Z")), "3 天后到期");
  assert.equal(deliveryLabel(date, Date.parse("2026-12-08T15:59:59Z")), "");
  assert.equal(deliveryLabel(""), "");
  assert.equal(missingDueLabel([{ due: date }]), "");
  assert.equal(missingDueLabel([{ due: date }, {}, { due: "" }]), "另有 2 单未填交货日期，未计入筛选");
});
