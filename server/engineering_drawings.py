"""Version-bound engineering drawings and immutable cabinet references."""

import csv
import gzip
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import subprocess
import engineering_jobs as jobs
import time
import uuid
import xml.etree.ElementTree as xml
import zipfile

import ae_lockcuts
import ae_sheet_bridge
import ae_installation_rules
import cad_runtime
import price_library
import engineering_cabinet as cabinet
import engineering_handoff as engineering
import engineering_openings as openings
import engineering_stock as stock
import engineering_takeoff as takeoff
import workspace_assets
from workspace_common import encoded, need

SCHEMA = """
CREATE TABLE IF NOT EXISTS engineering_drawing_jobs(
    workspace INTEGER NOT NULL CHECK(workspace IN (0,1)),
    task_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE,
    model_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('queued','ready','failed')),
    manifest TEXT,
    archived_at TEXT,
    message TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(workspace,task_id,revision)
);
CREATE TABLE IF NOT EXISTS engineering_drawing_files(
    token TEXT NOT NULL REFERENCES engineering_drawing_jobs(token) ON DELETE CASCADE,
    asset TEXT NOT NULL,
    filename TEXT NOT NULL,
    content BLOB NOT NULL,
    PRIMARY KEY(token,asset)
);
"""
LIMIT = 96 * 1024 * 1024
CATEGORIES = {"assembly", "formed", "flat", "weld", "schedule", "bom"}
A3_BOOK = "四张工程图合订本"
INSTALLATION_PDF = "整柜装配图（含明细）"
DOWNLOADS = {"bundle": ("图纸包", "cabinet-drawings.zip"), "step": ("整柜三维", "model.step"),
             "bom": ("零件清单", "bom.csv"), "holes": ("孔位表", "hole-coordinates.csv")}
EXTRA = {"assembly.step":"装配三维 · 核对版", "engineering.xlsx":"工程 BOM",
         "production.xlsx":"自制件清单", "purchase.xlsx":"采购清单", "positions.xlsx":"安装定位表",
         "review.xlsx":"工程复核表"}
FAILURES = {
    "delivery": "装配出图或明细校验失败，原修订已保留。请核对模型库、Node 和 CAD 日志后重试。",
    "resources": "完整 CAD 出图资源或 DWG 转换器尚未配置，连接后可重试。",
    "model": "CAD 重建柜体失败，请核对本版板件、装配和孔位。",
    "build": "CAD 未能完成出图，请管理员查看本次出图日志。",
    "drawing": "工程图生成、DWG 转换或回读失败，请检查图纸和转换器。",
    "preview_runtime": "CAD 预览组件加载失败，请管理员检查图像库版本后重试。",
    "preview_font": "图纸预览缺少可用的中文字体，请管理员检查 CAD 字体后重试。",
    "preview": "图纸预览生成失败，本版图包尚未归档。请管理员检查预览服务。",
    "archive": "图包整理或归档校验失败，请核对本版三维、图纸和孔位表。",
    "timeout": "CAD 出图超时，请在计算进程可用后重试。",
    "cancelled": jobs.CANCELLED,
    "startup": "CAD 出图进程未正常启动，请核对计算环境后重试。",
}


def ensure_schema(db):
    columns = {row["name"] for row in db.execute("PRAGMA table_info(engineering_drawing_jobs)")}
    if "archived_at" not in columns:
        db.execute("ALTER TABLE engineering_drawing_jobs ADD COLUMN archived_at TEXT")
    if "message" not in columns:
        db.execute("ALTER TABLE engineering_drawing_jobs ADD COLUMN message TEXT NOT NULL DEFAULT ''")


def legacy_root(exchange, override=None):
    return override or (exchange.parent.parent if exchange else None)


def engine_resources(root, exchange):
    return bool(exchange and root
                and (root / "scripts/draw/worker.py").is_file()
                and (root / ".nodo-draw/engineering/ae-cabinet/build.py").is_file())


def engine_ready(root, exchange):
    return engine_resources(root, exchange) and cad_runtime.available()


def file_bytes(root, relative, limit=LIMIT):
    path = (root / relative).resolve(strict=True)
    if not path.is_relative_to(root.resolve()) or not 0 < path.stat().st_size <= limit:
        raise ValueError("图纸文件超出归档范围")
    return path.read_bytes()


def digest(content):
    return hashlib.sha256(content).hexdigest()


def check_svg(content):
    if b"<!DOCTYPE" in content or xml.fromstring(content).tag != "{http://www.w3.org/2000/svg}svg":
        raise ValueError("图纸预览不是有效的 SVG")


class PreviewError(ValueError):
    pass


def sheet_preview(output, path):
    try:
        content = file_bytes(output, path)
        check_svg(content)
        return content
    except (OSError, ValueError, xml.ParseError) as error:
        raise PreviewError("本版预览文件缺失或损坏") from error


def hidden_preview(output, entry, path, main):
    part = entry["part"]
    if (entry["category"], part) not in {("assembly", "assembly"), ("weld", "body_weld")} or path != f"preview/{part}-hidden.svg":
        raise PreviewError("隐藏线预览与当前图纸不符")
    other = sheet_preview(output, path)
    if main == other or xml.fromstring(main).attrib != xml.fromstring(other).attrib:
        raise PreviewError("隐藏线预览与主图不一致")
    return other


def base_index(root, exchange, payload):
    params = payload["parameters"]
    kind = params["configuration"]["kind"]
    if not root or not exchange or kind not in {"single", "double"}:
        return None
    try:
        catalog = cabinet.worker_json(root / "addons/nodo_draw/data/reference_cabinets.json")
        spec = catalog[kind]
        folder = exchange / "reference" / kind
        rows = json.loads(file_bytes(folder, "index.json", 128000))
        if len(rows) != spec["sheet_count"] or rows[0]["category"] != "assembly":
            return None
        if len({row["key"] for row in rows}) != len(rows) or not all(
                re.fullmatch(r"basis_[0-9]{2}", row["key"])
                and re.fullmatch(r"[a-f0-9]{64}", row["sha256"])
                and re.fullmatch(r"[^\\/\r\n]{1,170}\.dwg", row["filename"])
                and row["category"] in CATEGORIES for row in rows):
            return None
        return spec, folder, rows
    except (OSError, ValueError, TypeError, KeyError, IndexError):
        return None


def matches_standard(payload, spec, root):
    params = payload["parameters"]
    kind = params["configuration"]["kind"]
    if ae_sheet_bridge.applies(payload) or (payload.get("materialBom") or {}).get("rows"):
        return False
    if (params["configuration"] != {"kind": kind, "version": 2, "seam": 5, "templateId": f"AE-{kind.upper()}-02"}
            or payload.get("doorHinge") != ("left" if kind == "single" else "")
            or any(params.get(key) != value for key, value in spec["dimensions"].items())
            or any(params.get(key) for key in ("holes", "holeArrays", "accessories", "process", "doorPreset", "lockMachining", "hingeMachining", "structureMachining"))
            or payload.get("assembly")):
        return False
    rules = root / ".nodo-draw/engineering/ae-cabinet"
    material_rules = cabinet.worker_json(rules / "materials.json")
    gauges = cabinet.worker_json(rules / "sheet-rules.json").get("parts")
    if not material_rules or not gauges:
        return False
    boards = stock.rows(params["materials"], params["thickness"], {}, double=kind == "double")
    for board in boards:
        key, group = board["key"], board["group"]
        actual = params["materials"].get("parts", {}).get(key, params["materials"].get(group))
        finish = material_rules["sourceFinish"].get(key, "")
        if (board["thickness"] != gauges[key]["default"]
                or board["category"] != material_rules["groups"][group]
                or (actual is not None and (actual.get("finish", "") != finish
                    or any(actual.get(field) for field in ("grade", "condition", "note"))))):
            return False
    return True


