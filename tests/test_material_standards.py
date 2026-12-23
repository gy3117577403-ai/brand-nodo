"""Synthetic library data. These tests never use a local project or CAD engine."""
import json
from pathlib import Path
import tempfile
import unittest

from test_material_catalog import A, B, C, D, seed, wb, prices
from workspace_common import Problem

COMPANY = wb.COMPANY
std = prices.standards
rates = prices.price_changes
SPEC = dict(model="AE-101", height=800, width=600, depth=250, material="steel", hinge="left",
            thickness=1.5, baseHeight=0)


def rule(value=1, *, target="AE-101", conditions=None, qty=None, **extra):
    return dict(target=target, mode="conditional" if conditions else "standard",
                groups=conditions or [], qty=qty or dict(type="fixed", value=value), **extra)


class StandardTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / "standard.sqlite3"
        seed(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        with self.db:
            self.db.executemany("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)",
                                [(COMPANY, key, '["AE"]') for key in (A, B, C, D)])

    def update(self, key, rules, revision=0):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            data = dict(id=key, managementVersion=1, priceVersion=prices.find(self.db, COMPANY, key)["revision"],
                        revision=revision, rules=rules)
            return std.save(self.db, COMPANY, data, "test", wb.now())

    def result(self, visible=True, **params):
        return std.preview(self.db, COMPANY, {**SPEC, **params}, visible)

    def quantities(self, **params):
        return {r["id"]: r["perUnit"] for r in self.result(**params)["items"]}

    def batch(self, *rows):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return rates.apply(self.db, COMPANY, dict(rows=list(rows)), "test", prices.MODEL_KINDS)

    def test_standard_quantity_and_cabinet_override(self):
        self.update(A, [rule(target="AE", qty=dict(type="door", value=3)), rule(2)])
        self.assertEqual(self.quantities(), {A: 2})
        self.assertEqual(self.quantities(model="AE-202"), {A: 6})
        self.assertEqual(self.quantities(model="JA", door="single"), {})
        self.assertEqual(len(std.history(self.db, COMPANY, A)), 1)
        with self.assertRaises(Problem):
            self.update(A, [rule(9)])
        self.update(A, [], 1)
        self.assertEqual(self.quantities(), {})

    def test_precise_cost_hidden_role_missing_price_and_manual_dedup(self):
        self.update(A, [rule(3)])
        self.update(B, [rule(2)])
        # This synthetic catalog intentionally lacks the old standard.
        data = self.result(selected=[A, B, A])
        self.assertIsNone(data["known"])
        self.assertEqual(len(data["items"]), 2)
        self.assertIsNone(data["total"])
        text = json.dumps(self.result(False))
        for field in ("price", "subtotal", "known", "missing", "total"):
            self.assertNotIn('"' + field + '"', text)
        self.update(D, [rule()])
        self.assertEqual(self.result()["missing"], 1)

    def test_independent_total_missing_and_overlapping_rules(self):
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets='[\"JA\"]'")
        self.update(A, [rule(3, target="JA")])
        self.update(B, [rule(2, target="JA")])
        def preview(**kw):
            return self.result(model="JA", door="single", **kw)
        self.assertEqual(preview(selected=[A, A])["total"], "68.4369")
        partial = preview(selected=[D])
        self.assertEqual((partial["total"], partial["known"], partial["missing"]), (None, "68.4369", 1))
        self.update(B, [rule(target="JA", conditions=[[dict(field="height", op=">=", value=800)]]),
                        rule(target="JA", conditions=[[dict(field="height", op="<=", value=800)]])], 1)
        conflict = preview()
        self.assertIsNone(conflict["known"])
        self.assertIsNone(conflict["total"])
        self.assertIn("同时命中", conflict["warnings"][0])

    def test_stale_sources_and_optional_dependencies(self):
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets='[\"AE-202\"]' WHERE item=?", (C,))
        with self.assertRaises(Problem):
            self.update(A, [rule(conditions=[[dict(field="has", value=C)]])])
        self.update(A, [dict(rule(qty=dict(type="follow", source=B, value=2)), mode="optional")])
        self.update(B, [rule(4)])
        self.assertEqual(self.quantities(), {B: 4})
        self.assertEqual(self.quantities(selected=[A]), {A: 8, B: 4})
        with self.assertRaises(Problem):
            self.update(B, [rule(qty=dict(type="follow", source=A, value=3))], 1)

    def test_conditions_and_quantity_bands(self):
        self.update(A, [rule(1, conditions=[[dict(field="height", op="<=", value=800)]]),
                        rule(2, conditions=[[dict(field="height", op=">", value=800)]])])
        self.update(B, [rule(conditions=[
            [dict(field="width", op="range", value=600, max=750), dict(field="material", value="stainless")],
            [dict(field="base", value="yes"), dict(field="hinge", value="right")]])])
        self.assertEqual(self.quantities(), {A: 1})
        self.assertEqual(self.quantities(height=801, material="stainless"), {A: 2, B: 1})
        self.assertEqual(self.quantities(hinge="right", baseHeight=100), {A: 1, B: 1})
        self.assertEqual(self.quantities(width=751, material="stainless"), {A: 1})

    def test_dependencies_and_conflicts(self):
        self.update(A, [rule(qty=dict(type="follow", source=B, value=2))])
        self.update(B, [rule(3, conditions=[[dict(field="has", value=C)]])])
        self.assertEqual(self.quantities(), {})
        self.assertEqual(self.quantities(selected=[C]), {C: 1, B: 3, A: 6})
        with self.assertRaises(Problem):
            self.update(C, [rule(qty=dict(type="follow", source=A, value=1))])
        self.update(C, [rule(group="组")])
        self.update(D, [rule(group="组")])
        self.assertTrue(any("替换组" in w for w in self.result()["warnings"]))
        with self.assertRaises(Problem):
            self.update(C, [rule(), rule()], 1)

    def test_batch_atomic_history_and_restore(self):
        first = dict(id=A, revision=1, price="10.002", note="test")
        second = dict(id=B, revision=1, price="21", note="test")
        for invalid in [first, dict(second, revision=0), dict(second, note=""), dict(second, price="0"),
                        dict(second, price="0.12345"), dict(second, price="")]:
            with self.assertRaises(Problem):
                self.batch(first, invalid)
            self.assertEqual(prices.find(self.db, COMPANY, A)["revision"], 1)
            self.assertFalse(rates.history(self.db, COMPANY, A, prices.MODEL_KINDS))
        self.batch(first, second)
        self.assertEqual(rates.history(self.db, COMPANY, A, prices.MODEL_KINDS)[0]["after"]["price"], "10.0020")
        self.batch(dict(id=A, restore=2, revision=2))
        self.assertEqual(prices.find(self.db, COMPANY, A)["price"], "16.8123")
        self.assertEqual(prices.find(self.db, COMPANY, A)["revision"], 3)
        self.assertEqual(prices.find(self.db, COMPANY, B)["price"], "21.0000")

    def test_length_and_spec(self):
        entry = dict(id=A, revision=1, pricing="metre", price="10", note="test")
        with self.assertRaises(Problem):
            self.batch(entry)
        self.batch(dict(entry, confirmUnit=True), dict(entry, id=B, pricing="spec"))
        self.update(A, [rule(qty=dict(type="length", axis="perimeter", offset=-50, value=1))])
        self.assertEqual(self.quantities(), {A: 2.75})
        self.assertEqual(self.result()["items"][0]["subtotal"], "27.5000")
        self.assertEqual(prices.metadata_for(prices.find(self.db, COMPANY, B))["pricing"], "spec")
        with self.assertRaisesRegex(Problem, "长度公式"):
            self.batch(dict(id=A, restore=2, revision=2))
        self.update(A, [], 1)
        self.batch(dict(id=A, restore=2, revision=2))
        self.assertEqual(prices.metadata_for(prices.find(self.db, COMPANY, A))["measure"], "piece")
        with self.assertRaisesRegex(Problem, "重新录价"), self.db:
            prices.update_price(self.db, COMPANY, B, dict(revision=2, basis="参考价", price="",
                details=dict(specification="模板", pricing="metre", confirmUnit=True)))
        with self.assertRaises(Problem):
            self.update(B, [rule(qty=dict(type="length", axis="width", value=1))])

    def test_excludes_references_and_unassigned(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.selectable',json('false')) WHERE id=?", (A,))
            self.db.execute("UPDATE material_assignments SET targets='[]' WHERE item=?", (B,))
        with self.assertRaisesRegex(Problem, "参考模型"):
            self.batch(dict(id=A, revision=1, price="8", note="test"))
        for key in (A, B):
            with self.assertRaises(Problem):
                self.update(key, [rule()])
            with self.assertRaises(Problem):
                self.result(selected=[key])

    def test_catalog_shows_scoped_companions_without_sending_prices_to_technical_users(self):
        with self.db:
            for key, code in [(A, std.AE_LARGE_LOCK), (B, "30199000155"), (C, "30199000156")]:
                self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata, '$.code', ?, "
                                "'$.specification', '普钢配置') WHERE id=?", (code, key))
        before = self.db.total_changes

        def lookup(**kw):
            return prices.directory(self.db, COMPANY, A.split("-")[0], "engineering", None, None, office=True, **kw)

        directory = lookup()
        self.assertTrue(all(p["priceHidden"] and p["price"] is None for p in directory["items"]))
        links = directory["materialCatalog"]["relations"][A]
        self.assertEqual(set(links), {B, C})
        for value in links.values():
            self.assertEqual(set(value), {"direction", "name", "models"})
            self.assertEqual(value["direction"], "child")
            self.assertEqual(set(value["models"]), {"AE-101", "AE-202"})
        self.assertNotIn("relations", lookup(picking={"model": "AE-101"})["materialCatalog"])
        self.assertEqual(self.db.total_changes, before)

        self.update(B, [rule(2)])
        self.assertEqual(set(lookup()["materialCatalog"]["relations"][A]), {C})
        self.update(D, [rule(qty=dict(type="follow", source=A, value=1))])
        self.assertEqual(lookup()["materialCatalog"]["relations"][A][D]["models"], ["AE-101"])

    def test_builtin_material_and_size(self):
        with self.db:
            for key, variant in [(A, "普钢配置"), (B, "不锈钢配置")]:
                self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.code','30102000002',"
                                "'$.specification',?) WHERE id=?", (variant, key))
        for height, expected in ((605, {A: 1}), (606, {A: 2}), (800, {A: 2}), (806, {A: 2}), (807, {})):
            self.assertEqual(self.quantities(height=height), expected)
        self.assertEqual(self.quantities(material="stainless"), {B: 2})
        self.assertEqual(self.quantities(material="galvanized"), {})
        self.assertEqual(self.quantities(model="AE-202"), {A: 2})
        with self.db:
            prices.update_price(self.db, COMPANY, A, dict(revision=1, basis="业务价", price="10.5",
                                note="试算", details=dict(specification="普钢配置 新规格")))
        self.assertEqual(self.quantities(), {A: 2})
        with self.assertRaisesRegex(Problem, "另一材质"), self.db:
            prices.update_price(self.db, COMPANY, A, dict(revision=2, basis="业务价", price="10.5",
                                note="试算", details=dict(specification="不锈钢配置")))
