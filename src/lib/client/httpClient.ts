import type { SniHunterClient, Unsubscribe } from "./interface";
import type {
  AppSettings,
  DashboardSummary,
  DiscoverStartInput,
  DomainStabilityPoint,
  ScanResult,
  ScanRun,
  ScanStartInput,
  Server,
  ServerInput,
  SniInput,
  SniRecord,
  SshTestResponse,
  UiDiscoverEvent,
  UiScanEvent,
} from "../types";

// Relative on purpose: the server panel lives under a random base path.
const BASE = (import.meta.env.VITE_API_BASE as string | undefined) || "api/v1";

export async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    let msg = text;
    try {
      msg = JSON.parse(text).error ?? text;
    } catch {
      // plain-text error body
    }
    if (res.status === 401) msg = "Your session has expired. Reload the page to sign in again.";
    throw new Error(msg || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// Resolves once the stream is open, so a scan started right after
// subscribing cannot emit its first events before we are listening.
function subscribeSse<T>(path: string, handler: (ev: T) => void): Promise<Unsubscribe> {
  const es = new EventSource(`${BASE}${path}`);
  es.onmessage = (msg) => {
    try {
      handler(JSON.parse(msg.data) as T);
    } catch {
      // ignore malformed keepalive frames
    }
  };
  const unsubscribe: Unsubscribe = () => es.close();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(unsubscribe), 5000);
    es.addEventListener("open", () => {
      window.clearTimeout(timer);
      resolve(unsubscribe);
    }, { once: true });
  });
}

/**
 * HTTP REST + Server-Sent Events client used by the standalone NX Panel Addon (`addon/`).
 * Zero dependency on Tauri runtime APIs.
 */
export const httpClient: SniHunterClient = {
  mode: "http",

  listServers: () => req<Server[]>("/servers"),
  saveServer: (input: ServerInput) =>
    req<Server>("/servers", { method: "POST", body: JSON.stringify(input) }),
  deleteServer: (id: string) =>
    req<void>(`/servers/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testServerSsh: (serverId: string, trustNewHost: boolean) =>
    req<SshTestResponse>(`/servers/${encodeURIComponent(serverId)}/test-ssh`, {
      method: "POST",
      body: JSON.stringify({ trustNewHost }),
    }),
  resetServerTofu: (serverId: string) =>
    req<void>(`/servers/${encodeURIComponent(serverId)}/reset-tofu`, {
      method: "POST",
    }),

  listSnis: () => req<SniRecord[]>("/snis"),
  addSni: (input: SniInput) =>
    req<SniRecord>("/snis", { method: "POST", body: JSON.stringify(input) }),
  bulkImportSnis: (items: SniInput[]) =>
    req<number>("/snis/import", { method: "POST", body: JSON.stringify({ items }) }),
  updateSniTags: (id: string, tags: string[]) =>
    req<void>(`/snis/${encodeURIComponent(id)}/tags`, {
      method: "PUT",
      body: JSON.stringify({ tags }),
    }),
  setSniFlags: (id: string, isFavorite?: boolean, isBlacklisted?: boolean) =>
    req<void>(`/snis/${encodeURIComponent(id)}/flags`, {
      method: "PATCH",
      body: JSON.stringify({ isFavorite, isBlacklisted }),
    }),
  deleteSni: (id: string) =>
    req<void>(`/snis/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getSettings: () => req<AppSettings>("/settings"),
  saveSettings: (settings: AppSettings) =>
    req<void>("/settings", { method: "PUT", body: JSON.stringify(settings) }),
  getDashboardSummary: () => req<DashboardSummary>("/dashboard"),

  listScans: () => req<ScanRun[]>("/scans"),
  getScanResults: (scanId: string) =>
    req<ScanResult[]>(`/scans/${encodeURIComponent(scanId)}/results`),
  getDomainHistory: (domain: string) =>
    req<DomainStabilityPoint[]>(`/history/${encodeURIComponent(domain)}`),
  getAsnDbStatus: () => req<number>("/asn/status"),

  startScan: (input: ScanStartInput) =>
    req<{ scanId: string }>("/scans", {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.scanId),
  cancelScan: () => req<void>("/scans/cancel", { method: "POST" }),
  startDiscover: (input: DiscoverStartInput) =>
    req<void>("/discover", { method: "POST", body: JSON.stringify(input) }),

  listenScanEvents: (handler) => subscribeSse<UiScanEvent>("/events/scan", handler),
  listenDiscoverEvents: (handler) => subscribeSse<UiDiscoverEvent>("/events/discover", handler),
};