def reference_file(reference, asset):
    need(reference, "基础原图尚未配置。", 404)
    _, folder, rows = reference
    key, suffix = asset.rsplit(".", 1)
    row = next((item for item in rows if item["key"] == key), None)
    need(row and suffix in {"svg", "dwg"}, "未找到该张基础原图。", 404)
    try:
        body = file_bytes(folder, asset, 12 * 1024 * 1024)
        if suffix == "svg":
            check_svg(body)
        elif digest(body) != row["sha256"]:
            raise ValueError("基础原图摘要与索引不符")
    except (OSError, ValueError, xml.ParseError):
        need(False, "基础原图文件缺失或校验失败。", 404)
    return row["filename"], body


def public_reference(reference, url):
    if not reference:
        return None
    spec, _, rows = reference
    return {"label": spec["label"], "dimensions": spec["dimensions"],
            "sheets": [{"key": row["key"], "name": row["name"], "category": row["category"],
                        "code": row["filename"].split("-", 1)[0],
                        "preview": f"{url}/{row['key']}.svg", "dwg": f"{url}/{row['key']}.dwg",
                        "cut": None} for row in rows]}


def lookup(db, task_id, revision, workspace):
    return db.execute(
        "SELECT * FROM engineering_drawing_jobs WHERE workspace=? AND task_id=? AND revision=?",
        (int(workspace), task_id, revision),
    ).fetchone()


def prepare_delivery(payload, roots, revision, versions):
    bill = payload["materialBom"]
    from ae_bom_integrity import catalog_kits
    payload["bomKits"] = catalog_kits()
    payload["delivery"] = True
    payload["assets"] = {}
    controls = (bill.get("structurePlan") or {}).get("controls") or {}
    if any(l.get("stopR1") for l in controls.get("config",{}).get("leaves",[])):
        path = price_library.asset_path(roots, "ae-dwg-stop-2519-v2", "mesh")
        need(path, "缺少 2519.000 门限位器 V2 模型，请核对资料库。", 409)
        payload["assets"]["@stay"] = str(path)
    inner = (bill.get("fixingPlan") or {}).get("innerDoor") or {}
    for kit in inner.get("kits", ()):
        if kit.get("modelAsset"):
            path = price_library.asset_path(roots, kit["modelAsset"], "mesh")
            need(path, "缺少"+kit["name"]+"模型，请核对资料库。", 409)
            payload["assets"]["@inner/"+kit["kind"]] = str(path)
    for row in bill["rows"]:
        path = price_library.asset_path(roots, row.get("modelAsset"), "mesh")
        if path:
            payload["assets"][row["id"]] = str(path)
    local = roots[1] if isinstance(roots, tuple) else roots
    payload["referenceLibrary"] = str(local.with_suffix(".ae-library")) if local else ""
    previous = max((v for v in versions if v["revision"]<revision and v["state"]=="ready"),
                   key=lambda v:v["revision"],default=None)
    if previous:
        old = json.loads(previous["payload"])
        payload["previous"] = dict(revision=previous["revision"],sheet=old.get("materialBom"),
                                   openings=old["parameters"].get("holes",[]))


def generation_block(payload, allowed):
    if not allowed:
        return "请选择当前生效的工程修订出图。"
    return ae_lockcuts.geometry_issue(payload)


def start(db, task_id, revision, workspace, exchange, root, payload, allowed):
    previous = lookup(db, task_id, revision, workspace)
    if previous and previous["state"] in {"queued", "ready"}:
        return
    block = generation_block(payload, allowed)
    need(not block, block, 409)
    reference = base_index(root, exchange, payload)
    if reference and matches_standard(payload, reference[0], root):
        return
    need(engine_ready(root, exchange), "完整 CAD 出图资源尚未配置。", 503)
    origin = cabinet.mesh_bytes(db, task_id, revision, workspace=workspace)
    db.execute(
        """INSERT INTO engineering_drawing_jobs(workspace,task_id,revision,token,model_hash,state)
           VALUES(?,?,?,?,?,'queued') ON CONFLICT(workspace,task_id,revision) DO UPDATE SET
           token=excluded.token,model_hash=excluded.model_hash,state='queued',manifest=NULL,archived_at=NULL,message=''
           WHERE state='failed'""",
        (int(workspace), task_id, revision, uuid.uuid4().hex, digest(origin)),
    )


