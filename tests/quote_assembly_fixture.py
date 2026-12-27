"""A disposable sales workspace with only synthetic assembly and rate records."""
import json
import sys

from selection_fixture import wb
from test_sales_assembly import seed_assembly


def seed_sales_assembly(db, directory, *, with_rules=True):
    # This subprocess runs only the --assembly fixture. Keep its cabinet rate deterministic.
    rates = directory / "assembly-rates.json"
    rows = [dict(series="JA", material=grade, width=1000, height=800, depth=300, unitPrice=price, serial=serial)
            for serial, (grade, price) in enumerate((("SECC", 1000), ("SUS304/SUS316", 1500)), 1)]
    rates.write_text(json.dumps(dict(rows=rows)), encoding="utf-8")
    wb.quick_quote.FACE_PRICES = rates
    wb.price_library.create_price(db, wb.COMPANY, dict(
        kind="sheet", price="5", basis="参考价", note="合成板材", details=dict(category="冷轧板", code="SPCC")))
    wb.price_library.create_price(db, wb.COMPANY, dict(
        kind="coating", price="5", details=dict(specification="平光")))
    if with_rules:
        seed_assembly(db, wb.COMPANY, stainless=True)
        if "--door-lock" in sys.argv:
            from test_sales_door_lock import seed_locks
            seed_locks(db, wb.COMPANY)
