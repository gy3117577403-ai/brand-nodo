import type { MeshData } from "./fitting-layout";
import { assetUrl, type PriceRecord } from "./price-library-api";
import { meshCache } from "./mesh-cache";

type Material = Pick<PriceRecord, "id" | "meshUrl" | "version" | "fitting" | "modelHistory">
  & Partial<Pick<PriceRecord, "revision">>;
const read = meshCache<MeshData>(20, 8 * 1024 * 1024);
export const meshMismatch = "模型与定位版本不符";

export function assetKey(item: Material) {
  return JSON.stringify([item.id, item.meshUrl, item.version, item.revision, item.fitting?.digest]);
}

// A legacy stay may share the catalogue entry with the current one. Keep
// selection scope in the URL, and use only that version's own fingerprint.
export async function readAssetMesh(item: Material, signal: AbortSignal, legacyVersion?: number) {
  if (!item.meshUrl) throw new Error("模型读取失败");
  const url = new URL(assetUrl(item.meshUrl));
  if (legacyVersion != null) url.searchParams.set("version", String(legacyVersion));
  const record = legacyVersion == null ? item : item.modelHistory?.find(m => m.version === legacyVersion);
  const { fitting, revision } = record ?? {};
  const version = legacyVersion ?? item.version;
  const digest = fitting?.digest;
  const key = assetKey({ id: item.id, meshUrl: url.href, version, revision, fitting });
  return read(key, signal, async request => {
    const response = await fetch(url, { signal: request, cache: "no-cache" });
    if (!response.ok) throw new Error("模型读取失败");
    const buffer = await response.arrayBuffer();
    request.throwIfAborted();
    // Ordinary HTTP on the office LAN has no SubtleCrypto. In that case
    // compare the catalogue with the digest of the server's resolved mesh.
    const resolved = response.headers.get("X-Nodo-Mesh-Sha256");
    if (digest && resolved && digest !== resolved) throw new Error(meshMismatch);
    let actual = resolved;
    if ((digest || resolved) && globalThis.crypto?.subtle) {
      const hash = await crypto.subtle.digest("SHA-256", buffer);
      actual = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
      if (actual !== (digest || resolved)) throw new Error(meshMismatch);
    }
    request.throwIfAborted();
    const mesh: MeshData = JSON.parse(new TextDecoder().decode(buffer));
    if (!mesh.parts?.some(p => p.vertices?.length && p.triangles?.length)) throw new Error("模型读取失败");
    // Older catalogue rows omit fitting.digest. Reuse those only within this
    // signed-in tab for a specific catalogue revision and resolved model version.
    const versioned = version && version > 0 && revision && revision > 0 &&
      resolved && /^[a-f0-9]{64}$/.test(resolved);
    return { mesh, bytes: (digest && actual === digest) || versioned ? buffer.byteLength : 0 };
  });
}
