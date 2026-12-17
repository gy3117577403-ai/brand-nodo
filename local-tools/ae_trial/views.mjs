// Reproducible orthographic evidence of the captured Three.js meshes on PCs without a GPU.
// One depth buffer per layer keeps an internal part visible through the cabinet skin.
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import {crc32,deflateSync,gunzipSync} from "node:zlib";
import {Matrix4, Vector3} from "three";
import {read,hash} from "./scene.mjs";

const [out,...wanted]=process.argv.slice(2);
const dir=join(out,"views");
mkdirSync(dir,{recursive:true});
const cache=new Map();
function shape(key){
  if(!cache.has(key)){
    const raw=gunzipSync(readFileSync(join(out,"shapes",key+".gz")));
    if(hash(raw).slice(0,24)!==key)throw Error(key);
    const n=raw.readUInt32LE(0),m=raw.readUInt32LE(4);
    const xyz=new Float32Array(raw.buffer,raw.byteOffset+8,3*n);
    const indices=m?new Uint32Array(raw.buffer,raw.byteOffset+8+12*n,m):null;
    cache.set(key,{xyz,indices});
  }
  return cache.get(key);
}
const width=720,height=600,pixels=width*height;
function number(n){const buf=Buffer.alloc(4);buf.writeUInt32BE(n);return buf;}
function chunk(key,data){
  const bytes=Buffer.concat([Buffer.from(key),data]);
  return Buffer.concat([number(data.length),bytes,number(crc32(bytes))]);
}
function png(data){
  const header=Buffer.concat([number(width/2),number(height/2),Buffer.from([8,2,0,0,0])]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",header),
    chunk("IDAT",deflateSync(data)),chunk("IEND",Buffer.alloc(0))]);
}
function draw(q,opened){
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  const fromRear=q.name.includes("壁挂");
  const bottom=/进线|底盖|底座|安装条$/.test(q.name);
  const dir=new Vector3(q.base[0]==="R"?-.54:.54,fromRear?1:-1,bottom?-.58:.31).normalize();
  const camera=new Matrix4().lookAt(dir,new Vector3(),new Vector3(0,0,1)).transpose();
  const list=q.shapes.map(([key,marked,,shut,open])=>{
    const {xyz,indices}=shape(key),m=camera.clone().multiply(new Matrix4().fromArray(opened&&open?open:shut)).elements;
    const projected=new Float32Array(xyz.length);
    for(let i=0;i<xyz.length;i+=3){
      const a=xyz[i],b=xyz[i+1],c=xyz[i+2];
      const x=projected[i]=m[0]*a+m[4]*b+m[8]*c+m[12];
      const y=projected[i+1]=-(m[1]*a+m[5]*b+m[9]*c+m[13]);
      projected[i+2]=m[2]*a+m[6]*b+m[10]*c+m[14];
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    }
    return {projected,indices,marked};
  });
  const scale=.91*Math.min(width/(x1-x0),height/(y1-y0));
  const cx=width/2-(x0+x1)*scale/2,cy=height/2-(y0+y1)*scale/2;
  const depth=new Float32Array(pixels*2).fill(-Infinity),light=new Uint8Array(pixels*2);
  let triangles=0;
  for(const {projected:p,indices:ix,marked} of list){
    for(let i=0;i<p.length;i+=3){p[i]=p[i]*scale+cx;p[i+1]=p[i+1]*scale+cy;p[i+2]*=scale;}
    const n=ix?ix.length:p.length/3,base=marked*pixels;
    for(let i=0;i<n;i+=3){
      const a=ix?3*ix[i]:3*i,b=ix?3*ix[i+1]:a+3,c=ix?3*ix[i+2]:a+6;
      const x=p[a],y=p[a+1],z=p[a+2],u=p[b]-x,v=p[b+1]-y,w=p[b+2]-z;
      const r=p[c]-x,s=p[c+1]-y,t=p[c+2]-z;
      const det=u*s-r*v;
      if(Math.abs(det)<1e-6)continue;
      const nx=v*t-w*s,ny=w*r-u*t;
      const bright=108+145*Math.max(0,(-.36*nx-.63*ny+.65*det)*Math.sign(det)/Math.sqrt(nx*nx+ny*ny+det*det));
      const l=Math.ceil(Math.min(x,p[b],p[c])),h=Math.floor(Math.max(x,p[b],p[c]));
      const top=Math.ceil(Math.min(y,p[b+1],p[c+1])),bottom=Math.floor(Math.max(y,p[b+1],p[c+1]));
      triangles++;
      for(let j=top;j<=bottom;j++)for(let k=l;k<=h;k++){
        const g=((k-x)*s-(j-y)*r)/det;
        if(g<0||g>1)continue;
        const f=((j-y)*u-(k-x)*v)/det;
        if(f<0||g+f>1)continue;
        const d=z+w*g+t*f,idx=base+width*j+k;
        if(d>depth[idx]){depth[idx]=d;light[idx]=bright;}
      }
    }
  }
  const rgb=Buffer.alloc((width/2*3+1)*height/2);
  let body=0,part=0,at=0;
  for(let y=0;y<height;y+=2){
    rgb[at++]=0;
    for(let x=0;x<width;x+=2){
      let r=0,g=0,b=0;
      for(let v=0;v<4;v++){
        const i=(y+(v>>1))*width+x+(v%2);
        const target=light[i+pixels]>0;
        const j=target?i+pixels:i;
        if(!light[j]){r+=245;g+=248;b+=250;continue;}
        const d=depth[j];
        const edge=Math.max(d-depth[j+1],d-depth[j-1],d-depth[j+width],d-depth[j-width])>3;
        const f=light[j]*(edge?.67:1);
        if(target){part++;r+=64+f*.75;g+=16+f*.58;b+=f*.16;}
        else{body++;r+=64+f*.52;g+=81+f*.53;b+=97+f*.51;}
      }
      rgb[at++]=r/4;rgb[at++]=g/4;rgb[at++]=b/4;
    }
  }
  return {body,part,triangles,bytes:png(rgb)};
}
const ids=wanted[0]==="combo"?["combo","originals"].flatMap(t=>read(join(out,t+".json"))):wanted.length?wanted:["accessory","auxiliary","extra","trial"].flatMap(t=>read(join(out,t+".json")));
let done=0;
for(const id of ids){
  const q=read(join(out,"results",id+".json"));
  const stats=[];
  for(const side of ["closed","open"]){
    const {bytes,...info}=draw(q,side==="open");
    if(!info.body||!info.triangles||(q.shapes.some(t=>t[1])&&!info.part))throw Error(id+" 空投影");
    writeFileSync(join(dir,id+"-"+side+".png"),bytes);
    stats.push({...info,sha256:hash(bytes)});
  }
  if(stats[0].sha256===stats[1].sha256&&!(q.warnings?.length&&q.open?.left===0&&q.open?.right===0&&q.open?.release===0))
    throw Error(id+" 门角不变");
  writeFileSync(join(dir,id+".json"),JSON.stringify(stats));
  if(++done%50===0||done===ids.length)console.log(new Date().toISOString(),done,id);
}
