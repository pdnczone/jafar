import type { SniHunterClient } from "./client/interface";
import { httpClient } from "./client/httpClient";
import { previewClient } from "./client/previewClient";
import { tauriClient } from "./client/tauriClient";

export const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function resolveClient(): SniHunterClient {
  if (import.meta.env.VITE_RUNTIME_MODE === "web") {
    return httpClient;
  }
  if (isTauriRuntime()) {
    return tauriClient;
  }
  return previewClient;
}

export const client: SniHunterClient = resolveClient();
export const api: SniHunterClient = client;

export const listServers = client.listServers.bind(client);
export const saveServer = client.saveServer.bind(client);
export const deleteServer = client.deleteServer.bind(client);
export const testServerSsh = client.testServerSsh.bind(client);
export const resetServerTofu = client.resetServerTofu.bind(client);
export const listSnis = client.listSnis.bind(client);
export const addSni = client.addSni.bind(client);
export const bulkImportSnis = client.bulkImportSnis.bind(client);
export const updateSniTags = client.updateSniTags.bind(client);
export const setSniFlags = client.setSniFlags.bind(client);
export const deleteSni = client.deleteSni.bind(client);
export const getSettings = client.getSettings.bind(client);
export const saveSettings = client.saveSettings.bind(client);
export const getDashboardSummary = client.getDashboardSummary.bind(client);
export const listScans = client.listScans.bind(client);
export const getScanResults = client.getScanResults.bind(client);
export const getDomainHistory = client.getDomainHistory.bind(client);
export const getAsnDbStatus = client.getAsnDbStatus.bind(client);
export const startScan = client.startScan.bind(client);
export const cancelScan = client.cancelScan.bind(client);
export const startDiscover = client.startDiscover.bind(client);
export const listenScanEvents = client.listenScanEvents.bind(client);
export const listenDiscoverEvents = client.listenDiscoverEvents.bind(client);

import type {
  HashemConnection,
  HashemFleet,
  HashemFleetNode,
  HashemFleetTunnel,
  HashemPairResponse,
  ServerInput,
  SniDbUpdateResult,
  SshKeyInspection,
  VerifyAndSaveResponse,
} from "./types";

export async function verifyAndSaveServer(
  input: ServerInput,
  trustNewHost: boolean,
  trustChangedKey = false
): Promise<VerifyAndSaveResponse> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<VerifyAndSaveResponse>("verify_and_save_server", {
      input,
      trustNewHost,
      trustChangedKey,
    });
  }
  if (import.meta.env.VITE_RUNTIME_MODE === "web") {
    const res = await fetch("api/v1/servers/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input, trustNewHost, trustChangedKey }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }
  return {
    test: {
      status: "error",
      failedStage: "reach",
      errorCode: "no_backend",
      message: "Live SSH verification requires the Jafar desktop app or server runtime.",
    },
    server: null,
  };
}

export async function inspectSshKey(
  pathOrPem: string,
  isInline: boolean
): Promise<SshKeyInspection> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<SshKeyInspection>("inspect_ssh_key", { pathOrPem, isInline });
  }
  const trimmed = pathOrPem.trim();
  if (
    trimmed.startsWith("ssh-ed25519 ") ||
    trimmed.startsWith("ssh-rsa ") ||
    (!isInline && trimmed.endsWith(".pub"))
  ) {
    return {
      valid: false,
      encrypted: false,
      isPublicKey: true,
      errorCode: "public_key_selected",
      message: "This is a public key (.pub). Select the private key instead.",
    };
  }
  const encrypted = trimmed.includes("ENCRYPTED");
  return {
    valid: isInline ? trimmed.includes("PRIVATE KEY") : trimmed.length > 0,
    encrypted,
    isPublicKey: false,
    errorCode: encrypted ? "key_needs_passphrase" : null,
    message: encrypted ? "Key file needs a passphrase" : "Key selected",
  };
}

export async function listLocalSshKeys(): Promise<string[]> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string[]>("list_local_ssh_keys");
  }
  return [];
}

export async function hashemGetConnection(): Promise<HashemConnection | null> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<HashemConnection | null>("hashem_get_connection");
  }
  return null;
}

export async function hashemPair(
  panelUrl: string,
  code: string,
  deviceName: string,
  _totpCode: string | null,
  trustCertFp: string | null,
  trustMode: "pin" | "webpki" = "pin"
): Promise<HashemPairResponse> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<HashemPairResponse>("hashem_pair", {
        panelUrl,
        code,
        deviceName,
        trustCertFp,
        trustMode,
      });
    } catch (err) {
      return { status: "error", errorCode: "network_error", message: String(err) };
    }
  }
  return {
    status: "error",
    errorCode: "no_backend",
    message: "Hashem pairing requires the Jafar desktop app.",
  };
}

