import assert from "node:assert/strict";
import { test } from "node:test";
import {
  actionColumnWidth, expiryLabel, noteWidths, orderTableRow, ownerColumnWidth, todoColumnLayout,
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
        assert.equal(l.titleWidth + l.flowWidth + l.dateColumnWidth + actionColumnWidth +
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
  assert.equal(desktop.visibleNoteWidth, noteWidths.initial);
  const compact = layout(620, { notesOpen: true });
  assert.equal(compact.showNoteColumn || compact.showOwnerColumn, false);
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
