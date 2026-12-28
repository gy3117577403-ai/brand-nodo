import { useCallback, useState } from "react";

export function reportSalesError(message: string) {
  if (message) window.dispatchEvent(new CustomEvent("nodo:sales-error", { detail: message }));
}

export function useSalesError() {
  const [error, store] = useState("");
  const update = useCallback((message: string) => {
    store(message);
    reportSalesError(message);
  }, []);
  return [error, update] as const;
}
