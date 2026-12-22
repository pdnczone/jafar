// The Hashem panel, through its own API as its own pages use it. The sign-in
// and the session live in src-tauri/src/hashem.rs (desktop) and
// core/webapi/hashem.go (web panel); both only pass these requests on.
import { req } from "./client/httpClient";
import { isTauriRuntime } from "./api";

export interface HashemConnection {
  status: "connected" | "disconnected" | "cert_changed";
  panelUrl: string;
  username: string;
  certFingerprint: string;
  newCertFingerprint?: string | null;
  trustMode: "pin" | "webpki" | "localhost_http";
  lastSync: number;
}

export interface HashemLogin {
  panelUrl: string;
  username: string;
  password: string;
  code: string;
  trustCertFp: string | null;
}

export interface HashemLoginResult {
  status: "connected" | "confirm_cert" | "error";
  certFingerprint?: string | null;
  errorCode?: string | null;
  message?: string | null;
  connection?: HashemConnection | null;
}

export interface HashemServer {
  /** 0 is the panel's own server, null one that this panel does not manage. */
  id: number | null;
  name: string;
  side: "iran" | "foreign" | "";
  ip: string;
  online: boolean;
}

interface XrayProfile {
  sni?: string;
  target?: string;
  security: string;
  [key: string]: unknown;
}

/** A link as GET /api/xray shows it (no private keys). */
interface XrayLink {
  id: number;
  name?: string;
  mode: "direct" | "reverse";
  side: "iran" | "foreign";
  remote: string;
  tunnel_port: number;
  ports: number[] | null;
  udp: boolean;
  listen?: string;
  profile: XrayProfile;
  keys: { uuid: string };
  disabled?: boolean;
  health?: { link?: string; ping_ms?: number; error?: string };
}

export interface HashemTunnel {
  /** The same on both ends, so it finds the tunnel again later. */
  uuid: string;
  name: string;
  mode: "direct" | "reverse";
  sni: string;
  target: string;
  /** up | down | off | checking */
  state: string;
  iran: HashemServer;
  foreign: HashemServer;
  /** The Iran end's id; null when that server is not managed from here. */
  iranLink: number | null;
  /** The foreign end is managed from here, so both ends can be changed. */
  foreignManaged: boolean;
  foreignName: string;
}

export interface HashemFleet {
  version: string;
  central: boolean;
  servers: HashemServer[];
  tunnels: HashemTunnel[];
  /** Servers whose tunnels could not be read. */
  errors: string[];
}

export interface HashemChange {
  id: string;
  uuid: string;
  name: string;
  oldSni: string;
  newSni: string;
  at: number;
}

export type ChangeStep = "check" | "iran" | "foreign" | "wait" | "rollback";

export interface ChangeResult {
  outcome: "done" | "rolled_back" | "needs_import";
  /** needs_import: what to paste on the foreign server. It carries keys. */
  bundle?: string;
  reason?: string;
}

// ---- the connection ----

async function tauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export function getConnection(): Promise<HashemConnection | null> {
  return isTauriRuntime() ? tauri("hashem_get_connection") : req("/hashem");
}

export function login(input: HashemLogin): Promise<HashemLoginResult> {
  return isTauriRuntime() ? tauri("hashem_login", { ...input }) : req("/hashem/login", post(input));
}

export function trustNewCert(fingerprint: string): Promise<HashemConnection> {
  return isTauriRuntime() ? tauri("hashem_trust_new_cert", { fingerprint }) : req("/hashem/trust", post({ fingerprint }));
}

export async function disconnect(): Promise<void> {
  viewTokens.clear();
  await (isTauriRuntime()
    ? tauri("hashem_disconnect")
    : req("/hashem", { method: "DELETE" }));
}

