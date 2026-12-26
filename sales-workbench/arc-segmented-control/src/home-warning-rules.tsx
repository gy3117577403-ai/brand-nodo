import { useState, type FormEvent } from "react";
import { Button } from "./arc/button/button";
import { DialogContent } from "./arc/dialog/dialog";
import { readWarningRule, salesWarningThreshold, saveSalesWarningThreshold, validWarningThreshold, warningRules,
  type WarningRuleKey, type WarningThreshold } from "./sales-warning-rules";
import "./home-warning-rules.css";

const ruleGroups: { label: string; keys: WarningRuleKey[] }[] = [
  { label: "销售", keys: ["quote", "sent", "hold", "complaint", "approval"] },
  { label: "生产看板", keys: ["won", "drawing", "schedule", "materials", "production", "warehouse"] },
  { label: "交付结算", keys: ["shipment", "invoice"] },
  { label: "商机线索", keys: ["lead", "bid"] },
];

const approvalHours = warningRules.approval.duration;
// Saved approval settings use hours before the deadline. The form uses hours since submission.
function convertYellowHours(key: WarningRuleKey, value: number) {
  return key === "approval" ? approvalHours - value : value;
}

function approvalYellowText(leadHours: number) {
  return leadHours ? "等待满 " + convertYellowHours("approval", leadHours) + " 小时亮黄" : "到期直接亮红";
}

function summary(key: WarningRuleKey, value: WarningThreshold) {
  if (key === "approval") return value.yellow
    ? approvalYellowText(value.yellow) + "，满 " + approvalHours + " 小时亮红"
    : "满 " + approvalHours + " 小时直接亮红";
  const rule = readWarningRule(key);
  if (rule.mode === "sla") {
    const unit = rule.unit === "hour" ? "小时" : "天";
    return rule.duration + " " + unit + "内办理，" + (value.yellow
      ? "提前 " + value.yellow + " " + unit + "亮黄" : "无提前提醒");
  }
  if (rule.mode === "date") return "提前 " + value.yellow + " 天亮黄";
  if (rule.mode === "buffer") return "开工前 0–" + value.yellow + " 天亮黄";
  if (rule.mode === "review") return "超过 " + value.yellow + " 天提醒复查";
  return "超过 " + value.yellow + " 天亮黄" + (value.red === undefined ? "" : "，超过 " + value.red + " 天亮红");
}

type WarningStep = { tone: "near" | "late" | "clear"; label: string; value?: string; text?: string };

function preview(key: WarningRuleKey, yellow: number, red?: number): WarningStep[] {
  const rule = readWarningRule(key);
  const days = Number.isInteger(yellow) && yellow >= 0 && yellow <= 90 ? String(yellow) : "—";
  const end = { tone: "clear", label: "解除", text: rule.end } as const;
  if (rule.mode === "sla") {
    const unit = rule.unit === "hour" ? "小时" : "天";
    const valid = validWarningThreshold(rule, { yellow });
    const yellowPreview = key === "approval" ? approvalYellowText(yellow)
      : yellow ? "提前 " + yellow + " " + unit + "提醒" : "无提前提醒";
    return [
      { tone: "near", label: "临期", value: valid ? yellowPreview : "—" },
      { tone: "late", label: "逾期", value: "满 " + rule.duration + " " + unit, text: rule.late },
      end,
    ];
  }
  if (rule.mode === "date") {
    const date = Number.isNaN(Number(days)) ? "—" : new Date(Date.UTC(2026, 11, 26 - yellow)).toISOString().slice(5, 10).replace("-", "/");
    return [
      { tone: "near", label: "临期", value: key === "production" && yellow === 0 ? "无提前提醒" : date + " 起" },
      { tone: "late", label: key === "production" ? "今日到期" : "逾期",
        value: key === "production" ? "12/26 当天" : key === "bid" ? "12/26 截标时" : "12/27 起", text: rule.late },
      end,
    ];
  }
  if (rule.mode === "review") return [{ tone: "near", label: "复查", value: "搁置超过 " + days + " 天" }, end];
  const limit = red !== undefined && Number.isInteger(red) && red > yellow && red <= 180 ? String(red) : "—";
  const warning = rule.mode === "buffer" ? "开工前 0–" + days + " 天" : "超过 " + days + " 天";
  return [{ tone: "near", label: "临期", value: warning, text: rule.mode === "schedule" ? "设计完成后仍未排产" : undefined },
    { tone: "late", label: rule.mode === "buffer" ? "齐套阻工" : "逾期",
      value: rule.mode === "age" ? "超过 " + limit + " 天" : undefined, text: rule.late }, end];
}

