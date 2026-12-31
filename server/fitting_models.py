"""Manager-only model and mounting definitions. Existing geometry is never overwritten."""
import base64
import binascii
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading

import cad_runtime
from workspace_common import encoded, need
import material_fittings as fit
import model_conflicts
import price_library as prices

CONVERSIONS = threading.BoundedSemaphore(2)
FORMATS = ("step", "stp", "sldprt", "stl", "obj", "json")
LIMIT = 24 * 1024 * 1024
SURFACES = set().union(*fit.CABINET_INTERFACES["profiles"].values())


def text(s, limit=80):
    need(isinstance(s, str) and 0 < len(s.strip()) <= limit and s.isprintable(), "请核对名称、图号和规格。")
    return s.strip()


def vector(v):
    need(type(v) is list and len(v) == 3 and all(type(n) in (int, float) and -100000 <= n <= 100000 for n in v),
         "模型坐标无效，请检查单位和原点。")
    return [round(float(n), 5) for n in v]


def mesh(data):
    need(isinstance(data, dict), "请提供三维网格。")
    src = data.get("parts", [data])
    need(isinstance(src, list) and 0 < len(src) <= 512, "模型部件为空或过多。")
    vertices, triangles = [], []
    for part in src:
        need(isinstance(part, dict), "请核对模型部件。")
        pts, faces = part.get("vertices"), part.get("triangles")
        base = len(vertices)
        need(isinstance(pts, list) and isinstance(faces, list) and faces and
             base+len(pts) <= 250000 and len(triangles)+len(faces) <= 180000, "模型过大或缺少面，请先简化。")
        vertices.extend(map(vector, pts))
        for face in faces:
            need(isinstance(face, list) and len(face) == 3 and
                 all(type(i) is int and 0 <= i < len(pts) for i in face) and len(set(face)) == 3, "三角面索引无效。")
            triangles.append([base+i for i in face])
    lo, hi = [[fn(d) for d in zip(*vertices)] for fn in (min, max)]
    size = [round(b-a, 5) for a,b in zip(lo, hi)]
    need(3 == len(size) and min(size) > .001 and max(size) <= 10000, "请使用毫米，并检查实体是否有厚度。")
    return dict(vertices=vertices, triangles=triangles, bounds=[lo,hi], size=size)


def convert(data, *, db=None, company=None, roots=None):
    need(CONVERSIONS.acquire(blocking=False), "模型转换正忙，请稍后再试。", 409)
    try:
        if db is not None and "geometry" in data:
            # Clones, rescaling and rechecks have no new file to convert.
            return model_conflicts.preview(db, company, roots, data, mesh(data["geometry"]))
        kind = data.get("format")
        need(kind in FORMATS and isinstance(data.get("file"),str), "请选择 STEP、SLDPRT、STL、OBJ 或 NODO 网格。")
        try:
            raw = base64.b64decode(data["file"], validate=True)
        except (ValueError, binascii.Error):
            need(False, "请重新选择文件。")
        need(0 < len(raw) <= LIMIT, "请选择 24 MB 以内的模型。")
        model = _convert_file(kind, raw)
        if db is not None:
            model.update(model_conflicts.preview(db, company, roots, data, model, raw))
        return model
    finally:
        CONVERSIONS.release()


