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

export type Unsubscribe = () => void;

/**
 * Transport-agnostic data & event client.
 * - Desktop app uses Tauri IPC (`tauriClient`)
 * - NX Panel Addon web build uses HTTP REST + SSE (`httpClient`)
 * - Browser localhost dev uses in-memory preview (`previewClient`)
 */
export interface SniHunterClient {
  readonly mode: "tauri" | "http" | "preview";

  listServers(): Promise<Server[]>;
  saveServer(input: ServerInput): Promise<Server>;
  deleteServer(id: string): Promise<void>;
  testServerSsh(serverId: string, trustNewHost: boolean): Promise<SshTestResponse>;
  resetServerTofu(serverId: string): Promise<void>;

  listSnis(): Promise<SniRecord[]>;
  addSni(input: SniInput): Promise<SniRecord>;
  bulkImportSnis(items: SniInput[]): Promise<number>;
  updateSniTags(id: string, tags: string[]): Promise<void>;
  setSniFlags(id: string, isFavorite?: boolean, isBlacklisted?: boolean): Promise<void>;
  deleteSni(id: string): Promise<void>;

  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  getDashboardSummary(): Promise<DashboardSummary>;

  listScans(): Promise<ScanRun[]>;
  getScanResults(scanId: string): Promise<ScanResult[]>;
  getDomainHistory(domain: string): Promise<DomainStabilityPoint[]>;
  getAsnDbStatus(): Promise<number>;

  startScan(input: ScanStartInput): Promise<string>;
  cancelScan(): Promise<void>;
  startDiscover(input: DiscoverStartInput): Promise<void>;

  listenScanEvents(handler: (ev: UiScanEvent) => void): Promise<Unsubscribe>;
  listenDiscoverEvents(handler: (ev: UiDiscoverEvent) => void): Promise<Unsubscribe>;
}