def launch(folder, root, payload, source_hash):
    folder.mkdir(exist_ok=True, parents=True)
    marker = folder / "launched"
    try:
        with marker.open("x", encoding="utf-8"):
            pass
    except FileExistsError:
        return

    def run():
        command = [*cad_runtime.command(), "-I", "-B",
                   str(Path(__file__).with_name("engineering_draw_cad.py")), str(root), str(folder)]
        failure = "startup"
        try:
            (folder / "request.json").write_text(
                encoded({**payload, "operation": "build", "sourceHash": source_hash}), encoding="utf-8",
            )
            with (folder / "engine.log").open("wb") as log:
                result = subprocess.run(command, cwd=folder, stdout=log, stderr=subprocess.STDOUT, timeout=3600,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if result.returncode == 0:
                return
            if cabinet.worker_json(folder / "status.json").get("state") == "failed":
                return
        except subprocess.TimeoutExpired:
            failure = "timeout"
        except OSError:
            pass
        temporary = folder / "worker-failed.json"
        temporary.write_text(encoded({"state": "failed", "failure": failure}), encoding="utf-8")
        os.replace(temporary, folder / "status.json")

    jobs.schedule(folder, "drawing", run)


def verify_model(archived, built, payload):
    if (archived["dimensions"] != built["dimensions"] or
            ae_sheet_bridge.applies(payload) and any(archived["dimensions"].get(k) != payload["parameters"][k]
                                                     for k in ("width", "height", "depth"))):
        raise ValueError("出图尺寸与归档三维不符")
    source = {part["id"]: part for part in archived["parts"]}
    completed = {part["id"]: part for part in built["parts"]}
    if source.keys() != completed.keys():
        raise ValueError("出图零件与归档三维不符")
    for key, part in completed.items():
        original = source[key]
        if (not part["valid"] or part["solids"] != original["solids"]
                or not math.isclose(original["volume"], part["volume"], rel_tol=1e-7, abs_tol=.0002)
                or any(not math.isclose(a, b, abs_tol=.00002)
                       for near, far in zip(original["bounds"], part["bounds"]) for a, b in zip(near, far))):
            raise ValueError("出图实体与归档三维不符")
    if payload.get("doorHinge") == "right" and built["hinge"][0] <= built["dimensions"]["width"] / 2:
        raise ValueError("出图门向与归档三维不符")
    parameters = payload["parameters"]
    openings.verify_cut_mesh({**built, "faces": archived["faces"]}, parameters["holes"],
                             material_intersection=openings.uses_material_intersection(parameters))


def verify_hole_records(mesh, drawings, coordinates, expected_holes):
    cuts = {hole["id"]: hole for part in mesh["parts"] for hole in part.get("holes", ())}
    centers = {ident: hole["worldCenter"] for ident, hole in cuts.items()}
    rows = list(csv.DictReader(io.StringIO(coordinates.decode("utf-8-sig"))))
    registered = {row["孔号"]: row for row in rows}
    if len(rows) != len(registered) or any(hole["id"] not in registered for hole in expected_holes):
        raise ValueError("孔位表与归档孔位不符")

    def equal(left, right):
        return len(left) == len(right) and all(math.isclose(a, b, abs_tol=.00001) for a, b in zip(left, right))

    for ident, row in registered.items():
        if ident not in centers or not equal([float(row["世界" + a]) for a in "XYZ"], centers[ident]):
            raise ValueError("孔位表与归档三维坐标不符")
        if "cutArea" in cuts[ident] and openings.HOLE_ID.fullmatch(ident):
            if (row.get("切除状态") != openings.RESULT_LABELS[cuts[ident]["cutStatus"]]
                    or not math.isclose(float(row.get("实际切除面积/mm²") or "nan"), cuts[ident]["cutArea"], abs_tol=1e-6)):
                raise ValueError("孔位表与归档实际切除量不符")
    for drawing in drawings:
        for annotation in [*drawing.get("holeAnnotations", ()), *([] if drawing["category"] != "schedule" else drawing["coordinates"])]:
            if not equal(annotation["worldCenter"], centers[annotation["id"]]):
                raise ValueError("图上孔位标注与归档三维坐标不符")
        if drawing["category"] == "flat":
            for hole in drawing.get("holes", ()):
                row = registered[hole["id"]]
                if not equal([hole["flatX"], hole["flatY"]], [float(row["展开X/mm"]), float(row["展开Y/mm"])]):
                    raise ValueError("展开图与孔位表坐标不符")


def _verify_projections(drawings, sheets, mesh, payload):
    """Reconstruct the required view membership from the archived model, not CAD output."""
    parts = ae_sheet_bridge.print_parts(payload)
    if not parts:
        return
    from ae_projection_check import expected_projection
    pieces = {piece["id"]: piece for piece in mesh["parts"]}
    if len(pieces) != len(mesh["parts"]):
        raise ValueError("归档三维存在重复零件标识")
    checked = set()
    for entry, sheet in zip(drawings, sheets):
        part = entry["part"]
        if part not in parts:
            continue
        expected = expected_projection(part, pieces)
        if not expected or entry.get("projectionCheck") != expected or part in checked:
            raise ValueError(ae_sheet_bridge.SHEETS[part][0] + "投影与归档三维零件不一致")
        sheet["projectionEdition"] = ae_sheet_bridge.PROJECTION_EDITION
        checked.add(part)
    if checked != parts.keys():
        raise ValueError("标准图投影核对不完整")


def _archive_pdfs(output, bundle, paths, drawings, sheets, files, payload):
    """Bind printed sheets to the original DWG IDs, independently of print order."""
    parts = ae_sheet_bridge.print_parts(payload)
    standard, expected, hashes = {}, {}, {}
    for entry, sheet in zip(drawings, sheets):
        part, key = entry["part"], sheet["key"]
        styled = entry.get("sheetStyle") == ae_sheet_bridge.STYLE
        if styled != (part in parts):
            raise ValueError("标准图样式与本版工程不符")
        if not styled:
            continue
        name, title = ae_sheet_bridge.sheet_title(part, payload)
        ratio = entry.get("plotRatio")
        scale = ae_sheet_bridge.sheet_scale(part, ratio)
        attrs, proof = entry["attributes"], entry["validation"]
        if (part in standard or sheet["category"] != parts[part]
                or sheet["name"] != name or attrs.get("图纸名称") != title
                or not isinstance(sheet["code"], str) or not sheet["code"].strip()
                or attrs.get("图纸比例") != scale or attrs.get("标记A") != payload["parameters"]["revision"]
                or proof.get("sheetStyle") != ae_sheet_bridge.STYLE or proof.get("plotRatio") != ratio
                or proof.get("layoutVerified") is not True or proof.get("frameAndTitlePreserved") is not True
                or proof.get("attributes") != attrs
                or digest(files[key + ".svg"][1]) != entry.get("standardPreviewHash")):
            raise ValueError("标准图重复或图签、版次、比例、预览与回读不符")
        if part in ae_sheet_bridge.BLANKS and part not in ae_sheet_bridge.PARTS:
            blank = entry["titleBlank"]
            cut = "cuts/" + part.removeprefix("formed_") + ".dxf"
            if (blank.get("cut") != cut or blank.get("basis") != "cut-profile"
                    or tuple(blank["axes"]) != ae_sheet_bridge.BLANKS[part][1]
                    or proof.get("titleBlankVerified") is not True or proof.get("titleTextFits") is not True
                    or proof.get("titleDimensionBasis") != "cut-profile"):
                raise ValueError(name + "未通过下料尺寸回读")
        sheet.update(paper="A3", scale=scale)
        hashes[key + "pdf"] = entry.get("printHash")
        if part == "assembly":
            sheet["assemblyEdition"] = ae_sheet_bridge.ASSEMBLY_EDITION
            hashes["sheets"] = entry.get("bookHash")
        standard[part] = sheet
        expected[key + "pdf"] = (f"standard/{part}.pdf", key + ".pdf", sheet["name"])
    if parts:
        if standard.keys() != parts.keys():
            raise ValueError("本版缺少标准工程图")
        expected["sheets"] = ("standard/sheets.pdf", "sheets.pdf", _book_name(len(standard)))
    listed = {k: v for k, v in paths.items() if k == "sheets" or k.endswith("pdf")}
    if listed != {k: v[0] for k, v in expected.items()}:
        raise ValueError("标准图 PDF 清单与图纸不符")
    if not parts:
        return
    packaged = [name for name in bundle.namelist() if name.startswith("standard/") and name.endswith(".pdf")]
    if sorted(packaged) != sorted(listed.values()):
        raise ValueError("图包内标准图 PDF 清单不符")
    for key, (path, asset, label) in expected.items():
        body = file_bytes(output, path)
        if (not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF")
                or digest(body) != hashes[key]
                or bundle.getinfo(path).file_size != len(body) or bundle.read(path) != body):
            raise ValueError("标准图 PDF 与图包不符")
        files[asset] = (label + ".pdf", body)
    sheets[:] = [standard[part] for part in parts] + [s for s in sheets if "paper" not in s]


def _book_name(count):
    if count == len(ae_sheet_bridge.PARTS):
        return A3_BOOK
    label = {8: "八", 9: "九", 10: "十", 11: "十一"}.get(count, str(count))
    return label + "张工程图合订本"


def _position_numbers(rows, code):
    area = {"AZ-02": "门板", "AZ-03": "箱体"}[code]
    if any(r["points"] and r["area"] not in ("门板", "箱体") for r in rows):
        raise ValueError("装配明细缺少定位区域")
    return [r["no"] for r in rows if r["points"] and r["area"] == area]


def _position_source(db, job, data, sheets):
    """Bind a one-off upgrade to the two legacy projections of the same cabinet."""
    # Legacy CAD placed balloons in spatial order, independently of BOM order.
    fingerprints = {}
    for code, name in ae_sheet_bridge.POSITION_PAGES.items():
        sheet, = [s for s in sheets if s.get("code") == code]
        page, = [p for p in data["pages"] if p["code"] == code]
        key = sheet["key"]
        numbers = _position_numbers(data["rows"], code)
        if (not re.fullmatch(r"e[1-9][0-9]{0,3}", key) or sum(s.get("key") == key for s in sheets) != 1
                or sheet["category"] != "installation" or sheet["name"] != name
                or any(sheet[k] != page[k] for k in ("key", "name", "category"))
                or any(k in page or k in sheet for k in ("installationEdition", "paper", "pdf", "scale", "plotRatio"))
                or page["roundtrip"] is not True or not numbers or page["nos"] != numbers
                or sorted(hit["no"] for hit in page["hits"]) != sorted(numbers)):
            return None
        files = dict(db.execute("""SELECT asset,content FROM engineering_drawing_files
                                WHERE token=? AND asset IN (?,?,?)""",
                                (job["token"], key+".dwg", key+".svg", key+".pdf")))
        if key + ".pdf" in files:
            return None
        for ext in ("dwg", "svg"):
            asset = key + "." + ext
            if not files.get(asset) or page[ext] != f"02-installation/{key}-{code}.{ext}":
                return None
            fingerprints[asset] = digest(files[asset])
    return fingerprints


def _field_source(db, job, page, baseline, position_sheets=None):
    """An unchanged cabinet may advance only from a complete, matching bill edition."""
    key = page["key"]
    schema = baseline.get("materialBom") or {}
    if (type(page.get("installationEdition")) is not int
            or page["installationEdition"] not in (ae_sheet_bridge.INSTALLATION_EDITION, ae_sheet_bridge.FIELD_EDITION)
            or page.get("paper") != "A3" or page.get("scale") != f"1:{ae_sheet_bridge.INSTALLATION_RATIO}"):
        return None
    assets = dict(db.execute("""SELECT asset,content FROM engineering_drawing_files
                             WHERE token=? AND asset IN ('revision.json',?,?,?)""",
                             (job["token"], key+".dwg", key+".svg", key+".pdf")))
    try:
        data = json.loads(assets["revision.json"])
        sheet, = [item for item in data["pages"] if item["code"] == "AZ-01"]
        if (data["hash"] != job["model_hash"] or data["revision"] != baseline["parameters"]["revision"]
                or data["revision"] != f'V{job["revision"]:02}'
                or data["bomRevision"] != schema["revision"] or not sheet["roundtrip"]
                or any(sheet[name] != page[name] for name in ("key", "category", "name", "paper", "installationEdition"))
                or sheet["plotRatio"] != ae_sheet_bridge.INSTALLATION_RATIO
                or ae_sheet_bridge.installation_edition(schema, data["rows"]) != ae_sheet_bridge.FIELD_EDITION
                or sheet["nos"] != [row["no"] for row in data["rows"] if row["points"]]
                or sheet["nos"] != [hit["no"] for hit in sheet["hits"]]
                or any(digest(assets[key+"."+ext]) != sheet["hashes"][ext] for ext in ("dwg", "svg", "pdf"))):
            return None
        if position_sheets is not None:
            fingerprints = _position_source(db, job, data, position_sheets)
            if not fingerprints:
                return None
            return digest(encoded([digest(assets["revision.json"]), fingerprints]).encode())
    except (ValueError, TypeError, AttributeError, KeyError, IndexError):
        return None
    return digest(assets["revision.json"])


def _prior_prints(require, keys, revision):
    """Bind the full pre-check book to the signed-off model and the exact archived files."""
    with zipfile.ZipFile(io.BytesIO(require("bundle.zip"))) as bundle:
        if bundle.getinfo("result.json").file_size > 8 * 1024 * 1024:
            return False
        records = json.loads(bundle.read("result.json"))["drawings"]
    seen = set()
    for index, entry in enumerate(records, 1):
        part = entry["part"]
        key = f"d{index}"
        item = keys[key]
        if part not in ae_sheet_bridge.BOOK_PARTS:
            if item["category"] != entry["category"] or item["category"] not in ("flat", "bom"):
                return False
            continue
        attrs = entry["attributes"]
        if (part in seen or "projectionCheck" in entry or entry["sheetStyle"] != ae_sheet_bridge.STYLE
                or entry["name"] != item["name"] or entry["category"] != item["category"]
                or attrs["标记A"] != revision or attrs["图纸编号"] != item["code"]
                or ae_sheet_bridge.sheet_scale(part, entry["plotRatio"]) != item["scale"]
                or digest(require(key + ".pdf")) != entry["printHash"]
                or digest(require(key + ".dwg")) != entry["sha256"]
                or digest(require(key + ".svg")) != entry["standardPreviewHash"]):
            return False
        if part == "assembly" and digest(require("sheets.pdf")) != entry["bookHash"]:
            return False
        seen.add(part)
    return seen == ae_sheet_bridge.BOOK_PARTS.keys()


def _book_source(db, job, sheets, baseline, source, *, printed=False):
    """Check native cuts, prior views and AZ sheets before a layout-only revision."""
    if ae_sheet_bridge.print_parts(dict(baseline, drawingProject=True)) != ae_sheet_bridge.BOOK_PARTS:
        return None
    keys = {sheet["key"]: sheet for sheet in sheets}
    if len(keys) != len(sheets):
        return None
    # Include the existing cutting files in the confirmation. Replacing one between
    # preview and confirmation must invalidate the review, even if the BOM is unchanged.
    fingerprints = {}

    def require(asset):
        found = db.execute("SELECT content FROM engineering_drawing_files WHERE token=? AND asset=?",
                           (job["token"], asset)).fetchone()
        if not found or not found[0]:
            raise ValueError("旧图纸文件不完整")
        fingerprints[asset] = digest(found[0])
        return found[0]

    data = json.loads(require("revision.json"))
    if fingerprints["revision.json"] != source:
        return None
    if printed and not _prior_prints(require, keys, data["revision"]):
        return None
    for code, name in ae_sheet_bridge.POSITION_PAGES.items():
        entry, = [p for p in data["pages"] if p["code"] == code]
        key = entry["key"]
        item = keys[key]
        if (not re.fullmatch(r"e[1-9]\d{0,3}", key) or item["code"] != code or item["name"] != name
                or item["category"] != "installation" or item["paper"] != "A3"
                or item["installationEdition"] != ae_sheet_bridge.POSITION_EDITION
                or entry["installationEdition"] != item["installationEdition"]
                or entry["name"] != name or entry["category"] != item["category"] or entry["paper"] != "A3"
                or entry["plotRatio"] not in ae_sheet_bridge.POSITION_RATIOS
                or item["scale"] != f'1:{entry["plotRatio"]}' or entry["roundtrip"] is not True
                or entry["nos"] != _position_numbers(data["rows"], code)
                or entry["nos"] != [hit["no"] for hit in entry["hits"]]):
            return None
        for ext in ("dwg", "svg", "pdf"):
            if digest(require(key + "." + ext)) != entry["hashes"][ext]:
                return None
    for part in ae_sheet_bridge.BLANKS.keys() & ae_sheet_bridge.BOOK_PARTS.keys():
        kind = part.removeprefix("formed_")
        row, = [r for r in data["rows"] if r.get("part") == kind]
        formed, = [keys[k] for k in row["docs"] if keys[k]["category"] == "formed"]
        flat, = [keys[k] for k in row["docs"] if keys[k]["category"] == "flat"]
        title = "加强件" if kind == "brace" else ae_sheet_bridge.SHEETS[part][1]
        if (not row["code"] or row["code"] != formed["code"] or flat["name"] != title + "展开图"
                or (printed and (formed.get("paper") != "A3" or formed["name"] != ae_sheet_bridge.SHEETS[part][0]))
                or (not printed and kind != "top" and (formed.get("paper") or formed["name"] != title + "成形设计图"))):
            return None
        for sheet in (formed, flat):
            if not re.fullmatch(r"d[1-9]\d{0,3}", sheet["key"]):
                return None
            for ext in (".dwg", ".svg"):
                require(sheet["key"] + ext)
        require(flat["key"] + ".dxf")
    return digest(encoded(fingerprints).encode())


def requires_layout(payload, sheets):
    """Compare only the archived book contract. Never derive an upgrade from live catalogue values."""
    parts = ae_sheet_bridge.print_parts(payload)
    if not parts or not sheets:
        return False
    printed = [s for s in sheets if s.get("paper") == "A3" and s.get("category") != "installation"]
    if (len(printed) != len(parts)
            or any(s.get("projectionEdition") != ae_sheet_bridge.PROJECTION_EDITION for s in printed)):
        return True
    if not payload.get("materialBom"):
        return False
    az = {s["code"]: s.get("installationEdition") for s in sheets if s.get("category") == "installation"}
    return not (az.get("AZ-01") in (ae_sheet_bridge.FIELD_EDITION, ae_installation_rules.EDITION)
                and all(az.get(code) in (ae_sheet_bridge.POSITION_EDITION, ae_installation_rules.EDITION)
                        for code in ae_sheet_bridge.POSITION_PAGES))


def upgrade_layout(db, project, revision, exchange, root, roots):
    """Explicit new print revision. Copy frozen geometry, never the current editor defaults or catalogue."""
    need(type(revision) is int and revision > 0 and not project["draft"] and not project["sales_task"],
         "请先处理工程草稿并选择当前修订。", 409)
    project_id = project["id"]
    versions = cabinet.previews(db, project_id, workspace=True)
    need(versions and versions[0]["revision"] == revision and versions[0]["state"] == "ready",
         "当前模型已更新，请重新打开工程出图。", 409)
    prior = lookup(db, project_id, revision, True)
    source = json.loads(versions[0]["payload"])
    request = dict(source, drawingProject=project["name"])
    need(prior and prior["state"] == "ready" and requires_layout(request, json.loads(prior["manifest"])),
         "本版没有可升级的归档图纸。", 409)
    frozen = cabinet.mesh_bytes(db, project_id, revision, workspace=True)
    need(digest(frozen) == prior["model_hash"], "本版模型与图纸不匹配，请核对工程版本。", 409)
    mesh = json.loads(frozen)
    label = f"V{revision:02}"
    need(source["parameters"]["revision"] == label and mesh["parameters"]["revision"] == label,
         "三维与图纸的版次不一致。", 409)
    if source.get("materialBom"):
        prepare_delivery(request, roots, revision, versions)
    new = revision + 1
    source["parameters"]["revision"] = mesh["parameters"]["revision"] = f"V{new:02}"
    source["layoutSource"] = dict(revision=revision, modelHash=prior["model_hash"])
    source.pop("draftVersion", None)
    raw = encoded(mesh).encode()
    need(len(raw) <= cabinet.MAX_MESH_BYTES, "该工程的三维模型过大。", 409)
    db.execute("""INSERT INTO engineering_project_previews(task_id,revision,token,payload,state,mesh,created)
                  VALUES(?,?,?,?,'ready',?,?)""",
               (project_id, new, uuid.uuid4().hex, encoded(source),
                workspace_assets.save(db, "engineering_project_previews", gzip.compress(raw, compresslevel=4, mtime=0)),
                engineering.timestamp()))
    start(db, project_id, new, True, exchange, root, request, True)
    need(lookup(db, project_id, new, True), "当前工程没有可生成的新版图纸。", 409)


def prior_assembly_job(db, project, active, baseline):
    """Read the earlier pilot upgrade chain. General reissues use the explicit layout action."""
    p = baseline.get("parameters") or {}
    if ((p.get("configuration") or {}).get("kind") != "single"
            or (p.get("width"), p.get("height"), p.get("depth")) != (400, 570, 250)):
        return None
    if (project["sales_task"] is not None or active["task_id"] != project["id"] or active["state"] != "ready"
            or not ae_sheet_bridge.applies(dict(baseline, drawingProject=project["name"]))):
        return None
    # Some workspaces predate drawing archives. Saving an unchanged draft must still work there.
    if db.execute("""SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                      AND name IN ('engineering_drawing_jobs','engineering_drawing_files')""").fetchone()[0] != 2:
        return None
    job = lookup(db, project["id"], active["revision"], workspace=True)
    if not job or job["state"] != "ready":
        return None
    try:
        sheets = json.loads(job["manifest"])
    except (ValueError, TypeError):
        return None
    if not isinstance(sheets, list) or not all(isinstance(s, dict) for s in sheets):
        return None
    standard = [s for s in sheets if s.get("paper") == "A3" and s.get("category") != "installation"]
    full = len(standard) == len(ae_sheet_bridge.BOOK_PARTS)
    parts = ae_sheet_bridge.BOOK_PARTS if full else ae_sheet_bridge.PARTS
    if len(standard) != len(parts) or any("projectionEdition" in sheet for sheet in sheets):
        return None
    upgrade = "assembly"
    keys = set()
    for sheet, (part, category) in zip(standard, parts.items()):
        name, _, ratio = ae_sheet_bridge.SHEETS[part]
        key = sheet.get("key")
        if "assemblyEdition" in sheet:
            edition = sheet["assemblyEdition"]
            if part != "assembly" or type(edition) is not int:
                return None
            if edition == ae_sheet_bridge.FIXED_EDITION:
                upgrade = "installation"
            elif edition == ae_sheet_bridge.ASSEMBLY_EDITION:
                upgrade = "position"
            else:
                return None
        ratios = ae_sheet_bridge.SCALES[part] if upgrade == "position" else (ratio,)
        if (not isinstance(key, str) or not re.fullmatch(r"d[1-9][0-9]*", key)
                or key in keys or sheet.get("category") != category or sheet.get("name") != name
                or not any(sheet.get("scale") == f"1:{r:g}" for r in ratios) or not isinstance(sheet.get("code"), str)
                or not sheet["code"].strip()):
            return None
        keys.add(key)
    if full and upgrade != "position":
        return None
    files = dict(db.execute("SELECT asset, length(content)>0 FROM engineering_drawing_files WHERE token=?",
                            (job["token"],)))
    if not files.get("sheets.pdf") or any(not files.get(key + ext) for key in keys for ext in (".pdf", ".dwg")):
        return None
    source = None
    if upgrade in ("installation", "position"):
        # AZ-01 belongs to the delivery pages, separate from the four-sheet A3 book.
        pages = [s for s in sheets if s.get("code") == "AZ-01"]
        if len(pages) != 1:
            return None
        page = pages[0]
        key = page.get("key")
        if (page.get("category") != "installation" or page.get("name") != "整柜装配图"
                or not isinstance(key, str) or not re.fullmatch(r"e[1-9][0-9]{0,3}", key)
                or sum(s.get("key") == key for s in sheets) != 1
                or not files.get(key + ".dwg") or not files.get(key + ".svg")):
            return None
        positions = upgrade == "position"
        printed = [s for s in sheets if s is not page and s.get("category") == "installation"
                   and "installationEdition" in s]
        if full and not printed:
            return None
        if positions and page.get("installationEdition") != ae_sheet_bridge.FIELD_EDITION:
            return None
        if "installationEdition" in page:
            source = _field_source(db, job, page, baseline, sheets if positions and not printed else None)
            if not source:
                return None
            if positions and printed:
                if len(printed) != len(ae_sheet_bridge.POSITION_PAGES):
                    return None
                try:
                    source = _book_source(db, job, sheets, baseline, source, printed=full)
                except (ValueError, TypeError, AttributeError, KeyError, IndexError, zipfile.BadZipFile):
                    return None
                if not source:
                    return None
                upgrade = "projection" if full else "parts"
            if page["installationEdition"] == ae_sheet_bridge.FIELD_EDITION:
                if any(not files.get(k + ".svg") or sum(s.get("key") == k for s in sheets) != 1 for k in keys):
                    return None
                if not positions:
                    upgrade = "adaptive"
            else:
                upgrade = "field"
        elif key + ".pdf" in files:
            return None
    mesh = cabinet.mesh_bytes(db, project["id"], active["revision"], workspace=True)
    return dict(job, upgrade=upgrade, field_source=source) if digest(mesh) == job["model_hash"] else None


def _installation_pdf(code):
    if code == "AZ-01":
        return INSTALLATION_PDF
    suffix = code[5:].removeprefix("-")
    title = {"AZ-01": "整柜装配图", **ae_sheet_bridge.POSITION_PAGES}[code[:5]]
    return title + (" " + suffix if suffix else "") + "（含明细）"


def _installation_editions(bundle, delivery, schema):
    editions = {"AZ-01": ae_sheet_bridge.installation_edition(schema, delivery["rows"])}
    if ae_installation_rules.adaptive(schema, delivery["rows"]):
        plan = ae_installation_rules.page_plan(delivery["rows"])
        editions = dict.fromkeys(plan, ae_installation_rules.EDITION)
        if ("AZ-01" not in editions or [p["code"] for p in delivery["pages"]
                                      if p.get("category") == "installation" and p["code"].startswith("AZ-")] != list(plan)):
            raise ValueError("整柜出图与本次装配明细分页不符")
    elif editions["AZ-01"] == ae_sheet_bridge.FIELD_EDITION:
        editions.update(dict.fromkeys(ae_sheet_bridge.POSITION_PAGES, ae_sheet_bridge.POSITION_EDITION))
    pages = delivery["pages"]
    if any(sum(p["code"] == code for p in pages) != 1 for code in editions):
        raise ValueError("装配与定位图缺失或重复")
    packaged = sorted(path for path in bundle.namelist()
                      if path.startswith(("01-assembly/", "02-installation/")) and path.endswith(".pdf"))
    if packaged != sorted(p["pdf"] for p in pages if p["code"] in editions):
        raise ValueError("装配与定位 PDF 清单与图包不符")
    return editions


def _archive_installation(output, bundle, delivery, page, files, sheet, edition):
    """Verify each standalone A3 against the same page in the delivery package."""
    key, code = page["key"], page["code"]
    if edition == ae_installation_rules.EDITION:
        subdir = "01-assembly" if code.startswith("AZ-01") else "02-installation"
        title, numbers = ae_installation_rules.page_plan(delivery["rows"])[code]
        ratios = ae_installation_rules.RATIOS
        if numbers != [r["no"] for r in delivery["rows"] if key in r["docs"]]:
            raise ValueError("装配分页与物料关联不符")
    elif code == "AZ-01":
        subdir, title = "01-assembly", "整柜装配图"
        numbers = [r["no"] for r in delivery["rows"] if r["points"]]
        ratios = (ae_sheet_bridge.INSTALLATION_RATIO,)
    else:
        subdir, title = "02-installation", ae_sheet_bridge.POSITION_PAGES[code]
        numbers = _position_numbers(delivery["rows"], code)
        ratios = ae_sheet_bridge.POSITION_RATIOS
        if numbers != [r["no"] for r in delivery["rows"] if key in r["docs"]]:
            raise ValueError("定位图明细与物料关联不符")
    hits = page["hits"]
    if (type(page.get("installationEdition")) is not int or page["installationEdition"] != edition
            or page.get("paper") != "A3" or type(page.get("plotRatio")) is not int or page["plotRatio"] not in ratios
            or page.get("category") != "installation" or page.get("name") != title
            or page.get("roundtrip") is not True or not numbers or len(set(numbers)) != len(numbers)
            or numbers != page["nos"] or numbers != [hit["no"] for hit in hits]
            or any(not 0 < hit[k] < 100 for hit in hits for k in ("x", "y", "u", "v"))):
        raise ValueError(title + "序号、明细或 A3 版式不符")
    for ext in ("svg", "dwg", "pdf"):
        asset = key + "." + ext
        path = f"{subdir}/{key}-{code}.{ext}"
        if page.get(ext) != path or bundle.namelist().count(path) != 1:
            raise ValueError(title + "归档路径不符")
        if ext == "pdf":
            body = file_bytes(output, "layout/" + asset)
            if not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF") or bundle.read(path) != body:
                raise ValueError(title + " PDF 与图包不符")
            files[asset] = (_installation_pdf(code) + ".pdf", body)
        if digest(files[asset][1]) != page["hashes"][ext]:
            raise ValueError(title + "文件与版次不符")
    sheet.update(paper="A3", scale=f"1:{page['plotRatio']}", installationEdition=page["installationEdition"])


def collect(db, task_id, revision, workspace, job, folder, status, payload):
    archived = cabinet.mesh_bytes(db, task_id, revision, workspace=workspace)
    if digest(archived) != job["model_hash"] or status["sourceHash"] != job["model_hash"]:
        raise ValueError("图纸来源与归档三维不符")
    output = folder / "output"
    mesh = json.loads(archived)
    verify_model(mesh, json.loads(file_bytes(output, "mesh.json", cabinet.MAX_MESH_BYTES)), payload)
    proof = json.loads(file_bytes(output, "result.json", 8 * 1024 * 1024))
    if not proof["validation"]["stepReadback"]["valid"] or not proof["validation"]["package"]["crcVerified"]:
        raise ValueError("CAD 图纸回读未通过")
    files, sheets = {}, []
    paths = status["files"]
    for index, entry in enumerate(proof["drawings"], start=1):
        key = f"d{index}"
        name, category = entry["name"], entry["category"]
        item = entry["part"]
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,90}", item) or category not in CATEGORIES:
            raise ValueError("出图目录格式不符")
        if (paths[key] != f"dwg/{item}.dwg" or paths[key + "p"] != f"preview/{item}.svg"
                or not entry["validation"]["roundtripGeometryEqual"]):
            raise ValueError("出图清单与回读不符")
        dwg = file_bytes(output, paths[key])
        if digest(dwg) != entry["sha256"]:
            raise ValueError("出图校验值不符")
        preview = sheet_preview(output, paths[key + "p"])
        files[key + ".dwg"] = (name + ".dwg", dwg)
        files[key + ".svg"] = (name + ".svg", preview)
        if category == "flat":
            if paths[key + "c"] != f"cuts/{item}.dxf":
                raise ValueError("切割文件与图纸不配套")
            files[key + ".dxf"] = (name + "·切割.dxf", file_bytes(output, paths[key + "c"]))
        sheets.append({"key": key, "name": name, "category": category,
                       "code": (entry.get("attributes") or {}).get("图纸编号", "")})
        if entry.get("oppositeEdges"):
            other = hidden_preview(output, entry, paths.get(key + "h"), preview)
            files[key + "-hidden.svg"] = (name + "·隐藏线.svg", other)
            sheets[-1]["hasHiddenLines"] = True
    if not sheets or sheets[0]["category"] != "assembly":
        raise ValueError("本版缺少总装图")
    for key, (label, path) in DOWNLOADS.items():
        if paths[key] != path:
            raise ValueError("图包清单不符")
        extension = path.rsplit(".", 1)[1]
        files[key + "." + extension] = (f"{payload['parameters']['revision']}·{label}.{extension}", file_bytes(output, path))
    verify_hole_records(mesh, proof["drawings"], files["holes.csv"][1], payload["parameters"]["holes"])
    _verify_projections(proof["drawings"], sheets, mesh, payload)
    with zipfile.ZipFile(io.BytesIO(files["bundle.zip"][1])) as bundle:
        if bundle.testzip() is not None:
            raise ValueError("图包文件校验失败")
        _archive_pdfs(output, bundle, paths, proof["drawings"], sheets, files, payload)
        printable = ae_sheet_bridge.applies(payload)
        if printable and payload.get("delivery") and not status.get("delivery"):
            raise ValueError("本版缺少整柜装配出图结果")
        if status.get("delivery"):
            delivery = json.loads(bundle.read("09-review/revision.json"))
            if (delivery["hash"] != job["model_hash"] or delivery["revision"] != payload["parameters"]["revision"]
                    or delivery["bomRevision"] != payload["materialBom"]["revision"]
                    or delivery["qty"] != payload.get("quantity", payload["materialBom"]["units"])):
                raise ValueError("装配清单与模型不符")
            files["revision.json"] = ("revision.json",encoded(delivery).encode())
            for key,label in EXTRA.items():
                ext = key.split(".")[1]
                content = bundle.read(delivery["downloads"][key])
                if len(content)>LIMIT or not content.startswith(b"PK" if ext=="xlsx" else b"ISO-10303-21;"):
                    raise ValueError("附加成果格式错误")
                if key == "assembly.step" and digest(content) != delivery["model"]["sha256"]:
                    raise ValueError("装配参考模型校验不符")
                files[key] = (label+"."+ext,content)
            editions = _installation_editions(bundle, delivery, payload["materialBom"]) if printable else {}
            for page in delivery["pages"]:
                key = page["key"]
                if not re.fullmatch(r"e[1-9]\d{0,3}",key) or key + ".dwg" in files:
                    raise ValueError("装配图键无效")
                for ext in ("dwg","svg"):
                    content = bundle.read(page[ext])
                    if ext=="svg":
                        check_svg(content)
                    elif not content.startswith(b"AC10"):
                        raise ValueError("装配图未转换")
                    files[key+"."+ext] = (page["name"]+"."+ext,content)
                sheets.append({k:page[k] for k in ("key","name","code","category")})
                if page["code"] in editions:
                    _archive_installation(output, bundle, delivery, page, files, sheets[-1], editions[page["code"]])
    return sheets, files


