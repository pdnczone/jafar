import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { SniHunterClient } from "./interface";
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

export const tauriClient: SniHunterClient = {
  mode: "tauri",

  listServers: () => invoke<Server[]>("list_servers"),
  saveServer: (input: ServerInput) => invoke<Server>("save_server", { input }),
  deleteServer: (id: string) => invoke<void>("delete_server", { id }),
  testServerSsh: (serverId: string, trustNewHost: boolean) =>
    invoke<SshTestResponse>("test_server_ssh", { serverId, trustNewHost }),
  resetServerTofu: (serverId: string) =>
    invoke<void>("reset_server_tofu", { serverId }),

  listSnis: () => invoke<SniRecord[]>("list_snis"),
  addSni: (input: SniInput) => invoke<SniRecord>("add_sni", { input }),
  bulkImportSnis: (items: SniInput[]) => invoke<number>("bulk_import_snis", { items }),
  updateSniTags: (id: string, tags: string[]) =>
    invoke<void>("update_sni_tags", { id, tags }),
  setSniFlags: (id: string, isFavorite?: boolean, isBlacklisted?: boolean) =>
    invoke<void>("set_sni_flags", {
      id,
      isFavorite: isFavorite ?? null,
      isBlacklisted: isBlacklisted ?? null,
    }),
  deleteSni: (id: string) => invoke<void>("delete_sni", { id }),

  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) => invoke<void>("save_settings", { settings }),
  getDashboardSummary: () => invoke<DashboardSummary>("get_dashboard_summary"),

  listScans: () => invoke<ScanRun[]>("list_scans"),
  getScanResults: (scanId: string) =>
    invoke<ScanResult[]>("get_scan_results", { scanId }),
  getDomainHistory: (domain: string) =>
    invoke<DomainStabilityPoint[]>("get_domain_history", { domain }),
  getAsnDbStatus: () => invoke<number>("get_asn_db_status"),

  startScan: (input: ScanStartInput) => invoke<string>("start_scan", { input }),
  cancelScan: () => invoke<void>("cancel_scan"),
  startDiscover: (input: DiscoverStartInput) =>
    invoke<void>("start_discover", { input }),

  listenScanEvents: (handler) =>
    listen<UiScanEvent>("scan:event", (e) => handler(e.payload)),
  listenDiscoverEvents: (handler) =>
    listen<UiDiscoverEvent>("discover:event", (e) => handler(e.payload)),
};
