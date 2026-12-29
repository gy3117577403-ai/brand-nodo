"""Scaled assembly projections. All directions and annotations are in the cabinet datum."""
from collections import defaultdict
from math import sin, cos, radians
from xml.sax.saxutils import escape
import numpy as np
import ezdxf
from ezdxf.enums import TextEntityAlignment
from shapely.geometry import MultiLineString
from shapely.ops import linemerge

COLORS = {"FRAME":"#b8c5ce","INK":"#1e3443","CABINET":"#758b9d","FITTING":"#066964",
          "INDEX":"#6646ac","NOTE":"#6a7886","WELD":"#a45127"}


class Paper:
    """DWG model space uses an A3 frame in mm. SVG uses the identical positions."""
    def __init__(self, bill, title, serial, note):
        self.doc = ezdxf.new("R2018", units=4)
        self.doc.styles.add("NODO",font="msyh.ttc")
        self.canvas = self.doc.modelspace()
        for k,col in zip(COLORS,[8,7,4,3,6,8,1]):
            self.doc.layers.add(k,color=col)
        self.svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 297" width="1680" height="1188">',
                    '<rect width="420" height="297" fill="white"/>']
        self.hits = []
        self.curves([(6,6),(414,6),(414,291),(6,291),(6,6)],"FRAME")
        self.line(6,268,414,268)
        self.line(6,20,414,20)
        self.text(12,279,"NODO",5.5,"FITTING")
        self.text(39,279,title,5.1)
        self.text(408,279,f'{bill["cabinet"]}    /    {serial}    /    {bill["revision"]}',4,"INK","right")
        self.text(12,13,note,2.8,"NOTE")
        self.text(408,13,"工程核对版    ·    mm",3,"WELD","right")

    def curves(self,points,layer):
        points=[(round(float(x),3),round(float(y),3)) for x,y in points]
        if len(points)<2:return
        self.canvas.add_lwpolyline(points,dxfattribs={"layer":layer})
        pen={"CABINET":.18,"FITTING":.28,"FRAME":.18}.get(layer,.26)
        path=" ".join(f"{x:g},{297-y:.3f}" for x,y in points)
        self.svg.append(f'<polyline points="{path}" stroke="{COLORS[layer]}" stroke-width="{pen}" fill="none"/>')

    def line(self,x,y,u,v,k="FRAME"):
        self.curves([(x,y),(u,v)],k)

    def text(self,x,y,label,h=3.1,k="INK",align="left"):
        label=str(label).replace("\n"," ").replace("\r"," ").replace("%%","％％")
        anchor={"right":"end","center":"middle","left":"start"}[align]
        a=getattr(TextEntityAlignment,"MIDDLE_"+align.upper())
        self.canvas.add_text(label,dxfattribs={"layer":k,"height":h*.72,"style":"NODO"}).set_placement((x,y),align=a)
        self.svg.append(f'<text x="{x:.3f}" y="{297-y+h*.32:.3f}" fill="{COLORS[k]}" text-anchor="{anchor}" '
                        f'font-family="Microsoft YaHei, sans-serif" font-size="{h}">{escape(label)}</text>')

    def balloon(self,no,x,y,tx,ty):
        x,y,tx,ty=(round(float(a),3) for a in (x,y,tx,ty))
        sign=1 if tx>x else -1
        self.curves([(tx,ty),(x+sign*9,y),(x+sign*4,y)],"INDEX")
        self.canvas.add_circle((tx,ty),.64,dxfattribs={"layer":"INDEX"})
        self.svg.append(f'<circle cx="{tx}" cy="{297-ty}" r=".66" fill="{COLORS["INDEX"]}"/>')
        self.canvas.add_circle((x,y),4,dxfattribs={"layer":"INDEX"})
        self.svg.append(f'<circle cx="{x}" cy="{297-y}" r="4" stroke="{COLORS["INDEX"]}" stroke-width=".32" fill="white"/>')
        self.text(x,y,no,3.4,"INDEX","center")
        self.hits.append(dict(no=no,x=round(x/4.2,4),y=round((297-y)/2.97,4),
                              u=round(tx/4.2,4),v=round((297-ty)/2.97,4)))

    def save(self,folder,key):
        self.doc.saveas(folder/(key+".dxf"))
        (folder/(key+".svg")).write_text("".join(self.svg)+"</svg>",encoding="utf8")