def _installation_order(db, prior, payload):
    """Carry native instance order only across an unchanged AZ-01 revision.

    CAD may enumerate the very same solids in a different order on a cache miss.
    Use the archived drawing's IDs, never old dimensions, quantities or geometry.
    """
    previous = payload.get("previous") or {}
    schema = payload.get("materialBom")
    if (not schema or not ae_sheet_bridge.applies(payload)
            or prior["revision"] != previous.get("revision") or previous.get("sheet") != schema
            or previous.get("openings") != payload["parameters"].get("holes")):
        return []
    item = db.execute("SELECT content FROM engineering_drawing_files WHERE token=? AND asset='revision.json'",
                      (prior["token"],)).fetchone()
    if not item:
        return []
    try:
        data = json.loads(item[0])
        sheet, = [p for p in data["pages"] if p["code"] == "AZ-01"]
        if (data["hash"] != prior["model_hash"] or data["revision"] != f'V{prior["revision"]:02}'
                or data["bomRevision"] != schema["revision"] or not sheet.get("roundtrip")
                or type(sheet.get("installationEdition")) is not int
                or sheet["installationEdition"] not in (ae_sheet_bridge.INSTALLATION_EDITION, ae_sheet_bridge.FIELD_EDITION)
                or ae_sheet_bridge.installation_edition(schema, data["rows"]) != ae_sheet_bridge.FIELD_EDITION):
            return []
        return [point["id"] for row in data["rows"] if row.get("part") not in (None, "pin")
                for point in row["points"]]
    except (ValueError, TypeError, AttributeError, KeyError, IndexError):
        return []


