export type ServerRole = "iran" | "foreign";
export type AuthType = "key" | "password";
export type RealityMode = "temp_responder" | "existing_xray";

export interface Server {
  id: string;
  name: string;
  role: ServerRole;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  keyPath?: string | null;
  hasSecret: boolean;
  hostKeyFingerprint?: string | null;
  hostKeyAlgorithm?: string | null;
  realityMode: RealityMode;
  realityPort: number;
  asn?: number | null;
  org?: string | null;
  country?: string | null;
  lastConnectedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ServerInput {
  id?: string;
  name: string;
  role: ServerRole;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  keyPath?: string | null;
  inlineKey?: string | null;
  secret?: string | null;
  realityMode?: RealityMode;
  realityPort?: number;
}

export interface SshKeyInspection {
  valid: boolean;
  encrypted: boolean;
  isPublicKey: boolean;
  errorCode?: string | null;
  message: string;
}

export interface VerifyAndSaveResponse {
  test: SshTestResponse & {
    failedStage?: string | null;
    errorCode?: string | null;
  };
  server?: Server | null;
}

export interface SniRecord {
  id: string;
  domain: string;
  category: string;
  provider: string;
  asn?: number | null;
  notes: string;
  source: string;
  tags: string[];
  isFavorite: boolean;
  isBlacklisted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SniInput {
  domain: string;
  category: string;
  provider: string;
  asn?: number | null;
  notes?: string;
  source?: string;
  tags?: string[];
}

export interface ScanRun {
  id: string;
  iranServerId?: string | null;
  foreignServerId?: string | null;
  includeLocal: boolean;
  status: "pending" | "running" | "completed" | "failed" | "cancelled";
  totalTargets: number;
  completedTargets: number;
  configJson: string;
  errorMessage?: string | null;
  startedAt: string;
  finishedAt?: string | null;
}

export type AttemptStatus = "ok" | "rst" | "timeout" | "throttled" | "pending";

export interface AttemptSample {
  status: AttemptStatus;
  latencyMs?: number | null;
}

export interface ScanResult {
  id: string;
  scanId: string;
  sniId?: string | null;
  domain: string;
  vantage: "iran_vps" | "local" | "foreign_vps";
  eligible: boolean;
  disqualifyReason?: string | null;
  score: number;
  recommendationReason?: string | null;
  resolvedIps: string[];
  asn?: number | null;
  asnOrg?: string | null;
  country?: string | null;
  isCdn: boolean;
  tcpMinMs?: number | null;
  tcpAvgMs?: number | null;
  tcpJitterMs?: number | null;
  tlsVersion?: string | null;
  tlsKeyExchange?: string | null;
  tlsAlpn?: string | null;
  certValid: boolean;
  certSanMatch: boolean;
  certIssuer?: string | null;
  certExpiry?: string | null;
  ocspStapling: boolean;
  httpStatus?: number | null;
  httpRedirectCrossDomain: boolean;
  dpiStatus?: string | null;
  realitySuccessRate?: number | null;
  realityAvgMs?: number | null;
  realityThroughputKbps?: number | null;
  attempts?: AttemptSample[];
  latencySeries?: number[];
  createdAt: string;
}

export interface ScoringWeights {
  realitySuccess: number;
  latencyJitter: number;
  asnProximity: number;
  nonCdn: number;
  noRedirect: number;
  stability: number;
}

export interface AppSettings {
  theme: "dark" | "light";
  language: "en" | "fa";
  dohUrl: string;
  workers: number;
  timeoutSec: number;
  realityAttempts: number;
  keepRemoteAgent: boolean;
  includeLocalMode: boolean;
  discoverRateLimit: number;
  scheduleIntervalHours: number;
  asnApiFallback: boolean;
  weights: ScoringWeights;
}

export interface SshTestResponse {
  status: "ok" | "tofu_challenge" | "host_key_changed" | "error";
  fingerprint?: string | null;
  algorithm?: string | null;
  expectedFingerprint?: string | null;
  remoteArch?: string | null;
  message: string;
}

export interface ScanStartInput {
  targetMode: "all" | "favorites" | "category" | "selected";
  category?: string | null;
  domains?: string[];
  workers?: number;
  timeoutSec?: number;
  realityAttempts?: number;
  includeLocal: boolean;
}

export interface UiScanEvent {
  scanId: string;
  eventType: "status" | "progress" | "result" | "error" | "done";
  vantage?: "iran_vps" | "local" | "foreign_vps" | null;
  domain?: string | null;
  stage?: string | null;
  completed?: number | null;
  total?: number | null;
  message?: string | null;
  result?: ScanResult | null;
}

export interface DiscoverStartInput {
  cidr: string;
  rateLimit?: number;
  timeoutSec?: number;
  /** Foreign server to run discovery from; defaults to the first one. */
  serverId?: string;
}

export interface DiscoverProbeResult {
  ip: string;
  domains: string[];
  tlsVersion: string;
  alpn: string;
  issuer: string;
  latencyMs: number;
}

export interface UiDiscoverEvent {
  eventType: "progress" | "discover" | "error" | "done";
  completed?: number | null;
  total?: number | null;
  message?: string | null;
  result?: DiscoverProbeResult | null;
}

export interface DomainStabilityPoint {
  scanId: string;
  startedAt: string;
  score: number;
  eligible: boolean;
  tcpAvgMs?: number | null;
  realitySuccessRate?: number | null;
}

export interface DashboardSummary {
  totalSnis: number;
  favoriteSnis: number;
  blacklistedSnis: number;
  totalScans: number;
  iranServer?: Server | null;
  foreignServer?: Server | null;
  lastScan?: ScanRun | null;
  topResults: ScanResult[];
}

export interface HashemConnection {
  status?: "connected" | "disconnected" | "cert_changed" | string;
  panelUrl: string;
  deviceId: string;
  deviceName: string;
  role: string;
  panelVersion: string;
  certFingerprint: string;
  trustMode?: "pin" | "webpki" | "localhost_http" | string;
  newCertFingerprint?: string | null;
  pairedAt?: string;
  lastSync?: number;
  lastSyncAt?: string | null;
  disconnectReason?: string | null;
}

export interface HashemPairResponse {
  status: "paired" | "tofu_challenge" | "error";
  certFingerprint?: string | null;
  webpkiValid?: boolean | null;
  errorCode?: string | null;
  message?: string | null;
  connection?: HashemConnection | null;
}

export interface HashemFleetNode {
  id: string;
  name: string;
  side: "iran" | "foreign" | string;
  ipv4?: string;
  online: boolean;
  kind?: string;
  hashemVersion?: string;
}

export interface HashemFleetTunnel {
  id: string;
  name: string;
  engine: string;
  iranNodeId: string;
  foreignNodeId: string;
  mode?: string;
  sni?: string;
  healthy?: boolean;
  up?: boolean;
}

export interface HashemFleet {
  panelVersion?: string;
  hashem_version?: string;
  nodes: HashemFleetNode[];
  tunnels: HashemFleetTunnel[];
}

export interface SniDbUpdateResult {
  source: string;
  added: number;
  sha256: string;
}
