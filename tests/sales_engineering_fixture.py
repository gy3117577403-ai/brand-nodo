"""Fictional AE sales catalog with one approved add-on and priced standard parts."""
import json

from selection_fixture import wb
import mount_directory
import mount_reviews
import mount_stud_rule


BOX = "accessory-rate-9101"
UNMATCHED = "accessory-rate-9102"


def match_ae_supplies(db, company):
    """Match the same single-door assembly for browser and costing tests."""
    for register in (mount_stud_rule.register, mount_stud_rule.register_earth, mount_stud_rule.register_foam,
                     mount_stud_rule.register_lifting, mount_stud_rule.register_hinge_joint):
        register(db, company, "fixture", wb.now())
    scope = "AE-101:left"
    available = mount_directory.directory(db, company)["adaptations"]
    cases = mount_reviews.index(db, company)
    for key in ("auxiliary-rate-7", "auxiliary-rate-8"):
        if scope not in available[key]["available"]:
            db.execute("INSERT INTO material_mount_reviews VALUES(?,?,?,?,?,?,?,?)",
                       (company, key, scope, 1, cases[key][scope]["stamp"], "test", wb.now(),
                        json.dumps({"state": "confirmed"})))
    for number in (5, 6, 7, 8, 10, 11):
        key = f"auxiliary-rate-{number}"
        if scope not in available[key]["scopes"]:
            match_part(db, company, key=key, scope=scope)


def seed_assembly(db, company, *, stainless=False, pending_review=False):
    """Use the same test IDs and quantities as the sales assembly acceptance fixture."""
    def add(key, name, code, targets, price="2.00", specification="普钢配置", **extra):
        metadata = dict(name=name, code=code, specification=specification, unit="件", measure="piece",
                        category="柜内安装", selectable=True, version=1, salesPrice=price, **extra)
        db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                   "VALUES(?,?,?,?,?,'业务价','',1)",
                   (company, key, key.split("-")[0], json.dumps(metadata), price))
        db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)",
                   (company, key, json.dumps(targets)))

    for i, part in enumerate(wb.AE_POLICY["parts"], 9200):
        variant = part["code"] in wb.material_standards.GROUPS
        add(f"auxiliary-rate-{i}", part["name"], part["code"], ["AE"],
            specification="普钢配置" if variant or not stainless else "通用")
        if stainless and variant:
            add(f"auxiliary-rate-{i+100}", part["name"], part["code"], ["AE"], specification="不锈钢配置")
    add(BOX, "试装资料盒", "JN-ATT-011", ["AE-202"], "12.50",
        specification="通用" if pending_review else "普钢配置",
        modelCode="JN-ATT-011", asset="fixture-a4", mesh=True)
    add(UNMATCHED, "未匹配附件", "FIXTURE-UNMATCHED", ["AE"])
    # The ungraded sample has an actual built-in positioning rule. It can be
    # matched without a technical review, as in the production catalogue.
    if not pending_review:
        review_part(db, company)
    match_part(db, company)


def review_part(db, company, key=BOX, scope="AE-202", *, state="confirmed", depth=300):
    case = mount_reviews.index(db, company)[key][scope]
    data = dict(id=key, scope=scope, stamp=case["stamp"], revision=case["revision"],
                dims=dict(width=1000, height=800, depth=depth), moves={}, state=state, note="测试核对")
    return mount_reviews.save(db, company, data, "test", wb.now())


def match_part(db, company, key=BOX, scope="AE-202", *, matched=True):
    book = mount_directory.directory(db, company)
    mount_directory.update(db, company, dict(task="match" if matched else "unmatch", kind="material", id=key, scope=scope,
                           revision=book["revision"], matchToken=book["adaptations"][key]["matchToken"]),
                           "test", wb.now())
