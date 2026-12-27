"""One private input, one millimetre triangle mesh. Run outside the office request process."""
import json
import re
import struct
import sys
from pathlib import Path


def step(path):
    from OCP.STEPControl import STEPControl_Reader
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.BRepTools import BRepTools

    reader = STEPControl_Reader()
    if reader.ReadFile(str(path)) != IFSelect_RetDone or not reader.TransferRoots():
        raise ValueError("STEP")
    shape = reader.OneShape()
    # Some faces with curved boundaries (including the GD-60 support) are empty at
    # ordinary resolution. Retry only that failure, without mixing meshes.
    for attempt, (linear, angular) in enumerate(((.18, .32), (.09, .24))):
        if attempt:
            BRepTools.Clean_s(shape)
        BRepMesh_IncrementalMesh(shape, linear, False, angular, False)
        result = _step_faces(shape)
        if result is not None:
            return result
    raise ValueError("face")


def _step_faces(shape):
    from OCP.BRep import BRep_Tool
    from OCP.TopoDS import TopoDS
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
    from OCP.TopLoc import TopLoc_Location

    it = TopExp_Explorer(shape, TopAbs_FACE)
    pts, faces = [], []
    while it.More():
        face = TopoDS.Face_s(it.Current())
        loc = TopLoc_Location()
        triangulation = BRep_Tool.Triangulation_s(face, loc)
        if not triangulation or not triangulation.NbTriangles():
            return None
        base = len(pts)
        if base + triangulation.NbNodes() > 500000 or len(faces) + triangulation.NbTriangles() > 180000:
            raise ValueError("size")
        tr = loc.Transformation()
        for i in range(1, triangulation.NbNodes()+1):
            pts.append(triangulation.Node(i).Transformed(tr).Coord())
        for i in range(1, triangulation.NbTriangles()+1):
            x, y, z = (base+n-1 for n in triangulation.Triangle(i).Get())
            faces.append((x,z,y) if face.Orientation() == TopAbs_REVERSED else (x,y,z))
        it.Next()
    return pts, faces


def mesh(path):
    ext = path.suffix.lower()
    if ext in (".step", ".stp"):
        return step(path)
    data = path.read_bytes()
    if ext == ".sldprt":
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from sld_display.blocks import read_blocks
        from sld_display.savedmesh import read_saved_mesh
        model = read_saved_mesh(read_blocks(data))
        if not model:
            raise ValueError("display")
        return model.vertices, model.triangles
    if ext == ".stl":
        binary = len(data) >= 84 and len(data) == 84 + 50*struct.unpack_from("<I", data, 80)[0]
        if binary:
            return ([v[i:i+3] for v in struct.iter_unpack("<12x9f2x", data[84:]) for i in (0,3,6)],
                    [(i,i+1,i+2) for i in range(0, (len(data)-84)//50*3, 3)])
        pts = [list(map(float, ln.split())) for ln in re.findall(rb"(?im)^[ \t]*vertex[ \t]+([^\r\n]+)", data)]
        return pts, [(i,i+1,i+2) for i in range(0,len(pts),3)]
    if ext == ".obj":
        pts, faces = [], []
        for line in data.splitlines():
            fields = line.partition(b"#")[0].split()
            if fields[:1] == [b"v"]:
                pts.append(list(map(float,fields[1:4])))
            elif fields[:1] == [b"f"]:
                indices = [int(i.split(b"/")[0]) for i in fields[1:]]
                if len(indices) not in (3,4) or 0 in indices:
                    raise ValueError("non-triangle")
                ids = [i-1 if i>0 else len(pts)+i for i in indices]
                faces.extend((ids[0],ids[i],ids[i+1]) for i in range(1,len(ids)-1))
            if len(pts) > 500000 or len(faces) > 180000:
                raise ValueError("size")
        return pts, faces
    raise ValueError("format")


if __name__ == "__main__":
    source = Path(sys.argv[1])
    points, faces = mesh(source)
    if len(points)>550000 or len(faces)>180000:
        raise ValueError("size")
    # Weld duplicated STL / tessellator vertices. Keep source axes and origin.
    keys = {}
    mapping = [keys.setdefault(tuple(round(n,5) for n in v), len(keys)) for v in points]
    tris = []
    for tri in faces:
        if not all(0<=i<len(points) for i in tri):
            raise ValueError("indices")
        ids = [mapping[i] for i in tri]
        if len(set(ids)) == 3:
            tris.append(ids)
    Path("preview.json").write_text(json.dumps(dict(vertices=list(keys),triangles=tris),
                                               allow_nan=False,separators=(",",":")),encoding="utf-8")
