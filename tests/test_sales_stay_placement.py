"""The purchase row, technical seats and quote snapshot must describe the same stay."""
from copy import deepcopy
import json
import unittest
from unittest.mock import Mock, patch

from selection_fixture import wb
from sales_engineering_fixture import BOX, match_part, seed_assembly
from test_sales_door_lock import seed_locks
import ae_controls
import ae_sales
import mount_choices
import mount_directory
import mount_stud_rule
import sales_assembly
import sales_estimate_cache
from workspace_common import Problem


COMPANY = wb.COMPANY
STAY = "auxiliary-model-9519"


def make_fields(scope):
    door = {"AE-101:left": "LEFT_SINGLE", "AE-101:right": "RIGHT_SINGLE", "AE-202": "DOUBLE"}[scope]
    return dict(kind="cabinet", series="AE", model="AE_DOUBLE" if scope == "AE-202" else "AE_SINGLE",
                frontDoor=door, width="1000", height="1800", depth="600", thickness="1.5",
                quantity="2", unit="台", material="SECC", finish="平光")


class SalesStayPlacementTests(unittest.TestCase):
    def test_handoff_labels_match_physical_leaf_order(self):
        self.assertEqual(ae_sales.stay_label("top"), "仅上")
        self.assertEqual(ae_sales.stay_label("both"), "上下")
        self.assertEqual(ae_sales.stay_label("none:bottom"), "右门不装、左门仅下")
        self.assertEqual(ae_sales.stay_label("top:both"), "右门仅上、左门上下")
        self.assertEqual(ae_sales.stay_label(None), "")

    @classmethod
    def setUpClass(cls):
        cls.db = db = wb.connect(":memory:")
        cls.addClassCleanup(db.close)
        with patch.object(wb, "connect", return_value=db), patch.object(type(db), "close"):
            wb.init(Mock())
        with db:
            seed_assembly(db, COMPANY, stainless=True)
            # The normal 90-degree travel is relative to the actual AE hinge axis.
            db.execute("""UPDATE price_catalog SET metadata=json_set(metadata,
                          '$.modelCode','AE-PUR-30209000001','$.mesh',json('true'),'$.asset','ae-pur-30209000001-v1')
                          WHERE company=? AND json_extract(metadata,'$.code')='30209000001'""", (COMPANY,))
            seed_locks(db, COMPANY)
            rule = ae_controls.STAY
            item = dict(name=rule["name"], code=rule["code"], modelCode=rule["code"], version=rule["modelVersion"],
                        mesh=True, asset="ae-dwg-stop-2519-v2", unit="件", measure="piece", category="柜内安装",
                        selectable=False, specification="通用", salesPrice="18.25")
            db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                       "VALUES(?,?,'auxiliary',?,?,'业务价','',1)", (COMPANY, STAY, json.dumps(item), item["salesPrice"]))
            db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (COMPANY, STAY, '["AE-101","AE-202"]'))
            mount_stud_rule.register_stay(db, COMPANY, "test", wb.now())
            mount_stud_rule.register_hinge_joint(db, COMPANY, "test", wb.now())
            for scope in rule["scopes"]:
                match_part(db, COMPANY, key=STAY, scope=scope)
            db.execute(mount_choices.SCHEMA)
            cls.quick = mount_directory.directory(db, COMPANY, editing=STAY)["adaptations"][STAY]["quick"]

    def place(self, scope, position, quantity):
        fields = make_fields(scope)
        request = dict(auxiliary=[dict(id=STAY, revision=1, perUnit=quantity)])
        if position != "top":
            spec = self.quick[scope]
            self.db.execute("INSERT INTO material_ae_defaults VALUES(?,?,?,?,?,?,?,?)",
                            (COMPANY, STAY, scope, spec["_binding"], json.dumps(mount_choices.validate(spec, position)),
                             1, "test", wb.now()))
        try:
            fields["catalogParts"] = sales_assembly.quote_picks(self.db, COMPANY, fields, request, {},
                                                                freeze_at=wb.now())
        finally:
            self.db.execute("DELETE FROM material_ae_defaults WHERE item=?", (STAY,))
        self.assert_placement(fields, position, quantity)
        return fields

    def assert_placement(self, fields, position, quantity):
        self.assertEqual(fields["salesAssembly"]["stayPosition"], position)
        sheet = sales_assembly.handoff(self.db, COMPANY, fields)
        self.assertEqual(ae_sales.stay_position(sheet["structurePlan"]["config"]), position)
        self.assertEqual([r["perUnit"] for r in sheet["rows"] if r.get("assemblyRole") == "stay"], [quantity])
        self.assertEqual([k["perUnit"] for k in sheet["structurePlan"]["controls"]["kits"]
                          if k["name"] == ae_controls.STAY["name"]], [quantity])
        picks = [p for p in sales_assembly.parts(fields["catalogParts"]) if p["id"] == STAY]
        self.assertEqual([(p["price"], p["perUnit"]) for p in picks], [("18.25", quantity)])
        self.assertNotIn(STAY, [p["id"] for p in fields["salesAssembly"]["standard"]])

    def test_new_sales_use_one_upper_seat_per_leaf_and_reject_duplicate_quantity(self):
        self.assertEqual(ae_controls.STAY["perLeaf"], 2)
        for scope, pref in self.quick.items():
            with self.subTest(scope=scope):
                self.assertEqual((pref["base"], pref["value"]), ("top", "top"))
                qty = 2 if scope == "AE-202" else 1
                self.place(scope, "top", qty)
                forged = dict(id=STAY, revision=1, perUnit=qty*2, stayPosition="both")
                with self.assertRaises(Problem):
                    sales_assembly.quote_picks(self.db, COMPANY, make_fields(scope), dict(auxiliary=[forged]), {})

    def test_retained_stay_ignores_new_defaults_on_reprice_lock_and_accessory_change(self):
        for scope, position, qty in (("AE-101:left", "both", 2), ("AE-101:right", "bottom", 1),
                                     ("AE-202", "both", 4), ("AE-202", "bottom:top", 2)):
            with self.subTest(scope=scope, position=position):
                prior = self.place(scope, position, qty)
                if position == "both":  # Legacy confirmations contained only the actual count.
                    prior["salesAssembly"].pop("stayPosition")
                    prior["catalogParts"]["auxiliary"][0].pop("stayPosition")
                before = deepcopy(prior)
                request = deepcopy(prior["catalogParts"])
                if scope == "AE-202":
                    request["accessory"] = [dict(id=BOX, revision=1, perUnit=1)]
                fields = dict(make_fields(scope), doorLock="MS813-pair")
                preview = sales_assembly.preview(self.db, COMPANY, fields, request, prior)
                self.assertEqual(preview["invalid"], [])
                self.assertEqual([o["perUnit"] for o in preview["options"] if o["id"] == STAY], [qty])
                fields["catalogParts"] = sales_assembly.quote_picks(self.db, COMPANY, fields, request, prior,
                                                                   freeze_at=wb.now())
                self.assert_placement(fields, position, qty)
                self.assertEqual(prior, before)
                cleared = sales_assembly.preview(self.db, COMPANY, fields, dict(auxiliary=[]), fields)
                self.assertEqual([o["perUnit"] for o in cleared["options"] if o["id"] == STAY],
                                 [2 if scope == "AE-202" else 1])

    def test_seats_with_equal_quantity_cannot_share_cached_conflicts(self):
        matches = sales_estimate_cache.AssemblyMatches(None, COMPANY, "sample", "first", "catalogue")
        store = {}
        matches.store.read = lambda keys: store
        matches.store.write = store.update
        compute = Mock(return_value=dict(options=[], locks=[]))
        for position in ("top", "top", "bottom"):
            assembly = sales_assembly.Assembly(self.db, COMPANY, make_fields("AE-101:left"), stay_position=position)
            matches.resolve(assembly, assembly.base, [], [], compute)
        self.assertEqual(compute.call_count, 2)
