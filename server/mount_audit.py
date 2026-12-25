"""Read-only checks on a transaction snapshot. Never issue approvals or edit a project."""
from collections import Counter
import json
from pathlib import Path
import subprocess

import ae_outfit
import mount_base_rule as plinth
import mount_editions as editions
import mount_profiles as profiles
import mount_reviews as reviews
import price_library
from workspace_common import Problem, encoded, need


def sizes(item, scope, case):
    code=item["code"]
    dual=scope=="AE-202"
    pairs=[(1000,800,300),(1200,1000,400)] if dual else [(600,800,300),(800,1000,400)]
    if code==plinth.CODE:
        pairs=[(500,800,250),(600,1000,350)]
    if code==ae_outfit.CODES["weld"]:
        pairs=[(1000 if dual else 400,800,250),(1200 if dual else 600,1000,350)]
    if code==ae_outfit.CODES["cover"]:
        pairs=[(600,800,350),(800,1000,400)]
    if code.startswith("FJ.AE.KZG.") and code.split(".")[-1].isdigit():
        depth=int(code.split(".")[-1])+23
        pairs=[(w,h,depth) for w,h,_ in pairs]
    dims=[dict(width=w,height=h,depth=d) for w,h,d in pairs]
    rule=case.get("active",{}).get("profile")
    if rule:
        log=next((r for r in case["history"] if r.get("profileChange") and r["matches"]
                  and r.get("edition",{}).get("profile")==rule),{})
        saved=log.get("samples") or []
        dims=profiles.check_sizes((saved or dims)[0],saved or dims,rule)
    return dims