def settle(db, task_id, revision, workspace, job, exchange, root, payload):
    if not exchange:
        return "queued", "", 0
    folder = exchange / "brand-nodo-drawings" / job["token"]
    status = cabinet.worker_json(folder / "status.json")
    state = status.get("state")
    if state not in {"failed", "done"}:
        if not engine_ready(root, exchange):
            return "queued", "完整 CAD 出图资源尚未配置。", 0
        try:
            if not (folder / "launched").is_file():
                prior = db.execute("""SELECT token,revision,model_hash FROM engineering_drawing_jobs WHERE task_id=? AND
                    workspace=? AND revision<? AND state='ready' ORDER BY revision DESC LIMIT 1""",
                    (task_id, int(workspace), revision)).fetchone()
                if prior:
                    payload = {**payload, "previousToken": prior["token"]}
                    if workspace:
                        order = _installation_order(db, prior, payload)
                        if order:
                            payload["installationOrder"] = order
            launch(folder, root, payload, job["model_hash"])
            jobs.observe(db, folder, "drawing", task_id, revision, "engineering_drawing_jobs",
                         exchange, payload["parameters"],
                         lambda conn: settle(conn, task_id, revision, workspace, job, exchange, root, payload),
                         workspace=workspace)
        except OSError:
            return "queued", "图纸目录暂不可写。", 0
        if state == "running" and time.time() - (folder / "status.json").stat().st_mtime < 3660:
            return "running", *jobs.progress(folder, "drawing", status)
        if not state and (jobs.queued(folder) or jobs.elapsed(folder) < 90):
            return "queued", "正在等待 CAD 出图。", 0
    if state == "done" and jobs.archiving(folder):
        return "running", "核验文件并归档", 98
    manifest, files = None, {}
    message = FAILURES.get(str(status.get("failure")), FAILURES["build"])
    if state == "done":
        try:
            manifest, files = collect(db, task_id, revision, workspace, job, folder, status, payload)
        except PreviewError:
            message = FAILURES["preview"]
        except (OSError, KeyError, TypeError, ValueError, xml.ParseError, zipfile.BadZipFile):
            message = FAILURES["archive"]
    with db:
        changed = db.execute(
            """UPDATE engineering_drawing_jobs SET state=?,manifest=?,archived_at=?,message=?
               WHERE token=? AND state='queued'""",
            ("ready", encoded(manifest), engineering.timestamp(), "", job["token"]) if manifest
            else ("failed", None, None, message, job["token"]),
        ).rowcount
        if changed and manifest:
            db.executemany("INSERT INTO engineering_drawing_files VALUES(?,?,?,?)",
                           ((job["token"], asset, name, workspace_assets.save(db, "engineering_drawing_files", content, name))
                            for asset, (name, content) in files.items()))
    return None, "", 0


