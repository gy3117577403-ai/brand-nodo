import {aeKitPartName} from "./ae-kits";
import {groundPoints} from "./structure-layout";
import {usesBrace,usesHingeJoint} from "./ae-assembly-policy";
import type {Mount} from "./fitting-layout";
import type {Sheet} from "./bom-data";
import {braceSideLabel,braceStandard,isBraceStayNote,braceVariant,doorBraces} from "./door-brace";
import {outfitHardwareId} from "./outfit-layout";
import {innerKitId} from "./inner-door-layout";
import {clampId,clampFit} from "./inner-post-fit";
import profile from "./ae-linkage.json" with {type:"json"};

// Structure belongs to the cabinet itself. These rows reference the existing
// meshes and must never be appended to parts, BOM rows or price calculations.
export const pinId="structure/hinge-pin";
export const tubeId="structure/hinge-tube";
export const fixingId=(mount:Mount)=>"structure/fixing/"+encodeURIComponent(mount.id);
export const stripId="structure/door/strip";
export const doorId="structure/door",braceId=doorId+"/brace",wrapId="structure/wrap";
export const structureGroup=(target:string)=>target.split("#",1)[0];
export const isStructure=(target:string)=>target.startsWith("structure/");
export const structureSlot=(id:string,index:number)=>id+"#"+index;
export type StructureItem={
  id:string;name:string;count:number;unit:string;source:string;parent?:string;owner?:string;
  component?:{material:string;size:string};
  fields:[string,string][];positions?:string[];labels?:string[];through?:boolean;
};
const mm=(v:number)=>Number(v.toFixed(3))+" mm";

