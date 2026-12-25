import {assemblySide,planAssembly,type Plan} from "./assembly-layout";
import {braceId,doorId,pinId,tubeId,stripId,structureItems,wrapId} from "./assembly-structure";
import {stayIds} from "./purchase-selection";
import type {Sheet} from "./bom-data";
import {facts,identity,type Subject,type Data,type Dims} from "./mount-review";
import {materialRequest} from "./price-library-api";
import type {Child} from "./welded-assemblies";
import {panelSize,type Mount,type MeshData} from "./fitting-layout";
import {installedMeasure} from "./assembly-physical";
import {combinations} from "./control-layout";
import {parameter,weights} from "./assembly-mass";

export type Spot={ids:string[];name:string;qty:string;role?:Child;through?:boolean};
export type Detail={
  sheet:Sheet;plan:Plan;main:Spot;related:Spot[];open:boolean;
  positions:[string,string][];params:[string,string][];rules:string[];
};

export function parameters(detail:Detail,id:string,asset?:MeshData){
  const {plan,sheet,params}=detail;
  const row=sheet.rows.find(r=>!r.depth&&r.id===id),mount=plan.mounts.find(m=>m.material.id===id);
  if(!row||!mount)return params;
  const m=installedMeasure(row,mount,asset);
  const all:[string,string][]=[];
  if(!mount.outfit&&m.size&&!mount.interior)all.push([mount.direction?"锁杆长度":"装配尺寸",parameter(m.size)]);
  all.push(...params,["材质",parameter(m.material)],["板厚",parameter(m.gauge)],...weights(m,row.perUnit));
  return all;
}

export function sampleSize(s:Subject,data:Data):Dims{
  const d=data.directory,code=s.item.code;
  const lamp=d.adaptations?.[s.item.id]?.control==="lamp";
  return {width:s.scope==="AE-202"||lamp?1000:code===d.liftRule?.code?d.liftRule.minWidth:600,
    height:800,depth:code.startsWith("FJ.AE.KZG.")?Number(code.split(".").pop())+23:code.startsWith("FJ.FYD.")?250:300};
}

export async function loadMatch(s:Subject,data:Data,signal:AbortSignal,choice?:string|number){
  const sheet=await materialRequest<Sheet>("mount-trial",{...identity(s),operation:"matchPreview",choice,dims:sampleSize(s,data)},signal);
  return describeAssembly(s,data,sheet,planAssembly(sheet,data.items));
}

const mm=(v:number)=>Number(v.toFixed(3))+" mm";
const names=(v:string[])=>Array.from(new Set(v)).join("、");
const group=(ms:Mount[],sheet:Sheet):Spot=>{
  const p=ms[0].material;
  return {ids:ms.map(m=>m.id),name:p.name,qty:ms.length+" "+(sheet.rows.find(r=>r.id===p.id)?.unit??p.unit??"件")};
};