def public_drawings(db, task_id, revision, workspace, exchange, root, payload, allowed, url):
    reference = base_index(root, exchange, payload)
    base = public_reference(reference, url)
    job = lookup(db, task_id, revision, workspace)
    stage, message, progress = None, "", 0
    if job and job["state"] == "queued":
        stage, message, progress = settle(db, task_id, revision, workspace, job, exchange, root, payload)
        job = lookup(db, task_id, revision, workspace)
        if job is None or job["state"] != "queued":
            stage = None
    matched = bool(reference and matches_standard(payload, reference[0], root))
    state = stage or (job["state"] if job else "reference" if matched else "idle")
    sheets = base["sheets"] if state == "reference" else []
    downloads = []
    if job and job["state"] == "ready":
        for sheet in json.loads(job["manifest"]):
            key = sheet["key"]
            sheets.append({**sheet, "preview": f"{url}/{key}.svg", "dwg": f"{url}/{key}.dwg",
                           "cut": f"{url}/{key}.dxf" if sheet["category"] == "flat" else None})
            if sheet["category"] in {"assembly", "weld"} and sheet.get("hasHiddenLines"):
                sheets[-1]["hiddenPreview"] = f"{url}/{key}-hidden.svg"
            # The viewer groups sheets with a PDF property under 工程图.
            # Keep all installation sheets under 装配与定位. Their PDFs live in 本版成果.
            if sheet.get("paper") == "A3" and sheet["category"] != "installation":
                sheets[-1]["pdf"] = f"{url}/{key}.pdf"
        downloads = [{"name": label, "url": f"{url}/{key}.{path.rsplit('.', 1)[1]}"}
                     for key, (label, path) in DOWNLOADS.items()]
        count = sum("pdf" in sheet for sheet in sheets)
        if count:
            downloads.append({"name": _book_name(count), "url": f"{url}/sheets.pdf"})
        for sheet in sheets:
            if (sheet.get("installationEdition") and sheet.get("category") == "installation"
                    and re.fullmatch(r"AZ-0[123](?:-(?:[2-9]|[1-9]\d+))?", sheet.get("code", ""))):
                downloads.append({"name": _installation_pdf(sheet["code"]), "url": f"{url}/{sheet['key']}.pdf"})
    delivery = None
    if job and job["state"]=="ready":
        info = db.execute("SELECT content FROM engineering_drawing_files WHERE token=? AND asset='revision.json'",
                          (job["token"],)).fetchone()
        if info:
            delivery = json.loads(info[0])
            downloads += [dict(name=name,url=f"{url}/{asset}") for asset,name in EXTRA.items()
                          if asset in delivery["downloads"]]
            downloads.append(dict(name="核算交接清单", url=f"{url}/cost.xlsx"))
            downloads[1]["name"] = "加工三维"
            downloads[2]["name"] = "加工零件清单"
    if state == "failed":
        message = job["message"] or FAILURES["build"]
    available = engine_ready(root, exchange)
    block = generation_block(payload, allowed) if state in {"idle", "failed"} else ""
    if not block and not available and not matched and state in {"idle", "failed"}:
        block = "完整 CAD 出图资源尚未配置。"
    return {"revision": revision, "state": state, "progress": 100 if state == "ready" else progress,
            **({"jobId": jobs.public_id(job["token"])} if job else {}), "message": message, "base": base,
            **({"cancelled": True} if state == "failed" and message == FAILURES["cancelled"] else {}),
            "canGenerate": state in {"idle", "failed"} and not matched and not block,
            **({"generationBlock": block} if block else {}),
            "engineAvailable": available, "sheets": sheets, "downloads": downloads,
            **({"delivery":delivery} if delivery else {})}


