"""Isolated delivery worker. All inputs are server-side archived values."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from zipfile import ZipFile, ZIP_DEFLATED

from ae_delivery import build_bill, digest


def read(path):
    return json.loads(path.read_text("utf-8-sig"))


def run(argv, cwd):
    subprocess.run([str(p) for p in argv], cwd=cwd, timeout=240, check=True,
                   creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))


def scene_for(work, request):
    script = Path(__file__).with_name("ae-scene.cjs")
    node = shutil.which("node")
    if not node or not script.is_file():
        raise RuntimeError("缺少装配出图运行环境")
    result = work/"placements.json"
    run([node,script,work.parent/"request.json",result],work)
    scene = read(result)
    panels = (request["materialBom"].get("structurePlan") or {}).get("panels") or {}
    scene["placements"].extend(reference_placements(scene["extras"], panels))
    return scene


def reference_placements(objects, panels):
    # Keep schematic control groups separate. They never create a second priced SKU.
    filters = {}
    for i, vent in enumerate(panels.get("config", {}).get("vents", ())):
        row = vent.get("filterRow")
        if (row in ("top", "bottom") and vent.get("face") in ("left", "right")
                and vent.get("model") == 2 and vent.get("kit") == "pair"):
            side = "左" if (vent["face"] == "left") != bool(panels.get("mirror")) else "右"
            filters[f"v{i}"] = side + ("上" if row == "top" else "下") + " 9803+1238（示意）"
    extras={}
    for obj in objects:
        extras.setdefault(str(obj["tag"]),[]).append(obj["solid"])
    for tag, solids in extras.items():
        low=[min(p[i] for s in solids for p in s["vertices"]) for i in range(3)]
        high=[max(p[i] for s in solids for p in s["vertices"]) for i in range(3)]
        placement = dict(item="@reference",id="aux/"+tag,type="aux",solids=solids,
            point=[(x+y)/2 for x,y in zip(low,high)],side=tag)
        if tag in filters:
            # The open-door projection rotates unassigned fittings with the leaf.
            placement.update(face="body", side=filters[tag])
        yield placement


def source_drawings(request,row):
    """Only use a matching fixed-size, version-pinned pair from the private library."""
    root=request.get("referenceLibrary")
    key=row.get("asset")
    if not root or not key or not row.get("item"):return []
    root=Path(root)
    if not (root/"library.json").is_file():return []
    entry=read(root/"library.json").get(key)
    if not entry or entry["code"]!=row["code"] or entry["version"]!=row["model"]:return []
    asset=request["assets"].get(row["item"])
    if not asset or entry["mesh"]!=digest(Path(asset).read_bytes()):return []
    result=[]
    for s in entry["sheets"]:
        sha=s["dwg"]
        if not re.fullmatch("[0-9a-f]{64}",sha):return []
        dwg,svg=root/(sha+".dwg"),root/(sha+".svg")
        if not dwg.is_file() or not svg.is_file():return []
        if digest(dwg.read_bytes())!=sha or digest(svg.read_bytes())!=s["preview"]:return []
        result.append((dwg,svg,s["flat"]))
    return result


def changes(bill,request):
    prior=request.get("previous")
    if not prior or not prior.get("sheet"):return
    old=prior["sheet"]
    new=request["materialBom"]
    result=bill["changes"]
    bill["previous"]=prior["revision"]
    before,after=[{r["path"]:r for r in s["rows"]} for s in [old,new]]
    for key in sorted(set(before)|set(after)):
        a,b=before.get(key),after.get(key)
        if not a:result.append("增加 "+b["name"])
        elif not b:result.append("移除 "+a["name"])
        elif a["perUnit"]!=b["perUnit"]:result.append(f'{b["name"]}  {a["perUnit"]:g} → {b["perUnit"]:g}')
        elif any(a.get(k)!=b.get(k) for k in ("rod","modelVersion","specification","material","code")):
            result.append(b["name"]+" · 规格变化")
        if a and b:
            first, last = [r.get("mountEdition", {}).get("number", 1) for r in (a, b)]
            if first != last:
                result.append(f'{b["name"]} · 装配规则 V{first} → V{last}')
    for key,label in [("spec","柜体规格"),("hingePlan","铰链"),("lockPlan","门锁"),("fixingPlan","固定组件")]:
        if old.get(key)!=new.get(key):result.append(label+"已调整")
    a,b=[s.get("structurePlan",{}) for s in [old,new]]
    if a!=b:
        if any(a.get(k)!=b.get(k) for k in ("width","height","origin","studs","gauge","folded")):
            def summary(data):
                return f'{data.get("width","—")} × {data.get("height","—")}，螺柱 {len(data.get("studs",[]))} 根'
            result.append("安装板与定位  "+summary(a)+" → "+summary(b))
        else:result.append("基础结构或配套定位已调整")
    opened=request["parameters"]["holes"]
    if prior["openings"]!=opened:
        result.append(f'板面孔位  {len(prior["openings"])} → {len(opened)} 处')


def _ordered_parts(mesh, order):
    """Reorder only a matching set for numbering. The machining mesh is never rewritten."""
    if not order:
        return mesh
    parts = {p["id"]: p for p in mesh["parts"]}
    if len(parts) != len(mesh["parts"]) or len(order) != len(parts) or set(order) != parts.keys():
        return mesh
    return dict(mesh, parts=[parts[key] for key in order])


def _part_reviews(bill, request):
    """Record differences from the supplied drawing set without creating an order item or a cut."""
    brace = next((r for r in bill["rows"] if r.get("part") == "brace" and r["code"] == "FJ.WJJ.510"), None)
    if not brace:
        return
    bill["issues"].append(dict(no=brace["no"], action="drawing",
        text="弯角件排孔、端孔与同图号原图不同，孔径、孔数及位置待核，详见弯角件零件图。"))
    panels = request["materialBom"]["structurePlan"]["panels"]
    status = "本版为通用安装条" if panels.get("strips") else "本版未选配"
    bill["issues"].append(dict(no="", action="drawing",
        text=f"嘉盛前门安装条 FJ.JSAZT.347（{status}）与通用件的排孔和端槽位置待核，勿直接套用。"))


def generate(work,request,engine,converter,progress=lambda *_: None, *, scene=None):
    progress("装配配件并生成整柜 STEP", 87)
    # The read-only drawing lookup is also used in the workbench, outside the CAD runtime.
    from ae_delivery_excel import exports
    from ae_delivery_paper import documents
    from ae_delivery_step import step_with_parts
    import ae_sheet_bridge
    import ezdxf
    import numpy as np
    if scene is None:
        scene=scene_for(work,request)
    mesh=_ordered_parts(read(work/"mesh.json"),request.get("installationOrder"))
    bill=build_bill(request,mesh,scene)
    if ae_sheet_bridge.print_parts(request) == ae_sheet_bridge.BOOK_PARTS:
        _part_reviews(bill, request)
    changes(bill,request)
    bill.update(hash=request["sourceHash"],pages=[],downloads={})
    schema=request["materialBom"]
    model=(work/"model.step").read_bytes()
    complete=step_with_parts(model,scene["placements"])
    if len(complete)>96*1024*1024:
        raise ValueError("装配参考超过单文件限制")
    bill["model"]={"instances":len(scene["placements"]), "faces":complete.count(b"=FACE_SURFACE("),
                   "shells":complete.count(b"=SHELL_BASED_SURFACE_MODEL("),
                   "faceted":complete.count(b"=FACETED_BREP("),"sha256":digest(complete)}
    drawings=read(work/"result.json")["drawings"]
    links={s["part"]:f"d{i}" for i,s in enumerate(drawings,1)}
    for row in bill["rows"]:
        key=row.get("part","")
        if key in ("stud","tube"):row["docs"].extend(k for n,k in links.items() if n.endswith("_weld") and (n=="body_weld")== (key=="stud"))
        else:row["docs"].extend(links[k] for k in ("formed_"+key,key) if k in links)
    if bill["model"]["shells"]:
        bill["issues"].append(dict(no="",text="部分配件仅含参考曲面，请核对装配模型",action="assembly"))
    folder=work/"layout"
    folder.mkdir()
    files={}
    references={}
    byno={r["no"]:r for r in bill["rows"]}
    def register(title,code,numbers,category,hits):
        key="e"+str(len(bill["pages"])+1)
        sub="03-parts" if category=="component" else "01-assembly" if code=="AZ-01" else "02-installation"
        path=sub+"/"+key+"-"+re.sub(r"[^a-zA-Z0-9_.-]","_",code)
        page=dict(name=title,key=key,code=code,nos=numbers,category=category,hits=hits,dwg=path+".dwg",svg=path+".svg")
        bill["pages"].append(page)
        for n in numbers:byno[n]["docs"].append(key)
        return page

    variable={p["item"] for p in scene["placements"] if p["type"] in ("innerDoor","base","weld","cover","slope")}
    for r in bill["rows"]:
        if not r.get("item") or r["kind"]!="自制" or r.get("depth"):continue
        originals=[] if r["item"] in variable else source_drawings(request,r)
        for dwg,svg,flat in originals:
            r["standardDrawing"]=True
            if dwg.stem in references:
                page=references[dwg.stem]
                r["docs"].append(page["key"])
                page["nos"].append(r["no"])
                continue
            page=register(r["name"]+(" · 展开原图" if flat else " · 零件原图"),r["code"],[r["no"]],"component",[])
            references[dwg.stem]=page
            files[page["dwg"]]=dwg
            files[page["svg"]]=svg
        if not any(x[2] for x in originals):
            bill["issues"].append(dict(no=r["no"],text="未匹配本规格的展开图，需核对生产图",action="drawing"))

    progress("整理安装定位和自制件图", 90)
    fresh=[]
    printable=ae_sheet_bridge.applies(request)
    for paper,title,code,nums,category in documents(bill,mesh,scene,schema,printable=printable):
        page=register(title,code,nums,category,paper.hits)
        paper.save(folder,page["key"])
        files[page["svg"]]=folder/(page["key"]+".svg")
        if printable and (code == "AZ-01" or getattr(paper, "edition", None) == ae_sheet_bridge.POSITION_EDITION):
            page.update(paper="A3",installationEdition=paper.edition,
                        plotRatio=paper.sheet["ratio"],pdf=page["dwg"][:-4]+".pdf")
            files[page["pdf"]]=folder/(page["key"]+".pdf")
        fresh.append(page)

    def convert(src,dst,kind):
        dst.mkdir()
        run([converter,src,dst,"ACAD2018",kind,"0","1","*.dxf" if kind=="DWG" else "*.dwg"],engine)
    converted,again=work/"layout-dwg",work/"layout-check"
    progress("转换并回读配件图", 93)
    convert(folder,converted,"DWG")
    convert(converted,again,"DXF")
    for page in fresh:
        stem=page["key"]
        dwg=converted/(stem+".dwg")
        if "installationEdition" in page:
            from drawings import signature
            expected=dict(part="installation",plotRatio=page["plotRatio"],
                          attributes={"图纸编号":page["code"], "标记A":bill["revision"]})
            proof=ae_sheet_bridge._verify(work,folder/(stem+".dxf"),again/(stem+".dxf"),expected,signature)
            page["roundtrip"]=proof["roundtripGeometryEqual"] and proof["layoutVerified"]
            files[page["dwg"]]=dwg
            page["hashes"]={ext:digest(files[page[ext]].read_bytes()) for ext in ("dwg","svg","pdf")}
            continue
        original=ezdxf.readfile(folder/(stem+".dxf"))
        roundtrip=ezdxf.readfile(again/(stem+".dxf"))
        def verify(doc):
            result=[]
            for e in doc.modelspace():
                if e.dxftype()=="TEXT":
                    result.append(("text",e.dxf.text))
                elif e.dxftype()=="LWPOLYLINE":
                    result.append(("poly",tuple(map(tuple,np.round(e.get_points("xy"),4)))))
                elif e.dxftype()=="CIRCLE":
                    result.append(("circle",tuple(round(v,4) for v in e.dxf.center),round(e.dxf.radius,4)))
            return result
        if not dwg.is_file() or roundtrip.audit().has_errors or verify(original)!=verify(roundtrip):
            raise ValueError("装配图回读差异 "+stem)
        page["roundtrip"]=True
        files[page["dwg"]]=dwg
    bill["pages"].sort(key=lambda p:p["category"]!="installation")
    names={"engineering":"工程BOM","production":"自制件清单","purchase":"采购及配套清单",
           "positions":"安装定位","review":"工程复核"}
    progress("核对生产 BOM、采购清单并打包", 96)
    with ZipFile(work/"cabinet-drawings.zip","a",ZIP_DEFLATED) as package:
        def download(key,path,data):
            package.writestr(path,data)
            bill["downloads"][key]=path
        download("assembly.step","06-model/assembly-reference.step",complete)
        for key,content in exports(bill):
            path={"positions":"08-points","review":"09-review"}.get(key,"07-bom")
            download(key+".xlsx",path+"/"+names[key]+".xlsx",content)
        for path,source in files.items():
            package.write(source,path)
        package.writestr("09-review/revision.json",json.dumps(bill,ensure_ascii=False))
        package.writestr("工程交付说明.txt",
            "工程核对版 · 未生产放行\r\n01 总装与 02 定位为参考投影。03 内含匹配的自制件原图或外形核对图。"
            "原加工图在 dwg，切割文件在 cuts。仅按已确认工艺下料。\r\n"
            "model.step 为加工模型，06-model 为含分面配件的装配核对模型。"
            "07-bom 按物料和实际数量统计。零件清单.csv 只列加工实体，不能与工程 BOM 相加。\r\n"
            "08-points 为整柜坐标，原孔位表使用各板基准。核对 09-review 中的差异、待核工艺与缺图项。")