// Only point at instances already emitted by the cabinet calculation. These
// targets never add inventory, even when two positions use the same SKU.
export function describeAssembly(s:Subject,data:Data,sheet:Sheet,plan:Plan):Detail{
  const {item:p}=s,d=data.directory,b=d.adaptations?.[p.id],code=p.code;
  const {mounts,spec}=plan;
  const panels=structureItems(sheet,mounts),leaves=sheet.structurePlan?.controls?.config.leaves??[];
  const linked=b?.linked&&!b.control;
  const own=mounts.filter(m=>linked?m.material.code===code.slice(0,-3):m.material.id===p.id);
  const m=own.at(0),o=m?.outfit,k=m?.hardware;
  const related:Spot[]=[],positions:[string,string][]=[],params:[string,string][]=[],rules:string[]=[];
  const add=(v:Spot)=>{if(v.ids.length&&!related.some(a=>a.ids.join()===v.ids.join()))related.push(v);};
  const panel=(id:string)=>{
    const part=panels.find(e=>e.id===id);
    if(part)add({ids:[id],name:part.name,qty:part.count+" "+part.unit,through:part.through});
    return part;
  };
  const material=(include:(v:Mount)=>boolean)=>{
    for(const id of new Set(mounts.filter(include).map(v=>v.material.id))){
      const ms=mounts.filter(v=>v.material.id===id);
      const direction=ms[0].direction;
      add({...group(ms,sheet),role:direction===1?"top":direction===-1?"bottom":undefined});
    }
  };
  const controls=(type:string,flag:(l:typeof leaves[number])=>boolean)=>leaves.flatMap((l,i)=>flag(l)?["control/"+type+"/"+i]:[]);
  let main:Spot|undefined,place="",open=false;
  if(code===d.hingeJointRule?.tubeCode&&sheet.hingePlan?.joint){
    const joint=sheet.hingePlan.joint,part=panel(tubeId);
    if(part)main={ids:[tubeId],name:p.name,qty:part.count+" 根",through:true};
    open=true;place="外门铰链侧 · 随转轴";
    params.push(["动铰链管长",mm(joint.length)],["上下端间隙","各 "+mm(joint.endGap)]);
    rules.push("动铰链管与静铰链、插销同轴。调整管长时保持转轴和围板开孔不动。");
    material(v=>v.hardware==="hinge");panel(pinId);panel(doorId);
  }else if(b?.structural||code===d.doorStripRule?.code){
    const strip=!b?.structural;
    const v=panel(strip?stripId:"structure/mount");
    if(v){
      main={ids:[v.id],name:p.name,qty:v.count+" "+v.unit};
      positions.push(...(v.positions??[]).map((line,i):[string,string]=>["位置 "+(i+1),line]));
      params.push(...v.fields.filter(([key])=>key!=="位置"));
    }
    open=true;
    if(strip){
      place="外门板内侧 · 两根弯角件之间";
      rules.push("每扇门默认居中横装一根。沿弯角件排孔按 "+mm(d.doorStripRule!.pitch)+" 调整，可增装多根。","安装条长度随两根弯角件的排孔中心距变化，换锁后同步重算。");
      panel(braceId);panel(doorId);
    }else{
      place="柜内背侧";
      rules.push("沿用柜体安装板和固定缺口，按 M8 螺柱定位，同一柜体只计一块安装板。");
      panel("structure/stud");panel(wrapId);
    }
  }else if(d.stayRule?.code===code){
    const r=d.stayRule,ids=stayIds(leaves);
    main={name:p.name,ids,qty:ids.length+" 套"};
    const top=leaves.some(l=>l.stopTop),bottom=leaves.some(l=>l.stopBottom);
    const seats=leaves.map(l=>!l.stopR1||!l.stop?"不装":l.stopTop&&l.stopBottom?"上下框":l.stopTop?"上框":"下框");
    place=seats.length===2&&seats[0]!==seats[1]?"左门"+seats[1]+" · 右门"+seats[0]:
      "外门铰链侧 · "+seats[0];open=true;
    positions.push(["距铰链侧",mm(r.side)],["开门限位",r.angle+"°"]);
    params.push(["限位臂",[r.arm,r.width,r.gauge].join(" × ")+" mm"],["长槽宽度",mm(r.slotWidth)],["止位孔","Ø"+mm(r.detent)]);
    rules.push("每扇门上、下各一套，可单独移除或恢复。左右开门以铰链侧为基准镜像安装。","限位臂沿槽移动，开门角度以 "+r.angle+"° 为限。固定孔位和锁止配合仍需核对。");
    panel(doorId);if(top)panel("structure/top");if(bottom)panel("structure/bottom");
  }else if(d.liftRule?.code===code){
    const r=d.liftRule,ids=controls("lift",l=>!!l.liftR1&&l.lift);
    main={name:p.name,ids,qty:ids.length+" 件"};
    open=true;place=(leaves.length===2&&ids.length===1?(leaves[0].lift?"右门":"左门"):"外门")+"内侧 · 锁边下部";
    positions.push(["距锁边",mm(r.edge)],["距门底",mm(r.bottom)]);
    params.push(["孔中心距",mm(r.pitch)],["长圆孔",r.slot+" × "+mm(r.bore)],["支架宽度",mm(r.width)]);
    rules.push("柜宽达到 "+mm(r.minWidth)+" 或柜高达到 "+mm(r.minHeight)+" 即可选配。每扇门一件。"+(r.specialOrder?"特殊订单可手动选用。":""),"随外门转动，固定件与提升器联动。提升斜座和实际提升量仍需核对。");
    if(sheet.spec.model==="AE-101")rules.push("与内门同装时，立柱距外门外表面自动调整为 "+mm(combinations.liftPostDistance)+"。");
    if(r.hardware)for(const kind of ["stud","sleeve","nut"] as const)
      add({ids:ids.map(id=>id.replace("control/lift/","lift-kit/")+"/"+kind),name:r.hardware[kind],qty:ids.length*2+" 件",through:true});
    panel(doorId);
  }else if(b?.control){
    open=true;place="顶板内侧";
    if(b.control==="lamp"){
      main={ids:["control/light/0"],name:p.name,qty:"1 件"};
      const mode=sheet.structurePlan?.controls?.config.light.mount;
      if(mode){
        positions.push(["固定方式",{weld:"灯支架",strip:"安装条",rail:"扩展轨"}[mode]]);
        if(mode==="rail")material(v=>!!v.interior?.linked);
      }
      rules.push("按原长灯尺寸检查柜内净宽。优先复用已安装的顶部支承，扩展轨需成对安装。");
      rules.push("MS813 锁舌与顶部扩展轨干涉时改用安装条。仅撤回灯具自动带出的轨。");
    }else{
      const ids=controls("sensor",l=>l.sensor),brackets=controls("bracket",l=>l.sensor&&l.fit==="jp");
      if(leaves.length===2)place=ids.length===2?"左右门 · 顶板内侧":(leaves[0].sensor?"右门":"左门")+" · 顶板内侧";
      const sensor={ids,name:"行程开关",qty:ids.length+" 件"},bracket={ids:brackets,name:"行程开关支架",qty:brackets.length+" 件"};
      main={...(b.control==="sensor"?sensor:bracket),name:p.name};
      add(b.control==="sensor"?bracket:sensor);
      rules.push("每扇选中的门对应一只行程开关，支架随开关联动。开关随门扇分侧布置，关门时由门板压下触头。");
      panel(doorId);
    }
    const shared=combinations.lightWithSwitch;
    rules.push("柜深 "+mm(shared.depth)+" 时，照明灯和行程开关同装，灯位按柜深的 "+shared.at+"% 定位。");
    params.push(...facts({...s,ready:false}).filter(([key])=>["开关孔距","预压 / 行程","原灯外形"].includes(key)));
    panel("structure/top");
  }else if(m){
    main=group(own,sheet);
    place=names(own.map(assemblySide));
    open=!!(m.inner||m.interior||m.crossbar||k==="hinge"||k==="tube"||m.direction||!o&&!m.fix&&m.rule.side==="inside");
    const lockPair=m.profile==="lock"&&own.length===2;
    const fields=facts({...s,ready:true,rule:!k?m.rule:undefined},m,sheet);
    for(const field of fields){
      if(m.profile==="lock"&&(["垂直","中缝锁扣"].includes(field[0])||field[0].startsWith("锁舌")||
        lockPair&&["中心距顶","中心距底"].includes(field[0])))continue;
      if(field[0]==="固定点"&&m.fix&&own.length>1)continue;
      if(field[0]==="中心距底"&&k==="seal")continue;
      if(["安装","位置","原始坡向","原始朝向","原始开口","铰链管","数量规则","本柜标配","连杆锁","换型","适用状态"].includes(field[0]))continue;
      if(["水平","垂直","朝向","固定点","进深","中心距底","中心距顶","距顶 / 底","安装中心","安装面坐标","后伸"].includes(field[0]))positions.push(field);
      else params.push(field);
    }
    if(o){
      if(o.kind==="base"||o.kind==="weld"){
        const weld=o.kind==="weld";
        const pieces:Child[]=weld?["lid","left","right"]:["one","two"];
        const members=pieces.map(role=>({name:({lid:"防雨顶板",left:"左固定板",right:"右固定板",one:"底座焊件 1",two:"底座焊件 2"} as Record<string,string>)[role],
          ids:["member/"+m.id+"/"+role],qty:"1 件",role,through:true}));
        if(linked){
          add(main);
          const child=members.filter((v,i)=>code.endsWith(".01")?i===0:i>0);
          main={name:p.name,ids:child.flatMap(v=>v.ids),qty:child.length+" 件",through:true};
          place=names(child.map(v=>v.name))+" · 随"+m.material.name;
        }
        members.forEach(add);
        if(weld){
          if(o.roofRevision===2||o.roofSeat)rules.push("门侧齐平，后侧向外排水。顶盖、固定板和顶板孔位随柜宽、柜深同步调整。");
          else rules.push("防雨顶板和两块固定板随总成定位，孔中心对准柜顶安装孔。");
          rules.push("与吊环及另一款防雨顶互斥，固定件随总成联动。");
          if(o.roofSeat){
            const plate=o.structure?.plates[0];
            if(plate)params.push(["固定板长度",mm(plate.length)],["固定板槽孔",plate.slotWidth+" × "+mm(plate.slotLength)]);
            rules.push("顶盖宽度为柜宽加 "+mm(o.width-spec.width)+"，深度为柜深加 "+mm(o.depth-spec.depth)+"。"+
              "横向孔距为柜宽减 "+mm(spec.width-o.pitchX)+"，纵向孔距为柜深减 "+mm(spec.depth-o.pitchY)+"。");
            positions.push(["左右各伸出",mm((o.width-spec.width)/2)],["总成下移",mm(o.roofSeat.drop)]);
          }
        }else{
          positions.push(["前沿缩进",mm(o.front)],["后沿缩进",mm(spec.depth-o.depth-o.front)]);
          params.push([linked?"本件宽高深":"单件焊件宽高深",[o.width,o.height,Number((o.depth-2).toFixed(2))].join(" × ")+" mm"]);
          rules.push("底座高度默认 100 mm，可直接修改。两件焊件从柜底向下随高度变化，柜底固定孔位置不变。",
            "底座默认后沿齐平，进深为柜深减 20 mm。高度和进深可独立调整。",
            "前后方孔中心各距底座端边 35 mm，纵向孔距为底座进深减 70 mm。四组 M8 紧固件与柜底孔同心。",
            "默认四面不开口。每个开口联动四个固定孔和一块盖板。");
        }
      }else if(o.kind==="cover"){
        material(v=>v.outfit?.kind==="base");
        const rule=d.baseWindowRule;
        if(rule)params.push(["开口尺寸",rule.width+" × "+mm(rule.height)],["孔心向外偏移",mm(rule.cornerOffset)],["盖板四周搭接",mm(rule.coverMargin)]);
        rules.push("每个底座开口对应一块盖板。盖板和四个固定孔随开口尺寸、位置同步变化。");
      }else rules.push("安装在顶板外侧，开口朝后，与吊环及焊接式防雨顶互斥。");
      panel(o.face==="top"?"structure/top":"structure/bottom");
      if(linked){
        const base=o.kind==="base";
        const i=params.findIndex(([label])=>label===(base?"宽 × 高 × 深":"宽 × 深 × 高"));
        if(i>=0)params[i][0]=base?"总成宽高深":"总成宽深高";
      }
    }else if(k==="wall"){
      const wall=d.wallRule;
      if(wall)positions.push(["距侧边",mm(wall.edge)]);
      if(m.fix?.wallSeat)positions.push(["离墙",mm(m.fix.wallSeat.gap)]);
      rules.push("背面四角各装一件。可在上下安装与左右安装之间切换，背板固定孔中心保持不变。");
      panel(wrapId);
    }else if(k==="plate"||k==="ring"){
      const lift=d.liftingRule;
      if(lift){
        if(own.length===2)positions.push(["前后位置","可用顶面居中"]);
        positions.push(["距侧边",mm(lift.side)]);
        rules.push("柜深小于 "+mm(lift.fourFromDepth)+" 时左右各一件，达到该深度时在四角各装一件。柜高不限。");
      }
      rules.push("每个吊环配一块加强板，安装孔同心。两款防雨顶均与吊环互斥。");
      material(v=>v.hardware==="plate"||v.hardware==="ring");panel("structure/top");
    }else if(m.inner){
      const post=d.innerPostRule,j=post?.joint;
      if(post&&j){
        const seat=mounts.find(v=>v.inner?.kind==="post03")?.inner;
        positions.push(["立柱距外门外表面",mm(seat?.bounds[1]??post.doorFaceGap)],["转轴距门侧边",mm(seat?.axis??j.axis)],["转轴距内门正面",mm(seat?.pivot??j.pivot)]);
        params.push(["03 / 03.01 宽度",j.postWidth+" / "+mm(post.postWidth)],["铰链固定孔",j.slot.join(" × ")+" mm"],["每组孔距",mm(j.pitch)]);
        rules.push("内门居中，内外门同向并采用同款 AE 铰链。静铰链装在 03 立柱，铰链管随内门转动。立柱距外门默认 "+mm(post.doorFaceGap)+"，可整组调节。"+j.pending.join("、")+"待核。");
        rules.push("选配外门提升器 TS015 时立柱距外门 "+mm(combinations.liftPostDistance)+"，取消后恢复原值。");
        rules.push("内门 MS813 锁舌朝向 03.01 立柱，锁闭时距立柱背面 "+mm(j.tongueClearance)+"，开门前先解锁。实际锁紧方式待核。");
      }
      rules.push("内门默认无孔，宽 W−60、高 H−60，折边 15 mm。可在板面开孔中手动开孔、导入图纸或套用模板。","两侧各 3 组焊钉和法兰螺母。门锁按各自门高独立选配，MS813 双锁距上下边各 100 mm，MS821 居中。");
      material(v=>!!v.inner);panel(wrapId);
    }else if(m.interior){
      if(code.startsWith("FJ.AE.KZG.")){
        params.push(["轨长",mm(spec.depth-23)]);
        rules.push("轨长按柜深减 23 mm 匹配。可选上下左右四面，前端夹紧，后端斜接片靠背板。","调整位置时检查安装板与灯具的安装空间。");
        panel("structure/mount");
      }else{
        rules.push("支架按安装面定位，灯具和固定点随支架位置调整。");
      }
      const face=m.interior.position.face;
      panel(face==="left"||face==="right"?wrapId:"structure/"+face);
    }else if(k==="hinge"||k==="tube"){
      if(m.tubeLength)params.push(["铰链管长",mm(m.tubeLength)]);
      if(k==="tube")panel(pinId);
      rules.push("每个铰链位置联动动铰链管、静铰链、插销和围板孔组。以铰链侧为基准，开门方向改变时转轴和孔位同步镜像。");
      const tiers=d.hingeJointRule?.tiers;
      if(tiers)rules.push(tiers.map(t=>"柜高"+(t.below?"低于 "+mm(t.below):t.above?"超过 "+mm(t.above):t.minHeight+" 至 "+mm(t.maxHeight!))+
        " 时每扇门使用 "+t.single+" 套").join("，")+"。");
      material(v=>v.hardware==="hinge"||v.hardware==="tube");panel(doorId);panel(wrapId);
    }else if(m.direction||m.profile==="lock"){
      if(lockPair){
        const [lower,upper]=own.slice().sort((a,b)=>a.y-b.y);
        positions.push(["上锁距门顶",mm(panelSize(spec).height-upper.y)],["下锁距门底",mm(lower.y)]);
      }
      if(m.direction||mounts.some(v=>v.direction)){
        rules.push("MS821 带动上下两根锁杆。换锁时锁杆和导向块整组联动，锁杆长度随门高变化。");
      }else if(code==="30102000002"){
        rules.push(s.scope==="AE-202"?"右主动门上下各一把。上锁舌向上扣顶框，下锁舌向下扣底框。":"锁舌横向锁紧。单锁沿高度居中，双锁按上下门边分别定位。");
      }
      rules.push("同一扇门只使用一种锁型，切换后同时更新弯角件的位置。");
      material(v=>!!v.direction||v.profile==="lock");panel(doorId);panel(braceId);
    }else if(k==="seal"){
      if(own.length===2)positions.push(["中心距柜底",own.map(v=>mm(v.y)).join(" / ")]);
      rules.push("仅用于双开门，上下两处分别布置在中缝端部，随门板定位。");panel(doorId);
    }else if(m.profile==="box"){
      const horizontal=positions.find(([label])=>label==="水平")?.[1],vertical=positions.find(([label])=>label==="垂直")?.[1];
      if(horizontal&&vertical)rules.push("安装在"+place+"侧，"+(horizontal==="居中偏移 0 mm"?"水平居中":horizontal)+"，"+vertical+"。");
      rules.push("资料盒随门板一起开合。更换规格时应检查弯角件、锁具与资料盒的净空。");
      panel(doorId);panel(braceId);
    }else{
      rules.push(m.crossbar?"在柜内横向安装，两端按固定点定位。调整高度或进深时两端同步移动。":"按安装面的定位基准、方向和固定点布置。切换柜型后重新计算装配位置。");
      if(m.crossbar)panel(wrapId);else panel(doorId);
    }
    for(const v of panels)if(v.owner===m.material.id)panel(v.id);
  }
  if(!main?.ids.length)throw Error("未找到对应的装配实例，请核对该型号的联动关系。");
  if(place)positions.unshift(["安装位置",place]);
  positions.unshift(["本柜用量",main.qty]);
  if(p.specification&&!o&&code!==d.hingeJointRule?.tubeCode&&code!==d.doorStripRule?.code&&!m?.inner&&!m?.direction&&!b?.structural)params.unshift(["物料规格",p.specification]);
  if(!m&&p.material)params.push(["材质",p.material]);
  if(code===d.doorStripRule?.code&&sheet.structurePlan?.panels?.strips){
    params.unshift(["安装条长度",mm(sheet.structurePlan.panels.strips.length)],["材质",d.doorStripRule.material],["板厚",mm(d.doorStripRule.thickness)]);
  }
  return {sheet,plan,main,open,positions,params,rules,related:related.filter(v=>v.ids.join()!==main.ids.join())};
}
