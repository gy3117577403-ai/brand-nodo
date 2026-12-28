import { newRecordId } from "./record-id";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, PanelsTopLeft, PanelTop, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { RadioCards } from "./arc/radio-cards/radio-cards";
import { SearchField } from "./arc/search-field/search-field";
import { Select } from "./arc/select/select";
import { createLocalModelProject, deleteLocalModelProject, getModelProjects,
  type CabinetModel, type ModelProject, type NewModelProject } from "./engineering-api";
import { explain } from "./selection-api";
import "./engineering-project-picker.css";

const projectGroups = [{ key: "sales", label: "销售交接" }, { key: "local", label: "本地工程" }] as const;
const cabinetChoices = [
  { value: "AE-101", label: "AE-101", description: "单开门", icon: <PanelTop aria-hidden="true" size={19} /> },
  { value: "AE-202", label: "AE-202", description: "双开门", icon: <PanelsTopLeft aria-hidden="true" size={19} /> },
];
const doorChoices = [
  { value: "left", label: "左开门", description: "左铰链" },
  { value: "right", label: "右开门", description: "右铰链" },
];
const twoColumns = { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" };
const defaultSizes = {
  "AE-101": { width: "600", height: "800", depth: "250" },
  "AE-202": { width: "1000", height: "800", depth: "300" },
};
const sizes = [["width", "宽"], ["height", "高"], ["depth", "深"]] as const;
const materials = [
  { value: "SECC", label: "镀锌板 · SECC" }, { value: "SPCC", label: "冷轧板 · SPCC" },
  { value: "SUS304", label: "不锈钢板 · SUS304" },
];

export const engineeringSelectPopup = "arc-workbench-theme eng-theme eng-select-popup";

export function LocalProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (project: ModelProject) => void }) {
  const [data, set] = useState<NewModelProject>(() => ({
    id: newRecordId(), name: "", model: "AE-101", doorHinge: "", dimensions: defaultSizes["AE-101"],
    material: "SECC", thickness: "1.5",
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = Boolean(data.name.trim() && (data.model === "AE-202" || data.doorHinge)
    && Object.values(data.dimensions).every(value => Number(value) >= 1 && Number(value) <= 10000)
    && Number(data.thickness) >= .8 && Number(data.thickness) <= 2);

  function changeModel(model: CabinetModel) {
    set(before => ({
      ...before, model, doorHinge: "",
      dimensions: before.dimensions === defaultSizes[before.model] ? defaultSizes[model] : before.dimensions,
    }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const opened = await createLocalModelProject(data);
      onCreated(opened.project);
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog eng-create-project"
      title="新建本地工程" closeLabel="关闭新建本地工程">
      <form onSubmit={submit} className="eng-create-project-form">
        <Input label="工程名称" placeholder="例如 配电柜结构验证" required maxLength={80}
          value={data.name} onChange={event => set({ ...data, name: event.target.value })} />
        <div className="eng-project-field">
          <span id="local-cabinet-family">柜型</span>
          <RadioCards aria-labelledby="local-cabinet-family" options={cabinetChoices} value={data.model}
            style={twoColumns} onValueChange={value => changeModel(value as CabinetModel)} />
        </div>
        {data.model === "AE-101" && <div className="eng-project-field">
          <span id="local-cabinet-hinge">单开门方向 <small>正对柜门</small></span>
          <RadioCards className="eng-project-hinges" aria-labelledby="local-cabinet-hinge" style={twoColumns}
            options={doorChoices} value={data.doorHinge || null}
            onValueChange={value => set({ ...data, doorHinge: value as NewModelProject["doorHinge"] })} />
        </div>}
        <div className="eng-project-field">
          <span>外形尺寸 <small>mm</small></span>
          <div className="eng-project-size-fields">
            {sizes.map(([key, name]) => <Input key={key} label={name} type="number" min={1} max={10000}
              step="any" value={data.dimensions[key]}
              onChange={event => set({ ...data, dimensions: { ...data.dimensions, [key]: event.target.value } })} />)}
          </div>
        </div>
        <div className="eng-project-material-fields">
          <Select label="柜体材质" options={materials} value={data.material} popupClassName={engineeringSelectPopup}
            onValueChange={material => set({ ...data, material })} />
          <Input label="板厚（mm）" type="number" min={.8} max={2} step="any" value={data.thickness}
            onChange={event => set({ ...data, thickness: event.target.value })} />
        </div>
        <p className="eng-config-note">围板、顶底板、门板和加强件默认使用柜体材质。安装板默认用镀锌板，可在工程中单独调整。</p>
        {error && <p className="eng-config-error" role="alert">{error}</p>}
        <div className="eng-config-dialog-actions">
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onClose}>取消</Button>
          <Button type="submit" variant="primary" className="eng-primary-action" disabled={!valid || busy} loading={busy}>创建工程</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function LocalProjectDeleteDialog({ project, onClose, onDeleted }: {
  project: ModelProject; onClose: () => void; onDeleted: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await deleteLocalModelProject(project.id);
      onDeleted();
    } catch (cause) {
      setError(explain(cause));
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog eng-delete-project"
      title="删除本地工程" closeLabel="关闭删除确认"
      description={`「${project.name}」的草稿、三维修订和取量将一并删除。此操作无法撤销。`}
      onOpenAutoFocus={event => { event.preventDefault(); cancel.current?.focus(); }}
      onCloseAutoFocus={event => event.preventDefault()}>
      {error && <p className="eng-config-error" role="alert">{error}</p>}
      <div className="eng-config-dialog-actions">
        <Button ref={cancel} type="button" variant="secondary" size="sm" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="button" variant="danger" size="sm" disabled={busy} loading={busy}
          onClick={() => void remove()}>删除工程</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

export function ProjectPicker({ current, disabled = false, onPick, beforeCreate, onDeleted }: {
  current?: ModelProject; disabled?: boolean;
  onPick: (project: ModelProject) => void;
  beforeCreate?: () => Promise<boolean>;
  onDeleted: (id: string) => void;
}) {
  const identifier = useId();
  const listId = identifier + "-projects";
  const search = useRef<HTMLInputElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ModelProject | null>(null);
  const [checking, setChecking] = useState(false);
  const [projects, setProjects] = useState<{ sales: ModelProject[]; local: ModelProject[] } | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    void getModelProjects(request.signal).then(
      value => { if (!request.signal.aborted) { setProjects(value); setError(""); } },
      cause => { if (!request.signal.aborted) setError(explain(cause)); },
    );
    return () => request.abort();
  }, [open, attempt]);

  const term = query.trim().toLocaleLowerCase();
  const groups = projectGroups.map(group => ({
    ...group,
    entries: (projects?.[group.key] ?? []).filter(project =>
      (project.name + " " + project.detail).toLocaleLowerCase().includes(term)),
  }));
  const entries = groups.flatMap(group => group.entries);
  const activeId = active && entries.some(project => project.id === active) ? active : null;
  const title = !current ? "选择工程" : !current.detail || current.name === current.detail || current.name.startsWith(current.detail + " ")
    ? current.name : current.name + " · " + current.detail;

  function pick(project: ModelProject) {
    setOpen(false);
    if (project.id !== current?.id) onPick(project);
  }

  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (!entries.length || event.nativeEvent.isComposing) return;
    const position = entries.findIndex(project => project.id === activeId);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = position < 0 ? (step === 1 ? 0 : entries.length - 1) : (position + step + entries.length) % entries.length;
      const next = entries[index];
      setActive(next.id);
      document.getElementById(identifier + next.id)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(entries[position < 0 ? 0 : position]);
    }
  }

  async function create() {
    setChecking(true);
    if (!beforeCreate || await beforeCreate()) {
      setOpen(false);
      setCreating(true);
    }
    setChecking(false);
  }

  return <div className="eng-project-picker">
    <Popover.Root open={open} onOpenChange={value => {
      setOpen(value);
      if (value) { setQuery(""); setActive(null); setError(""); }
    }}>
      <Popover.Trigger asChild>
        <button type="button" className="eng-cabinet-control eng-project-trigger" aria-label="工程选择"
          title={title} disabled={disabled || checking}>
          <span>{title}</span><ChevronDown size={15} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="arc-workbench-theme eng-theme eng-project-menu" align="start" sideOffset={6}
          collisionPadding={10} aria-label="切换工程" onOpenAutoFocus={event => { event.preventDefault(); search.current?.focus(); }}
          onCloseAutoFocus={event => { if (deleting) event.preventDefault(); }}>
          <SearchField ref={search} label="搜索工程" placeholder="搜索单号、明细或型号" clearLabel="清除工程搜索"
            role="combobox" aria-controls={listId} aria-expanded="true" aria-haspopup="grid"
            aria-activedescendant={activeId ? identifier + activeId : undefined}
            value={query} onValueChange={value => { setQuery(value); setActive(null); }} onKeyDown={key} />
          {error ? <div className="eng-project-menu-message" role="status">
            <span>{error}</span><Button type="button" size="sm" variant="secondary" onClick={() => retry(value => value + 1)}>重新读取</Button>
          </div> : projects ? entries.length ? <div id={listId} className="eng-project-options" role="grid" aria-label="可切换的工程">
            {groups.filter(group => group.entries.length).map(group => <div key={group.key} role="rowgroup" aria-label={group.label}>
              <div className="eng-project-group-title" aria-hidden="true">{group.label}</div>
              {group.entries.map(project => <div role="row" key={project.id} id={identifier + project.id}
                aria-selected={project.id === current?.id} data-active={project.id === activeId || undefined}
                className="eng-project-row">
                <div role="gridcell" className="eng-project-select-cell" aria-colspan={group.key === "sales" ? 2 : undefined}>
                  <button type="button" className="eng-project-option" onClick={() => pick(project)}>
                    <span><strong>{project.name}</strong><small>{project.detail}</small></span>
                    <span className="eng-project-option-status">{project.status && <small>{project.status}</small>}
                      {project.id === current?.id && <Check size={14} aria-hidden="true" />}</span>
                  </button>
                </div>
                {group.key === "local" && !project.orderNumber && <div role="gridcell">
                  <Button variant="ghost" type="button" size="sm" className="eng-project-delete"
                    aria-label={"删除本地工程 " + project.name} title="删除工程" disabled={disabled || checking}
                    onClick={() => { setDeleting(project); setOpen(false); }}>
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                </div>}
              </div>)}
            </div>)}
          </div> : <p className="eng-project-menu-message" role="status">{term ? "没有匹配的工程" : "暂无可打开的工程"}</p>
            : <p className="eng-project-menu-message" role="status">正在读取工程…</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    <Button ref={createButton} variant="secondary" type="button" size="sm" className="eng-project-new" disabled={disabled || checking}
      onClick={() => void create()}><Plus size={15} aria-hidden="true" />新建本地</Button>
    {creating && <LocalProjectDialog onClose={() => { setCreating(false); requestAnimationFrame(() => createButton.current?.focus()); }}
      onCreated={project => { setCreating(false); onPick(project); }} />}
    {deleting && <LocalProjectDeleteDialog project={deleting}
      onClose={() => { setDeleting(null); setOpen(true); }}
      onDeleted={() => {
        const id = deleting.id;
        setProjects(value => value && { ...value, local: value.local.filter(project => project.id !== id) });
        setDeleting(null);
        if (current?.id !== id) setOpen(true);
        onDeleted(id);
      }} />}
  </div>;
}