function request<T>(method: "GET" | "POST", path: string, body: unknown = null): Promise<T> {
  return isTauriRuntime()
    ? tauri("hashem_request", { method, path, body })
    : req("/hashem/request", post({ method, path, body }));
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---- servers and tunnels ----

// A central panel reaches its other servers through a token per server.
const viewTokens = new Map<number, string>();

async function onServer<T>(id: number, method: "GET" | "POST", group: string, body?: unknown): Promise<T> {
  if (id === 0) return request<T>(method, `/api/${group}`, body);
  for (let retry = false; ; retry = true) {
    let token = viewTokens.get(id);
    if (!token) {
      token = (await request<{ token: string }>("POST", "/api/nodes", { action: "view", id })).token;
      viewTokens.set(id, token);
    }
    try {
      return await request<T>(method, `/api/nv/${token}/${group}`, body);
    } catch (e) {
      // Hashem forgets tokens when it restarts; the request did not run.
      if (retry || !errorText(e).startsWith("E-AUTH-06")) throw e;
      viewTokens.delete(id);
    }
  }
}

interface NodesAnswer {
  role: string;
  version: string;
  nodes?: {
    id: number;
    name: string;
    addr?: string;
    online: boolean;
    held?: boolean;
    info?: { side?: string; public_ip?: string };
  }[];
}

interface StatusAnswer {
  local?: { role?: string };
  server?: { hostname?: string; public_ip?: string };
}

const sideOf = (s = ""): HashemServer["side"] =>
  /foreign|kharej|worker/i.test(s) ? "foreign" : /iran|hub/i.test(s) ? "iran" : "";

const readLinks = async (id: number) =>
  (await onServer<{ links: XrayLink[] | null }>(id, "GET", "xray")).links ?? [];

export async function loadFleet(): Promise<HashemFleet> {
  const [nodes, status] = await Promise.all([
    request<NodesAnswer>("GET", "/api/nodes"),
    request<StatusAnswer>("GET", "/api/status"),
  ]);
  const central = nodes.role === "central";
  const servers: HashemServer[] = [
    {
      id: 0,
      name: status.server?.hostname || "Hashem",
      side: sideOf(status.local?.role),
      ip: status.server?.public_ip ?? "",
      online: true,
    },
    ...(central ? (nodes.nodes ?? []) : []).map((n) => ({
      id: n.id,
      name: n.name,
      side: sideOf(n.info?.side),
      ip: n.info?.public_ip || n.addr || "",
      online: n.online && !n.held,
    })),
  ];

  const errors: string[] = [];
  const read = await Promise.all(
    servers.map(async (server) => {
      if (!server.online) return [];
      try {
        return (await readLinks(server.id!)).map((link) => ({ server, link }));
      } catch (e) {
        if (server.id === 0) throw e;
        errors.push(`${server.name}: ${errorText(e)}`);
        return [];
      }
    })
  );
  const ends = read.flat().filter((x) => x.link.profile.security === "reality" && x.link.keys?.uuid);
  for (const { server, link } of ends) server.side ||= link.side;

  const byUuid = new Map<string, typeof ends>();
  for (const end of ends) byUuid.set(end.link.keys.uuid, [...(byUuid.get(end.link.keys.uuid) ?? []), end]);

  const tunnels = [...byUuid.entries()].map(([uuid, pair]): HashemTunnel => {
    const iran = pair.find((x) => x.link.side === "iran");
    const foreign = pair.find((x) => x.link.side === "foreign");
    const main = (iran ?? foreign)!;
    const other = (side: "iran" | "foreign"): HashemServer =>
      servers.find((s) => s.ip && s.ip === main.link.remote) ?? {
        id: null, name: main.link.remote, side, ip: main.link.remote, online: false,
      };
    return {
      uuid,
      name: iran?.link.name || foreign?.link.name || `Xray ${main.link.id}`,
      mode: main.link.mode,
      sni: main.link.profile.sni ?? "",
      target: main.link.profile.target ?? "",
      state: main.link.disabled ? "off" : (main.link.health?.link ?? "checking"),
      iran: iran?.server ?? other("iran"),
      foreign: foreign?.server ?? other("foreign"),
      iranLink: iran ? iran.link.id : null,
      foreignManaged: Boolean(foreign),
      foreignName: foreign?.link.name ?? "",
    };
  });

  return { version: nodes.version, central, servers, tunnels, errors };
}

// ---- changing the SNI ----

const HISTORY_KEY = "jafar.hashem.changes";

export function listChanges(): HashemChange[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function saveChanges(list: HashemChange[]) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(-50)));
}

export const cleanSni = (s: string) => s.trim().toLowerCase().replace(/\.$/, "");

