import { useEffect, useState } from "react";
import { materialRequest, type ModelContext } from "./price-library-api";
import { materialsChanged } from "./material-management";

// Only edits are checked against current applicability. Historical views keep their snapshots.
export function useCompatibility(context: ModelContext, items: { id: string }[], editing: boolean) {
  const { model, series } = context;
  const key = JSON.stringify(items.map(item => item.id));
  const [result, setResult] = useState<{ invalid: string[]; error?: string }>({ invalid: [] });
  useEffect(() => {
    const ids = JSON.parse(key) as string[];
    if (!editing || !ids.length || (!model && !series)) {
      setResult({ invalid: [] });
      return;
    }
    let request: AbortController | undefined;
    function check() {
      request?.abort();
      const { signal } = request = new AbortController();
      materialRequest<{ invalid: string[] }>("check", { model, series, ids }, signal).then(
        value => { if (!signal.aborted) setResult(value); },
        () => { if (!signal.aborted) setResult({ invalid: [], error: "未能核对适用柜型，提交时将重新检查。" }); },
      );
    }
    check();
    window.addEventListener(materialsChanged, check);
    window.addEventListener("focus", check);
    return () => {
      request?.abort();
      window.removeEventListener(materialsChanged, check);
      window.removeEventListener("focus", check);
    };
  }, [key, model, series, editing]);
  return result;
}