def _convert_file(kind, raw):
    try:
        if kind == "json":
            return mesh(json.loads(raw))
        with tempfile.TemporaryDirectory(prefix="nodo-fit-") as tmp:
            source = Path(tmp)/("model."+kind)
            source.write_bytes(raw)
            command = [sys.executable]
            if kind in ("step","stp"):
                need(cad_runtime.available(), cad_runtime.problem() or "此环境缺少 CAD 运行库，可先用 STL 试装。", 409)
                command = cad_runtime.command()
            proc = subprocess.run([*command, "-I", "-B", str(Path(__file__).with_name("fitting_import.py")),
                                   source.name],cwd=tmp,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                                  stdin=subprocess.DEVNULL, timeout=80,
                                  creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            path = Path(tmp)/"preview.json"
            need(proc.returncode == 0 and path.is_file() and path.stat().st_size <= LIMIT,
                 "未能读取三维显示网格，请在 SolidWorks 中重建并保存，或导出 STEP / STL。" if kind == "sldprt" else
                 "模型无法转换，请核对文件及 CAD 环境，或导出简化 STL。")
            return mesh(json.loads(path.read_bytes()))
    except (OSError, ValueError, RecursionError, subprocess.TimeoutExpired):
        need(False, "未能读取模型，请检查格式或简化后重新选择。")


def definition(raw, bounds):
    need(isinstance(raw, dict) and raw.get("mode") in ("fixed", "through", "axis", "pair")
         and raw.get("surface") in SURFACES, "请选择模板和安装面。")
    pin = vector(raw.get("pin"))
    normal = vector(raw.get("normal"))
    need(abs(math.hypot(*normal)-1) < .001, "请重新选取贴合面。")

    def inside(p):
        return all(lo-.001 <= x <= hi+.001 for lo, x, hi in zip(bounds[0],p,bounds[1]))
    need(inside(pin), "基准点不在当前模型内，请重新拾取。")
    item = dict(mode=raw["mode"], surface=raw["surface"], pin=pin, normal=normal,
                offset=fit.number(raw.get("offset")), twist=fit.number(raw.get("twist",0), -360,360),
                pitch=fit.number(raw.get("pitch",0),-10000,10000))
    if item["mode"] == "pair":
        end = vector(raw.get("end"))
        need(inside(end) and math.dist(pin,end)>.01, "请选取两个不同的端点。")
        point = fit.rule(raw.get("to"),"panel")
        item.update(end=end,to=point)
    if item["mode"] in ("through","axis"):
        item["diameter"] = fit.number(raw.get("diameter"), .1, 3000)
        item["bore"] = fit.number(raw.get("bore"), .1, 3000)
        if item["mode"] == "through":
            item["depth"] = fit.number(raw.get("depth"),0,10000)
    return item


def install(root, name, code, model, version):
    data = dict(model=name, parameters={}, faces=[], mountBack=0, hinge=[0,0,0],
                dimensions=dict(zip(("width","depth","height"),model["size"])),
                parts=[dict(model, id="custom-1", group="body", name=name, code=code, valid=True,
                            solids=0, thickness=None, color=[.47,.59,.69],explode=[0,0,0])])
    body = encoded(data).encode()
    need(len(body) <= LIMIT, "网格文件过大，请简化模型。")
    digest = sha256(body).hexdigest()
    key = "fit-"+digest+"-v"+str(version)
    folder = Path(root)/"meshes"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder/(key+".json")
    if path.exists():
        need(sha256(path.read_bytes()).hexdigest()==digest, "模型校验失败。",409)
    else:
        tmp = folder/(secrets.token_hex(16)+".tmp")
        try:
            with tmp.open("xb") as f:
                f.write(body)
                f.flush()
                os.fsync(f.fileno())
            tmp.rename(path)
        finally:
            tmp.unlink(missing_ok=True)
    return key,digest


def save(db, company, data, actor, now, roots):
    from material_catalog import catalog, directory
    need(db.in_transaction and data.get("kind") in prices.MODEL_KINDS, "请选择物料库。")
    key, kind = data.get("id"), data["kind"]
    creating = key is None
    upload = data.get("geometry")
    if creating:
        key = kind+"-model-"+str(1000000000+secrets.randbelow(8000000000))
        code = text(data.get("code"))
        need(not db.execute("""SELECT 1 FROM price_catalog WHERE company=? AND
             lower(json_extract(metadata,'$.code'))=lower(?)""", (company,code)).fetchone(),
             "该图号已存在，请在原物料中更新模型或填写独立图号。",409)
        meta = dict(code=code, name=text(data.get("name")), specification=text(data.get("specification"),160),
                    unit="件", measure="piece", category=prices.MODEL_LABELS[kind], modelCode=code,
                    thumbnail=False, mesh=False, selectable=True, effectiveFrom="",version=None)
        current = {}
    else:
        need(isinstance(key,str) and prices.ITEM_KEY.fullmatch(key), "物料标识无效。")
        row = prices.find(db, company, key)
        meta = json.loads(row["metadata"])
        current = fit.latest(db,company).get((key,meta.get("version")), {})
        need(not row["archived"] and row["kind"]==kind and meta.get("selectable")
             and meta.get("measure")=="piece","请选择可用的计件物料。")
        need(row["revision"]==data.get("priceRevision") and meta.get("version")==data.get("version")
             and current.get("revision",0)==data.get("revision"), "物料或装配规则已更新，请刷新后重新操作。",409)
        need(meta.get("customModel") or not meta.get("mesh") or current.get("template")=="panel",
             "该物料沿用专用装配。请选择另存新件，保留原件的开孔与联动。",409)

    from ae_model_index import identity_check
    identity_check(db, company, key, meta)
    raw = data.get("rules")
    need(isinstance(raw,dict) and 1<=len(raw)<=len(fit.MODELS) and all(k in fit.MODELS for k in raw),
         "请至少选择一种适用柜型。")
    cabinet = catalog(db,company)["cabinetIndex"]
    need(all(cabinet.get(k,{}).get("active") for k in raw), "存在已停用的柜型。")
    # Mount definitions describe a single physical specification. Updating
    # one drawing must not reattach a detached family or grant a sibling a fit.
    inherited = None
    if creating or meta.get("customModel"):
        siblings = directory.read_items(db, company)
        siblings.pop(key, None)
        inherited = directory.inherited_scope(siblings, meta, key)
    rules = {k:fit.rule(r,"panel") for k,r in raw.items()}
    need(all(r["enabled"] for r in rules.values()),"请启用安装定位。")
    version = meta.get("version") or 0
    revision = current.get("revision",0)+1
    if upload is not None:
        need(data.get("format") in (*FORMATS,"block","cylinder"),"请核对模型类型。")
        model = mesh(upload)
        bounds = model["bounds"]
        version += 1
        revision = 1
    else:
        need(not creating and meta.get("mesh"),"请先上传模型或创建占位。")
        try:
            _,_,bounds,digest = fit.read_asset(roots,meta["asset"])
        except (OSError,ValueError,KeyError,TypeError):
            need(False,"当前模型不可用，请重新导入。",409)
    datum = definition(data.get("datum"),bounds)
    for name in rules:
        profile = fit.CABINET_INTERFACES["cabinets"][name]["profile"]
        need(datum["surface"] in fit.CABINET_INTERFACES["profiles"][profile],name+" 没有此安装面。")
    if datum["surface"]!="door":
        need(all(r["across"] not in ("hinge","latch") for r in rules.values()),"柜板请按左右边定位。")
    if datum["surface"]=="mount":
        need(all(r["side"]=="outside" for r in rules.values()),"请选择安装板正面。")
    if upload is not None:
        placeholder = data["format"] in ("block","cylinder")
        source = None if placeholder else model_conflicts.confirm(db, company, roots, data, model)
        history = meta.setdefault("modelArchive",[])
        if meta.get("mesh") and meta["version"]:
            prior = db.execute("SELECT targets FROM material_assignments WHERE company=? AND item=?", (company,key)).fetchone()
            history.append(dict(version=meta["version"],asset=meta["asset"],targets=json.loads(prior[0]) if prior else [],
                                format=meta.get("modelFormat","mesh"),revision=current.get("revision",0)))
        asset,digest = install(roots[1],meta["name"],meta["code"],model,version)
        meta.pop("modelSource", None)
        if source:
            meta["modelSource"] = source
        meta.update(mesh=True,thumbnail=False,asset=asset,version=version,customModel=True,modelFormat=data["format"],
                    modelStatus="pending",modelCode=meta.get("modelCode") or meta["code"],
                    modelNote="简化占位 · 仅供试装" if placeholder else "导入网格 · 装配核对")
    else:
        placeholder = meta.get("modelFormat") in ("block","cylinder")
    result = dict(template="panel",size=[round(b-a,5) for a,b in zip(*bounds)],revision=revision,
                  rules=rules,digest=digest,datum=datum,placeholder=placeholder,bounds=bounds)
    if creating:
        db.execute("""INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision)
                       VALUES(?,?,?,?,NULL,'参考价','',1)""",(company,key,kind,encoded(meta)))
        targets = list(raw) if inherited is None else inherited
        db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)",(company,key,encoded(targets)))
    elif upload is not None:
        db.execute("UPDATE price_catalog SET metadata=?,revision=revision+1 WHERE company=? AND id=?",
                   (encoded(meta),company,key))
    if not creating and meta.get("customModel") and inherited is None:
        state=db.execute("SELECT targets FROM material_assignments WHERE company=? AND item=?", (company,key)).fetchone()
        targets=json.loads(state[0]) if state else []
        if targets and not set(targets)-set(fit.MODELS) and set(targets)!=set(raw):
            db.execute("""INSERT INTO material_assignments VALUES(?,?,NULL,?,1)
                       ON CONFLICT(company,item) DO UPDATE SET targets=excluded.targets,version=version+1""",
                       (company,key,encoded(list(raw))))
    db.execute("INSERT INTO material_fitting_rules VALUES(?,?,?,?,?,?,?)",
               (company,key,version,revision,actor,now,encoded(result)))
    return dict(id=key,name=meta["name"],version=version,revision=revision)