export function structureItems(sheet:Pick<Sheet,"structurePlan"|"spec"|"hingePlan">,mounts:Mount[]=[]):StructureItem[]{
  const p=sheet.structurePlan,s=sheet.spec;
  if(!p||!["AE-101","AE-202"].includes(s.model))return [];
  const dual=s.model==="AE-202",n=dual?2:1;
  const board=(id:string,name:string,place:string,gauge:number):StructureItem=>({
    id:"structure/"+id,name,source:"标配",unit:"件",count:1,
    fields:[["位置",place],["板厚",mm(gauge)]]
  });
  const door=board("door","外门板",dual?"左门、右门":s.hinge==="right"?"右铰链":"左铰链",p.gauge.door);
  door.unit="扇";door.count=n;
  if(dual)door.positions=["左门","右门"];
  door.fields.push(["单扇尺寸",(s.width/n-profile.sizing.leafTrim)+" × "+mm(s.height-profile.sizing.heightTrim)]);
  const rows=[door];
  const panel=p.panels;
  if(panel?.brace&&!panel.config.braceDisabled){
    const b=panel.brace,r=p.doorBraceRule??braceStandard;
    const applied=usesBrace(s,p.doorBraceRule,b,panel.config.braceVariant);
    const v=braceVariant(panel.config.braceVariant);
    const calc=doorBraces(s.height,dual,r,b,v?.code),count=b.perUnit??calc.perUnit;
    const custom=!!panel.config.braceRevision||panel.config.brace.seam!=null||panel.config.brace.inset!==r.inset||b.end!==r.end;
    const fields:[string,string][]=[
      ["位置","外门板内侧 · 每扇 "+r.perLeaf+" 根"],
      ["图号",v?.code??r.code+"."+Number(b.length.toFixed(6))],
      [braceSideLabel(v,"铰链侧"),mm(b.inset-r.width/2)],
      [braceSideLabel(v,dual?"中缝侧":"锁侧"),mm(calc.seam-r.width/2)],
      ["距柜顶 / 底",mm(b.end)],
      ["每根排孔",b.count+" × Ø"+(v??r).bore+" · 间距 "+mm((v??r).pitch)],
      [v?"排孔面端孔":"端孔","Ø"+b.endBore+(!applied&&(b.endPending??r.pending)?" · 试装待核":"")]
    ];
    if(v)fields.push(["背面孔",v.backCount+" × Ø"+v.backBore],["试装状态","加工待核"]);
    const stay=p.controls?.notes?.filter(isBraceStayNote);
    if(stay?.length)fields.push(["限位器配合",stay.join("。")]);
    rows.push({id:braceId,parent:doorId,name:r.name,source:custom?"自选":"标配",unit:"根",count,through:true,fields,
      positions:dual?["左门铰链侧","左门中缝侧","右门中缝侧","右门铰链侧"]:["铰链侧","锁侧"],
      labels:dual?["左外","左内","右内","右外"]:undefined});
  }
  const strip=panel?.strips,rule=p.doorStripRule;
  if(strip&&rule){
    const {span,points,count}=strip;
    rows.push({id:stripId,parent:braceId,name:rule.name,source:"自选",unit:"根",count:points.length,through:true,
      fields:[["两端槽距",mm(span)],["中间排孔",count+" × Ø"+rule.bore+" · "+mm(rule.pitch)],
        ["固定槽",rule.slot+" × "+mm(rule.slotWidth)]],
      positions:points.map(row=>(dual?row.face==="door"?"左门 · ":"右门 · ":"")+"第 "+row.row+" 排 · 距门底 "+mm(row.z)),
      labels:points.map((_,i)=>String(i+1))});
  }
  rows.push(board("wrap","围板","背面及左右两侧",p.wrap),
    board("top","顶板","箱体顶部",p.panel.top),board("bottom","底板","箱体底部",p.panel.bottom));
  const mount=board("mount","安装板","柜内背侧",p.gauge.mount);
  mount.through=true;
  if(p.config.mounting?.edition)mount.source="自选";
  mount.fields.push(["形式",p.folded?"双折边 · "+p.config.lip+" mm 待核":"平板"],["固定缺口",p.studs.length+" 处"]);
  mount.fields.push(["尺寸",p.width+" × "+mm(p.height)]);
  rows.push(mount);
  if(p.studs.length)rows.push({id:"structure/stud",name:"M8×32 种焊螺柱",parent:wrapId,
    source:"标配",count:p.studs.length,unit:"根",through:true,fields:[["位置","背板内侧 · 固定安装板"]],
    positions:p.studs.map(([x,z])=>"距左 "+x+" · 距底 "+mm(z)),labels:p.studs.map((_,i)=>String(i+1))});
  if(p.earth)rows.push({id:"structure/earth",name:"M6×14 接地螺柱",parent:wrapId,source:"标配",
    count:groundPoints(p).length,unit:"根",through:true,
    labels:groundPoints(p).map(([side,y])=>(side==="left"?"左":"右")+(p.earthPoints?(y===p.earth[0]?"前":"后"):"侧")),
    positions:groundPoints(p).map(([side,y])=>(side==="left"?"左侧":"右侧")+" · 距前折边 "+mm(y-(p.earthRule?.frontPlane??20))),
    fields:[["位置",p.earthPoints&&groundPoints(p).length===2?"铰链侧内壁":"围板两侧内壁"],
      ["距前折边",[...new Set(groundPoints(p).map(([,y])=>y-(p.earthRule?.frontPlane??20)))].join(" / ")+" mm"],
      ["距柜底",mm(p.earth[1])]]});
  // The welded tube is separate from a catalogued 25 mm tube. Only count
  // the supports built by jointGeometry, never both for the same hinge.
  const joint=sheet.hingePlan?.joint;
  const tubes=sheet.hingePlan?mounts.filter(m=>m.hardware==="hinge"&&(joint||m.tubeLength!==25)):[];
  if(joint&&tubes.length){
    const {manual,endGap}=joint;
    const applied=usesHingeJoint(s,sheet.hingePlan);
    const common={owner:tubes[0].material.id,count:tubes.length,unit:"根",through:true,
      positions:tubes.map(m=>(m.hand==="left"?"左":"右")+"侧 · "+mm(m.y)),
      labels:tubes.map((_,i)=>String(i+1))};
    rows.push({...common,id:tubeId,name:"动铰链管",source:manual?"手选":"联动",
      fields:[["上下端间隙","各 "+mm(endGap)],applied?["管长",mm(joint.length)]:["凸焊贴合","待核"]]});
    rows.push({...common,id:pinId,name:"铰链插销",source:"联动",
      fields:[applied?["插销规格","Ø"+joint.rule.pinDiameter+" × "+mm(joint.rule.pinLength)]:["插销供货","待核"]]});
  }else if(tubes.length)rows.push({id:tubeId,name:"铰链焊接管",owner:tubes[0].material.id,
    source:"随门",count:tubes.length,unit:"根",through:true,
    fields:[["位置","外门板铰链侧"],["管长","21.2 mm · 待核"]],
    positions:tubes.map(m=>(m.hand==="left"?"左":"右")+"侧 · "+mm(m.y)),
    labels:tubes.map((_,i)=>String(i+1))});
  for(const m of mounts){
    const host=m.outfit,fit=host?.hardware;
    if(host&&fit&&!m.site){
      const a=fit.model,b=a.bolt;
      const link={owner:m.material.id,count:fit.local.length,source:"联动",through:true,
        positions:host.points.map(q=>"距左 "+mm(q.x)+" · 距前 "+mm(q.y)),
        labels:host.points.map((_,i)=>String(i+1))};
      const fields:[string,string][]=[["安装方向",a.direction],["参考型号","NBK "+b.model],
        ["螺距",mm(b.pitch)],["对边 / 头高",b.flats+" / "+mm(b.head)],
        ["通孔单侧间隙",mm(fit.clearance)],["安装孔",host.points.some(q=>q.source==="off")?"未开孔 · 仅定位":
          host.points.some(q=>q.source==="preview")?"拟开孔":"已定位"]];
      if(fit.skinGap!=null)fields.push(["最小坡面间隙",mm(fit.skinGap)]);
      if(fit.threadOut!=null)fields.push(["螺母外露",mm(fit.threadOut)]);
      fields.push(["长度与锁紧方式","待核"]);
      rows.push({...link,id:outfitHardwareId(host,"bolt"),name:"M"+b.diameter+" 六角螺栓",unit:"件",
        component:{material:"不锈钢",size:"M"+b.diameter+" × "+mm(b.length)},fields});
      if("seal" in a){
        const g=a.seal;
        rows.push({...link,id:outfitHardwareId(host,"seal"),name:"防水密封垫圈",unit:"件",
          component:{material:"不锈钢 / EPDM",size:"Ø"+g.outer+" × Ø"+g.inner+" mm"},
          fields:[["参考型号","NBK "+g.model],["自由总厚",mm(g.steel+g.packing)],["金属座高",mm(g.seat)],
            ["安装位置","柜顶内侧 · 螺栓头下"],["密封与锁紧","待核"]]});
      }else{
        const g=a.cage;
        const seat:[string,string][]=fit.seatGap==null?
          [["柜底贴合面","名义重叠 "+mm(fit.tabOverlap!)+" · 让位待核"],["锁紧方式","待核"]]:
          [["底座下移",mm(host.baseDrop!)],["翻边下方高度",mm(g.installedHeight)],
            ["卡舌与柜底",fit.seatGap===0?"贴合 · 0 mm":fit.seatGap<0?"重叠 "+mm(-fit.seatGap):"间隙 "+mm(fit.seatGap)],
            ["锁紧方式 / 实际压缩量","待核"]];
        rows.push({...link,id:outfitHardwareId(host,"cage"),name:"M8 卡扣螺母",unit:"件",
          component:{material:"A2 卡笼 / 镀锌钢螺母",size:"□"+g.square+" · 板厚 "+g.min+"–"+mm(g.max)},
          fields:[["参考型号",g.series+" · "+g.model],["方螺母",g.nutWidth+" × "+g.nutWidth+" × "+mm(g.nutHeight)],
            ["方孔单侧间隙",mm(fit.neckGap!)],["翻边最小间隙",mm(fit.edgeGap!)],
            ...seat]});
      }
    }
    const post=m.inner,clamp=post?.clamp;
    if(post?.kind==="leaf")for(const kit of post.equipment??[]){
      rows.push({owner:m.material.id,source:"随内门",through:true,id:innerKitId(kit.kind),name:aeKitPartName(kit.code,kit.name),unit:kit.unit,count:kit.perUnit,
        labels:kit.points.map((_,i)=>String(i+1)),positions:kit.points.map(([x,z])=>"内门左下基准 · "+mm(x)+" / "+mm(z)),
        fields:[["安装位置",kit.kind==="hinge"?"铰链侧立柱":"内门板"],["物料编码",kit.code],
          ...(kit.tongueClearance!=null?[["锁舌距立柱背面",mm(kit.tongueClearance)],["实际锁紧方式","待核"]] as [string,string][]:[]),
          ...(post.joint&&kit.kind==="hinge"?[["轴距门边",mm(post.axis??post.joint.axis)],["铰链孔距",mm(post.joint.pitch)],
            ["试装待核",post.joint.pending.join("、")]] as [string,string][]:[]),
          ...(kit.length?[["长度",mm(kit.length)] as [string,string]]:[])]});
    }
    if(post&&clamp){
      const fit=clampFit(post);
      if(!fit)continue;
      const link={owner:m.material.id,count:post.studs.length,source:"联动",through:true,
        labels:["下","中","上"],positions:post.studs.map(([,y,z])=>
          (post.hand==="left"?"左":"右")+"侧 · 距柜前 "+y+" · 距底 "+mm(z))};
      rows.push({...link,id:clampId(post,"stud"),name:"M6×16 种焊螺钉",unit:"件",fields:[
        ["长圆孔",clamp.slot.join(" × ")+" mm"],["焊钉根部","Ø"+clamp.root+" mm · 待核"],
        ["根部单侧间隙",mm(fit.root)],["固定方式","围板内侧种焊"]]});
      rows.push({...link,id:clampId(post,"nut"),name:"M6 法兰螺母",unit:"套",fields:[
        ["法兰外径","Ø"+clamp.flange+" mm · 待核"],["距立柱折边",mm(fit.flange)],
        ["套筒外径 / 侧隙","Ø"+clamp.socket+" / "+mm(fit.socket)],["名义外露",mm(fit.projection)],
        ["安装顺序","先紧固立柱，再装铰链"],["螺纹啮合","待实物核对"]]});
    }
    const fix=m.fastening;
    if(!fix||fix.mode==="locate"||m.issue||m.pose)continue;
    const weld=fix.mode==="weld";
    rows.push({id:fixingId(m),owner:m.material.id,source:"联动",count:fix.count,unit:"组",through:true,
      name:(weld?"种焊固定件":"螺钉固定件")+(m.index?" "+(m.index+1):""),
      fields:[["位置",m.material.name+" · 门内侧"],["横向孔距",mm(fix.dx)],
        ...(fix.count===2?[]:[["纵向孔距",mm(fix.dy)] as [string,string]])],
      positions:Array.from({length:fix.count},(_,i)=>"固定点 "+(i+1)),labels:Array.from({length:fix.count},(_,i)=>String(i+1))});
  }
  return rows;
}

// Match native CAD identifiers. The right leaf uses mirrored coordinates.
export function cadTarget(id:string,dual:boolean,right:boolean){
  if(id==="wrap"||id==="top"||id==="bottom"||id==="mount")return "structure/"+id;
  if(id==="door"||id==="door_right")return structureSlot(doorId,id==="door_right"?1:0);
  if(/^strip_[0-9]+$/.test(id))return structureSlot(stripId,Number(id.slice(6)));
  if(/^brace_(left|right)(_right)?$/.test(id)){
    const side=id.startsWith("brace_right")?1:0;
    return structureSlot(braceId,dual&&id.split("_").length===3?3-side:side);
  }
  const post=/^(earth|stud)_(\d+)$/.exec(id);
  if(post){
    const i=Number(post[2]);
    // Mirrored CAD keeps the identifiers from the left-hand prototype.
    const mirrored=right&&!dual?(post[1]==="earth"?i:i<4?(i+2)%4:i):i;
    return structureSlot("structure/"+post[1],mirrored);
  }
}
