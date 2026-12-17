"""Build each clean CAD cabinet with the normal preview engine and normal mesh validation."""
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import os
from pathlib import Path
import subprocess
import sys
from fixtures import ROOT, sizes, compose, open_backup, save, load
import ae_hinges
import ae_structure
import engineering_cabinet


def build(job):
    code, folder, legacy, data = job
    request = folder / "request.json"
    if request.exists():
        if load(request) != data:
            raise ValueError("Changed input, choose a new isolated work directory")
    else:
        save(request, data)
    result = folder / "status.json"
    if not result.exists() or load(result).get("state") != "done":
        args = [sys.executable, "-I", "-B", str(ROOT/"server/engineering_opening_jobs.py"),
                "worker", str(legacy), str(folder.parent), str(folder)]
        with (folder / "run.log").open("wb") as out:
            subprocess.run(args, cwd=folder, stdout=out, stderr=subprocess.STDOUT,
                           env={**os.environ, "PYTHONUTF8":"1", "OPENBLAS_NUM_THREADS":"1", "OMP_NUM_THREADS":"1"},
                           creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0), timeout=600, check=True)
    status = load(result)
    if status.get("state") != "done":
        raise ValueError((code, status.get("message")))
    raw = gzip.decompress(engineering_cabinet.read_mesh(folder,status,request.read_text(encoding="utf-8")))
    path = folder / "cabinet.json"
    path.write_bytes(raw)
    mesh = load(path)
    parts = mesh["parts"]
    assert all(p["valid"] and p["solids"] > 0 and p["volume"] > 0 for p in parts)
    assert not mesh.get("accessoryValidation",{}).get("issues")
    print(code,len(parts),sum(len(p["triangles"]) for p in parts),hashlib.sha256(raw).hexdigest()[:12],flush=True)


if __name__=="__main__":
    backup, out, legacy = [Path(v).resolve(strict=True) for v in sys.argv[1:4]]
    db = open_backup(backup)
    jobs = []
    for code,spec in sizes():
        s=compose(db,spec,[])
        if "--installed" in sys.argv[4:]:
            s["hingePlan"]=ae_hinges.plan(s,dict(sides="installed",hingeTop=57.5,hingeBottom=57.5))
        dual=code[0]=="D"
        params=dict(width=spec["width"],height=spec["height"],depth=spec["depth"],revision="V01",
                    configuration=dict(kind=spec["door"],version=2,seam=5,
                                       templateId="AE-DOUBLE-02" if dual else "AE-SINGLE-02"),
                    holes=[],accessories=[],materials={"body":{"category":"galvanized","grade":"SECC"}},thickness={"body":1.5})
        data=dict(operation="preview",quantity=1,assembly=[],parameters=params,sheetStock={},doorHinge="" if dual else spec["hinge"])
        ae_hinges.apply(data,s)
        ae_structure.apply(data,s,{},False)
        jobs.append((code,out/"base"/code,legacy,data))
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(build,jobs))
