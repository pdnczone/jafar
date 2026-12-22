import type { SniHunterClient } from "./client/interface";
import { httpClient, req } from "./client/httpClient";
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
    return req<VerifyAndSaveResponse>("/servers/verify", {
      method: "POST",
      body: JSON.stringify({ input, trustNewHost, trustChangedKey }),
    });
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