def matrices(model, assembly, faces, structure):
    """Use the exact trial transform from the compiled assembly module, without loading CAD files in Node."""
    instances = [dict(datum=f["datum"], bounds=f["bounds"], rule=r, index=i) for p in assembly
                 if (f:=p.get("trialFit")) and f.get("datum") for i,r in enumerate(f["instances"])]
    if not instances:
        return []
    dimensions = model["dimensions"]
    spec = dict(width=dimensions["width"],height=dimensions["height"],depth=dimensions["depth"],
                structure=structure, model="AE-202" if "door_right" in faces else "AE-101",
                hinge=model.get("doorHinge") or "right", gauge=faces["door"]["thickness"])
    try:
        result = subprocess.run(["node",str(Path(__file__).with_name("ae-scene.cjs")),"--mount-poses"],
                                input=encoded(dict(spec=spec, instances=instances)).encode(), capture_output=True,
                                check=True,timeout=18,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        transforms = json.loads(result.stdout)
        if len(transforms)!=len(instances):
            raise ValueError("mounts")
        return transforms
    except (subprocess.SubprocessError,OSError) as exc:
        raise ValueError("装配基准计算失败") from exc


def mount_findings(sheet, parts):
    """Use the same anchor and overlap checks for a library release and project production."""
    rows = [r for r in sheet.get("rows", []) if not r.get("depth")]
    if not any((r.get("fitting") or {}).get("datum") for r in rows):
        return []
    try:
        job = dict(sheet=dict(sheet,rows=rows), parts=parts)
        proc = subprocess.run(["node",str(Path(__file__).with_name("ae-scene.cjs")),"--mount-check"],
                              input=encoded(job).encode(), capture_output=True, check=True,timeout=18,
                              creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        findings = json.loads(proc.stdout)
    except (subprocess.SubprocessError, OSError, ValueError):
        need(False, "装配核对没有完成，请检查三维服务并重试。", 409)
    return findings


def review(sheet, parts, *, audit):
    from engineering_hole_checks import fit_gap
    for item in mount_findings(sheet, parts):
        option = dict(id=item["id"],index=item["index"])
        panel = dict(door="门板",back="背板",mount="安装板",left="左侧板",right="右侧板",
                     top="顶板",bottom="底板")[item["face"]]
        host = ((item.get("offer") or {}).get("datum") or {}).get("host")
        if host:
            panel = host["name"] + " · " + host["label"]
        label = panel + " · " + item["issue"]
        accepted = fit_gap(dict(option=option, bounds=item["rect"], face=item["face"]),
                           label, item, item.get("other"))
        if audit.preview:
            continue
        source = next((p for p in parts if p["id"] == item["id"]),None)
        # Placeholder geometry can be generated, but never represents an approved part.
        if source is not None:
            source.update(state="review",note=label)
        need(accepted or item["issue"]=="占位模型仅供试装",
             item["name"]+" 第"+str(1+item["index"])+"件 · "+label+"，请在整柜检查中调整或确认试装。",409)