export function HomeWarningRules({ onClose, returnFocus }: { onClose: () => void; returnFocus: () => void }) {
  const [key, setKey] = useState<WarningRuleKey>("drawing");
  const [draft, setDraft] = useState<WarningThreshold | undefined>(() => salesWarningThreshold("drawing"));
  const [error, setError] = useState("");
  const rule = readWarningRule(key);
  const effective = salesWarningThreshold(key);
  const unit = rule.unit === "hour" ? "小时" : "天";

  function changeRule(next: WarningRuleKey) {
    setKey(next);
    setDraft(salesWarningThreshold(next));
    setError("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !validWarningThreshold(rule, draft)) {
      setError(key === "approval" ? "请填写 0 到 " + approvalHours + " 之间的整数小时。"
        : rule.mode === "sla" ? "提前提醒时间不能超过处理时限。" : "请填写有效天数，红色阈值须大于黄色阈值。");
      return;
    }
    if (!saveSalesWarningThreshold(key, draft)) {
      setError("当前浏览器无法保存规则，请检查网站存储设置。");
      return;
    }
    onClose();
  }

  return <DialogContent title="预警规则" closeLabel="关闭" className="arc-workbench-theme home-warning-dialog"
    aria-describedby={undefined} onCloseAutoFocus={event => {
      event.preventDefault();
      returnFocus();
    }}>
    <form onSubmit={save} className="home-warning-form">
      <div className="home-warning-body">
        <div className="home-warning-scope">
          <label>适用环节<select value={key} onChange={event => changeRule(event.target.value as WarningRuleKey)}>
            {ruleGroups.map(group => <optgroup key={group.label} label={group.label}>
              {group.keys.map(id => <option value={id} key={id}>{readWarningRule(id).label}</option>)}
            </optgroup>)}
          </select></label>
          <dl><dt>计时依据</dt><dd>{rule.basis}</dd></dl>
        </div>
        {draft && effective && <div className="home-warning-thresholds" data-single={rule.red === undefined || undefined}>
          <div className="home-warning-fields">
            <label>{key === "approval" ? "等待超过几小时亮黄"
              : rule.mode === "sla" ? "提前几" + unit + "亮黄"
              : rule.mode === "date" ? "提前几天亮黄" : rule.mode === "review" ? "超过几天提醒复查"
              : rule.mode === "buffer" ? "距开工几天内亮黄" : "超过几天亮黄"}
              <span><input type="number" required min={0} max={rule.duration ?? 90}
                value={Number.isNaN(draft.yellow) ? "" : convertYellowHours(key, draft.yellow)}
                onChange={event => setDraft({ ...draft, yellow: convertYellowHours(key, event.currentTarget.valueAsNumber) })} /><span aria-hidden="true">{unit}</span></span>
            </label>
            {rule.red !== undefined && <label>超过几天亮红
              <span><input type="number" required min={1} max={180} value={Number.isNaN(draft.red) ? "" : draft.red}
                onChange={event => setDraft({ ...draft, red: event.currentTarget.valueAsNumber })} /><span aria-hidden="true">天</span></span>
            </label>}
          </div>
          <div className="home-warning-values">
            <span>{rule.suggested ? "建议默认" : "规范默认"} <strong>{summary(key, { yellow: rule.yellow!, red: rule.red })}</strong></span>
            <span>当前生效 <strong>{summary(key, effective)}</strong></span>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>}
        {draft && <>
          <div className="home-warning-preview"><h3>触发预览</h3>{rule.mode === "date" && <span>示例 · 期限 12/26</span>}</div>
          <ol className="home-warning-timeline" aria-live="polite">
            {preview(key, draft.yellow, draft.red).map(step => <li key={step.tone} data-tone={step.tone}>
              <span>{step.label}</span>{step.value && <strong>{step.value}</strong>}
              {step.text && <p>{step.text}</p>}
            </li>)}
          </ol>
        </>}
        {rule.note && <p className="home-warning-note">{rule.note}</p>}
      </div>
      <footer className="home-warning-footer">
        <Button type="button" variant="secondary" onClick={onClose}>{draft ? "取消" : "关闭"}</Button>
        {draft && <Button type="submit">保存规则</Button>}
      </footer>
    </form>
  </DialogContent>;
}
