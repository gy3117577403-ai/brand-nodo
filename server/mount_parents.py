"""Child rules reference a real parent occurrence and a versioned local face.
Trial parents are never inserted into the user's BOM by this module.
"""
import json
import math
from collections import defaultdict
from functools import lru_cache
from pathlib import Path
import subprocess

import material_fittings as fit
import mount_editions as editions
from workspace_common import encoded, need


def host_of(edition):
    return ((edition or {}).get("placement") or {}).get("host")


def chain(db, company, key, scope, host, policy):
    """Follow the same pinned versions used by the trial, irrespective of row order."""
    if not host:
        return []
    active = {k: e for k, r, _, e in editions.releases(db, company) if policy.get(k) == r}
    seen, path = {key}, []
    while host:
        parent = host["id"]
        need(parent not in seen, "安装位置不能指向自身或下级部件。")
        seen.add(parent)
        edition = active.get(editions.key_of(scope, parent))
        path.append((parent, host, edition))
        host = host_of(edition)
    return path


def evidence(index, scope, key, host):
    """A review applies to exactly the model and position of every ancestor."""
    seen, result = {key}, []
    while host:
        parent = host["id"]
        case = index.get(parent, {}).get(scope)
        if not case or parent in seen:
            return None
        active = case.get("active") or {}
        result.append(dict(id=parent, stamp=case["stamp"], number=active.get("number", 1)))
        seen.add(parent)
        host = host_of(active)
    return result


def sample(data):
    value = data.get("sampleParent")
    if value is None:
        return
    need(isinstance(value, dict) and set(value) == {"id", "count"} and isinstance(value["id"], str)
         and 0 < len(value["id"]) <= 256 and type(value["count"]) is int and 1 <= value["count"] <= 12,
         "请选择试装部件与数量。")
    return value


def sub(a, b):
    return [x-y for x,y in zip(a,b)]


def dot(a, b):
    return sum(x*y for x,y in zip(a,b))


def cross(a, b):
    return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]


def unit(v):
    length = math.hypot(*v)
    return [x/length for x in v] if length else None


@lru_cache(maxsize=8)
def planar_faces(path, modified, length):
    vertices, triangles, _, _ = fit.geometry(path, modified, length)
    # Weld coincident endpoints for topology only. Keep disconnected coplanar
    # islands separate. Rounding here is not a fit or machining tolerance.
    coords = [tuple(round(x, 6) for x in v) for v in vertices]
    groups, normal, by_edge = {}, {}, {}
    def root(i):
        while groups[i] != i:
            groups[i] = groups[groups[i]]
            i = groups[i]
        return i
    for i, tri in enumerate(triangles):
        a,b,c = [vertices[j] for j in tri]
        n = unit(cross(sub(b,a),sub(c,a)))
        if not n:
            continue
        plane = tuple(round(x,6) for x in n)
        groups[i], normal[i] = i, n
        for u,v in zip(tri, (tri[1],tri[2],tri[0])):
            edge = (plane,*sorted((coords[u],coords[v])))
            other = by_edge.setdefault(edge, i)
            x,y = root(i), root(other)
            groups[max(x,y)] = min(x,y)
    islands = defaultdict(list)
    for i in groups:
        islands[root(i)].append(i)
    faces = []
    for i, ids in islands.items():
        n = normal[i]
        # Use a stable in-plane reference. For vertical faces V is up, for
        # horizontal ones it is the model's Y direction.
        up = [0,0,1] if abs(n[2]) < .95 else [0,1,0]
        u = unit(cross(up, n))
        v = cross(n, u)
        points = [vertices[k] for k in {j for t in ids for j in triangles[t]}]
        xs, ys = [dot(p,u) for p in points], [dot(p,v) for p in points]
        w, h = max(xs)-min(xs), max(ys)-min(ys)
        if not w or not h:
            continue
        z = dot(points[0], n)
        origin = [a*min(xs)+b*min(ys)+c*z for a,b,c in zip(u,v,n)]
        j = max(range(3),key=lambda k:abs(n[k]))
        label = (("左","右"),("前","后"),("底","顶"))[j][n[j]>0]+"面" if abs(n[j]) > .999999 else "斜面"
        faces.append(dict(id="mesh-"+str(i), name=label+" "+str(i+1), origin=origin, u=u, v=v,
                          n=n, width=w, height=h, triangles=ids))
    faces.sort(key=lambda f: -f["width"]*f["height"])
    counts = defaultdict(int)
    for f in faces:
        label = f["name"].split()[0]
        counts[label] += 1
        f["name"] = label+" "+str(counts[label])
    return faces


