import { useEffect, useRef, useState } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, Ellipsis, FileSpreadsheet } from "lucide-react";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import FileDropzone from "./arc/file-dropzone/file-dropzone";
import { accountLabel, act, preflight, type Customer, type DirectoryOptions, type Member, type Preflight } from "./customers-api";

export const optionFor = (person:Member) => ({value:person.id, label:accountLabel(person),
  keywords:[person.name,person.number,person.department,person.account,person.team].filter(Boolean)});

export function DiscardDialog({open, cancel, confirm}:{open:boolean;cancel:()=>void;confirm:()=>void}) {
  return <Dialog open={open} onOpenChange={v=>!v && cancel()}>
    <DialogContent title="放弃未保存的修改？" description="离开后，本次填写的内容将不会保留。" className="arc-workbench-theme crm-dialog" closeLabel="继续编辑">
      <div className="crm-actions"><Button variant="secondary" size="sm" onClick={cancel}>继续编辑</Button>
        <Button size="sm" className="crm-danger" onClick={confirm}>放弃修改</Button></div>
    </DialogContent>
  </Dialog>;
}

function QuoteGrants({ customer, desk, refresh, close }: {
  customer: Customer; desk: DirectoryOptions; refresh: () => void; close: () => void;
}) {
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const people = new Map(desk.people.filter(p => p.sales && p.id && p.id !== customer.ownerId).map(p => [p.id, p]));
  const granted = new Map((customer.quoteGrants ?? []).map(p => [p.id, p]));
  const options = [...people.values()].filter(p => !granted.has(p.id)).map(optionFor);
  const selected = options.find(option => option.value === target);

  function choose(value: string) {
    setTarget(value);
    setMessage("");
    setError("");
  }
  async function change(action: "grantQuote" | "revokeQuote", id: string) {
    if (sending.current || !id) return;
    sending.current = true;
    setSaving(id);
    setError("");
    setMessage("");
    try {
      // act refreshes the directory in place. Keep this customer's profile and dialog open.
      setMessage(await act(customer, action, id));
      setTarget("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "未能更新报价权限，请重试。");
      refresh();
    } finally {
      sending.current = false;
      setSaving("");
    }
  }
  return <Dialog open onOpenChange={next => {if (!next && !sending.current) close();}}>
    <DialogContent className="arc-workbench-theme crm-dialog crm-quote-grants"
      title="报价授权" description={customer.name + " · " + customer.code} closeLabel="关闭报价授权"
      onEscapeKeyDown={event => {
        if (input.current?.getAttribute("aria-expanded") === "true") event.preventDefault();
      }}>
      <p>授权后，所选销售可为这家客户报价。客户负责人保持不变。</p>
      <div className="crm-quote-grant-picker">
        <Combobox ref={input} label="销售人员" value={selected?.value ?? ""} options={options}
          placeholder={options.length ? "搜索姓名、工号或账号" : "暂无可授权的销售人员"}
          emptyMessage="未找到匹配的销售人员" disabled={!!saving || !options.length}
          onInput={() => choose("")} onValueChange={choose}/>
        <Button type="button" size="sm" className="customer-primary" disabled={!selected || !!saving}
          loading={!!saving && saving === target} onClick={() => void change("grantQuote", target)}>确认授权</Button>
      </div>
      {error && <p role="alert" className="customer-error">{error}</p>}
      {message && <p role="status" className="crm-success"><Check size={15} aria-hidden="true"/>{message}</p>}
      <h3>已授权销售 <span>{granted.size}</span></h3>
      {granted.size ? <ul aria-label="已授权销售">
        {[...granted.values()].map(person => {
          const member = people.get(person.id);
          const label = member ? accountLabel(member) : person.name;
          return <li key={person.id}>
            <span>{label}</span>
            <Button type="button" variant="secondary" size="sm" disabled={!!saving}
              loading={saving === person.id} aria-label={"撤销" + label + "的报价权限"}
              onClick={() => void change("revokeQuote", person.id)}>撤销</Button>
          </li>;
        })}
      </ul> : <p>尚未授权其他销售。</p>}
    </DialogContent>
  </Dialog>;
}

const actions = {
  request:["申请认领","将申请提交给本组销售主管。通过后，你才能查看客户联系方式并办理新业务。"],
  withdraw:["撤回申请","撤回后，同组销售可以重新申请认领。"],
  approve:["通过认领","申请人将成为负责人，并获得客户资料访问权限。原单据的经办人与内容保持不变。"],
  reject:["退回申请","客户将留在公海，其他同组销售可以继续申请。"],
  release:["转入公海","当前负责人、协办人和销售内勤将被移除。联系方式随即隐藏，认领通过前不能发起新业务。"],
  assign:["变更负责人","原负责人将失去这份档案的访问权限。跨组调动会清除原组协办人和内勤，历史单据归属保持不变。"],
  pause:["停用客户","禁止新建报价和转订单。历史单据、联系人和地址保留。"],
  resume:["恢复使用","恢复该客户原有的业务状态。公海客户仍需完成认领。"],
};
type Action = keyof typeof actions;
export type CustomerCommand = { label: string; run: () => void; danger?: boolean };
export function CustomerActions({customer:c, desk, complete, refresh, commands, remove}:{
  customer:Customer; desk?:DirectoryOptions; complete:(text:string)=>void; refresh:()=>void;
  commands:CustomerCommand[]; remove?:()=>void;
}) {
  const [grants,setGrants]=useState(false);
  const [pending,setPending]=useState<{action:Action; customer:Customer}|null>(null);
  const [busy,setBusy]=useState(false);
  const sending=useRef(false);
  const [target,setTarget]=useState("");
  const [error,setError]=useState("");
  const teams=Array.from(new Set((desk?.people??[]).filter(p=>p.supervisor).map(p=>p.team)));
  const available=(desk?.people??[]).filter(p=>p.sales && p.id!==c.ownerId);
  const open=(action:Action)=>{
    setTarget(action==="release" && teams.length===1 ? teams[0] : "");
    setError(""); setPending({action,customer:c});
  };
  const label=(action:Action)=>action==="assign" && c.canAssignPending ? "指定负责人" : actions[action][0];
  const name=pending?.action, choose=name==="assign"||name==="release";
  async function run(){
    if(!pending || sending.current) return;
    sending.current=true;setBusy(true);setError("");
    try {
      const note=await act(pending.customer,pending.action,target);
      setPending(null);complete(note);
    } catch(e) {
      setError(e instanceof Error?e.message:"操作失败，请重试。");refresh();
    } finally {sending.current=false;setBusy(false);}
  }
  const choices:CustomerCommand[]=[...commands];
  function action(key:Action) {
    choices.push({label:label(key),run:()=>open(key),danger:key==="pause"||key==="release"});
  }
  if (desk && c.poolTeam) {
    if (!c.paused && !desk.admin) {
      if (c.canReview) { action("approve"); action("reject"); }
      else if (c.mine) action("withdraw");
      else if (!c.requested) action("request");
    }
    if (c.canManage && !c.requested) action(c.paused?"resume":"pause");
  } else if (desk) {
    if (c.canGrantQuote) choices.push({label:"报价授权",run:()=>setGrants(true)});
    if (!c.paused && (c.canAssignPending || c.canManage) && available.length) action("assign");
    if (c.canManage) {
      if (!c.paused && teams.length) action("release");
      action(c.paused?"resume":"pause");
    }
  }
  if (remove && desk?.admin) choices.push({label:"删除客户",run:remove,danger:true});
  if(!choices.length)return null;
  return <>
    <Menu.Root modal={false}>
      <Menu.Trigger asChild><button type="button" className="hub-icon" title="更多操作" aria-label={c.name+" 更多操作"}><Ellipsis size={18}/></button></Menu.Trigger>
      <Menu.Portal><Menu.Content className="hub-menu arc-workbench-theme" align="end" sideOffset={5} collisionPadding={10}>
        {choices.map(item=><Menu.Item key={item.label} data-danger={item.danger} onSelect={item.run}>{item.label}</Menu.Item>)}
      </Menu.Content></Menu.Portal>
    </Menu.Root>
    {grants && c.canGrantQuote && !c.poolTeam && desk && <QuoteGrants customer={c} desk={desk} refresh={refresh} close={()=>setGrants(false)}/>}
    <Dialog open={Boolean(pending)} onOpenChange={v=>{if(!v&&!busy)setPending(null);}}>
      <DialogContent className="arc-workbench-theme crm-dialog" title={name?label(name):"客户管理"}
        description={name==="assign" && c.canAssignPending ? "指定后由所选销售负责此客户，已有报价的负责人保持不变。" : name?actions[name][1]:""} closeLabel="关闭确认">
        <strong className="crm-dialog-name">{pending?.customer.name}{name==="approve" && " → "+pending?.customer.claimant}</strong>
        {choose && <Combobox label={name==="release"?"目标办理组":"新负责人"} value={target} onValueChange={setTarget}
          disabled={busy} placeholder={name==="release"?"选择办理组":"搜索姓名、工号、部门或账号"}
          emptyMessage="没有可选人员或办理组" options={name==="release"?teams.map(t=>({value:t,label:t})):available.map(optionFor)}/>}
        {error&&<p role="alert" className="customer-error">{error}</p>}
        <div className="crm-actions"><Button variant="secondary" size="sm" disabled={busy} onClick={()=>setPending(null)}>取消</Button>
          <Button size="sm" className={name==="pause"||name==="release"?"crm-danger":"customer-primary"}
            loading={busy} disabled={busy || (choose&&!target)} onClick={()=>void run()}>确认{name?label(name):""}</Button></div>
      </DialogContent>
    </Dialog>
  </>;
}

export function PreflightPanel(){
  const [file,setFile]=useState<File>();
  const [selection,setSelection]=useState(0);
  const [result,setResult]=useState<Preflight>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [filter,setFilter]=useState("");
  const [limit,setLimit]=useState(200);
  const current=useRef<AbortController|null>(null);
  useEffect(()=>()=>current.current?.abort(),[]);
  function reset(){
    current.current?.abort(); current.current=null;
    setResult(undefined);setMessage("");setBusy(false);setFilter("");setLimit(200);
  }
  async function run(){
    if(!file||busy)return;
    reset();const ctl=new AbortController();current.current=ctl;setBusy(true);
    try {
      const response=await preflight(file,ctl.signal);
      if(!ctl.signal.aborted)setResult(response);
    } catch(e){
      if(!ctl.signal.aborted)setMessage(e instanceof Error?e.message:"未能完成预检。");
    } finally {if(!ctl.signal.aborted)setBusy(false);}
  }
  const selected=filter && result?.locations[filter];
  const rows=selected ? selected.rows.slice(0,limit).map(row=>({sheet:selected.sheet,row,issue:filter})) : result?.issues??[];
  return <section className="crm-preflight">
    {result&&<div className="crm-checked-file"><FileSpreadsheet size={18}/><strong title={file?.name}>{file?.name}</strong>
      <Button size="sm" variant="secondary" onClick={()=>{reset();setFile(undefined);setSelection(n=>n+1);}}>更换文件</Button>
      <Button size="sm" variant="secondary" onClick={()=>void run()}>重新预检</Button></div>}
    <div className="crm-source" hidden={Boolean(result)}>
    <div className="crm-note"><FileSpreadsheet size={19}/><div><strong>只核对，不写入</strong>
      <p>选取含 Customer 和联系人两张表的原始文件。开始预检后，文件仅发送至当前 NODO 服务在内存中读取，不保存文件、不创建客户。</p></div></div>
    <FileDropzone key={selection} accept=".xls,.xlsx" maxFiles={1} multiple={false} maxSize={5*1024*1024} label="选择客户文件"
      description="拖入原表或点击选择" note="支持 XLS 和 XLSX · 最大 5 MB" dropLabel="松开选择文件"
      onFilesChange={files=>{reset();setFile(files[0]);}}/>
    <div className="crm-actions">
      {busy&&<Button variant="secondary" size="sm" onClick={reset}>取消预检</Button>}
      <Button size="sm" className="customer-primary" disabled={!file || file.size>5*1024*1024 || busy}
        loading={busy} onClick={()=>void run()}>开始预检</Button>
    </div>
    {message&&<p role="alert" className="customer-error">{message}</p>}</div>
    {result&&<div className="crm-result">
      <h3 role="status">预检完成 · 未导入</h3>
      <dl className="crm-counts">{Object.entries({"客户":result.customers,"联系人":result.contacts,"地址":result.totals.addresses,
        "公海候选":result.totals.pool,"归属待核":result.totals.pending,"停用":result.totals.paused}).map(([k,v])=>
        <div key={k}><dt>{k}</dt><dd>{v??0}</dd></div>)}</dl>
      <p className="customer-muted">{result.staffChecked?"另有 "+(result.totals.matched??0)+" 家匹配唯一在职姓名，仍需核对工号，未自动分配。":"当前无法核对员工目录，已有业务员的记录列为待核。"}
        {result.warnings&&"原文件有格式警告，请核实原表行数。"}</p>
      <div className="crm-check-heading"><h3>需核对 {result.totalIssues} 项</h3>
        {result.totalIssues>0&&<select aria-label="筛选核对事项" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(200);}}>
          <option value="">全部事项</option>{Object.entries(result.counts).map(([name,n])=>
            <option key={name} value={name}>{name}（{n}）</option>)}</select>}</div>
      {!selected && result.totalIssues>result.issues.length&&<p className="customer-muted">先列出前 {result.issues.length} 项。按类型筛选可核对该类的全部行号。</p>}
      {rows.length>0?<ul className="crm-issues">{rows.map(({sheet,row,issue},i)=>
        <li key={i}><span>{sheet==="Customer"?"客户":sheet} · 第 {row} 行</span><strong>{issue}</strong></li>)}</ul>:
        <p className="customer-muted">未发现上述范围内的问题。正式接入前仍需复核。</p>}
      {selected && selected.rows.length>limit && <Button size="sm" variant="secondary" onClick={()=>setLimit(n=>n+200)}>
        继续查看（还剩 {selected.rows.length-limit} 项）</Button>}
    </div>}
  </section>;
}
