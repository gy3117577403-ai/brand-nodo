import {PDFDocument} from "pdf-lib";
import {canvas,decode,save} from "./sales-gallery-media";
import {publicName,stamp,versionLabel,doorName,type Cover,type Plan,type Pin} from "./sales-studio";

export const feedback=["收藏本方案","调整尺寸","调整配色","修改附件","希望正式报价","意向确认"];
export const status={open:"待跟进",working:"跟进中",done:"已解决"};
export function coverInfo(c:Cover){
  return {title:c.enabled?publicName(c.title,"AE 机柜方案"):"AE 机柜方案",
    byline:c.enabled?[publicName(c.company,""),publicName(c.name,"")].filter(Boolean).join("   ·   "):"",
    logo:c.enabled&&/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(c.logo)?c.logo:""};
}
const dimension=(s:string)=>/^\d{1,5}(?:\.\d{1,3})?$/.test(s)?s:"待确认";
const shade=(s:string)=>/^RAL\d{4}$|^#[0-9A-Fa-f]{6}$|^拉丝本色$/.test(s)?s:"待确认";
const metal:Record<string,string>={SUS304:"SUS304",SUS316:"SUS316",cold_rolled:"冷轧板",galvanized:"镀锌板",stainless:"不锈钢板"};
export function customerFacts(plan:Plan){
  const {spec:s,paint:c}=plan;
  return [
    "AE 箱  ·  "+doorName(s.door)+"     "+[s.width,s.height,s.depth].map(dimension).join(" × ")+" mm",
    "柜体    "+(Object.hasOwn(metal,s.metal)?metal[s.metal]:"待确认")+"     板厚    "+dimension(s.thickness)+" mm"+
      (Number(s.baseHeight)>0?"     底座    "+dimension(s.baseHeight)+" mm":""),
    "柜体色    "+shade(c.body)+"     门板色    "+shade(c.door)+(Number(s.baseHeight)>0?"     底座色    "+shade(c.base):""),
    "外门锁    "+({stock:"标准配置",none:"不装锁",MS813:"MS813","MS813-pair":"双 MS813",MS821:"MS821"}[s.lock]||"待确认")+
      (s.picks.length?"     随柜选配    "+s.picks.length+" 项":"")
  ];
}

// The customer edition is rebuilt from allowed facts. There are no screenshots of the workbench,
// arbitrary notes, discussion history, author names, project numbers or simulated decisions on these pages.
export async function minutes(internal:boolean,cover:Cover,plans:Plan[],pins:Pin[],label:string){
  await document.fonts.ready;
  const pdf=await PDFDocument.create({updateMetadata:false}),info=coverInfo(cover);
  const logo=info.logo?await decode(info.logo):null;
  const c=canvas(1320,1868);
  const serif='"Noto Serif SC","Songti SC",SimSun,serif',sans='"Segoe UI","Microsoft YaHei",sans-serif';
  let y=0;
  function draw(v:string,x:number,dy:number,font:string,color="#264754",width=1128){
    c.font=font;c.fillStyle=color;c.fillText(v,x,dy,width);
  }
  function begin(){
    c.fillStyle="#fff";c.fillRect(0,0,1320,1868);
    const wash=c.createLinearGradient(0,0,1320,258);wash.addColorStop(0,"#e2f2f3");wash.addColorStop(1,"#f6f9fa");
    c.fillStyle=wash;c.fillRect(0,0,1320,245);
    draw(internal?"内部纪要   /   含模拟反馈":"方案摘要   /   客户沟通",94,72,"600 24px "+sans,"#08787e");
    draw(info.title,92,153,"600 47px "+serif,"#103543",900);
    draw(info.byline||"AE    /    产品方案",95,205,"25px "+sans,"#3e6673",925);
    if(logo){const r=Math.min(164/logo.width,121/logo.height);c.drawImage(logo,1220-logo.width*r,123-logo.height*r/2,logo.width*r,logo.height*r);}
    draw("配色及安装均为示意，最终以双方确认的图纸和实物色板为准。",94,1790,"22px "+sans,"#53727b",1000);
    draw(String(pdf.getPageCount()+1).padStart(2,"0"),1174,1790,"600 25px "+sans);
    y=304;
  }
  async function end(){
    const img=await pdf.embedJpg(c.canvas.toDataURL("image/jpeg",.94));
    pdf.addPage([660,934]).drawImage(img,{x:0,y:0,width:660,height:934});
  }
  async function row(v:string,heading=false){
    const font=heading?"600 35px "+serif:"28px "+sans;
    if(heading){if(y>1550){await end();begin();}y+=30;}
    for(const part of v.split("\n")){
      let line="";
      const write=async()=>{
        if(y>1710){await end();begin();}
        draw(line,96,y,font,heading?"#076c74":"#304956");y+=heading?68:48;line="";
      };
      c.font=font;
      for(const char of part){if(c.measureText(line+char).width>1115)await write();line+=char;}
      await write();
    }
  }
  begin();
  if(internal)await row(label);
  for(const [i,p] of plans.entries()){
    await row(internal?p.name:"方案 "+String.fromCharCode(65+i),true);
    for(const r of customerFacts(p))await row(r);
    if(internal&&p.spec.picks.length)await row("附件    "+p.spec.picks.map(v=>v.name+" × "+v.perUnit).join("、"));
  }
  if(internal){
    await row("沟通记录  ·  "+pins.length+" 条",true);
    if(!pins.length)await row("暂无记录");
    for(const p of pins){
      await row(stamp(p.at)+"    "+p.role+"    "+(p.version?versionLabel(p.version):"草稿")+"    "+status[p.state]);
      await row([p.spot?.label,p.type,p.text].filter(Boolean).join("  ·  "));
      for(const r of p.replies)await row("↳   "+stamp(r.time)+"   "+r.text);
      y+=20;
    }
  }else{
    await row("现场确认",true);
    await row("请核对柜体宽、高、深与开门方向，并确认门前净空、安装位置和通道预留。");
    await row("本页供选型沟通使用，不作为生产或签收依据。");
  }
  await end();
  const blob=new Blob([(await pdf.save()).slice().buffer],{type:"application/pdf"});
  const url=URL.createObjectURL(blob);
  save(url,internal?"内部纪要-仅内部使用.pdf":"AE机柜方案摘要.pdf");
  window.setTimeout(()=>URL.revokeObjectURL(url),45000);
}