def offer(sheet, request, roots):
    from price_library import asset_path
    from mount_reviews import digest
    if not request:
        return
    row = next((r for r in sheet["rows"] if not r["depth"] and r["id"] == request["id"]), None)
    need(row and row.get("modelVersion") and row.get("modelAsset") and row.get("measure") == "piece",
         "未找到可定位的父部件模型。")
    definition = row.get("fitting") or {}
    code = row["code"]
    plan = sheet.get("fixingPlan", {})
    generated = definition.get("canopy") or next((p for p in plan.get("outfit",{}).get("parts",()) if
                      p["item"] == row["id"] and p["kind"] in ("weld","base") and not p.get("invalid")), None)
    rail = any(p["item"] == row["id"] for p in plan.get("interior",{}).get("parts",()))
    need(not definition.get("placeholder") and (generated or rail or definition.get("template") == "box" or
         (definition.get("datum") or {}).get("mode") == "fixed"), "该部件尚无可用的刚性安装基准。")
    if generated:
        kind = generated["kind"]
        names = {"roof":"防雨顶斜面"} if kind == "weld" else {"front":"前板","right":"右板","back":"后板","left":"左板"}
        faces = [dict(id=k,name=v) for k,v in names.items()]
        bounds, signature = None, digest([code,row["modelAsset"],kind])
    else:
        try:
            path = asset_path(roots,row["modelAsset"],"mesh")
            _,_,bounds,signature = fit.read_asset(roots,row["modelAsset"])
            stat = path.stat()
            faces = planar_faces(path,stat.st_mtime_ns,stat.st_size)
        except (ValueError, OSError, KeyError, IndexError, TypeError):
            need(False,"父部件三维模型不可用。")
        need(faces and (not definition.get("digest") or definition["digest"] == signature),
             "父部件没有可用平面或模型已变化。")
        kind = "rail" if rail else "mesh"
    # The full triangle index is only for picking. Store just the chosen
    # local frame in the edition, without raw mesh or price data.
    return dict(id=row["id"],name=row["name"],version=row["modelVersion"],asset=row["modelAsset"],
                digest=signature,kind=kind,bounds=bounds,faces=faces,count=int(row["perUnit"]))


def link(host, source):
    fields = {"id","version","digest","face","mode","index","reverse","name","count","label"}
    if isinstance(host,dict) and "point" in host:
        point = host["point"]
        need(isinstance(point,list) and len(point)==2 and
             all(type(n) in (float,int) and 0<=n<=1 for n in point), "安装原点不在所选面上。")
        fields.add("point")
    need(isinstance(host,dict) and set(host)==fields and source and host["id"]==source["id"]
         and type(host["version"]) is int and host["version"]==source["version"]
         and host["digest"]==source["digest"] and host["name"]==source["name"]
         and type(host["reverse"]) is bool and type(host["count"]) is int and host["count"]==source["count"]
         and host["mode"] in ("single","top","bottom","each") and type(host["index"]) is int
         and 0<=host["index"]<source["count"] and isinstance(host["label"],str) and
         0<len(host["label"].strip())<=40, "父部件、目标实例或模型版本已变化，请重新选择。")
    face = next((f for f in source["faces"] if f["id"]==host["face"]), None)
    need(face,"原安装面已失效，请重新选择。")
    return dict(host, asset=source["asset"], kind=source["kind"], bounds=source["bounds"],
                plane={k:v for k,v in face.items() if k!="triangles"})


def resolve(sheet, parts):
    """Resolve the parent before its children through the same solver as the live preview."""
    rows = [r for r in sheet["rows"] if not r["depth"]]
    targets = [r for r in rows if host_of(r.get("mountEdition")) or r.get("mountEdition", {}).get("sites")
               or ((r.get("fitting") or {}).get("datum") or {}).get("profile")]
    if not targets:
        return
    job = dict(sheet=dict(sheet, rows=rows), parts=parts)
    try:
        proc = subprocess.run(["node",str(Path(__file__).with_name("ae-scene.cjs")),"--mount-links"],
                              input=encoded(job).encode(), capture_output=True, check=True,timeout=18,
                              creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        resolved = json.loads(proc.stdout)
    except (subprocess.SubprocessError,OSError,ValueError):
        need(False,"父子装配计算未完成，请检查三维服务。",409)
    for r in targets:
        result = resolved.get(r["id"]) or {"issue":"缺少父部件定位依据"}
        r["mountLink"] = result
        if result.get("issue"):
            sheet["warnings"].append(r["name"]+" · "+result["issue"])
