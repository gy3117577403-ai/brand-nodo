/** The server mounts each test seat separately. A role change in one tab never affects another. */
export type TrialContext = {
  seat: string;
  seats: Record<string, string>;
  prefix: string;
  operator: string;
};

export const trialPrefix = typeof document === "undefined" ? "" : document.documentElement?.dataset?.trialPrefix || "";

export function workspaceUrl(path: string) {
  if (!trialPrefix) return path;
  const url = new URL(path, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith("/flow-trial/")) return path;
  url.pathname = trialPrefix + url.pathname;
  return url.href;
}

export function workspaceTransport(send: typeof fetch): typeof fetch {
  if (!trialPrefix) return send;
  return (input, init) => {
    const source = input instanceof Request ? input.url : String(input);
    const url = workspaceUrl(source);
    return send(url === source ? input : input instanceof Request ? new Request(url, input) : url, init);
  };
}
