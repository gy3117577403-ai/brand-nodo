import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChevronRight, LockKeyhole } from "lucide-react";
import { PortraitButton } from "./portrait";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { SearchField } from "./arc/search-field/search-field";
import { Select } from "./arc/select/select";
import { Combobox } from "./arc/combobox/combobox";

type Choice = { value: string; label: string };
type Draft = {
  name: string; number: string; department: string; job: string; extra: string[];
  portrait?: string; contact: string; status: string; manager: string; team: string; review: string; reason: string;
};
type Editor = {
  numbers: string[]; loginIssue?:string; accountStatus?: string;
  ids: string[]; thumbnail: string; onRead:()=>Promise<string>; onPermissions:()=>void;
  create: boolean; initial: Draft; draft: Draft; focus: string; confirmed: boolean; staged: boolean;
  departments: Choice[]; jobs: Choice[]; managers: Choice[]; teams: string[];
  onChange: (v: Draft, dirty: boolean) => void;
  onSave: (v: Draft) => Promise<void>;
  onClose: () => void; onReload: () => void;
};

const choices = (names: string[]) => names.map(label => ({label, value: label}));
const blank = (label: string) => ({label, value: "__unset__"});

function AccountEditor(props: Editor) {
  const [open, setOpen] = useState(true);
  const [v, setDraft] = useState(props.draft);
  const [pending, setPending] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [jobQuery, searchJobs] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const saving = useRef(false);
  const closing = useRef(false);
  const initial = props.initial;
  const [portraitOpen, startPortrait] = useState(props.focus==="portrait");
  const number=v.number.trim();
  const numberIssue=number && (
    props.numbers.includes(number.normalize("NFKC").toLowerCase())?"正式工号已使用，请核对。":
    !/^[a-z0-9][a-z0-9._-]*$/i.test(number)?"工号以字母或数字开头，可含点、横线和下划线。":
    number===initial.number?props.loginIssue:"");
  const isDirty = (d: Draft) => JSON.stringify(d) !== JSON.stringify(initial);
  const dirty = isDirty(v);
  const postChanged = ["name", "status", "department", "job", "extra"].some(k =>
    JSON.stringify(v[k as keyof Draft]) !== JSON.stringify(initial[k as keyof Draft]));
  const evidence = (v.manager === "head" && initial.manager !== "head")
    || (initial.review === "暂无复核记录" && v.review !== initial.review);
  const affectsAccess = postChanged || ["manager","number","team","review"].some(k =>
    v[k as keyof Draft] !== initial[k as keyof Draft]);
  const message = evidence ? "请填写核实依据。" :
    v.extra.includes(v.job) ? "主岗位与兼任岗位重复，请在兼岗中取消勾选。" :
    initial.review === "已复核" && postChanged && v.review === initial.review ? "保存后需重新复核任职资料。" :
    (props.confirmed || props.staged) && affectsAccess ? "保存后请重新核对权限和开通条件。" : "";
  function change(patch: Partial<Draft>) {
    const next = {...v, ...patch};
    if (next.portrait === "" && !props.thumbnail) delete next.portrait;
    setDraft(next);
    props.onChange(next, isDirty(next));
    setDiscard(false);
    setError("");
  }
  function leave() {
    closing.current = true;
    setOpen(false);
  }
  function dismiss() {
    if (saving.current) return;
    if (dirty) setDiscard(true);
    else leave();
  }
  function focus(key: string) {
    form.current?.querySelector<HTMLElement>('[name="' + key + '"], [data-field="' + key + '"] button')?.focus();
  }
  async function save() {
    if (saving.current || stale || discard || (!props.create && !dirty)) return;
    if (numberIssue && number!==initial.number) { focus("number"); return; }
    if (!v.name.trim()) { setError("请填写姓名。"); focus("name"); return; }
    if (!v.department) { setError("请选择所属部门。"); focus("department"); return; }
    if (evidence && !v.reason.trim()) { setError("请填写核实依据。"); focus("reason"); return; }
    saving.current = true;
    setPending(true);
    try {
      await props.onSave(v);
    } catch (err) {
      const problem = err as {status?: number; message?: string};
      setStale(problem.status === 409);
      setError(problem.message || "暂时无法保存，请刷新核对。");
      if (problem.message?.includes("工号")) requestAnimationFrame(() => focus("number"));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  const pick = (key: "department" | "job" | "status" | "team" | "review", label: string,
    options: Choice[], placeholder?: string) =>
    <div data-field={key}><Select label={label} placeholder={placeholder || "请选择"} disabled={pending}
      options={options} value={v[key] || (placeholder ? "" : "__unset__")}
      onValueChange={value => change({[key]: value === "__unset__" ? "" : value})}/></div>;
  const jobs = props.jobs.filter(job => job.label.includes(jobQuery.trim()));
  const note = <Input label={evidence ? "核实依据 *" : "备注"} name="reason" value={v.reason} maxLength={250}
    placeholder={evidence ? "填写核实依据" : "选填"} onChange={ev => change({reason: ev.target.value})}/>;
  return <Dialog open={open} onOpenChange={next => { if (!next) dismiss(); }}>
    <DialogContent title={props.create ? "新增员工" : "编辑账号"} className="arc-workbench-theme staff-editor" closeLabel="关闭编辑窗口"
      onOpenAutoFocus={ev => { ev.preventDefault(); focus(props.focus || "name"); }}
      onCloseAutoFocus={ev => { ev.preventDefault(); if (closing.current) queueMicrotask(props.onClose); }}
      onEscapeKeyDown={ev => {
        if (form.current?.querySelector('input[aria-expanded="true"]')) ev.preventDefault();
        else if (discard) { ev.preventDefault(); setDiscard(false); }
      }}>
      <div className="np-summary">
        <PortraitButton id={props.ids[0]||"new"} name={v.name} size={64} start={portraitOpen}
          disabled={pending} onDismiss={()=>startPortrait(false)} value={v.portrait??props.thumbnail}
          onRead={v.portrait===undefined && props.thumbnail ? props.onRead:undefined}
          onChange={portrait=>change({portrait})}/>
        <div><strong>{v.name.trim()||"新员工"}{v.number && <span className="np-number">{v.number}</span>}</strong>
          <span className="np-post">{[props.departments.find(d=>d.value===v.department)?.label,props.jobs.find(j=>j.value===v.job)?.label]
            .filter(Boolean).map((item,i)=><span key={i}>{item}</span>)}
            {!v.department&&!v.job&&"完善员工资料"}</span></div>
        {!props.create && <button type="button" className="np-link" disabled={pending||dirty}
          title={dirty?"请先保存资料":"在权限管理中编辑"} onClick={props.onPermissions}>管理权限</button>}
      </div>
      <form ref={form} autoComplete="off" onSubmit={ev => { ev.preventDefault(); void save(); }}>
        <fieldset disabled={pending} className="staff-fields">
          <Input label="姓名 *" name="name" value={v.name} placeholder="员工姓名" maxLength={60}
            onChange={ev => change({name: ev.target.value})}/>
          <Input label="正式工号" name="number" error={numberIssue||undefined} value={v.number} placeholder="确认后用作登录名" maxLength={32}
            onChange={ev => change({number: ev.target.value})}/>
          {pick("department","所属部门 *",props.departments,"选择部门")}
          {pick("job","主岗位",[blank("暂未指定"), ...props.jobs])}
          <Input label="联系方式" name="contact" value={v.contact} maxLength={100} placeholder="选填"
            onChange={ev => change({contact: ev.target.value})}/>
          {pick("status","在职状态", choices(["在职","停用","离职"]))}
          <div data-field="manager"><Combobox label="直属主管" name="manager" placeholder="搜索姓名或工号"
            emptyMessage="没有匹配的主管" options={props.managers} value={v.manager}
            onValueChange={manager => change({manager})}/></div>
          {pick("team","办理组",[blank("继承部门办理组"), ...choices(props.teams)])}
        </fieldset>
        <details className="staff-extra" open={props.focus === "review" || undefined}>
          <summary><ChevronRight size={15}/>兼岗、复核与备注</summary>
          <fieldset disabled={pending} className="staff-fields">
            {pick("review","复核状态",choices(initial.review === "暂无复核记录" ?
              ["暂无复核记录","待复核","已复核"] : ["待复核","已复核"]))}
            {!evidence && note}
          </fieldset>
          <div className="staff-job-search"><SearchField label="兼任岗位" value={jobQuery}
            onValueChange={searchJobs} placeholder="查找兼任岗位" clearLabel="清空岗位搜索"/></div>
          <div className="staff-jobs">{jobs.length ? jobs.map(j =>
            <label key={j.value}><input type="checkbox" name="extra" disabled={pending || j.value === v.job && !v.extra.includes(j.value)}
              value={j.value} checked={v.extra.includes(j.value)} onChange={ev => change({extra: ev.target.checked ?
                [...v.extra, j.value] : v.extra.filter(k => k !== j.value)})}/>{j.label}</label>) : "没有匹配的岗位"}</div>
        </details>
        {evidence && <div className="staff-evidence">{note}</div>}
        <footer>
          {error || message ? <div role={error ? "alert" : "status"} className="staff-warning">{error || message}</div> : null}
          {discard ? <div className="staff-end"><span role="alert">有未保存的修改</span>
            <Button type="button" variant="secondary" onClick={() => setDiscard(false)}>继续编辑</Button>
            <Button type="button" variant="danger" onClick={leave}>放弃修改</Button></div> :
            <div className="staff-end"><span><LockKeyhole size={14}/>个人登录{props.accountStatus || "未开通"}</span>
              <Button type="button" variant="secondary" disabled={pending} onClick={dismiss}>取消</Button>
              {stale ? <Button type="button" variant="danger" onClick={props.onReload}>放弃修改并刷新</Button> :
                <Button type="submit" loading={pending} disabled={!props.create && !dirty}>{pending ? "保存中" : "保存"}</Button>}
            </div>}
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}

export function mountStaffEditor(node: HTMLElement, props: Editor) {
  const root = createRoot(node);
  root.render(<AccountEditor {...props}/>);
  return () => root.unmount();
}

export function mountStaffSearch(node: HTMLElement, initial: string, onSearch: (q: string) => void) {
  function Search() {
    const [value, setValue] = useState(initial);
    return <SearchField name="aaSearch" label="搜索员工" value={value} placeholder="搜索姓名、工号或岗位"
      clearLabel="清空搜索" autoComplete="off" onValueChange={q => { setValue(q); onSearch(q); }}/>;
  }
  const root = createRoot(node);
  root.render(<Search/>);
  return () => root.unmount();
}
