import * as api from "@/lib/api";
import manifest from "./manifest.json";

export interface HashemErrorInfo {
  code: string;
  message: string;
  fix: string;
  isProLocked?: boolean;
}

const errorCatalog = (manifest as {
  errors: Record<string, { http: number; message: string; fix: string }>;
}).errors;

export function lookupHashemError(raw: unknown): HashemErrorInfo {
  const s = String(raw ?? "Unknown error");
  const m = s.match(/\b(E-[A-Z][A-Z0-9]*-\d+)\b/);
  const code = m ? m[1] : "";
  const entry = code ? errorCatalog[code] : undefined;
  const lower = s.toLowerCase();
  const isProLocked =
    lower.includes("pro") && (lower.includes("license") || lower.includes("required") || lower.includes("402"));
  if (entry) {
    return {
      code,
      message: entry.message,
      fix: entry.fix,
      isProLocked,
    };
  }
  return {
    code,
    message: s,
    fix: "",
    isProLocked,
  };
}

export class HashemClient {
  private readonly role: string;
  private readonly online: boolean;
  private readonly nodeId: string | null;

  constructor(opts: { role: string; online: boolean; nodeId?: string | null }) {
    this.role = opts.role;
    this.online = opts.online;
    this.nodeId = opts.nodeId ?? null;
  }

  get isViewer(): boolean {
    return this.role === "viewer";
  }

  get canWrite(): boolean {
    return !this.isViewer && this.online;
  }

  private resolvePath(apiPath: string): string {
    const clean = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
    if (this.nodeId && this.nodeId !== "local" && clean.startsWith("/api/") && !clean.startsWith("/api/nodes")) {
      return `/api/nodes/${encodeURIComponent(this.nodeId)}/proxy${clean}`;
    }
    return clean;
  }

  async call<T = Record<string, unknown>>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    apiPath: string,
    body?: unknown
  ): Promise<T> {
    if (method !== "GET") {
      if (this.isViewer) {
        throw new Error("Viewer role is read-only.");
      }
      if (!this.online) {
        throw new Error("Reconnecting to Hashem — writes are disabled while offline.");
      }
    }
    return api.hashemSignedRequest<T>(method, this.resolvePath(apiPath), body);
  }

  // Convenience typed helpers covering all 9 Hashem control screens
  getDashboard() { return this.call("GET", "/api/dashboard"); }
  getStatus() { return this.call("GET", "/api/status"); }
  getFleet() { return this.call("GET", "/api/app/fleet"); }
  getNodes() { return this.call("GET", "/api/nodes"); }
  getPeers() { return this.call("GET", "/api/peers"); }
  getTunnels() { return this.call("GET", "/api/tunnel-health"); }
  getXray() { return this.call("GET", "/api/xray"); }
  runPathTest(body: Record<string, unknown>) { return this.call("POST", "/api/pathtest", body); }
  setupTunnel(body: Record<string, unknown>) { return this.call("POST", "/api/setup", body); }
  tunnelAction(body: Record<string, unknown>) { return this.call("POST", "/api/action", body); }
  swapCarrier(body: Record<string, unknown>) { return this.call("POST", "/api/carrier", body); }
  applyXraySni(body: { link_id: number; new_sni: string; dry_run: boolean }) {
    return this.call("POST", "/api/app/xray/apply", body);
  }
  getCluster() { return this.call("GET", "/api/cluster"); }
  getCustomers() { return this.call("GET", "/api/customers"); }
  getWatchdog() { return this.call("GET", "/api/watchdog"); }
  getAutopilot() { return this.call("GET", "/api/autopilot"); }
  getDoctor() { return this.call("GET", "/api/doctor"); }
  getAlerts() { return this.call("GET", "/api/alerts"); }
  getSentinel() { return this.call("GET", "/api/sentinel"); }
  controlSentinel(body: Record<string, unknown>) { return this.call("POST", "/api/sentinel", body); }
  getAccess() { return this.call("GET", "/api/access"); }
  saveAccess(body: Record<string, unknown>) { return this.call("POST", "/api/access", body); }
  getTls() { return this.call("GET", "/api/tls"); }
  get2fa() { return this.call("GET", "/api/2fa"); }
  getTelegram() { return this.call("GET", "/api/telegram-bot"); }
  getLicense() { return this.call("GET", "/api/license"); }
  activateLicense(key: string) { return this.call("POST", "/api/license", { key }); }
  getAudit() { return this.call("GET", "/api/audit"); }
  getLogs() { return this.call("GET", "/api/logs"); }
  getUpdates() { return this.call("GET", "/api/update"); }
  getConnectedApps() { return this.call("GET", "/api/apps"); }
  revokeConnectedApp(id: string) { return this.call("POST", "/api/apps/revoke", { id }); }
}