def archive_versions(db, task_id, workspace, previews, active, exchange, root, selected):
    jobs = {row["revision"]: row for row in db.execute(
        """SELECT revision,state,archived_at,json_array_length(manifest) AS sheet_count
           FROM engineering_drawing_jobs WHERE workspace=? AND task_id=?""",
        (int(workspace), task_id),
    )}
    table = takeoff.WORKSPACE_TAKEOFFS if workspace else takeoff.TAKEOFFS
    measured = {row["revision"] for row in db.execute(
        f"SELECT revision FROM {table} WHERE task_id=? AND state='ready'", (task_id,),
    )}
    versions = []
    references = {}
    for preview in previews:
        if preview["state"] != "ready":
            continue
        revision = preview["revision"]
        job = jobs.get(revision)
        state, count = "idle", 0
        if revision == selected["revision"]:
            state, count = selected["state"], len(selected["sheets"])
        elif job:
            state, count = job["state"], job["sheet_count"] or 0
        else:
            payload = json.loads(preview["payload"])
            kind = payload["parameters"]["configuration"]["kind"]
            if kind not in references:
                references[kind] = base_index(root, exchange, payload)
            reference = references[kind]
            if reference and matches_standard(payload, reference[0], root):
                state, count = "reference", len(reference[2])
        versions.append({"revision": revision, "current": bool(active and revision == active["revision"]),
                         "state": state, "sheetCount": count, "hasTakeoff": revision in measured,
                         "archivedAt": job["archived_at"] if job else None})
    return versions