const validSni = (s: string) =>
  s.length <= 253 && /^(?=.*[a-z])([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(s);

/** The handshake target that goes with the new SNI; undefined keeps Hashem's default (SNI:443). */
export function newTarget(target: string, oldSni: string, newSni: string): string | undefined {
  if (!target) return undefined;
  const at = target.lastIndexOf(":");
  if (at < 0 || target.slice(0, at).toLowerCase() !== oldSni.toLowerCase()) throw new Error("CUSTOM_TARGET");
  return newSni + target.slice(at);
}

interface XrayAnswer {
  status: string;
  error?: string;
  error_code?: string;
  bundle?: string;
}

const checked = (r: XrayAnswer): XrayAnswer => {
  if (r.status !== "ok") throw new Error([r.error_code, r.error].filter(Boolean).join(": ") || "Hashem refused the change");
  return r;
};

async function iranEnd(t: HashemTunnel): Promise<XrayLink> {
  const link = (await readLinks(t.iran.id!)).find((l) => l.keys?.uuid === t.uuid);
  if (!link) throw new Error("TUNNEL_GONE");
  return link;
}

/** Sends the whole Iran end back with only its SNI (and the target that follows it) changed. */
async function setIran(t: HashemTunnel, link: XrayLink, sni: string, target: string | undefined): Promise<string> {
  const r = await onServer<XrayAnswer>(t.iran.id!, "POST", "xray", {
    action: "update",
    id: link.id,
    name: link.name ?? "",
    mode: link.mode,
    remote: link.remote,
    tunnel_port: link.tunnel_port,
    ports: link.ports ?? [],
    udp: link.udp,
    listen: link.listen ?? "",
    profile: { ...link.profile, sni, target },
  });
  checked(r);
  if (!r.bundle) throw new Error("Hashem sent no bundle for the foreign server");
  return r.bundle;
}

const importForeign = async (t: HashemTunnel, bundle: string) =>
  checked(await onServer<XrayAnswer>(t.foreign.id!, "POST", "xray", { action: "import", bundle, name: t.foreignName }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function comesUp(t: HashemTunnel, waitMs: number): Promise<string | null> {
  const end = Date.now() + waitMs;
  let why = "";
  for (;;) {
    await sleep(3000);
    try {
      const { health } = await iranEnd(t);
      // Hashem answers with a check up to 5 s old, so "up" counts from the third look.
      if (health?.link === "up" && Date.now() > end - waitMs + 8000) return null;
      why = health?.error ?? "";
    } catch (e) {
      why = errorText(e);
    }
    if (Date.now() > end) return why || "the tunnel did not come up";
  }
}

/**
 * Changes a tunnel's SNI on both ends and puts the old one back when the
 * tunnel does not come up. When the foreign server is not managed from this
 * panel, the new bundle is returned for the user to import there.
 */
export async function changeSni(
  t: HashemTunnel,
  rawSni: string,
  onStep: (s: ChangeStep) => void,
  waitMs = 45_000
): Promise<ChangeResult> {
  const sni = cleanSni(rawSni);
  if (!validSni(sni)) throw new Error("BAD_SNI");
  if (t.iranLink === null) throw new Error("NEEDS_IRAN");

  onStep("check");
  const before = await iranEnd(t);
  if (before.profile.security !== "reality") throw new Error("NOT_REALITY");
  if (before.disabled) throw new Error("TUNNEL_OFF"); // an update would start it
  const oldSni = before.profile.sni ?? "";
  const target = newTarget(before.profile.target ?? "", oldSni, sni);

  // The end that listens borrows the site's handshake, so it must reach it.
  const listener = t.mode === "direct" ? t.foreign : t.iran;
  if (listener.id !== null) {
    const { results } = await onServer<{ results: { ok: boolean; error?: string }[] }>(
      listener.id, "POST", "xray", { action: "snitest", sni: [sni] }
    );
    if (!results[0]?.ok) throw new Error(`SNI_FAILS: ${listener.name}: ${results[0]?.error ?? ""}`);
  }

  // Kept before anything changes, so an interrupted change can be undone.
  const change: HashemChange = {
    id: crypto.randomUUID?.() ?? String(Date.now()), uuid: t.uuid, name: t.name, oldSni, newSni: sni, at: Date.now(),
  };
  const history = listChanges();
  saveChanges([...history, change]);

  const putBack = async (reason: string): Promise<ChangeResult> => {
    onStep("rollback");
    try {
      const bundle = await setIran(t, before, oldSni, before.profile.target);
      if (t.foreignManaged) await importForeign(t, bundle);
    } catch (e) {
      throw new Error(`ROLLBACK_FAILED: ${errorText(e)}`); // the change stays in the list, to undo later
    }
    saveChanges(history);
    return { outcome: "rolled_back", reason };
  };

  onStep("iran");
  let bundle: string;
  try {
    bundle = await setIran(t, before, sni, target);
  } catch (e) {
    // Hashem saves an update before it applies it, so look at what it kept.
    const now = await iranEnd(t);
    if (now.profile.sni === oldSni) {
      saveChanges(history);
      throw e;
    }
    return putBack(errorText(e));
  }
  if (!t.foreignManaged) return { outcome: "needs_import", bundle };

  onStep("foreign");
  try {
    await importForeign(t, bundle);
  } catch (e) {
    return putBack(errorText(e));
  }
  onStep("wait");
  const down = await comesUp(t, waitMs);
  return down === null ? { outcome: "done" } : putBack(down);
}

/** Puts the SNI of a change back, the same careful way. */
export async function undoChange(
  t: HashemTunnel,
  change: HashemChange,
  onStep: (s: ChangeStep) => void,
  waitMs?: number
): Promise<ChangeResult> {
  if (t.sni !== change.newSni) throw new Error("CHANGED_SINCE");
  const result = await changeSni(t, change.oldSni, onStep, waitMs);
  // Neither the change nor its undo is offered again.
  if (result.outcome !== "rolled_back") {
    saveChanges(listChanges().filter((c) => c.id !== change.id && !(c.uuid === t.uuid && c.at > change.at)));
  }
  return result;
}