def features(solid):
    # Crease and silhouette edges. Discard triangulation diagonals in one plane.
    verts=np.array(solid["vertices"],dtype=float)
    pts,inv=np.unique(verts.round(4),axis=0,return_inverse=True)
    faces=inv.reshape(-1)[np.asarray(solid["triangles"],dtype=int)]
    a,b,c=pts[faces].transpose(1,0,2)
    ns=np.cross(b-a,c-a)
    ns/=np.maximum(np.linalg.norm(ns,axis=1,keepdims=True),1e-9)
    pairs=defaultdict(list)
    for i,(a,b,c) in enumerate(faces.tolist()):
        for x,y in ((a,b),(b,c),(c,a)):
            pairs[min(x,y),max(x,y)].append(i)
    edge=np.array(list(pairs))
    return pts[edge],ns[[v[0] for v in pairs.values()]],ns[[v[-1] for v in pairs.values()]]


def project(solid,direction):
    if "_edges" not in solid:
        solid["_edges"]=features(solid)
    lines,n,m=solid["_edges"]
    h,v=direction
    normal=np.cross(h,v)
    mask=(np.sum(n*m,axis=1)<.94)|((n@normal)*(m@normal)<=1e-9)&(abs(n@normal-m@normal)>.002)
    segments=(lines[mask]@np.array([h,v]).T).round(3)
    if not len(segments):return []
    rev=segments[:,0,0]>segments[:,1,0]
    segments[rev]=segments[rev,::-1]
    data=np.unique(segments[np.linalg.norm(segments[:,0]-segments[:,1],axis=1)>.018],axis=0)
    if not len(data):return []
    merged=linemerge(MultiLineString(data.tolist()))
    return [np.asarray(line.simplify(.12).coords) for line in getattr(merged,"geoms",[merged])]


def projection(obj, mode, width, hinge):
    """Shared view axes and the open leaf's translation around its physical pin."""
    sides={"side":([0,1,0],[0,0,1]),"top":([1,0,0],[0,1,0])}
    if mode=="open" and obj.get("face") in ("left","right"):
        right=obj["face"]=="right"
        u=width-hinge[0] if right else hinge[0]
        t=radians(110 if right else -110)
        return ([cos(t),-sin(t),0],[0,0,1]), u*(1-cos(t))+hinge[1]*sin(t)
    return sides.get(mode,([1,0,0],[0,0,1])), 0