def download_name(project, revision, asset, stored_name):
    key, extension = asset.split(".")
    # Generate the attachment name at download time so archived files stay byte-for-byte intact.
    label = DOWNLOADS[key][0] if key in DOWNLOADS else stored_name.rsplit(".", 1)[0]
    if key.startswith("basis_"):
        label = "基础原图_" + label
    project = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]+|\s*·\s*|\s+', "_", project).strip(" ._")[:96]
    label = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]+', "_", label).strip(" ._")[:104]
    return f"{project or '柜体工程'}_V{revision:02}_{label or '图纸'}.{extension}"


def artifact(db, task_id, revision, workspace, payload, root, exchange, asset):
    need(asset in ("cost.xlsx", "sheets.pdf") or asset in EXTRA or re.fullmatch(
                      r"(?:e[1-9]\d{0,3}|basis_\d{2}|d[1-9]\d{0,3})\.(?:svg|dwg)|d[1-9]\d{0,3}(?:-hidden\.svg|\.dxf|\.pdf)"
                      r"|e[1-9]\d{0,3}\.pdf|bundle\.zip|step\.step|(?:bom|holes)\.csv", asset),
         "图纸地址无效。", 404)
    if asset.startswith("basis_"):
        return reference_file(base_index(root, exchange, payload), asset)
    file = db.execute(
        """SELECT f.filename,f.content FROM engineering_drawing_jobs j JOIN engineering_drawing_files f USING(token)
           WHERE j.workspace=? AND j.task_id=? AND j.revision=? AND j.state='ready' AND f.asset=?""",
        (int(workspace), task_id, revision, "revision.json" if asset == "cost.xlsx" else asset),
    ).fetchone()
    need(file, "此修订尚未归档该图纸。", 404)
    if asset == "cost.xlsx":
        from ae_delivery_excel import costing
        return "核算交接清单.xlsx", costing(json.loads(file["content"]))
    return file["filename"], file["content"]
