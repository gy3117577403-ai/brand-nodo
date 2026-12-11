import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { saveModelDraft, type CabinetDraft, type CabinetDraftBase, type SavedCabinetDraft } from "./engineering-api";
import { explain } from "./selection-api";
import { registerAccountSwitchDraft } from "./preview-account-drafts";

type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "failed";

export function useCabinetDraft(id: string, incoming?: SavedCabinetDraft) {
  const [value, setValue] = useState<CabinetDraft | null>(null);
  const [base, setBase] = useState<CabinetDraftBase>();
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState("");
  const [editCount, recordEdit] = useState(0);
  const edit = useRef({ value: null as CabinetDraft | null, base: undefined as CabinetDraftBase | undefined, count: 0 });
  const saved = useRef({ version: -1, count: 0 });
  const writes = useRef<Promise<number | null>>(Promise.resolve(null));

  useEffect(() => {
    if (!incoming || incoming.version <= saved.current.version || edit.current.count !== saved.current.count) return;
    saved.current.version = incoming.version;
    edit.current = { ...edit.current, value: incoming.value, base: incoming.base };
    setValue(incoming.value);
    setBase(incoming.base);
    setStatus(incoming.value ? "saved" : "idle");
    setError("");
  }, [incoming]);

  const setDraft = useCallback((update: SetStateAction<CabinetDraft | null>, nextBase?: CabinetDraftBase) => {
    const previous = edit.current;
    const next = typeof update === "function" ? update(previous.value) : update;
    if (previous.value === next) return;
    const count = previous.count + 1;
    edit.current = { value: next, base: nextBase ?? previous.base, count };
    setValue(next);
    setBase(edit.current.base);
    setStatus("dirty");
    setError("");
    recordEdit(count);
  }, []);

  const flush = useCallback(() => {
    const pending = writes.current.then(async () => {
      const target = edit.current;
      if (target.count === saved.current.count) return saved.current.version;
      if (!target.base) return null;
      setStatus("saving");
      try {
        const result = await saveModelDraft(id, saved.current.version, target.base, target.value);
        saved.current = { version: result.version, count: target.count };
        if (target.count === edit.current.count) {
          setStatus(target.value ? "saved" : "idle");
          setError("");
        }
        return result.version;
      } catch (cause) {
        setStatus("failed");
        setError(explain(cause));
        return null;
      }
    });
    writes.current = pending;
    return pending;
  }, [id]);

  useEffect(() => {
    if (editCount === saved.current.count) return;
    const timer = window.setTimeout(() => { void flush(); }, 450);
    return () => window.clearTimeout(timer);
  }, [editCount, flush]);

  useEffect(() => () => {
    if (edit.current.count !== saved.current.count) void flush();
  }, [flush]);

  useEffect(() => registerAccountSwitchDraft({
    pending: () => edit.current.count !== saved.current.count,
    save: async () => await flush() !== null,
  }), [flush]);

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (edit.current.count === saved.current.count) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);

  function clearAfterSubmit() {
    edit.current.value = null;
    saved.current.count = edit.current.count;
    setValue(null);
    setStatus("idle");
    setError("");
  }

  return { draft: value, base, version: saved.current.version, status, error, setDraft, flush, clearAfterSubmit };
}