export async function hashemTrustNewCert(newFingerprint: string): Promise<HashemConnection> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<HashemConnection>("hashem_trust_new_cert", { newFingerprint });
  }
  throw new Error("Hashem certificate re-pin requires the Jafar desktop app.");
}

export async function hashemSignedRequest<T = unknown>(
  method: string,
  apiPath: string,
  bodyJson?: unknown
): Promise<T> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>("hashem_signed_request", {
      method,
      apiPath,
      bodyJson: bodyJson ?? null,
    });
  }
  // When running as the Hashem addon inside jafar-server, proxy through /api/hashem/proxy
  const resp = await fetch(`/api/hashem/proxy${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`, {
    method: method.toUpperCase(),
    headers: bodyJson !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: bodyJson !== undefined ? JSON.stringify(bodyJson) : undefined,
    credentials: "same-origin",
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const code = data?.code ? `${data.code}: ` : "";
    throw new Error(`${code}${data?.message || data?.error || `HTTP ${resp.status}`}`);
  }
  return data as T;
}

export function normalizeHashemFleet(raw: unknown): HashemFleet {
  if (!raw || typeof raw !== "object") {
    return { nodes: [], tunnels: [] };
  }
  const obj = raw as Record<string, unknown>;
  const rawNodes = Array.isArray(obj.nodes)
    ? obj.nodes
    : Array.isArray(obj.servers)
      ? obj.servers
      : [];

  const nodes: HashemFleetNode[] = rawNodes
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((n) => ({
      id: String(n.id ?? ""),
      name: String(n.name ?? n.ipv4 ?? n.id ?? "server"),
      side: typeof n.side === "string" ? n.side : "",
      ipv4: typeof n.ipv4 === "string" && n.ipv4 ? n.ipv4 : undefined,
      online: Boolean(n.online),
      kind: typeof n.kind === "string" ? n.kind : undefined,
      hashemVersion:
        typeof n.hashemVersion === "string"
          ? n.hashemVersion
          : typeof n.hashem_version === "string"
            ? n.hashem_version
            : undefined,
    }));

  const rawTunnels = Array.isArray(obj.tunnels) ? obj.tunnels : [];
  const tunnels: HashemFleetTunnel[] = rawTunnels
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((t) => {
      const xray =
        t.xray && typeof t.xray === "object" ? (t.xray as Record<string, unknown>) : undefined;
      return {
        id: String(t.id ?? ""),
        name: String(t.name ?? t.id ?? "tunnel"),
        engine: String(t.engine ?? ""),
        iranNodeId:
          t.iranNodeId != null
            ? String(t.iranNodeId)
            : t.iran_server_id != null
              ? String(t.iran_server_id)
              : "",
        foreignNodeId:
          t.foreignNodeId != null
            ? String(t.foreignNodeId)
            : t.foreign_server_id != null
              ? String(t.foreign_server_id)
              : "",
        mode:
          typeof t.mode === "string"
            ? t.mode
            : typeof xray?.mode === "string"
              ? xray.mode
              : undefined,
        sni:
          typeof t.sni === "string"
            ? t.sni
            : typeof xray?.sni === "string"
              ? xray.sni
              : undefined,
        up:
          typeof t.up === "boolean"
            ? t.up
            : typeof xray?.up === "boolean"
              ? xray.up
              : typeof t.healthy === "boolean"
                ? t.healthy
                : undefined,
        healthy:
          typeof t.healthy === "boolean"
            ? t.healthy
            : typeof xray?.up === "boolean"
              ? xray.up
              : undefined,
      };
    });

  return {
    panelVersion:
      typeof obj.panelVersion === "string"
        ? obj.panelVersion
        : typeof obj.panel_version === "string"
          ? obj.panel_version
          : undefined,
    hashem_version: typeof obj.hashem_version === "string" ? obj.hashem_version : undefined,
    nodes,
    tunnels,
  };
}

export async function hashemFetchFleet(): Promise<HashemFleet> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<unknown>("hashem_fetch_fleet");
    return normalizeHashemFleet(raw);
  }
  throw new Error("Hashem fleet requires the Jafar desktop app.");
}

export async function hashemDisconnect(): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<void>("hashem_disconnect");
  }
}

export async function updateSniDatabase(): Promise<SniDbUpdateResult> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<SniDbUpdateResult>("update_sni_database");
  }
  if (import.meta.env.VITE_RUNTIME_MODE === "web") {
    const res = await fetch("api/v1/snis/update-db", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try {
        msg = JSON.parse(text).error ?? text;
      } catch {
        // plain-text error
      }
      throw new Error(msg || `HTTP ${res.status}`);
    }
    return JSON.parse(text) as SniDbUpdateResult;
  }
  throw new Error("SNI database updates require the Jafar desktop app or server.");
}
