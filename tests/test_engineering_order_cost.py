"""Order costs are a read-only projection; approvals, sales rates and technical models stay separate."""
import json
import unittest
from unittest.mock import patch

import test_order_engineering as fixture
from order_work_fixture import wb
from test_sales_door_lock import seed_locks
import engineering_order_cost as cost
import engineering_orders as orders
from workspace_common import Problem


class EngineeringOrderCost(unittest.TestCase):
    def setUp(self):
        app = self.app = fixture.OrderEngineeringTests()
        self.addCleanup(app.doCleanups)
        app.setUp()
        self.db = app.db
        self.link = orders.lookup(self.db, app.pid)
        self.fields = json.loads(app.flow.case().approved)["selection"][0]["fields"]
        self.payload = json.loads(app.active["payload"])
        self.db.principal = app.flow.seller

    def read(self):
        before = self.db.total_changes
        data = json.dumps([self.payload, self.fields])
        result = cost.breakdown(self.db, wb.COMPANY, self.link, 1, self.payload, self.fields)
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(data, json.dumps([self.payload, self.fields]))
        json.dumps(result, allow_nan=False)
        return result

    def test_one_price_source_and_no_repeated_material_or_freight(self):
        key = fixture.BOX
        with self.db:
            self.db.execute("""UPDATE quote_versions SET snapshot=json_set(snapshot,
                '$.selection[0].fields.temporaryPrices',json(?)) WHERE id=?""",
                (json.dumps({key: 345}), self.link["version"]))
            self.db.execute("""UPDATE price_catalog SET kind='auxiliary',price='11',
                metadata=json_set(metadata,'$.freightMode','include','$.freightUnitKg',0.5) WHERE id=?""", (key,))
        result = self.read()
        groups = {r["key"]:r for r in result["rows"]}
        self.assertEqual((result["quantity"], result["complete"]), (2, False))
        self.assertEqual((groups["purchases"]["amount"], groups["freight"]["amount"]), (22, 1))
        self.assertEqual((result["salesItems"][0]["source"], result["salesItems"][0]["amount"]), ("temporary", 6.9))
        self.assertIsNone(groups["material"]["amount"])
        self.assertGreater(groups["freight"]["pending"], 0)
        self.assertEqual(result["subtotal"], sum(g["amount"] or 0 for g in result["rows"]))
        with self.db:
            self.db.execute("UPDATE price_catalog SET kind='accessory' WHERE id=?", (key,))
        moved = self.read()
        by = {r["key"]:r for r in moved["rows"]}
        self.assertFalse(by["purchases"]["items"])
        self.assertEqual([p["quantity"] for p in by["material"]["items"] if p.get("code") == "JN-ATT-011"], [2])
        self.assertEqual(by["freight"]["amount"], 1)

    def test_permissions_revision_and_assembly_mismatch(self):
        for actor in (self.app.flow.engineer, self.app.flow.outside):
            self.db.principal = actor
            with self.assertRaises(Problem):
                self.read()
        self.db.principal = self.app.flow.seller
        with self.assertRaises(Problem):
            cost.breakdown(self.db, wb.COMPANY, self.link, 2, self.payload, self.fields)
        self.payload["materialBom"]["units"] += 1
        with self.assertRaises(Problem):
            self.read()

    def test_archived_outer_lock_sales_use_one_net_kit_per_cabinet(self):
        with self.db:
            seed_locks(self.db, wb.COMPANY)

        def build(value):
            fields = dict(self.fields, catalogParts={}, doorLock=value)
            assembly = cost.sales_assembly.Assembly(self.db, wb.COMPANY, fields)
            bill = assembly.check([])
            fields["salesAssembly"] = assembly.snapshot(bill, [], wb.now())
            return fields, cost.quote_bom.for_technical(bill)

        def reference(pair, original):
            fields, bill = pair
            released = orders.model.frozen_selection(fields, revised=True)
            before = self.db.total_changes, json.dumps([original, released, bill])
            result = cost._sales(self.db, wb.COMPANY, released, original, bill)
            self.assertEqual(before, (self.db.total_changes, json.dumps([original, released, bill])))
            return result

        stock, large, bare, pair = map(build, ("stock", "MS821", "none", "MS813-pair"))
        # Two cabinets in this order. Both charge and deduction are still per cabinet.
        self.assertEqual(reference(stock, stock[0]), [])
        self.assertEqual(reference(pair, stock[0]), [])
        rows = reference(large, stock[0])
        self.assertEqual(sorted((r["quantity"], r["amount"]) for r in rows),
                         [(-2, -20), (1, 2), (1, 2), (1, 30)])
        self.assertEqual(reference(large, large[0]), rows)
        self.assertIn("MS821", next(r["name"] for r in rows if r["amount"] == 30))
        removed, = reference(bare, large[0])
        self.assertEqual((removed["position"], removed["quantity"], removed["amount"]), ("外门扣除", -2, -20))
        with self.db:
            self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='auxiliary-rate-9203'")
        missing, = [r for r in reference(large, stock[0]) if r["amount"] is None]
        self.assertEqual((missing["source"], missing["quantity"]), ("pending", 1))
        self.assertIn("MS821", missing["name"])

    def test_flattening_unavailable_then_measured_no_double_freight(self):
        with patch.object(cost.sales_material._developments, "get", return_value=None):
            data = self.read()
            self.assertTrue(data["loading"])
            self.assertIsNone(data["rows"][0]["amount"])
        basis = dict(rate=1, rows=[dict(name="门限位", status="include", weight=1.25)])
        plate = [dict(name="围板", weight=8.5)]
        calculated = cost._freight(basis, plate, {}, "a")
        self.assertEqual(calculated[1][0]["amount"], 9.75)
        manual = cost._freight(basis, plate, {"unitCents":{"a":425}}, "a")
        self.assertEqual(manual[1][0]["amount"], 4.25)
        project = cost._freight(basis, plate, {"projectCents":1000}, "a")
        self.assertIsNone(project[1][0]["amount"])

    def test_freight_uses_verified_order_drawing_only(self):
        sheet = self.payload["materialBom"]
        box, = [r for r in sheet["rows"] if r["id"] == fixture.BOX]
        measure = dict(key="item/" + box["path"], item=box["id"], per=box["perUnit"], code=box["code"],
                       asset=box.get("modelAsset"), model=box.get("modelVersion"),
                       unitKg=0.75, massSource="CAD 净体积")
        bill = dict(hash="h", revision="V01", bomRevision=sheet["revision"], qty=sheet["units"], rows=[measure])
        with self.db:
            self.db.execute("""INSERT INTO engineering_drawing_jobs(workspace,task_id,revision,token,model_hash,state)
                               VALUES(1,?,1,'test','h','ready')""", (self.app.pid,))
            self.db.execute("INSERT INTO engineering_drawing_files VALUES('test','revision.json','rev',?)",
                            (json.dumps(bill),))
        self.assertEqual(self.read()["freight"]["knownKg"], 1.5)
        with self.db:
            self.db.execute("UPDATE engineering_drawing_jobs SET model_hash='other' WHERE token='test'")
        self.assertIsNone(self.read()["freight"]["knownKg"])
