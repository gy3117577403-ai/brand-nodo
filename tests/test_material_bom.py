"""Isolated BOM and reconfiguration tests, with synthetic prices and no live projects."""
import json
from pathlib import Path
import tempfile
import unittest
import uuid

from test_material_catalog import A, B, C, D, seed, wb, prices
from test_material_standards import COMPANY, SPEC, rule
from workspace_common import Problem

bom = wb.material_bom
SINGLE = dict(SPEC, model="JA", door="single")


def new(type_, key="", **args):
    return dict(type=type_, id=key, **args)


def assembly(parent, child, qty=2, mode="children", fee="0"):
    return new("assembly", parent, parts=[dict(id=child, qty=qty)], mode=mode, fee=fee)


class BomTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "bom.db"
        seed(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.id = str(uuid.uuid4())
        extra = []
        self.keys = {}
        for i, p in enumerate(wb.AE_POLICY["parts"]):
            key = "auxiliary-rate-" + str(i + 10)
            self.keys[p["code"]] = key
            extra.append(dict(id=key, kind="auxiliary", code=p["code"], name=p["name"], price=str(i + 1),
                              measure="piece", unit="件", selectable=True, basis="参考价", specification="普钢配置"
                              if p["code"] in prices.standards.GROUPS else "通用"))
        manifest = path.parent / "rates.json"
        manifest.write_text(json.dumps(dict(company=COMPANY, items=extra)), encoding="utf-8")
        prices.import_snapshot(self.db, COMPANY, manifest)
        with self.db:
            self.db.execute("INSERT INTO material_assignments SELECT company,id,NULL,?,1 FROM price_catalog",
                            ('["AE","JA"]',))
        self.lock = self.keys["30102000002"]
        self.large = self.keys["30104000002"]
        self.rods = {self.keys[k] for k in prices.standards.AE_RODS}

    def compute(self, *steps, spec=SINGLE, revision=0, units=1, prices=True, save=False, token=None):
        data = dict(document=self.id, revision=revision, title="样柜", units=units, spec=spec, steps=list(steps))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE" if save else "BEGIN")
            if save:
                data["check"] = token or bom.configure(self.db, COMPANY, "test", "技术甲", data, prices, "t")["check"]
            return bom.configure(self.db, COMPANY, "test", "技术甲", data, prices, "now", save)

    def rows(self, *args, **kwargs):
        return {r["id"]: r["perUnit"] for r in self.compute(*args, **kwargs)["rows"]}

    def read(self, rev=1, owner="test", prices=True):
        return bom.read(self.db, COMPANY, owner, dict(id=[self.id], revision=[str(rev)]), prices)

    def set_rule(self, key, r):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            prices.standards.save(self.db, COMPANY,
                                  dict(id=key, revision=0, priceVersion=prices.find(self.db, COMPANY, key)["revision"],
                                       managementVersion=1, rules=[r]),
                                  "test", wb.now())

    def test_scope_change_and_recovery(self):
        high = dict(SPEC, height=1200)
        one = new("remove", self.lock, spec=SPEC)
        group = new("group", self.lock, spec=SPEC, reason="客户不要门锁")
        self.assertNotIn(self.lock, self.rows(one, spec=SPEC))
        self.assertIn(self.large, self.rows(one, spec=high))
        default = self.rows(spec=high)
        actual = self.compute(group, spec=high, save=True)
        self.assertFalse(actual["warnings"])
        self.assertEqual(actual["events"][0]["reason"], "客户不要门锁")
        self.assertEqual(actual["events"][0]["actor"], "技术甲")
        self.assertEqual(actual["events"][0]["difference"], "-6.0000")
        self.assertFalse((self.rods | {self.large}).intersection(self.rows(revision=1, spec=high)))
        restored = self.rows(new("restore", "group:门锁"), revision=1, spec=high)
        self.assertTrue((self.rods | {self.large}).issubset(restored))
        self.assertEqual(restored, default)

    def test_replace_lock_both_directions_and_automatic_quantity(self):
        high = dict(SPEC, height=900)
        changed = new("replace", self.lock, target=self.large, qty=1, spec=SPEC)
        rows = self.rows(changed, new("quantity", self.large, qty=2), spec=SPEC)
        self.assertNotIn(self.lock, rows)
        self.assertEqual([rows[k] for k in self.rods], [2, 2])
        rows = self.rows(changed, spec=high)
        self.assertEqual(rows[self.large], 1)
        rows = self.rows(new("replace", self.large, target=self.lock, qty=1), spec=high)
        self.assertIn(self.lock, rows)
        self.assertFalse(self.rods.intersection(rows))
        self.assertEqual(self.rows(changed, new("reset"), spec=high), self.rows(spec=high))

    def test_remove_replacement_at_new_size_and_timestamp(self):
        high = dict(SPEC, height=1200)
        changed = new("replace", self.lock, target=self.large, qty=1, spec=SPEC)
        default = self.rows(spec=high)
        stamp = "2026-12-15T08:15:00.000Z"
        out = self.compute(changed, new("remove", self.large, performed=stamp), spec=high, save=True)
        self.assertFalse(out["warnings"])
        self.assertTrue(out["cabinet"])
        self.assertEqual(self.read()["events"][-1]["performed"], stamp)
        self.assertFalse((self.rods | {self.large}).intersection(self.rows(revision=1, spec=high)))
        self.assertIn(self.lock, self.rows(revision=1, spec=SPEC))
        self.assertEqual(self.rows(new("reset"), revision=1, spec=high), default)

    def test_optional_length_follows_width_until_overridden(self):
        entry = dict(id=A, revision=1, pricing="metre", price="16.8123", note="test", confirmUnit=True)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            prices.price_changes.apply(self.db, COMPANY, dict(rows=[entry]), "test", prices.MODEL_KINDS)
        self.set_rule(A, dict(rule(target="JA", qty=dict(type="length", axis="width", value=1)),
                              mode="optional"))
        step = new("add", A, spec=SINGLE)
        wider = dict(SINGLE, width=1251)
        self.assertEqual(self.rows(step), {A: .6})
        out = self.compute(step, spec=wider, units=10)
        self.assertEqual(out["rows"][0]["quantity"], 12.51)
        self.assertEqual(out["total"], "210.3220")
        self.assertEqual(self.rows(step, new("quantity", A, qty=1.5), spec=wider), {A: 1.5})

    def test_inactive_override_and_cancelled_group_in_assembly(self):
        high = dict(SPEC, height=1200)
        step = new("quantity", self.large, qty=3, spec=high)
        inactive = self.compute(step, spec=SPEC, save=True)
        self.assertIn("part:" + self.large, inactive["dormant"])
        self.assertEqual(self.rows(revision=1, spec=high)[self.large], 3)
        blocked = self.compute(new("group", self.lock), new("add", A, qty=1), assembly(A, self.large),
                               spec=SPEC, revision=1)
        self.assertTrue(blocked["warnings"])
        self.assertIsNone(blocked["total"])
        orphan = self.compute(new("group", self.lock), new("add", sorted(self.rods)[0], qty=1),
                              spec=SPEC, revision=1)
        self.assertTrue(orphan["warnings"])
        self.assertIsNone(orphan["total"])

    def test_linked_rules_follow_actual_quantities(self):
        self.set_rule(A, rule(3, target="JA"))
        self.set_rule(B, rule(target="JA", qty=dict(type="follow", value=2, source=A)))
        self.assertEqual(self.rows(new("quantity", A, qty=5)), {A: 5, B: 10})
        self.assertEqual(self.rows(new("remove", A)), {})
        self.assertEqual(self.rows(new("replace", A, target=C, qty=2)), {C: 2})

    def test_unit_count_event_history_and_multi_cabinet_totals(self):
        first = new("add", A, qty=3, reason="增配", units=2)
        second = new("quantity", A, qty=2)
        output = self.compute(first, second, new("add", C, qty=1), units=10, save=True)
        self.assertEqual(output["total"], "376.2460")
        self.assertEqual(output["cost"], "37.6246")
        self.assertEqual(output["rows"][0]["quantity"], 20)
        self.assertEqual(output["events"][0]["changes"][0]["newCount"], 6)
        self.assertEqual(output["events"][1]["changes"][0]["before"], 3)
        self.assertEqual(output["events"][1]["difference"], "-16.8123")
        self.assertEqual(self.read(), output)
        self.assertEqual(self.rows(new("remove", A), revision=1), {C: 1})
        self.assertEqual(self.rows(new("reset"), revision=1), {})

    def test_rollup_and_parent_pricing_do_not_double_charge(self):
        for mode, expected in (("children", "420.0000"), ("self", "336.2460")):
            out = self.compute(new("add", A, qty=2), assembly(A, B, mode=mode, fee="3" if mode=="children" else "0"),
                               assembly(B, C, qty=2, fee="1"), units=10)
            self.assertEqual(out["total"], expected)
            self.assertEqual([r["quantity"] for r in out["rows"]], [20, 40, 80])
            self.assertEqual(out["rows"][2]["charged"], mode == "children")
            self.assertEqual(out["rows"][0]["modelVersion"], 1)

    def test_missing_is_not_zero_and_informational_children_are_free_of_charges(self):
        parent = new("add", A, qty=1)
        result = self.compute(parent, assembly(A, D, mode="self"))
        self.assertEqual((result["total"], result["missing"]), ("16.8123", 0))
        result = self.compute(parent, assembly(A, D, fee="2"), new("add", B, qty=1), save=True)
        self.assertEqual((result["total"], result["known"], result["missing"]), (None, "11.0000", 1))
        self.assertEqual(self.compute(new("reset"), new("add", D, qty=1), assembly(D, C), revision=1)["total"], "8.0000")

    def test_duplicate_cycle_and_permission_guards(self):
        start = new("add", A, qty=1)
        for step in [start, new("quantity", A, qty=0.01), assembly(A, A), assembly(A, C, fee="-1")]:
            with self.assertRaises(Problem):
                self.compute(start, step)
        with self.assertRaises(Problem):
            self.compute(start, assembly(A, B), assembly(B, A))
        with self.assertRaises(Problem):
            self.compute(start, assembly(A, B, fee="1"), prices=False)
        dup = self.compute(start, new("add", C, qty=1), assembly(A, C))
        self.assertIsNone(dup["total"])
        self.assertIn("重复", dup["warnings"][0])
        with self.assertRaises(Problem):
            self.compute(start, new("add", C, qty=1), assembly(A, C), save=True)

    def test_revision_visibility_optimistic_lock_and_reprice(self):
        step = new("add", A, qty=1)
        original = self.compute(step, save=True)
        old = self.compute(revision=1)
        with self.db:
            prices.update_price(self.db, COMPANY, A, dict(revision=1, price="10", basis="业务价", note="调价"))
        with self.assertRaises(Problem):
            self.compute(revision=1, token=old["check"], save=True)
        second = self.compute(revision=1, save=True)
        self.assertEqual(second["comparison"][0]["oldCost"], "16.8123")
        self.assertEqual(second["total"], "10.0000")
        self.assertEqual(self.read(), original)
        with self.assertRaises(Problem):
            self.compute(revision=1, save=True)
        with self.assertRaises(Problem):
            self.read(owner="other")
        for obj in (self.compute(revision=2, prices=False), self.read(2, prices=False)):
            for field in bom.PRIVATE:
                self.assertNotIn('"' + field + '":', json.dumps(obj))
        self.assertEqual(len(bom.read(self.db, COMPANY, "test", {}, False)), 2)

    def test_drawing_number_only_from_drawing_record_and_versioned_dependencies(self):
        self.set_rule(A, rule(target="JA"))
        self.set_rule(B, rule(target="JA", qty=dict(type="follow", value=2, source=A)))
        rows = {p["id"]: p for p in self.compute(save=True)["rows"]}
        self.assertEqual(rows[B]["dependencies"], [dict(id=A, name=rows[A]["name"])])
        source = wb.price_library.standards.inventory(self.db, COMPANY)[A]
        source.update(code="D-1", modelCode="D-1", asset="demo", specification="常规")
        self.assertEqual(bom.identity(source)["drawing"], "")
        source.update(modelNote="图纸预览 · 冷轧板 · 测试")
        self.assertEqual(bom.identity(source)["drawing"], "D-1")
        self.assertEqual(bom.identity(source)["material"], "冷轧板")

    def test_nonmatching_manual_addition_never_silently_disappears(self):
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets='[\"AE-101\"]' WHERE item=?", (A,))
        step = new("add", A, qty=1, spec=SPEC)
        stale = self.compute(step, spec=dict(SPEC, model="AE-202"))
        self.assertIn("part:" + A, stale["edits"])
        self.assertIsNone(stale["total"])
        self.assertTrue(stale["warnings"])
        self.assertIn(A, self.rows(step, spec=dict(SPEC, height=900)))
