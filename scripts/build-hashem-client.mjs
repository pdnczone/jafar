#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const manifestPath = path.join(root, "src/lib/hashem/manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

const excluded = {};
const mapped = {};

function classify(r) {
  const key = `${r.method} ${r.path}`;
  const p = r.path;

  // Explicit exclusions with clear reasons
  if (p === "/api/login" || p === "/api/logout") {
    return { excluded: "Browser cookie login/logout; Jafar uses Ed25519 paired-app signatures or SSO." };
  }
  if (p.startsWith("/api/peer/")) {
    return { excluded: "Server-to-server peer link RPC called only between Hashem servers." };
  }
  if (p.startsWith("/api/rescue/") && r.auth === "rescue peer") {
    return { excluded: "Server-to-server rescue peer channel." };
  }
  if (p === "/metrics" || p.startsWith("/api/metrics-token")) {
    return { excluded: "Prometheus scrape endpoint & bearer token managed for external monitoring." };
  }
  if (p === "/api/proxy/probe") {
    return { screen: "health", action: r.handler };
  }
  if (p === "/api/proxy") {
    return { excluded: "Internal Hashem browser CORS proxy." };
  }

  // Screen mapping for all 9 Hashem control screens
  if (p === "/api/dashboard" || p === "/api/status" || p === "/api/health" || p === "/api/selfstats" || p === "/api/history" || p === "/api/version" || p === "/api/fleet" || p.startsWith("/api/app/fleet") || p === "/api/app/disconnect" || p === "/api/errors") {
    return { screen: "overview", action: r.handler };
  }
  if (p.startsWith("/api/nodes") || p.startsWith("/api/peers") || p === "/api/dial" || p.startsWith("/api/dial/")) {
    return { screen: "servers", action: r.handler };
  }
  if (
    p.startsWith("/api/tunnel") ||
    p.startsWith("/api/setup") ||
    p.startsWith("/api/action") ||
    p.startsWith("/api/carrier") ||
    p.startsWith("/api/pathtest") ||
    p.startsWith("/api/benchmark") ||
    p.startsWith("/api/xray") ||
    p.startsWith("/api/bagher") ||
    p.startsWith("/api/spoof") ||
    p.startsWith("/api/g6fwd") ||
    p.startsWith("/api/sshfwd") ||
    p.startsWith("/api/revpath") ||
    p === "/api/link-name" ||
    p === "/api/suggest" ||
    p === "/api/app/xray/apply" ||
    p.startsWith("/api/jafar")
  ) {
    return { screen: "tunnels", action: r.handler };
  }
  if (p.startsWith("/api/cluster")) {
    return { screen: "cluster", action: r.handler };
  }
  if (p.startsWith("/api/customers")) {
    return { screen: "customers", action: r.handler };
  }
  if (
    p.startsWith("/api/watchdog") ||
    p.startsWith("/api/autopilot") ||
    p.startsWith("/api/doctor") ||
    p.startsWith("/api/rescue") ||
    p.startsWith("/api/alerts") ||
    p.startsWith("/api/limits") ||
    p.startsWith("/api/traffic") ||
    p.startsWith("/api/perf")
  ) {
    return { screen: "health", action: r.handler };
  }
  if (p.startsWith("/api/sentinel")) {
    return { screen: "sentinel", action: r.handler };
  }
  if (p.startsWith("/api/term")) {
    return { screen: "terminal", action: r.handler };
  }
  if (
    p.startsWith("/api/access") ||
    p.startsWith("/api/tls") ||
    p.startsWith("/api/session-settings") ||
    p.startsWith("/api/2fa") ||
    p.startsWith("/api/password") ||
    p.startsWith("/api/telegram-bot") ||
    p.startsWith("/api/update") ||
    p.startsWith("/api/releases") ||
    p.startsWith("/api/license") ||
    p.startsWith("/api/logs") ||
    p.startsWith("/api/audit") ||
    p.startsWith("/api/apps") ||
    p.startsWith("/api/support") ||
    p.startsWith("/api/danger")
  ) {
    return { screen: "settings", action: r.handler };
  }
  throw new Error(`Unmapped Hashem route: ${key} (${r.handler})`);
}

for (const r of manifest.routes) {
  const key = `${r.method} ${r.path}`;
  const res = classify(r);
  if (res.excluded) {
    excluded[key] = { reason: res.excluded, handler: r.handler };
  } else {
    mapped[key] = {
      screen: res.screen,
      action: res.action,
      proFeature: r.pro_feature ?? null,
    };
  }
}

fs.writeFileSync(
  path.join(root, "src/lib/hashem/excluded.json"),
  JSON.stringify(excluded, null, 2) + "\n"
);

const routeMapTs = `// Auto-generated from Hashem docs/api_manifest.json via scripts/build-hashem-client.mjs
export type HashemScreenId =
  | "overview"
  | "servers"
  | "tunnels"
  | "cluster"
  | "customers"
  | "health"
  | "sentinel"
  | "settings"
  | "terminal";

export interface MappedHashemRoute {
  screen: HashemScreenId;
  action: string;
  proFeature: string | null;
}

export const HASHEM_ROUTE_MAP: Record<string, MappedHashemRoute> = ${JSON.stringify(mapped, null, 2)};
`;

fs.writeFileSync(path.join(root, "src/lib/hashem/routeMap.ts"), routeMapTs);
console.log(
  `Generated routeMap.ts (${Object.keys(mapped).length} mapped) and excluded.json (${Object.keys(excluded).length} excluded). Total = ${manifest.routes.length}.`
);
