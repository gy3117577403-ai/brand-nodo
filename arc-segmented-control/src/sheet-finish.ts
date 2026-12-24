import * as T from "three";

// Coordinates are local to the sheet, not to the camera. In particular an
// opened or mirrored door must keep the same paint on the same physical face.
type Face="x"|"y"|"z"|"-x"|"-y"|"-z"|"wrap";
const attribute="nodoSheet";

export function sheetFinish(material:T.MeshStandardMaterial){
  material.onBeforeCompile=shader=>{
    shader.vertexShader="attribute vec4 nodoSheet; varying vec4 sheetLocal;\n"+shader.vertexShader.replace(
      "#include <begin_vertex>","#include <begin_vertex>\nsheetLocal=nodoSheet;");
    // Indexed CAD solids often share vertices between a face and its cut edge.
    // Use the actual triangle plane without splitting those vertices: indices,
    // picking, assembly measurements and exported geometry all remain intact.
    shader.fragmentShader="varying vec4 sheetLocal;\n"+shader.fragmentShader.replace(
      "#include <color_fragment>",`#include <color_fragment>
      vec3 sheetPlane=abs(normalize(cross(dFdx(sheetLocal.xyz),dFdy(sheetLocal.xyz))));
      float sheetDepth=sheetLocal.z;
      float sheetNormal=sheetPlane.z;
      if(sheetLocal.w>0.0 && sheetPlane.x>0.98){
        // The back and both side panels are one formed wrap in generated CAD.
        sheetDepth=min(sheetLocal.x,sheetLocal.w-sheetLocal.x);
        sheetNormal=sheetPlane.x;
      }
      float sheetTone;
      if(sheetLocal.w<0.0){
        sheetTone=sheetNormal>0.98 ? 0.50 : 0.32;
      }else if(sheetDepth>1.035){
        sheetTone=0.50;
      }else if(sheetNormal<0.98){
        sheetTone=0.32;
      }else{
        sheetTone=sheetDepth<0.5 ? 1.0 : 0.72;
      }
      diffuseColor.rgb*=mix(vec3(0.87,0.96,1.0),vec3(1.0),sheetTone)*sheetTone;
      totalEmissiveRadiance*=sheetTone;`);
  };
  return material;
}

export const hasSheetFinish=(mesh:T.Mesh)=>mesh.geometry.hasAttribute(attribute);

export function sheetBend<M extends T.Mesh>(mesh:M):M{
  const geo=mesh.geometry;
  if(!geo.boundingBox)geo.computeBoundingBox();
  const {x,y,z}=geo.boundingBox!.getSize(new T.Vector3());
  return sheetMetal(mesh,x<=y&&x<=z?"x":y<=z?"y":"z",undefined,true);
}

// u,v run along the plate, z runs inwards in units of sheet thickness. A
// separate return can also be specified for the draft's split folded solids.
export function sheetMetal<M extends T.Mesh>(mesh:M,face:Face,gauge?:number,bend=false,slope=0):M{
  const geo=mesh.geometry,points=geo.getAttribute("position");
  if(!points?.count||!(mesh.material instanceof T.MeshStandardMaterial))return mesh;
  if(!geo.boundingBox)geo.computeBoundingBox();
  const {min,max}=geo.boundingBox!;
  const axis=face==="wrap"?"y":face.endsWith("x")?"x":face.endsWith("y")?"y":"z";
  const u=axis==="x"?"y":"x",v=axis==="z"?"y":"z";
  const t=gauge??(max[axis]-min[axis]);
  if(t<=0)return mesh;
  const width=bend?-1:face==="wrap"?(max.x-min.x)/t:0;
  const sign=face.startsWith("-")?1:-1,datum=sign>0?min[axis]:max[axis];
  const p=new T.Vector3(),values=new Float32Array(points.count*4);
  for(let i=0;i<points.count;i++){
    p.fromBufferAttribute(points,i);
    values[i*4]=(p[u]-min[u])/t;values[i*4+1]=(p[v]-min[v])/t;
    values[i*4+2]=(p[axis]-datum+slope*(max.x-p.x))*sign/t;values[i*4+3]=width;
  }
  geo.setAttribute(attribute,new T.BufferAttribute(values,4));
  sheetFinish(mesh.material);
  return mesh;
}
