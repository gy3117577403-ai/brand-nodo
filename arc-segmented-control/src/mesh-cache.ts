import { onSnapshotClear } from "./workspace-snapshot";

type Result<T> = { mesh: T; bytes: number };
type Download<T> = { controller: AbortController; readers: number; promise: Promise<Result<T>> };

// Decoded JSON, local to this signed-in tab. Never measure a gzip body by its
// Content-Length. Each caller owns its subscription, not the shared fetch.
export function meshCache<T>(limit: number, budget: number) {
  const ready = new Map<string, Result<T>>();
  const pending = new Map<string, Download<T>>();
  onSnapshotClear(() => {
    ready.clear();
    pending.clear(); // A previous session's pending result cannot repopulate this cache.
  });

  return async function read(key: string, signal: AbortSignal, load: (signal: AbortSignal) => Promise<Result<T>>) {
    signal.throwIfAborted();
    const cached = ready.get(key);
    if (cached) {
      ready.delete(key);
      ready.set(key, cached);
      return cached.mesh;
    }
    let flight = pending.get(key);
    if (!flight) {
      const controller = new AbortController();
      const promise = load(controller.signal).then(result => {
        if (pending.get(key)?.controller === controller && result.bytes > 0 && result.bytes <= budget) {
          ready.set(key, result);
          let total = 0;
          for (const item of ready.values()) total += item.bytes;
          for (const [old, item] of ready) {
            if (total <= budget && ready.size <= limit) break;
            total -= item.bytes;
            ready.delete(old);
          }
        }
        return result;
      }).finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key);
      });
      flight = { controller, readers: 0, promise };
      pending.set(key, flight);
    }

    const current = flight;
    current.readers++;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        reject(signal.reason);
        current.readers--;
        // React can replace an effect with one that still needs this part.
        queueMicrotask(() => {
          if (current.readers || pending.get(key) !== current) return;
          pending.delete(key);
          current.controller.abort();
        });
      };
      signal.addEventListener("abort", abort, { once: true });
      current.promise.then(value => resolve(value.mesh), reject).finally(() => {
        signal.removeEventListener("abort", abort);
        if (!signal.aborted) current.readers--;
      });
    });
  };
}
