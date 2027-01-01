import {useEffect,useState,type Ref} from "react";
import {RotateCcw} from "lucide-react";
import {MeshViewport} from "./price-model-viewer";
import {materialMeshKey, readMaterialMesh} from "./engineering-cabinet-mesh";
import {catalogMesh} from "./catalog-preview";
import type {CabinetMesh} from "./engineering-board-geometry";
import type {PriceGroup} from "./price-material-groups";
import "./ae-kit-detail.css";

type Pair=PriceGroup&{paired:true};
type Vector=[number,number,number];

// The legacy viewport consumes a complete scene even in catalogue mode.
// A pair shares no cabinet faces or door pivot. Keep these fields mandatory
// here, although inspectors of a single raw mesh can work without them.
type KitMesh=CabinetMesh & {
  dimensions:NonNullable<CabinetMesh["dimensions"]>;
  faces:[];hinge:Vector;mountBack:number;model:string;
  parameters:NonNullable<CabinetMesh["parameters"]>;
};

function vector(p:unknown):p is Vector{
  return Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
}

function bounds(mesh:CabinetMesh){
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(const part of mesh.parts){
    const {vertices,triangles}=part;
    if(!vertices?.length||!triangles?.length)throw Error("缺少套件几何数据");
    for(const p of vertices){
      if(!vector(p))throw Error("套件坐标无效");
      for(let i=0;i<3;i++){
        low[i]=Math.min(low[i],p[i]);high[i]=Math.max(high[i],p[i]);
      }
    }
    for(const face of triangles){
      if(!vector(face)||face.some(i=>!Number.isInteger(i)||i<0||i>=vertices.length))throw Error("套件面数据无效");
    }
  }
  const span=high.map((n,i)=>n-low[i]);
  const height=Math.max(...span);
  if(!Number.isFinite(height)||height<=0)throw Error("套件尺寸无效");
  const axis=span.indexOf(height);
  // Put the long axis along Z, keeping each part at its real scale.
  return {axis,width:axis===0?span[2]:span[0],depth:axis===1?span[2]:span[1],height,
    centre:low.map((n,i)=>n+span[i]/2)};
}

function together(meshes:CabinetMesh[],pair:Pair):KitMesh{
  if(meshes.length!==2)throw Error("套件分件不完整");
  const sizes=meshes.map(bounds);
  const height=Math.max(...sizes.map(b=>b.height));
  const depth=Math.max(...sizes.map(b=>b.depth));
  const gap=height*.15;
  const width=sizes[0].width+gap+sizes[1].width;
  const parts=meshes.flatMap((mesh,index)=>{
    const size=sizes[index];
    const x=(index===0?0:sizes[0].width+gap)+size.width/2;
    const [cx,cy,cz]=size.centre;
    return mesh.parts.map((part,i)=>({
      ...part,id:pair.parts[index].id+"."+i,group:"body",
      color:"color" in part&&vector(part.color)?part.color:[.47,.59,.69],
      vertices:part.vertices!.map(([a,b,c]):Vector=>{
        const u=a-cx,v=b-cy,w=c-cz;
        if(size.axis===0)return [x-w,depth/2+v,height/2+u];
        if(size.axis===1)return [x+u,depth/2-w,height/2+v];
        return [x+u,depth/2+v,height/2+w];
      })
    }));
  });
  return {model:pair.name,parts,dimensions:{width,depth,height},parameters:{},
    faces:[],hinge:[0,0,0],mountBack:0};
}

export function KitViewport({pair,viewportRef,traveling}:{
  pair:Pair;viewportRef?:Ref<HTMLDivElement>;traveling?:boolean;
}){
  const [mesh,setMesh]=useState<KitMesh>();
  const [error,fail]=useState("");
  const [retry,again]=useState(0);
  const key=pair.parts.map(materialMeshKey).join("/");
  useEffect(()=>{
    const job=new AbortController();
    setMesh(undefined);fail("");
    Promise.all(pair.parts.map(async p=>catalogMesh(await readMaterialMesh(p,job.signal),p)))
      .then(parts=>{if(!job.signal.aborted)setMesh(together(parts,pair));})
      .catch(()=>{if(!job.signal.aborted)fail("未能读取完整的套件模型，请重新载入。");});
    return ()=>job.abort();
  },[key,retry]);
  return <MeshViewport name={pair.name} inspect mesh={mesh} meshUrl={mesh?key:null}
      emptyLabel={error||"正在读取套件模型"} errorLabel="套件三维预览暂不可用，请重试。"
      viewportRef={viewportRef} traveling={traveling}>
    {error?<button type="button" className="ak-retry" onClick={()=>again(v=>v+1)}><RotateCcw size={14}/>重新载入</button>:
      mesh&&<span className="pc-model-caption">整套展示 · {pair.kitId.endsWith("rods")?"上、下各一根":"铰链侧、锁侧各一件"}</span>}
  </MeshViewport>;
}
