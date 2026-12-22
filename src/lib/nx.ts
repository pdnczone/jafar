// The NX panel side of the addon (addon/nx_*.go). Only the addon serves it.
import { isWebRuntime } from "./webAuth";

export type NxSide = "iran" | "abroad";

export interface NxNode {
  id: string;
  name: string;
  address: string;
  status: string;
  country: string;
  side: NxSide;
  pinned: boolean;
  needs_confirmation: boolean;
}

/** A REALITY listener: an inbound, or one profile of a tunnel. */
export interface NxTarget {
  kind: "inbound" | "tunnel";
  id: string;
  profile: number;
  name: string;
  detail: string;
  port: string;
  sni: string;
  nodes: string[];
}

export interface NxDiff {
  target_kind: NxTarget["kind"];
  target_id: string;
  profile: number;
  name: string;
  old_sni: string;
  new_sni: string;
  users_must_refresh: boolean;
}

export interface NxChange extends NxDiff {
  id: string;
  created_at: number;
}

export interface NxTopology {
  registered: boolean;
  synced_at: string;
  error: string;
  nodes: NxNode[];
  targets: NxTarget[];
  changes: NxChange[];
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`api/nx/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data as T;
}

export const nx = {
  /** null where this is not the NX addon. */
  detect: (): Promise<NxTopology | null> =>
    isWebRuntime() ? call<NxTopology>("topology").catch(() => null) : Promise.resolve(null),
  topology: () => call<NxTopology>("topology"),
  refresh: () => call<NxTopology>("refresh", {}),
  setSide: (nodeId: string, zone: NxSide | "") =>
    call<NxTopology>("override", { node_id: nodeId, zone }),
  apply: (t: NxTarget, newSni: string, dryRun: boolean) =>
    call<{ diff: NxDiff; undo_id: string }>("apply", {
      target_kind: t.kind,
      target_id: t.id,
      profile: t.profile,
      old_sni: t.sni,
      new_sni: newSni,
      dry_run: dryRun,
    }),
  undo: (id: string) => call<{ restored_sni: string }>("undo", { undo_id: id }),
};
