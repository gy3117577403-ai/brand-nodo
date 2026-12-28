"""The order handoff projects only the approved installation, with one visible row per complete kit."""
from copy import deepcopy
import unittest

from order_work_fixture import work
from ae_kits import KITS, POSTS, RODS, part_name
from material_standards import AE_LARGE_LOCK


def parts(key, **fields):
    return [dict(name=code, code=code, linked=True, unit="件", **fields) for code in KITS[key][1]]


class HandoffKitsTests(unittest.TestCase):
    def test_inner_outer_and_posts_count_per_installation(self):
        lock = dict(name="MS821", code=AE_LARGE_LOCK, id="lock", unit="件", perUnit=1)
        leaf = dict(id="leaf", name="内门板", perUnit=1, unit="件")
        rods = parts(RODS, parentItemId="lock", perUnit=1, quantity=20)
        posts = parts(POSTS, parentItemId="leaf", perUnit=2)
        inside = parts(RODS, perUnit=3, saleCents=250)
        fields = dict(catalogParts=dict(accessory=[leaf]), salesAssembly=dict(
            standard=[lock, *rods, *posts], innerEquipment=dict(parentItemId="leaf", rows=inside),
            innerHardware=inside))
        prior = deepcopy(fields)
        rows = work.handoff_parts(fields)
        self.assertEqual([(p["name"], p["quantity"], p["location"], p["parent"]) for p in rows if p["unit"] == "套"],
                         [("配套锁杆", 1, "外门", "MS821"), ("内门立柱", 2, "内门", "内门板"),
                          ("配套锁杆", 3, "内门", "内门板")])
        self.assertEqual(len(rows), 5)
        self.assertTrue(all("saleCents" not in p for p in rows))
        self.assertEqual(fields, prior)

    def test_old_quantities_and_already_grouped_inner_rows(self):
        upper, lower = parts(RODS, quantity=2)
        lower.update(quantity="2.0", perUnit=None)
        rows = work.handoff_parts(dict(salesAssembly=dict(innerHardware=[upper, lower])))
        self.assertEqual(rows, [dict(name="配套锁杆", unit="套", quantity=2, kind="linked",
                                     location="内门", parent="内门板")])
        ready = dict(upper, kind="rods", name="配套锁杆", unit="套")
        self.assertEqual(work.handoff_parts(dict(salesAssembly=dict(
            innerEquipment=dict(rows=[ready]), innerHardware=[upper, lower]))), rows)
        self.assertEqual(work.handoff_parts(dict(salesAssembly=dict(
            innerEquipment=dict(rows=[]), innerHardware=[upper, lower]))), [])

    def test_missing_ambiguous_or_mismatched_parts_stay_visible(self):
        upper, lower = parts(RODS, quantity=1)
        for items in ([upper], [upper, upper, lower], [upper, dict(lower, quantity=2)],
                      [upper, dict(lower, inner=True)], [upper, dict(lower, quantity="未知")],
                      [dict(upper, parentItemId="a"), dict(lower, parentItemId="b")],
                      [dict(upper, position="左门"), dict(lower, position="右门")],
                      [dict(upper, path="A/lock/upper"), dict(lower, path="B/lock/lower")]):
            with self.subTest(items=items):
                rows = work.handoff_parts(dict(materialBom=dict(rows=items)))
                self.assertEqual([p["name"] for p in rows], [part_name(p["code"], p["name"]) for p in items])
                self.assertTrue(all(p["unit"] == "件" for p in rows))

    def test_sibling_parents_with_the_same_name_do_not_steal_parts(self):
        a, b = [dict(id=key, name="门锁", perUnit=1) for key in ("a", "b")]
        upper, lower = parts(RODS, perUnit=1)
        selected = [dict(upper, id="au"), dict(upper, id="bu"), dict(lower, id="al")]
        fields = dict(catalogParts=dict(auxiliary=selected), salesAssembly=dict(
            standard=[a, b], optionParents=dict(au="a", al="a", bu="b")))
        rows = work.handoff_parts(fields)
        self.assertEqual([row["unit"] for row in rows[2:]], ["套", "件"])
        self.assertEqual([row["parent"] for row in rows[2:]], ["门锁", "门锁"])
