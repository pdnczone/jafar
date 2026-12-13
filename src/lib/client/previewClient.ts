import type { SniHunterClient } from "./interface";
import type {
  AppSettings,
  DiscoverStartInput,
  ScanResult,
  ScanRun,
  ScanStartInput,
  Server,
  ServerInput,
  SniInput,
  SniRecord,
  UiDiscoverEvent,
  UiScanEvent,
} from "../types";
import {
  PREVIEW_HISTORY_POINTS,
  PREVIEW_RESULTS,
  PREVIEW_SCANS,
  PREVIEW_SERVERS,
  PREVIEW_SETTINGS,
  PREVIEW_SNIS,
} from "../previewData";

let memSettings: AppSettings = structuredClone(PREVIEW_SETTINGS);
let memServers: Server[] = structuredClone(PREVIEW_SERVERS);
let memSnis: SniRecord[] = structuredClone(PREVIEW_SNIS);
let memScans: ScanRun[] = structuredClone(PREVIEW_SCANS);
let memResults: ScanResult[] = structuredClone(PREVIEW_RESULTS);

const scanListeners = new Set<(ev: UiScanEvent) => void>();
const discoverListeners = new Set<(ev: UiDiscoverEvent) => void>();

export const previewClient: SniHunterClient = {
  mode: "preview",

  listServers: async () => structuredClone(memServers),

  saveServer: async (input: ServerInput) => {
    const now = new Date().toISOString();
    const srv: Server = {
      id: input.id || `srv-${Date.now()}`,
      name: input.name,
      role: input.role,
      host: input.host,
      port: input.port,
      username: input.username,
      authType: input.authType,
      keyPath: input.keyPath,
      hasSecret: Boolean(input.secret),
      hostKeyFingerprint: null,
      hostKeyAlgorithm: null,
      realityMode: input.realityMode || "temp_responder",
      realityPort: input.realityPort || 443,
      createdAt: now,
      updatedAt: now,
    };
    memServers = [srv, ...memServers.filter((s) => s.id !== srv.id)];
    return srv;
  },

  deleteServer: async (id: string) => {
    memServers = memServers.filter((s) => s.id !== id);
  },

  testServerSsh: async (serverId: string, trustNewHost: boolean) => {
    const srv = memServers.find((s) => s.id === serverId);
    if (!srv) return { status: "error", message: "Server not found" };
    if (!srv.hostKeyFingerprint && !trustNewHost) {
      return {
        status: "tofu_challenge",
        fingerprint: "SHA256:PreviewTofuKey7xR9mKp2L4vN8qW1cB5jF3sD0eA",
        algorithm: "ssh-ed25519",
        message: "First connection: verify and trust the SSH host key fingerprint.",
      };
    }
    if (!srv.hostKeyFingerprint && trustNewHost) {
      srv.hostKeyFingerprint = "SHA256:PreviewTofuKey7xR9mKp2L4vN8qW1cB5jF3sD0eA";
      srv.hostKeyAlgorithm = "ssh-ed25519";
    }
    return {
      status: "ok",
      fingerprint: srv.hostKeyFingerprint,
      algorithm: srv.hostKeyAlgorithm || "ssh-ed25519",
      remoteArch: "x86_64",
      message: "Connected successfully (arch: x86_64) [Preview Mode]",
    };
  },

  resetServerTofu: async (serverId: string) => {
    const srv = memServers.find((s) => s.id === serverId);
    if (srv) {
      srv.hostKeyFingerprint = null;
      srv.hostKeyAlgorithm = null;
    }
  },

  listSnis: async () => structuredClone(memSnis),

  addSni: async (input: SniInput) => {
    const now = new Date().toISOString();
    const rec: SniRecord = {
      id: `sni-${Date.now()}`,
      domain: input.domain.trim().toLowerCase(),
      category: input.category || "custom",
      provider: input.provider || "Custom",
      asn: input.asn ?? null,
      notes: input.notes || "",
      source: input.source || "user",
      tags: input.tags || ["custom"],
      isFavorite: false,
      isBlacklisted: false,
      createdAt: now,
      updatedAt: now,
    };
    memSnis = [rec, ...memSnis];
    return rec;
  },

  bulkImportSnis: async (items: SniInput[]) => {
    const existing = new Set(memSnis.map((s) => s.domain));
    let count = 0;
    for (const item of items) {
      const d = item.domain.trim().toLowerCase();
      if (d && d.includes(".") && !existing.has(d)) {
        existing.add(d);
        await previewClient.addSni(item);
        count++;
      }
    }
    return count;
  },

  updateSniTags: async (id: string, tags: string[]) => {
    memSnis = memSnis.map((s) => (s.id === id ? { ...s, tags } : s));
  },

  setSniFlags: async (id: string, isFavorite?: boolean, isBlacklisted?: boolean) => {
    memSnis = memSnis.map((s) =>
      s.id === id
        ? {
            ...s,
            isFavorite: isFavorite ?? s.isFavorite,
            isBlacklisted: isBlacklisted ?? s.isBlacklisted,
          }
        : s
    );
  },

  deleteSni: async (id: string) => {
    memSnis = memSnis.filter((s) => s.id !== id);
  },

  getSettings: async () => structuredClone(memSettings),
  saveSettings: async (settings: AppSettings) => {
    memSettings = structuredClone(settings);
  },

  getDashboardSummary: async () => {
    const latest = memScans[0] ?? null;
    const topResults = latest
      ? memResults
          .filter((r) => r.scanId === latest.id && r.vantage === "iran_vps" && r.eligible)
          .sort((a, b) => b.score - a.score)
          .slice(0, 10)
      : [];
    return {
      totalSnis: memSnis.length,
      favoriteSnis: memSnis.filter((s) => s.isFavorite).length,
      blacklistedSnis: memSnis.filter((s) => s.isBlacklisted).length,
      totalScans: memScans.length,
      iranServer: memServers.find((s) => s.role === "iran") ?? null,
      foreignServer: memServers.find((s) => s.role === "foreign") ?? null,
      lastScan: latest,
      topResults,
    };
  },

  listScans: async () => structuredClone(memScans),
  getScanResults: async (scanId: string) =>
    structuredClone(memResults.filter((r) => r.scanId === scanId)),
  getDomainHistory: async () => structuredClone(PREVIEW_HISTORY_POINTS),
  getAsnDbStatus: async () => 548210,

  startScan: async (input: ScanStartInput) => {
    const scanId = `scan-live-${Date.now()}`;
    const targets = memSnis.filter(
      (s) => !s.isBlacklisted && (input.targetMode !== "favorites" || s.isFavorite)
    );
    const run: ScanRun = {
      id: scanId,
      iranServerId: memServers.find((s) => s.role === "iran")?.id ?? null,
      foreignServerId: memServers.find((s) => s.role === "foreign")?.id ?? null,
      includeLocal: input.includeLocal,
      status: "running",
      totalTargets: targets.length,
      completedTargets: 0,
      configJson: JSON.stringify(input),
      startedAt: new Date().toISOString(),
    };
    memScans = [run, ...memScans];

    (async () => {
      for (let i = 0; i < targets.length; i++) {
        const sni = targets[i];
        scanListeners.forEach((cb) =>
          cb({
            scanId,
            eventType: "progress",
            vantage: "iran_vps",
            domain: sni.domain,
            stage: "probing",
            completed: i,
            total: targets.length,
          })
        );
        await new Promise((r) => setTimeout(r, 240));
        const rtt = 35 + ((i * 11) % 55);
        const eligible = i !== targets.length - 1;
        const score = eligible ? Math.round((96 - i * 3.1) * 10) / 10 : 0;
        const res: ScanResult = {
          id: `res-${scanId}-${i}`,
          scanId,
          sniId: sni.id,
          domain: sni.domain,
          vantage: "iran_vps",
          eligible,
          disqualifyReason: eligible ? null : "Unreachable / DPI issue (rst)",
          score,
          recommendationReason: eligible
            ? `100% REALITY pass (${(22 - i * 1.4).toFixed(1)} Mbps) · ${rtt}ms RTT · clean TLS 1.3+h2`
            : null,
          resolvedIps: [`213.133.99.${10 + i}`],
          asn: sni.asn ?? 24940,
          asnOrg: sni.provider.toUpperCase(),
          country: "DE",
          isCdn: sni.tags.includes("cdn"),
          tcpMinMs: rtt - 3,
          tcpAvgMs: rtt,
          tcpJitterMs: 2.4,
          tlsVersion: eligible ? "TLS 1.3" : "",
          tlsKeyExchange: eligible ? "X25519" : "",
          tlsAlpn: eligible ? "h2" : "",
          certValid: eligible,
          certSanMatch: eligible,
          certIssuer: "Let's Encrypt R10",
          certExpiry: "2027-03-01T00:00:00Z",
          ocspStapling: true,
          httpStatus: eligible ? 200 : null,
          httpRedirectCrossDomain: false,
          dpiStatus: eligible ? "ok" : "rst",
          realitySuccessRate: eligible ? 100 : 0,
          realityAvgMs: rtt + 6,
          realityThroughputKbps: eligible ? (22 - i * 1.4) * 1000 : 0,
          createdAt: new Date().toISOString(),
        };
        memResults.push(res);
        scanListeners.forEach((cb) =>
          cb({
            scanId,
            eventType: "result",
            vantage: "iran_vps",
            domain: sni.domain,
            completed: i + 1,
            total: targets.length,
            result: res,
          })
        );
      }
      run.status = "completed";
      run.completedTargets = targets.length;
      run.finishedAt = new Date().toISOString();
      scanListeners.forEach((cb) =>
        cb({
          scanId,
          eventType: "done",
          stage: "completed",
          completed: targets.length,
          total: targets.length,
        })
      );
    })();

    return scanId;
  },

  cancelScan: async () => {},

  startDiscover: async (_input: DiscoverStartInput) => {
    const samples = [
      { ip: "95.216.142.14", domains: ["cloud.example-de.net"], tlsVersion: "TLS 1.3", alpn: "h2", issuer: "Let's Encrypt R10", latencyMs: 4.2 },
      { ip: "95.216.142.41", domains: ["portal.hetzner-neighbor.de"], tlsVersion: "TLS 1.3", alpn: "h2", issuer: "ZeroSSL ECC", latencyMs: 5.1 },
      { ip: "95.216.142.119", domains: ["static.eu-node.org"], tlsVersion: "TLS 1.3", alpn: "h2", issuer: "Let's Encrypt R11", latencyMs: 3.8 },
    ];
    (async () => {
      for (let i = 0; i < samples.length; i++) {
        await new Promise((r) => setTimeout(r, 400));
        discoverListeners.forEach((cb) =>
          cb({
            eventType: "discover",
            completed: (i + 1) * 80,
            total: 254,
            result: samples[i],
          })
        );
      }
      discoverListeners.forEach((cb) =>
        cb({ eventType: "done", completed: 254, total: 254 })
      );
    })();
  },

  listenScanEvents: async (handler) => {
    scanListeners.add(handler);
    return () => scanListeners.delete(handler);
  },

  listenDiscoverEvents: async (handler) => {
    discoverListeners.add(handler);
    return () => discoverListeners.delete(handler);
  },
};
