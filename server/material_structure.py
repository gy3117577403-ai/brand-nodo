"""Shared physical navigation for the catalogue, standard editor and pickers.

This is display metadata. It never changes a price, a mount binding or a BOM.
"""
import json
import re

from workspace_common import encoded, need

SECTIONS = ("顶部组件", "外门组件", "内门组件", "柜体组件", "背部组件", "内部安装",
            "电气附件", "通风温控", "底部组件", "底座组件", "通用件与耗材")
# Classify the article itself before falling back to its old usage folder.
_RULES = [
    (2, r"内门|内置门", "内门附件"),
    (9, r"底座|脚轮|福马轮|地脚", "底座及支撑"),
    (8, r"底板|底盖板|进线板|出线板|电缆|底封板", "进出线"),
    (0, r"吊环|吊耳|吊装|起吊", "吊装件"),
    (0, r"顶盖|顶罩|顶板|防雨顶|雨棚", "防雨件"),
    (4, r"壁挂|挂壁|背板|背部|后背|墙装", "壁挂及背板"),
    (7, r"风机|换气|风扇|过滤|滤网|温控|加热|空调|通风|散热", "温控附件"),
    (6, r"灯|照明|开关|感应器", "照明及开关"),
    (6, r"接地|铜排|编织带|导电|接线", "接地及导电"),
    (1, r"资料盒|文件袋|资料袋", "资料收纳"),
    (1, r"锁杆|锁|MS[0-9]", "门锁及锁杆"),
    (1, r"铰链|合页", "铰链及连接"),
    (1, r"限位|提升|门控", "限位及提升"),
    (1, r"密封|发泡|门板|玻璃门|门加强|门安装|门附件|弯角件|外门", "门板附件"),
    (3, r"侧板|侧门|围板|并柜|框架|柜体|固定立柱|加强|分段板", "结构件"),
    (5, r"安装板|承板|托板|隔板|面板", "安装板件"),
    (5, r"扩展轨|导轨|安装梁|横梁|托盘|安装条|立梁|绑线|支架|安装附件", "安装及支撑"),
    (10, r"螺[栓钉丝母柱]|垫[片圈]|隔套|铆钉|紧固|焊钉", "紧固件"),
    (10, r"密封|胶水|耗材|消耗品", "密封及耗材"),
]
_RULES = tuple((SECTIONS[i], re.compile(pattern, re.I), leaf) for i, pattern, leaf in _RULES)


