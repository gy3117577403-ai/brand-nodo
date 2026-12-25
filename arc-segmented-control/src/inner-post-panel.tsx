import {ChevronDown,Layers3,MapPin,Ruler} from "lucide-react";
import {DimensionRows,Facts} from "./cabinet-rule-panel";
import type {CheckView} from "./cabinet-selection-check";
import type {RuleField} from "./cabinet-roof-rules";
import {innerDirection,positionPost,postDistance} from "./inner-door-layout";
import {Value} from "./fitting-controls";
import type {Fixing} from "./fixing-layout";
import {postMeasures} from "./inner-post-rule";
import {clampFit} from "./inner-post-fit";

export function InnerPostPanel({test,field,measure,space,update}:{
  update?:(settings:Fixing)=>void;test:CheckView;field?:RuleField;measure:(key?:RuleField)=>void;space:boolean
}){
  const {result,ready,error}=test;
  const m=result&&postMeasures(result.sheet);
  const issues=(result?.problems??[]).filter((reason,_,all)=>
    !all.some(other=>other!==reason&&reason.endsWith(" · "+other)));
  const swing=result?.swing;
  const blocked=!!issues.length;
  const settings=result?.sheet.fixingPlan?.settings;
  const cfg=m?.plan?.config;
  const post=m?.plan?.parts.find(p=>p.clamp),fit=post&&clampFit(post);
  const status=test.adjusting?"核对中":error?"检查失败":!ready?"核对中":space?"仅核空间":blocked?"装配受阻":"试装待核";
  return <div className="cpr-panel">
    <header><div><h3>{space?"内门安装空间":"内门板与立柱"}</h3>
      <span className="cp-code">{space?"双开门 · 未选配":"03 / 03.01 · Z 形折弯"}</span></div>
      <span className="cp-status" role="status" data-tone={error||blocked?"red":ready?"amber":"gray"}>{status}</span>
    </header>
    {blocked&&<div className="cp-warn" role="alert">{issues.map(t=><div key={t}>{t}</div>)}</div>}
    {!m||error?<p className="cpr-note">{error||(!result?"正在核对本柜位置…":"未读取到立柱试装规则。")}</p>:<>
      <section>
        <div className="cpr-heading"><h4><MapPin/>{space?"参考范围":"安装位置"}</h4><span className="cp-status" data-tone="amber">进深待核</span></div>
        {cfg&&settings&&update&&<div className="inner-options">
          <label>随外门<span>{innerDirection(cfg.hand)}</span></label>
          <label>立柱距外门<Value label="立柱距外门外表面" value={postDistance(cfg,m.rule)} min={24+m.rule.fold+m.rule.gap}
            change={v=>update({...settings,innerDoor:positionPost(cfg,v,m.rule)})}/>mm</label>
          <label>轴深偏移<Value label="轴深偏移" value={cfg.pivot} min={-15} max={15}
            change={pivot=>update({...settings,innerDoor:{...cfg,pivot}})}/>mm</label>
        </div>}
        {space?<Facts lines={[
          ["内门参考面","距柜前 "+m.recess+" mm"],
          ["立柱后沿","距柜前 "+m.back+" mm"],
          ["03 / 03.01 宽度",(m.rule.joint?.postWidth??m.rule.postWidth)+" / "+m.rule.postWidth+" mm"]
        ]}/>:<Facts lines={[
          ["转轴侧 03",m.plan?.config.hand==="right"?"右侧":"左侧"],
          ["转轴距柜前",m.plan?.pivot[1]+" mm"],
          ["03 / 03.01 宽度",(m.rule.joint?.postWidth??m.rule.postWidth)+" / "+m.rule.postWidth+" mm"],
          ["锁侧 03.01",m.plan?.config.hand==="right"?"左侧":"右侧"],
          ["焊点距柜底",m.studs.slice(0,3).map(p=>p[2]).join(" / ")+" mm"]
        ]}/>}
      </section>
      <section>
        <div className="cpr-heading"><h4><Ruler/>{space?"空间尺寸":"尺寸规则"}</h4><span>点选查看三维标注</span></div>
        <DimensionRows field={field} measure={measure} lines={m.rows}/>
      </section>
      {space?<p className="cpr-note">按单门截面核对空位，距安装板按平面计算。未生成焊点，未验证双门开合。</p>:
        <section><h4><Layers3/>连接与开合</h4>
          <Facts lines={[
            ["种焊螺钉",m.rule.code+" × "+m.rule.count+" 件"],
            ["紧固组件","含 M6 法兰螺母 × "+m.rule.count+" 套"],
            ["内门试开",!swing?"未验证":swing.warning?"预览限至 "+swing.limit+"°":blocked?"受阻":"0–90°"]
          ]}/>
        </section>}
      {post?.clamp&&fit&&<details><summary>M6 锁紧空间 · 试装待核<ChevronDown/></summary>
        <Facts lines={[
          ["长圆孔",post.clamp.slot.join(" × ")+" mm"],
          ["根部外径 / 单侧间隙","Ø"+post.clamp.root+" / "+fit.root+" mm"],
          ["法兰外径 / 侧隙","Ø"+post.clamp.flange+" / "+fit.flange+" mm"],
          ["套筒外径 / 侧隙","Ø"+post.clamp.socket+" / "+fit.socket+" mm"],
          ["名义螺纹外露",fit.projection+" mm"],
          ["装配顺序","先紧固立柱，再装铰链"],
          ["规格与焊后啮合","待实物核对"]
        ]}/>
      </details>}
      <details><summary>技术资料<ChevronDown/></summary>
        <Facts lines={[
          ["图号",m.rule.drawing+" · 03 / 03.01"],
          ["原规格","45 × 740 × 30 mm · V1"],
          ["装配规则","第 "+m.rule.revision+" 版 · 试装待核"],
          ["折弯","短边朝门，长边朝柜内"],
          ["展开图槽孔",m.rule.slot.join(" × ")+" mm"],
          ["距自由边","展开 "+m.rule.sideDatum+" mm，成形 14 mm"],
          ["试装进深",m.recess+" + "+m.rule.fold+" + "+m.rule.gap+" + "+m.rule.slotDepth+" = "+m.depth+" mm"]
        ]}/>
      </details>
    </>}
  </div>;
}