def draw_view(paper,objects,frame,mode,title,width,hinge,leaders=False):
    x,y,w,h=frame
    outlines=[]
    targets=defaultdict(list)
    for obj in objects:
        d,offset=projection(obj,mode,width,hinge)
        for s in obj["solids"]:
            for line in project(s,d):
                line[:,0]+=offset
                outlines.append((line,obj["layer"]))
                targets[obj["no"]].append(line)
    if not outlines:return
    pts=np.concatenate([a for a,_ in outlines])
    lower,upper=pts.min(axis=0),pts.max(axis=0)
    scale=min((w-(55 if leaders else 12))/max(1,upper[0]-lower[0]),(h-20)/max(1,upper[1]-lower[1]))
    move=[x+w/2,y+h/2-4]-(lower+upper)*(.5*scale)
    for line,col in outlines:
        # Avoid thousands of sub-pen mesh edges in the reference projections.
        if len(line)>2 or abs(line[0]-line[1]).max()*scale>.16:
            paper.curves(line*scale+move,col)
    paper.text(x+3,y+h-4,title,3.4,"INK")
    paper.text(x+w-3,y+h-4,f"1 : {1/scale:.3f}",2.7,"NOTE","right")
    if leaders:
        # Assign each leader its nearest real edge and keep the lanes balanced.
        from scipy.optimize import linear_sum_assignment
        count=len(targets)
        sites=[(no,np.concatenate(lines)*scale+move) for no,lines in targets.items()]
        lanes=[(x+w-8 if side else x+8,y+9+(h-29)*(idx+.5)/slots)
               for side,slots in enumerate([(count+1)//2,count//2]) for idx in range(slots)]
        costs=np.array([[np.min(np.hypot(*(pts-lane).T)) for lane in lanes] for _,pts in sites])
        rows,cols=linear_sum_assignment(costs)
        for i,j in zip(rows,cols):
            no,pts=sites[i]
            target=pts[np.argmin(np.hypot(*(pts-lanes[j]).T))]
            paper.balloon(no,*lanes[j],*target)


def documents(bill,mesh,scene,sheet,*,printable=False):
    from ae_installation_rules import adaptive

    width=bill["size"][0]
    hinge=mesh.get("hinge") or [9.1,8.5]
    rows=bill["rows"]
    objs=[]
    for p in mesh["parts"]:
        hand="body"
        if p["group"]=="door_right":hand="right"
        if p["group"]=="door":hand="left" if sheet["spec"]["doors"]==2 else sheet["spec"]["hinge"]
        if p.get("no"):
            objs.append(dict(no=p["no"],layer="CABINET",face=hand,solids=[p],id=p["id"]))
    for p in scene["placements"]:
        objs.append(dict(p,layer="FITTING",face=p.get("face","right" if p["side"]=="右门" else "left")))
    if printable and adaptive(sheet, rows):
        from ae_installation_adaptive import installation_pages
        yield from installation_pages(bill, objs, sheet)
    else:
        yield from _reference_pages(bill, objs, hinge, sheet, printable)
    yield from _components(bill, objs, width, hinge)


def _reference_pages(bill, objs, hinge, sheet, printable):
    width=bill["size"][0]
    size=" × ".join(f"{n:g}" for n in bill["size"])
    rows=bill["rows"]
    if printable:
        from ae_installation import Installation
        paper=Installation(bill,objs,hinge,sheet)
    else:
        paper=Paper(bill,"整柜装配    /    "+size,"AZ-01","正视投影显示内部轮廓。开门视图用于核对装配方向，实际位置见定位表。")
        for x,y,w,h,mode,label in [(11,119,211,143,"front","正视 · 含内部件"),(227,119,182,143,"side","侧视"),
                                   (11,24,162,89,"top","俯视"),(179,24,230,89,"open","开门 · 110° 方位示意")]:
            draw_view(paper,objs,(x,y,w,h),mode,label,width,hinge,mode=="front")
    yield paper,"整柜装配图","AZ-01",[r["no"] for r in rows if r["points"]],"installation"
    areas = (("门板", "AZ-02"), ("箱体", "AZ-03"))
    if printable:
        from ae_sheet_bridge import FIELD_EDITION
        if paper.edition == FIELD_EDITION:
            from ae_position import positions
            yield from positions(bill, objs, hinge, sheet)
            areas = ()  # Keep independent CK component sheets below.
    for area,code in areas:
        relevant=[r for r in rows if r["area"]==area and r["points"]]
        if not relevant:continue
        numbers=[r["no"] for r in relevant]
        selected=[obj for obj in objs if obj["no"] in numbers]
        stations=[(r,p) for r in relevant for p in r["points"] if r.get("item") or r.get("part")=="stud"]
        for start in range(0,max(len(stations),1),21):
            serial=code+("-"+str(start//21+1) if start else "")
            note="整柜正视左前下角为原点。X 向右，Y 向柜内，Z 向上。配件取安装基点，种焊螺柱取轴心。"
            foam=sheet.get("foamRule")
            usage=sheet.get("linkage",{}).get("foam")
            if area=="门板" and foam and usage and "strip" in usage:
                seam=foam["meeting"]
                left_label="左三边" if seam.get("leftOpen") else "左圈"
                left_inset=seam["rightInset"] if seam.get("leftOpen") else foam["inset"]
                right_label="右三边" if seam.get("rightOpen") else "右圈"
                note=(f'PU R{seam["radius"]} · 外角 R{foam["outer"]} / 过渡 {foam["blend"]} · 中缝距边 左 {left_inset} / 右 {seam["rightInset"]} mm'
                      f'    {left_label} {usage["left"]:.2f} · {right_label} {usage["right"]:.2f} · 左搭边纵条 {usage["strip"]:.2f}'
                      f' · 合计 {usage["perUnit"]:.2f} mm/台 · 两端衔接及压缩待核')
            elif area=="门板" and foam and usage:
                path=(f'PU R{foam["radius"]} · 外角 R{foam["outer"]} · 距边 {foam["inset"]}，端部 {foam["edge"]}，'
                      f'过渡 {foam["blend"]} mm · 每扇 {usage["perDoor"]:.2f} mm · {usage["loops"]} 圈/台 · 试装待核')
                note="整柜左前下角为原点，X 向右，Y 向内，Z 向上。    "+path
            paper=Paper(bill,area+"装配与定位",serial,note)
            hp=sheet.get("hingePlan") or {}
            if area=="门板" and (joint:=hp.get("joint")):
                paper.text(12,20,f'动静铰链及插销 {hp["count"]:g} 套 · 管长 {joint["length"]:g} mm · 上下各 {joint["endGap"]:g} mm · '
                           + "、".join(joint["rule"]["pending"])+"待核 · 仅供试装",2.8,"FITTING")
            draw_view(paper,selected,(10,24,223,238),"front","正视 · 含内部件",width,hinge,True)
            paper.line(236,20,236,268)
            paper.text(242,258,"安装定位    /    "+area,4,"FITTING")
            for x,col in zip((242,255,334,357,380,408),("号","部件","X","Y","Z","方式")):
                paper.text(x,246,col,3,"NOTE","left" if x<300 else "right")
            paper.line(242,241,408,241)
            for j,(r,p) in enumerate(stations[start:start+21]):
                y=235-j*10
                paper.text(242,y,r["no"],3,"INDEX")
                paper.text(255,y,(r["name"]+" "+p["side"])[:23],2.95)
                for x,num in zip((334,357,380),p["xyz"]):paper.text(x,y,f"{num:g}",3,"INK","right")
                paper.text(408,y,(p["mode"].split(" · ")[0] or "装配")[:8],2.85,"FITTING","right")
                paper.line(242,y-5,408,y-5)
            yield paper,area+"装配与定位"+(f" {start//21+1}" if start else ""),serial,numbers,"installation"


def _components(bill, objs, width, hinge):
    # A missing flat pattern may never be inferred from a triangulated outer envelope.
    for r in bill["rows"]:
        if r["kind"]!="自制" or not r.get("item") or r.get("standardDrawing"):continue
        group=next((obj for obj in objs if obj["no"]==r["no"]),None)
        if not group:continue
        serial="CK-"+r["no"]
        paper=Paper(bill,r["name"]+"    /    外形核对",serial,"按装配模型投影，仅供外形与安装核对。未提供经确认的下料与折弯依据。")
        for x,y,w,h,mode,title in [(10,112,230,148,"front","正视"),(246,112,160,148,"side","侧视"),(10,24,230,82,"top","俯视")]:
            draw_view(paper,[group],(x,y,w,h),mode,title,width,hinge)
        vertices=np.concatenate([np.asarray(s["vertices"]) for s in group["solids"]])
        paper.text(254,87,r["code"]+"    × "+str(r["per"]),4,"FITTING")
        paper.text(254,70,"装配包络    "+" × ".join(f"{a:.2f}" for a in np.ptp(vertices,axis=0)),3.6)
        paper.text(254,52,"缺生产图 · 禁止按投影下料",3.6,"WELD")
        yield paper,r["name"]+" · 外形核对",serial,[r["no"]],"component"