def exists(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_structure'").fetchone()


def layout(db, company):
    if exists(db):
        row = db.execute("SELECT revision,ordering,labels FROM material_structure WHERE company=?", (company,)).fetchone()
        if row:
            order, labels = json.loads(row[1]), json.loads(row[2])
            # Keep user ordering and assignments made before the section was renamed.
            old = "通用辅材"
            return (row[0], [SECTIONS[-1] if name == old else name for name in order],
                    {key: [SECTIONS[-1] if section == old else section, group]
                     for key, (section, group) in labels.items()})
    return 0, list(SECTIONS), {}


def classify(item):
    name = str(item.get("name") or "")
    if item.get("code") == "FJ.AE.AZT.477":
        return SECTIONS[1], "安装条"
    for value in (name, item.get("purpose") or item.get("category") or ""):
        for section, pattern, leaf in _RULES:
            if pattern.search(value):
                if section == SECTIONS[2]:
                    leaf = next((key for key in ("门板", "立柱", "铰链", "锁", "安装条", "弯角件", "提升器", "密封")
                                 if key in name), leaf)
                return section, leaf
    return "待分类", "待分类"


def describe(db, company, items):
    revision, order, labels = layout(db, company)
    # A later specification can inherit the position of its product without
    # creating a classification edit, even when only one size was edited.
    inherited = {item["cabinetGroup"]: labels[item["id"]] for item in items
                 if item.get("cabinetGroup") and item["id"] in labels}
    for item in items:
        section, leaf = labels.get(item["id"]) or inherited.get(item.get("cabinetGroup")) or classify(item)
        item["section"], item["sectionGroup"] = section, leaf
        item["sectionRank"] = order.index(section) if section in order else len(order)
    return dict(revision=revision, order=order, defaults=list(SECTIONS))


def organize(db, company, data, actor, now):
    need(db.in_transaction, "请重新打开分类管理。", 409)
    revision, old, labels = layout(db, company)
    need(data.get("revision") == revision, "分类已更新，请刷新后重试。", 409)
    order = data.get("order", old)
    need(isinstance(order, list) and all(isinstance(k, str) for k in order)
         and len(order) == len(SECTIONS) and set(order) == set(SECTIONS), "请保留全部结构分类。")
    ids = data.get("ids", [])
    need(isinstance(ids, list) and len(ids) <= 500 and all(isinstance(k, str) for k in ids)
         and len(ids) == len(set(ids)) and (ids or order != old), "请选择物料或调整顺序。")
    if ids:
        section, leaf = data.get("section"), data.get("group")
        need(section in SECTIONS and isinstance(leaf, str) and 0 < len(leaf.strip()) <= 24
             and leaf.isprintable(), "请指定一级分类和二级名称。")
        import material_directory
        ids = material_directory.group_members(material_directory.read_items(db, company), ids)
        for key in ids:
            labels[key] = [section, leaf.strip()]
    db.execute("""CREATE TABLE IF NOT EXISTS material_structure(
        company TEXT PRIMARY KEY, revision INTEGER NOT NULL, ordering TEXT NOT NULL,
        labels TEXT NOT NULL, actor TEXT NOT NULL, updated TEXT NOT NULL)""")
    db.execute("""INSERT INTO material_structure VALUES(?,?,?,?,?,?) ON CONFLICT(company) DO UPDATE SET
               revision=excluded.revision,ordering=excluded.ordering,labels=excluded.labels,
               actor=excluded.actor,updated=excluded.updated""",
               (company, revision+1, encoded(order), encoded(labels), actor, now))
    return dict(revision=revision+1, count=len(ids))


def retire(db, company, data, actor, now):
    """Retire only unused, unassigned catalogues. No deletion of geometry or source rows."""
    import material_catalog
    key = data.get("id")
    need(isinstance(key, str) and key and db.in_transaction, "请选择物料。")
    item = db.execute("""SELECT metadata,revision FROM price_catalog WHERE company=? AND id=?
                      AND archived=0 AND kind IN ('accessory','auxiliary')""", (company, key)).fetchone()
    need(item and item[1] == data.get("revision"), "物料版本已变化，请刷新。", 409)
    meta = json.loads(item[0])
    need(not material_catalog.assignments(db, company).get(key, {}).get("targets"), "请先核对并移出关联柜型。", 409)
    need(not any(material_catalog.references(db, company, [key])[key].values()), "已有报价或项目引用，保留此档案。", 409)
    need(meta.get("selectable") and not meta.get("kitId"),
         "成套件和参考模型需要保留。", 409)
    for table, field in (("material_standard_versions", "definition"), ("material_fitting_rules", "definition"),
                         ("cabinet_configurations", "definition"), ("material_bom_versions", "definition"),
                         ("material_ae_matches", "binding"), ("material_face_prices", ""), ("material_mount_reviews", "")):
        cols = {c[1] for c in db.execute("PRAGMA table_info("+table+")")}
        if not cols:
            continue
        checks = [k+"=?" for k in ("item", "item_id") if k in cols]
        values = [key]*len(checks)
        # Match a quoted identity in the saved configuration, never the display name.
        for column in {field, "payload", "snapshot", "data"} & cols:
            checks.append("instr("+column+",?)>0")
            values.append(encoded(key))
        if checks:
            used = db.execute("SELECT 1 FROM "+table+" WHERE company=? AND ("+" OR ".join(checks)+") LIMIT 1",
                              (company, *values)).fetchone()
            need(not used, "已有配置、装配或价格引用，保留此档案。", 409)
    db.execute("UPDATE price_catalog SET archived=1,revision=revision+1 WHERE company=? AND id=?", (company, key))
    return dict(id=key, count=1)
