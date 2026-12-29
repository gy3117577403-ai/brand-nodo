import { useEffect, useState, type FormEvent } from "react";
import { Avatar } from "./portrait";
import { ArrowRight, Check } from "lucide-react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { pendingAccountSwitchDrafts } from "./preview-account-drafts";
import type { TrialContext } from "./trial-route";
import "./preview-account-switch.css";

type Identity = { id: string; role: string; number?: string; canReviewQuotes?: boolean; messages?: boolean; previewAccountSwitch?: boolean;
  flowTrial?: TrialContext; flowTrialAvailable?: boolean };
type Account = Identity & {
  number: string; name: string; current: boolean;
  direct?: boolean; verified?: boolean;
};

function needsPassword(account: Account) {
  return !account.direct && !account.verified;
}

const endpoint = "/api/workspace/preview-accounts";
const roles: Record<string, string> = { admin: "管理员", sales: "销售", engineering: "技术", costing: "核算" };
const returnPages = new Set(["/", "/project-workbench.html", "/costing", "/costing-inbox.html"]);

export function accountCaption(account: Identity) {
  const job = account.role === "sales" && account.canReviewQuotes ? "销售主管" : roles[account.role] || "当前账号";
  return account.number ? account.number + " · " + job : job;
}

export function workspaceLogin(): Identity | null {
  const element = document.getElementById("nodo-account");
  return element?.textContent ? JSON.parse(element.textContent) : null;
}

function destination(from: string, next: Identity) {
  try {
    sessionStorage.setItem("nodo.preview.return." + from, location.href);
    const saved = sessionStorage.getItem("nodo.preview.return." + next.id);
    if (saved) {
      const address = new URL(saved);
      if (address.origin === location.origin && returnPages.has(address.pathname)) return address.href;
    }
  } catch {
    // A browser without session storage can still switch to the account home.
  }
  return next.role === "costing" ? "/costing" : "/";
}

export function PreviewAccountSwitch({ open, onOpenChange, ownerId }: {
  open: boolean; onOpenChange: (open: boolean) => void; ownerId: string;
}) {
  const [rows, setRows] = useState<Account[] | null>(null);
  const [selected, setSelected] = useState<Account | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveDraft, setSaveDraft] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setRows(null);
    setSelected(null);
    setPassword("");
    setError("");
    void fetch(endpoint, { signal: abort.signal, cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "无法读取账号。");
      if (!abort.signal.aborted) setRows(data.accounts);
    }).catch(cause => {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "无法读取账号。");
    });
    return () => abort.abort();
  }, [open]);

  async function switchTo(target: Account, credential = "", save = false) {
    setBusy(true);
    setError("");
    try {
      const drafts = pendingAccountSwitchDrafts();
      if (drafts.length && !save) {
        setSelected(target);
        setSaveDraft(true);
        return;
      }
      for (const draft of drafts) {
        if (!await draft.save()) throw new Error("草稿暂存失败，请处理页面上的提示后再切换。");
      }
      const body = new URLSearchParams({ number: target.number });
      if (needsPassword(target)) body.set("password", credential);
      const response = await fetch(endpoint, { method: "POST", body });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 403 && !target.direct && !credential) {
          setSelected({ ...target, verified: false });
          setSaveDraft(false);
          return;
        }
        throw new Error(data.error || "切换账号失败。");
      }
      const targetUrl = new URL(destination(ownerId, data), location.href);
      // The server has changed identity. Never animate or retain the previous workspace on screen.
      document.documentElement.setAttribute("data-account-leaving", "");
      if (targetUrl.pathname === location.pathname && targetUrl.search === location.search) {
        // Changing only the anchor would keep the previous account's document alive.
        history.replaceState(null, "", targetUrl);
        location.reload();
      } else {
        location.replace(targetUrl.href);
      }
    } catch (cause) {
      document.documentElement.removeAttribute("data-account-leaving");
      setError(cause instanceof Error ? cause.message : "切换账号失败。");
    } finally {
      setBusy(false);
    }
  }

  function select(target: Account) {
    setError("");
    setPassword("");
    const hasDraft = pendingAccountSwitchDrafts().length > 0;
    if (hasDraft || needsPassword(target)) {
      setSaveDraft(hasDraft);
      setSelected(target);
    } else {
      void switchTo(target);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selected && !busy) void switchTo(selected, password, saveDraft);
  }

  return <Dialog open={open} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
    <DialogContent title="切换账号" className="arc-workbench-theme preview-account-dialog"
      closeLabel="关闭切换账号" onCloseAutoFocus={event => {
        event.preventDefault();
        document.querySelector<HTMLButtonElement>("#workspace-account button")?.focus();
      }}>
      {selected ? <form className="preview-account-form" onSubmit={submit}>
        <div className="preview-account-target">
          <Avatar id={selected.id} name={selected.name}/><strong>{selected.name}</strong><span>{selected.number}</span>
        </div>
        {saveDraft && <p>当前草稿有未保存的修改，保存后即可切换。</p>}
        {needsPassword(selected) && <label>账号密码
          <input type="password" autoComplete="current-password" required autoFocus value={password}
            onChange={event => setPassword(event.target.value)} />
        </label>}
        <div className="preview-account-actions">
          <button type="button" disabled={busy} onClick={() => { setSelected(null); setPassword(""); setError(""); }}>取消</button>
          <button type="submit" disabled={busy} className="preview-account-primary">
            {busy ? "正在切换…" : saveDraft ? "保存草稿并切换" : "登录并切换"}
          </button>
        </div>
      </form> : <div className="preview-account-list" aria-busy={busy || rows === null && !error}>
        {!rows && !error && <p role="status">正在读取账号…</p>}
        {rows?.map(row => <button key={row.id} type="button" className="preview-account-option"
          aria-current={row.current ? "true" : undefined} disabled={row.current || busy} onClick={() => select(row)}>
          <Avatar id={row.id} name={row.name} size={34}/>
          <span className="preview-account-label">
            <strong>{row.name}</strong><span>{accountCaption(row)}</span>
          </span>
          {row.current && <Check size={16} aria-label="当前账号" />}
          {!row.current && row.direct && <ArrowRight size={16} aria-hidden />}
          {!row.current && !row.direct && <span>{row.verified ? "已验证" : "需验证"}</span>}
        </button>)}
      </div>}
      {error && <p className="preview-account-error" role="alert">{error}</p>}
    </DialogContent>
  </Dialog>;
}