def run_geometry(batch):
    if not batch:
        return
    try:
        process=subprocess.run(["node",str(Path(__file__).with_name("ae-scene.cjs")),"--mount-audit"],
            input=encoded([dict(sheet=s,key=key,path=path) for s,key,_,path in batch]).encode(),check=True,capture_output=True,
            timeout=18,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        readings=json.loads(process.stdout)
        need(len(readings)==len(batch),"三维返回的样本数不一致。",409)
    except (ValueError,subprocess.SubprocessError,OSError):
        raise Problem(409,"三维定位计算未完成，请重新复核。") from None
    for (_,_,sample,path),reading in zip(batch,readings):
        parts=sample["instances"]=reading["parts"]
        issues=sample["issues"]
        issues.extend(x for x in reading["issues"] if x not in issues)
        if path:
            geometry=sample["geometry"]=reading.get("geometry",[])
            for inst in geometry:
                if inst["state"] in ("位置偏差","孔位不符","配合异常","缺件","多出","实例冲突"):
                    text=next((i["reading"] for i in inst["items"] if i["state"]=="配合异常"),inst["reason"])
                    if text not in issues:
                        issues.append(text)
        if len(parts)!=sample["qty"] and not issues:
            issues.append("定位实例与清单数量不一致")
    batch.clear()


def examine(db,company,record,dims,edition,batch,path):
    key,scope=record["id"],record["scope"]
    sample=dict(dims=dims,issues=[],instances=[],qty=None)
    record["samples"].append(sample)
    try:
        sheet=reviews.build(db,company,key,scope,dims,edition)
        row=next(r for r in sheet["rows"] if not r["depth"] and r["id"]==key)
        sample["qty"]=row["perUnit"]
        axis=(sheet.get("hingePlan") or {}).get("axis")
        if record["code"] in (reviews.hinges.HINGE, reviews.hinges.TUBE) and axis and axis.get("pending"):
            record["axisPending"]=True
            note=reviews.hinges.axis_label(axis)
            if note not in record["notes"]:
                record["notes"].append(note)
        profile=(edition or {}).get("profile",profiles.EMPTY)
        issues,counts=profiles.assess(sheet,key,profile)
        sample.update(issues=issues,companions=counts)
        if row.get("modelVersion")!=record["model"]:
            issues.append("三维模型版次不一致")
        if edition and edition.get("moves") and any(int(k)>=row["perUnit"] for k in edition["moves"]):
            issues.append("校正记录指向不存在的实例")
        if record["code"]==plinth.CODE and plinth.sample(dims["width"],dims["depth"]):
            part=next((p for p in sheet["fixingPlan"]["outfit"]["parts"] if p["item"]==key),None)
            if part and record["basis"]["drawing"]:
                diff=plinth.compare(part,dims)
                sample["drawingMatch"]=diff=={}
                for k in diff:
                    name=dict(width="底座宽",depth="底座深",height="底座高",pitchX="横向孔距",pitchY="纵向孔距")[k]
                    issues.append(f"{name} {part[k]:g} mm，图纸 {plinth.PRINT[k]:g} mm")
            else:
                record["notes"].append("原规格缺少可比对的总装图或模型")
        # The same renderer resolves each piece on its own parent and checks
        # the occurrence count. No meshes, URLs or prices are sent to the UI.
        with_features=record["code"] in (reviews.hinges.HINGE,"30102000002",reviews.ae_linkage.SEAL) or profiles.physical(profile)
        batch.append((sheet,key,sample,str(path) if with_features and path else None))
        if len(batch)>=32:
            run_geometry(batch)
    except Problem as e:
        if e.status>=500 or "三维定位计算未完成" in e.message or "返回的样本数" in e.message:
            raise
        sample["issues"].append(e.message)


def report(db,company,data,roots):
    raw=db.execute("SELECT id,kind,metadata FROM price_catalog WHERE company=? AND archived=0 "
                   "AND kind IN ('accessory','auxiliary') ORDER BY kind,id",(company,)).fetchall()
    items={r["id"]:dict(json.loads(r["metadata"]),kind=r["kind"]) for r in raw}
    idx=reviews.index(db,company)
    # Preserve the historical catalog-wide technical report for maintenance.
    # The AE workbench audits only the same scopes as its visible register.
    scope_filter=None
    if data.get("admittedOnly"):
        from mount_directory import directory
        scope_filter={k:set(v["admitted"]) for k,v in directory(db,company)["adaptations"].items() if v["admitted"]}
        items={k:v for k,v in items.items() if k in scope_filter}
    active=editions.current(db,company)
    records,batch=[],[]
    stale={}
    for key,scope,rev,detail in db.execute("SELECT item,scope,revision,detail FROM material_mount_reviews "
                                         "WHERE company=? ORDER BY revision DESC",(company,)):
        if key in items and scope in reviews.SCOPES and scope not in idx.get(key,{}) and (
                scope_filter is None or scope in scope_filter[key]):
            stale.setdefault((key,scope),(rev,json.loads(detail)))
    parents={ae_outfit.CODES[k]+suffix:ae_outfit.CODES[k] for k in ("base","weld") for suffix in (".01",".02")}
    for key,item in items.items():
        code=item["code"]
        path=roots and price_library.asset_path(roots,item.get("asset"),"mesh")
        mesh=bool(path)
        files=reviews.original_files(roots,key,item) if mesh else []
        basis=dict(mesh=mesh,drawings=len(files),drawing=False)
        if code==plinth.CODE and mesh:
            basis["drawing"],basis["originalMesh"]=plinth.evidence(db,company,key,roots)
        scopes=idx.get(key,{})
        if scope_filter is not None:
            scopes={k:v for k,v in scopes.items() if k in scope_filter[key]}
        parent=parents.get(code) if not item.get("selectable") else None
        owner=[k for k,v in items.items() if v["code"]==parent and v.get("version")==item.get("version")==1 and v.get("selectable")]
        for scope,case in list(scopes.items() or [("",{})])+[(s,dict(archived=True)) for k,s in stale if k==key]:
            row=dict(id=key,kind=item["kind"],name=item["name"],code=code,spec=item.get("specification",""),
                     scope=scope,model=item.get("version"),basis=basis,revision=case.get("revision",0),
                     edition=case.get("active",{}).get("number",1) if case else None,
                     samples=[],notes=[],review="",status="",route=key if scope in scopes else None)
            records.append(row)
            notes=row["notes"]
            if case.get("archived"):
                rev,detail=stale[key,scope]
                row.update(status="历史范围",revision=rev,edition=None)
                notes.append("试装草稿未纳入适用范围" if detail.get("parameterDraft") else "当前未适用，保留原记录")
                continue
            if not scope:
                row.update(status="未绑定")
                notes.append("未纳入当前 AE 装配范围")
                continue
            if scope=="reference" or not item.get("selectable"):
                if len(owner)==1 and scope in idx.get(owner[0],{}):
                    host=idx[owner[0]][scope]
                    row.update(status="随总成",route=owner[0],edition=host.get("active",{}).get("number",1))
                    notes.append(items[owner[0]]["name"]+" · "+("左右各一件" if code==ae_outfit.CODES["weld"]+".02" else "内含件"))
                else:
                    row.update(status="仅参考")
                    notes.append("不作为独立必装件")
                if not mesh:
                    notes.append("无可用模型")
                continue
            history=case["history"]
            head=next((h for h in history if not h.get("kitChange") and not h.get("memberCheck")),{})
            if head:
                row["review"]=("原记录已失配" if not head["matches"] else
                    "参数生效" if head.get("selected") else dict(confirmed="人工确认",draft="校正草稿",issue="需修改",missing="待补资料",pending="未确认").get(head["state"],""))
                if head["state"]=="confirmed" and code==plinth.CODE and head.get("drawingMatch") is not True:
                    notes.append("历史确认没有原规格对图结论")
                if not head["matches"]:
                    notes.append("版本或父件依据已变化")
            if case.get("parameterDraft"):
                notes.append("另有未生效参数草稿")
            if case.get("blocked"):
                row.update(status="已停用")
                notes.append("问题版本不带入新选配")
                continue
            if not mesh or not item.get("version"):
                row.update(status="缺模型")
                notes.append("缺模型，无法判定是否缺件")
                continue
            ref=editions.key_of(scope,key)
            edition=case.get("active") if ref in active else None
            row["edition"]=(edition or {}).get("number",1)
            if case.get("newPanel") and not (edition or {}).get("placement"):
                row.update(status="待配置")
                notes.append("尚未指定安装面")
                continue
            if edition and edition.get("inherited"):
                notes.append("沿用另一门向的指定参数版本")
            if edition and edition.get("profile"):
                try:
                    profiles.verify_links(db,company,key,scope,edition["profile"],dict(model=scope.split(":")[0],
                        material=item.get("standardVariant") or reviews.standards.VARIANTS.get(item.get("specification")) or "steel"))
                except Problem as e:
                    notes.append(e.message)
                    row["status"]="待处理"
            for dims in sizes(item,scope,case):
                examine(db,company,row,dims,edition,batch,path)
    run_geometry(batch)
    for row in records:
        if row["status"]:
            continue
        faults=[m for s in row["samples"] for m in s["issues"]]
        if faults:
            row["status"]="待处理"
        elif row["code"] in reviews.fit.TRIAL_LOCKS:
            row["status"]="待确认"
            row["notes"].append("替换原锁及锁杆，仅核对定位，锁舌与传动待核，不联动开孔")
            if row["scope"]=="AE-101:left" and not row["code"].startswith("JN-MS705-"):
                row["notes"].append("左开门需核对锁舌换向")
        elif row["code"]=="30102000002" and row["scope"]=="AE-202":
            row["status"]="待确认"
            row["notes"].append("右主动门双锁，距中缝侧默认 35 mm，锁扣配合待逐把核对")
        elif row.get("axisPending") or row["review"]=="原记录已失配" or len(row["samples"])<2:
            row["status"]="待确认"
        else:
            row["status"]="规则一致"
    return dict(rows=records,materials=len(items),kinds=dict(Counter(x["kind"] for x in items.values())),
                cases=sum(bool(r["samples"]) for r in records),samples=sum(len(r["samples"]) for r in records),
                counts=dict(Counter(r["status"] for r in records)))
