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
