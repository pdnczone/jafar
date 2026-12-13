import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { Server } from "@/lib/types";
import { DirectionArrow } from "./DirectionArrow";
import { cn } from "@/lib/utils";

export interface NxTopologyLink {
  id: string;
  fromServerId: string;
  toServerId: string;
  kind: "tunnel_reverse" | "tunnel_direct" | "direct";
  label?: string; // e.g. "tunnel-eu · reverse"
}

export interface NetworkPathDiagramProps {
  iranServers: Server[];
  foreignServers: Server[];
  selectedIranIds: string[];
  selectedForeignIds: string[];
  localMode?: boolean;
  scanning?: boolean;
  done?: boolean;
  collapsed?: boolean;
  vertical?: boolean;
  nxLinks?: NxTopologyLink[];
  nxNewNodeIds?: string[];
  nxMissingAgentIds?: string[];
  onToggleCollapse?: () => void;
  onToggleIran?: (id: string) => void;
  onToggleForeign?: (id: string) => void;
  onAddIran?: () => void;
  onAddForeign?: () => void;
  onEnableAgent?: (server: Server) => void;
  className?: string;
}

const W = 1140;
const H_EXPANDED = 360;
const H_COMPACT = 200;
const WALL_X = 570;
const PILL_W = 216;
const PILL_H = 54;

function computeStackY(count: number, centerY: number, span: number): number[] {
  if (count <= 1) return [centerY];
  const step = Math.min(72, span / (count - 1));
  const start = centerY - ((count - 1) * step) / 2;
  return Array.from({ length: count }, (_, i) => start + i * step);
}

/** Custom 2-tone Laptop peer pill (sits in Iran zone as a peer of Iran servers) */
function LocalPcPeerNode({
  x,
  y,
  active,
  compact,
}: {
  x: number;
  y: number;
  active: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const h = compact ? 42 : PILL_H;
  return (
    <g transform={`translate(${x}, ${y})`} opacity={active ? 1 : 0.42}>
      <title>{t("path.yourPc")}</title>
      <rect
        x={-PILL_W / 2}
        y={-h / 2}
        width={PILL_W}
        height={h}
        rx="10"
        fill="var(--surface)"
        stroke={active ? "var(--line-active)" : "var(--wall-stroke)"}
        strokeWidth={active ? "2" : "1.3"}
        strokeDasharray={active ? undefined : "4 4"}
      />
      {/* 2-tone Laptop illustration */}
      <g transform={`translate(${-PILL_W / 2 + 28}, 0) scale(${compact ? 0.8 : 0.92})`}>
        <rect
          x="-16"
          y="-13"
          width="32"
          height="20"
          rx="3"
          fill="var(--raised)"
          stroke="var(--text)"
          strokeWidth="1.7"
        />
        <line x1="-10" y1="-5" x2="-1" y2="-5" stroke="var(--line-active)" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="-10" y1="0" x2="7" y2="0" stroke="var(--muted)" strokeWidth="1.4" strokeLinecap="round" />
        <path
          d="M -20 7 H 20 L 18 11 H -18 Z"
          fill="var(--raised)"
          stroke="var(--text)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </g>
      {/* Label + status */}
      <g transform={`translate(${-PILL_W / 2 + 58}, ${compact ? 0 : -4})`}>
        <circle cx="0" cy="-1" r="3.5" fill={active ? "var(--ok)" : "var(--neutral)"} />
        <text x="10" y="3" className="fill-[var(--text)] text-[12.5px] font-medium">
          {t("path.yourPc")}
        </text>
        {!compact && (
          <text x="0" y="18" className="fill-[var(--muted)] font-mono text-[10.5px]">
            {active ? "Local ISP · IR" : "Local off"}
          </text>
        )}
      </g>
    </g>
  );
}

/** Custom 2-tone Globe */
function GlobeNode({ x, y, active, scale = 1 }: { x: number; y: number; active: boolean; scale?: number }) {
  const stroke = active ? "var(--line-active)" : "var(--text)";
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <circle
        r="38"
        fill="none"
        stroke={active ? "var(--line-active)" : "var(--line-idle)"}
        strokeOpacity={active ? 0.55 : 0.65}
        strokeWidth="1.4"
        strokeDasharray="4 5"
      />
      <circle r="28" fill="var(--surface)" stroke={stroke} strokeWidth="2" />
      <ellipse cx="0" cy="0" rx="27" ry="10" fill="var(--raised)" opacity="0.75" />
      <ellipse cx="0" cy="0" rx="12" ry="28" fill="none" stroke={stroke} strokeOpacity="0.85" strokeWidth="1.5" />
      <line x1="-28" y1="0" x2="28" y2="0" stroke={stroke} strokeOpacity="0.85" strokeWidth="1.5" />
    </g>
  );
}

/** Fixed-width 216px Server Rack Node (fits 20 chars with zero truncation shift) */
function ServerPillNode({
  x,
  y,
  server,
  selected,
  compact,
  isNew,
  missingAgent,
  onClick,
}: {
  x: number;
  y: number;
  server: Server;
  selected: boolean;
  compact?: boolean;
  isNew?: boolean;
  missingAgent?: boolean;
  onClick?: () => void;
}) {
  const h = compact ? 42 : PILL_H;
  const displayName =
    server.name.length > 20 ? `${server.name.slice(0, 19)}…` : server.name;

  return (
    <g
      transform={`translate(${x}, ${y})`}
      onClick={onClick}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${server.name} (${selected ? "selected" : "unselected"})`}
      onKeyDown={(e) => {
        if (onClick && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick();
        }
      }}
      opacity={missingAgent ? 0.55 : 1}
      className="cursor-pointer group"
    >
      <title>{`${server.name} (${server.host})`}</title>
      <rect
        x={-PILL_W / 2}
        y={-h / 2}
        width={PILL_W}
        height={h}
        rx="10"
        fill="var(--surface)"
        stroke={selected ? "var(--line-active)" : "var(--wall-stroke)"}
        strokeWidth={selected ? "2.1" : "1.35"}
        strokeDasharray={missingAgent ? "5 4" : undefined}
        className="transition-colors duration-150 group-hover:fill-[var(--raised)]"
      />
      {/* 2-tone mini 3U rack icon */}
      <g transform={`translate(${-PILL_W / 2 + 24}, 0) scale(${compact ? 0.8 : 0.95})`}>
        <rect
          x="-14"
          y="-16"
          width="28"
          height="32"
          rx="4"
          fill="var(--raised)"
          stroke="var(--text)"
          strokeWidth="1.5"
        />
        {[-11, -2, 7].map((ry, i) => (
          <g key={ry}>
            <line x1="-9" y1={ry} x2="9" y2={ry} stroke="var(--border)" strokeWidth="1" />
            <circle cx="-7" cy={ry + 4} r="1.6" fill={missingAgent ? "var(--neutral)" : i < 2 ? "var(--ok)" : "var(--muted)"} />
            <line x1="-1" y1={ry + 4} x2="8" y2={ry + 4} stroke="var(--muted)" strokeWidth="1.3" strokeLinecap="round" />
          </g>
        ))}
      </g>

      {/* Server name + status dot + host */}
      <g transform={`translate(${-PILL_W / 2 + 48}, ${compact ? 0 : -4})`}>
        <circle cx="0" cy="-1" r="3.5" fill={missingAgent ? "var(--neutral)" : "var(--ok)"} />
        <text x="10" y="3" className="fill-[var(--text)] font-mono text-[12px] font-medium">
          {displayName}
        </text>
        {!compact && (
          <text x="0" y="18" className="fill-[var(--muted)] font-mono text-[10.5px]">
            {server.host} {server.country ? `· ${server.country}` : ""}
          </text>
        )}
      </g>

      {/* Optional NX "New" badge */}
      {isNew && (
        <g transform={`translate(${PILL_W / 2 - 22}, ${-h / 2 - 2})`}>
          <rect x="-18" y="-9" width="36" height="17" rx="4" fill="var(--accent)" />
          <text x="0" y="3" textAnchor="middle" className="fill-[#0B0C0E] font-mono text-[10px] font-semibold">
            NEW
          </text>
        </g>
      )}

      {/* Optional NX/Hashem missing-agent "Enable testing" pill attached cleanly outside below the node */}
      {missingAgent && (
        <g transform={`translate(0, ${h / 2 + 12})`}>
          <rect
            x="-48"
            y="-9"
            width="96"
            height="18"
            rx="4"
            fill="var(--surface)"
            stroke="var(--warn)"
            strokeWidth="1.2"
          />
          <text
            x="0"
            y="3"
            textAnchor="middle"
            className="fill-[var(--warn-text)] font-mono text-[9.5px] font-medium"
          >
            + Enable testing
          </text>
        </g>
      )}
    </g>
  );
}

/** Empty dashed "+" slot for Not Connected state */
function EmptySlotNode({
  x,
  y,
  label,
  pulseClass,
  onClick,
}: {
  x: number;
  y: number;
  label: string;
  pulseClass: string;
  onClick?: () => void;
}) {
  return (
    <g
      transform={`translate(${x}, ${y})`}
      onClick={onClick}
      role="button"
      tabIndex={0}
      aria-label={label}
      onKeyDown={(e) => {
        if (onClick && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick();
        }
      }}
      className="cursor-pointer group"
    >
      <rect
        x="-36"
        y="-34"
        width="72"
        height="68"
        rx="12"
        fill="var(--surface)"
        stroke="var(--line-active)"
        strokeWidth="2"
        strokeDasharray="6 4"
        className={cn("transition-colors duration-150 group-hover:fill-[var(--raised)]", pulseClass)}
      />
      <path d="M -11 0 H 11 M 0 -11 V 11" stroke="var(--accent-text)" strokeWidth="2.4" strokeLinecap="round" />
      <text x="0" y="56" textAnchor="middle" className="fill-[var(--accent-text)] text-[13px] font-medium">
        {label}
      </text>
    </g>
  );
}

/** Solid Full-Height Brick Wall with offset courses + glowing Gate */
function SolidBrickWall({
  x,
  height,
  gateY,
  gateLit,
}: {
  x: number;
  height: number;
  gateY: number;
  gateLit: boolean;
}) {
  const wallW = 36;
  const x0 = x - wallW / 2;
  const gateHalf = height <= 210 ? 28 : 36;
  const topEnd = Math.max(12, gateY - gateHalf);
  const botStart = Math.min(height - 12, gateY + gateHalf);
  const brickH = 14;

  const renderCourses = (yStart: number, yEnd: number) => {
    const out: JSX.Element[] = [];
    let row = 0;
    for (let y = yStart; y < yEnd; y += brickH) {
      const h = Math.min(brickH, yEnd - y);
      const offset = row % 2 === 1;
      out.push(
        <g key={`${yStart}-${row}`}>
          {offset ? (
            <>
              <rect x={x0} y={y} width={12} height={h} fill="var(--wall-fill-alt)" stroke="var(--wall-stroke)" strokeWidth="1.2" />
              <rect x={x0 + 12} y={y} width={24} height={h} fill="var(--wall-fill)" stroke="var(--wall-stroke)" strokeWidth="1.2" />
            </>
          ) : (
            <>
              <rect x={x0} y={y} width={24} height={h} fill="var(--wall-fill)" stroke="var(--wall-stroke)" strokeWidth="1.2" />
              <rect x={x0 + 24} y={y} width={12} height={h} fill="var(--wall-fill-alt)" stroke="var(--wall-stroke)" strokeWidth="1.2" />
            </>
          )}
        </g>
      );
      row++;
    }
    return out;
  };

  return (
    <g>
      {renderCourses(0, topEnd)}
      {renderCourses(botStart, height)}
      <rect x={x0 - 3} y={topEnd - 3} width={wallW + 6} height={5} rx="2" fill="var(--wall-stroke)" />
      <rect x={x0 - 3} y={botStart - 2} width={wallW + 6} height={5} rx="2" fill="var(--wall-stroke)" />
      <rect
        x={x0}
        y={topEnd + 2}
        width={wallW}
        height={Math.max(20, botStart - topEnd - 4)}
        rx="4"
        fill={gateLit ? "color-mix(in srgb, var(--ok) 14%, transparent)" : "var(--bg)"}
        stroke={gateLit ? "var(--line-active)" : "var(--wall-stroke)"}
        strokeWidth={gateLit ? "2" : "1.4"}
      />
    </g>
  );
}

export function NetworkPathDiagram({
  iranServers,
  foreignServers,
  selectedIranIds,
  selectedForeignIds,
  localMode = true,
  scanning = false,
  done = false,
  collapsed = false,
  vertical = false,
  nxLinks,
  nxNewNodeIds = [],
  nxMissingAgentIds = [],
  onToggleCollapse,
  onToggleIran,
  onToggleForeign,
  onAddIran,
  onAddForeign,
  onEnableAgent,
  className,
}: NetworkPathDiagramProps) {
  const { t, i18n } = useTranslation();
  const prefersReduced = useReducedMotion();
  const isRtl = i18n.language === "fa";
  const [expandIran, setExpandIran] = useState(false);
  const [expandForeign, setExpandForeign] = useState(false);

  // Max 3 servers + Your PC = 4 peers in Iran zone (or expand via +N)
  const maxIranServers = 3;
  const visibleIran =
    !expandIran && iranServers.length > maxIranServers
      ? iranServers.slice(0, 2)
      : iranServers;
  const hiddenIranCount = iranServers.length - visibleIran.length;

  const visibleForeign =
    !expandForeign && foreignServers.length > 4
      ? foreignServers.slice(0, 3)
      : foreignServers;
  const hiddenForeignCount = foreignServers.length - visibleForeign.length;

  // --- MOBILE VERTICAL LAYOUT (<768px) ---
  if (vertical) {
    // Collapsed compact mobile summary strip after scan
    if (collapsed) {
      return (
        <button
          type="button"
          onClick={onToggleCollapse}
          className={cn(
            "flex w-full items-center justify-between gap-3 rounded-[8px] border border-border bg-surface px-3.5 py-2.5 text-start transition-colors hover:bg-raised",
            className
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-ok" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-text">
                <span>{t("path.zoneIran")}</span>
                <DirectionArrow className="text-muted" />
                <span>{t("path.zoneAbroad")}</span>
              </div>
              <div className="flex items-center gap-1 text-[11px] text-muted">
                <bdi dir="ltr">{selectedIranIds.length + (localMode ? 1 : 0)}</bdi>
                <DirectionArrow className="h-3 w-3 text-muted" />
                <bdi dir="ltr">{selectedForeignIds.length}</bdi>
              </div>
            </div>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
        </button>
      );
    }

    // Expanded vertical mobile map showing ALL selected nodes (Your PC + Iran servers / Abroad servers)
    const active = scanning || done;
    return (
      <div
        className={cn(
          "relative w-full overflow-hidden rounded-[8px] border border-border select-none",
          className
        )}
      >
        {/* Iran Zone (top) */}
        <div
          style={{ background: "var(--zone-iran)" }}
          className="space-y-2 p-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-muted">{t("path.zoneIran")}</span>
            {onToggleCollapse && done && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Collapse map"
                className="text-muted hover:text-text"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
            )}
          </div>

          {iranServers.length === 0 ? (
            <button
              type="button"
              onClick={onAddIran}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-[8px] border border-dashed border-accent bg-surface text-[13px] font-medium text-accent-text"
            >
              + {t("path.addIran")}
            </button>
          ) : (
            <div className="space-y-1.5">
              {/* Peer: Your PC */}
              <div
                className={cn(
                  "flex items-center justify-between rounded-[8px] border bg-surface px-3 py-2 text-[12px]",
                  localMode ? "border-accent" : "border-border opacity-50"
                )}
              >
                <span className="flex items-center gap-2 font-medium text-text">
                  <span className={cn("h-2 w-2 rounded-full", localMode ? "bg-ok" : "bg-neutral")} />
                  {t("path.yourPc")}
                </span>
                <bdi dir="ltr" className="font-mono text-[11px] text-muted">
                  Local ISP
                </bdi>
              </div>

              {/* Peer: All Iran servers */}
              {visibleIran.map((srv) => {
                const sel = selectedIranIds.includes(srv.id);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => onToggleIran?.(srv.id)}
                    className={cn(
                      "flex w-full items-center justify-between rounded-[8px] border bg-surface px-3 py-2 text-start text-[12px]",
                      sel ? "border-accent" : "border-border opacity-70"
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-ok" />
                      <bdi dir="ltr" className="truncate font-mono font-medium text-text">
                        {srv.name}
                      </bdi>
                    </span>
                    <bdi dir="ltr" className="font-mono text-[11px] text-muted">
                      {srv.host}
                    </bdi>
                  </button>
                );
              })}
              {hiddenIranCount > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandIran(true)}
                  className="w-full rounded-[6px] border border-border bg-raised py-1 font-mono text-[12px] text-text"
                >
                  <bdi dir="ltr">+{hiddenIranCount}</bdi>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Horizontal Solid Brick Wall in the middle */}
        <div className="relative flex h-8 items-center justify-center border-y border-border bg-[var(--wall-fill)]">
          <svg viewBox="0 0 360 32" className="h-full w-full" preserveAspectRatio="none">
            {Array.from({ length: 12 }).map((_, i) => (
              <rect
                key={i}
                x={i * 30}
                y={0}
                width="30"
                height="16"
                fill={i % 2 === 0 ? "var(--wall-fill)" : "var(--wall-fill-alt)"}
                stroke="var(--wall-stroke)"
                strokeWidth="1"
              />
            ))}
            {Array.from({ length: 13 }).map((_, i) => (
              <rect
                key={`b-${i}`}
                x={i * 30 - 15}
                y={16}
                width="30"
                height="16"
                fill={i % 2 === 1 ? "var(--wall-fill)" : "var(--wall-fill-alt)"}
                stroke="var(--wall-stroke)"
                strokeWidth="1"
              />
            ))}
            {/* Gate */}
            <rect
              x="148"
              y="2"
              width="64"
              height="28"
              rx="4"
              fill={active ? "color-mix(in srgb, var(--ok) 18%, var(--bg))" : "var(--bg)"}
              stroke={active ? "var(--line-active)" : "var(--wall-stroke)"}
              strokeWidth="2"
            />
          </svg>
        </div>

        {/* Abroad Zone (bottom) */}
        <div
          style={{ background: "var(--zone-abroad)" }}
          className="space-y-2 p-3"
        >
          <span className="text-[13px] font-medium text-muted">{t("path.zoneAbroad")}</span>

          {foreignServers.length === 0 ? (
            <button
              type="button"
              onClick={onAddForeign}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-[8px] border border-dashed border-accent bg-surface text-[13px] font-medium text-accent-text"
            >
              + {t("path.addForeign")}
            </button>
          ) : (
            <div className="space-y-1.5">
              {visibleForeign.map((srv) => {
                const sel = selectedForeignIds.includes(srv.id);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => onToggleForeign?.(srv.id)}
                    className={cn(
                      "flex w-full items-center justify-between rounded-[8px] border bg-surface px-3 py-2 text-start text-[12px]",
                      sel ? "border-accent" : "border-border opacity-70"
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-ok" />
                      <bdi dir="ltr" className="truncate font-mono font-medium text-text">
                        {srv.name}
                      </bdi>
                    </span>
                    <bdi dir="ltr" className="font-mono text-[11px] text-muted">
                      {srv.country ?? srv.host}
                    </bdi>
                  </button>
                );
              })}
              {hiddenForeignCount > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandForeign(true)}
                  className="w-full rounded-[6px] border border-border bg-raised py-1 font-mono text-[12px] text-text"
                >
                  <bdi dir="ltr">+{hiddenForeignCount}</bdi>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- DESKTOP / TABLET HORIZONTAL LAYOUT ---
  const H = collapsed ? H_COMPACT : H_EXPANDED;
  const cy = H / 2;
  const dir = isRtl ? -1 : 1;

  // Your PC sits IN the Iran zone as a peer of the Iran servers!
  const xIran = isRtl ? W - 260 : 260;
  const xForeign = isRtl ? W - 820 : 820;
  const xSni = isRtl ? W - 1045 : 1045;

  const hasServers = iranServers.length > 0 || foreignServers.length > 0;
  const iranPeerCount =
    (hasServers ? 1 : 0) + visibleIran.length + (hiddenIranCount > 0 ? 1 : 0);
  const stackSpan = collapsed ? 118 : 225;

  const iranYs = computeStackY(iranPeerCount, cy, stackSpan);
  const foreignYs = computeStackY(
    visibleForeign.length + (hiddenForeignCount > 0 ? 1 : 0),
    cy,
    stackSpan
  );

  const pcY = iranYs[0];
  const iranServerNodes = visibleIran.map((s, i) => ({
    s,
    y: iranYs[i + (hasServers ? 1 : 0)],
  }));
  const foreignServerNodes = visibleForeign.map((s, i) => ({ s, y: foreignYs[i] }));

  const selectedIranNodes = iranServerNodes.filter(({ s }) =>
    selectedIranIds.includes(s.id)
  );
  const selectedForeignNodes = foreignServerNodes.filter(({ s }) =>
    selectedForeignIds.includes(s.id)
  );

  // All active sources on the Iran side (selected Iran servers + Your PC when localMode is on)
  const activeIranSources: { id: string; y: number }[] = [
    ...(hasServers && localMode ? [{ id: "local-pc", y: pcY }] : []),
    ...selectedIranNodes.map(({ s, y }) => ({ id: s.id, y })),
  ];

  const hasSelectedPairs =
    activeIranSources.length > 0 && selectedForeignNodes.length > 0;
  const gateLit = scanning || done || hasSelectedPairs;

  // Map server IDs to coordinates for optional NX topology overlay
  const nodeCoordById = new Map<string, { x: number; y: number }>();
  for (const n of iranServerNodes) nodeCoordById.set(n.s.id, { x: xIran, y: n.y });
  for (const n of foreignServerNodes) nodeCoordById.set(n.s.id, { x: xForeign, y: n.y });

  const packetSpecs = [
    { kind: "ok" as const, delay: 0.0, dur: 2.0, srcIdx: 0, forIdx: 0 },
    { kind: "fail" as const, delay: 0.18, dur: 1.1, srcIdx: 1, forIdx: 0 },
    { kind: "ok" as const, delay: 0.38, dur: 1.95, srcIdx: 2, forIdx: 1 },
    { kind: "warn" as const, delay: 0.62, dur: 2.8, srcIdx: 0, forIdx: 2 },
    { kind: "ok" as const, delay: 0.85, dur: 2.05, srcIdx: 1, forIdx: 1 },
    { kind: "fail" as const, delay: 1.08, dur: 1.05, srcIdx: 0, forIdx: 0 },
    { kind: "ok" as const, delay: 1.32, dur: 1.95, srcIdx: 2, forIdx: 2 },
    { kind: "ok" as const, delay: 1.56, dur: 2.1, srcIdx: 1, forIdx: 0 },
  ];

  return (
    <motion.div
      layout
      transition={{ duration: 0.22, ease: "easeOut" }}
      dir="ltr"
      onClick={collapsed ? onToggleCollapse : undefined}
      className={cn(
        "relative w-full overflow-hidden rounded-[8px] border border-border select-none",
        collapsed && "cursor-pointer hover:border-accent/50",
        className
      )}
    >
      {/* Two distinct territory tones */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid grid-cols-2">
        <div style={{ background: isRtl ? "var(--zone-abroad)" : "var(--zone-iran)" }} />
        <div style={{ background: isRtl ? "var(--zone-iran)" : "var(--zone-abroad)" }} />
      </div>

      {/* Expand/collapse corner button */}
      {onToggleCollapse && done && !scanning && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleCollapse();
          }}
          aria-label={collapsed ? "Expand map" : "Collapse map"}
          className="absolute bottom-2 end-2 z-20 inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-surface/90 px-2 text-[11px] font-medium text-muted hover:text-text"
        >
          {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>
      )}

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="relative z-10 block h-full w-full"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={t("path.ariaLabel")}
      >
        <defs>
          <pattern id="jafar-r5-grid" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M 28 0 L 0 0 0 28" fill="none" stroke="var(--border)" strokeWidth="0.75" opacity="0.35" />
          </pattern>
          <marker id="nx-arrow-ok" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 2 L 8 5 L 1 8 z" fill="var(--line-active)" />
          </marker>
          <marker id="nx-arrow-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 2 L 8 5 L 1 8 z" fill="var(--warn)" />
          </marker>
        </defs>

        <rect x="0" y="0" width={W} height={H} fill="url(#jafar-r5-grid)" />

        {/* Territory labels: 14px medium, muted */}
        <text
          x={isRtl ? W - 22 : 22}
          y={26}
          textAnchor={isRtl ? "end" : "start"}
          className="fill-[var(--muted)] text-[14px] font-medium"
        >
          {t("path.zoneIran")}
        </text>
        <text
          x={isRtl ? 22 : W - 22}
          y={26}
          textAnchor={isRtl ? "start" : "end"}
          className="fill-[var(--muted)] text-[14px] font-medium"
        >
          {t("path.zoneAbroad")}
        </text>

        {/* NX Topology Mode links: ordered non-crossing curves, labels on Abroad side on solid pills */}
        {nxLinks && nxLinks.length > 0 ? (
          <g>
            {nxLinks.map((link) => {
              const from = nodeCoordById.get(link.fromServerId);
              const to = nodeCoordById.get(link.toServerId);
              if (!from || !to) return null;
              const isReverse = link.kind === "tunnel_reverse";
              const isDirectTunnel = link.kind === "tunnel_direct";
              const isTunnel = isReverse || isDirectTunnel;
              const sx = from.x + (to.x > from.x ? PILL_W / 2 + 2 : -PILL_W / 2 - 2);
              const ex = to.x + (to.x > from.x ? -PILL_W / 2 - 6 : PILL_W / 2 + 6);
              const stroke = isReverse ? "var(--warn)" : "var(--line-active)";
              const parts = link.label ? link.label.split(" · ") : [];
              const twoLine = parts.length === 2 && (link.label?.length ?? 0) > 14;
              const pillW = twoLine ? 98 : 104;
              const pillH = twoLine ? 28 : 20;
              // Corridor between wall edge (WALL_X + 18) and Abroad pill edge (xAbroad - 108)
              const labelX = isRtl ? WALL_X - 78 : WALL_X + 78;
              const labelY = isReverse ? Math.min(from.y, to.y) + 8 : (from.y + to.y) / 2 - 4;
              return (
                <g key={link.id}>
                  <path
                    d={`M ${sx} ${from.y} C ${WALL_X} ${from.y}, ${WALL_X} ${to.y}, ${ex} ${to.y}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isTunnel ? "2.4" : "1.75"}
                    strokeDasharray={isTunnel ? undefined : "6 6"}
                    markerEnd={
                      isTunnel
                        ? isReverse
                          ? "url(#nx-arrow-warn)"
                          : "url(#nx-arrow-ok)"
                        : undefined
                    }
                  />
                  {link.label && (
                    <g transform={`translate(${labelX}, ${labelY})`}>
                      <rect
                        x={-pillW / 2}
                        y={-pillH / 2}
                        width={pillW}
                        height={pillH}
                        rx="5"
                        fill="var(--surface)"
                        stroke={stroke}
                        strokeWidth="1.2"
                      />
                      {twoLine ? (
                        <>
                          <text
                            x="0"
                            y="-2.5"
                            textAnchor="middle"
                            className="fill-[var(--text)] font-mono text-[8.5px] font-semibold"
                          >
                            {parts[0]}
                          </text>
                          <text
                            x="0"
                            y="8.5"
                            textAnchor="middle"
                            className="fill-[var(--muted)] font-mono text-[8px] font-medium"
                          >
                            {parts[1]}
                          </text>
                        </>
                      ) : (
                        <text
                          x="0"
                          y="3.5"
                          textAnchor="middle"
                          className="fill-[var(--text)] font-mono text-[9px] font-medium"
                        >
                          {link.label}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        ) : (
          <>
            {/* Peer sources in Iran (Your PC + Selected Iran servers) -> Gate directly! NO PC->Iran line */}
            {activeIranSources.map((src) => (
              <path
                key={`src-gate-${src.id}`}
                d={`M ${xIran + (PILL_W / 2 + 2) * dir} ${src.y} C ${xIran + 160 * dir} ${src.y}, ${WALL_X - 80 * dir} ${cy}, ${WALL_X - 20 * dir} ${cy}`}
                fill="none"
                stroke={hasSelectedPairs ? "var(--line-active)" : "var(--line-idle)"}
                strokeOpacity={scanning || done ? 0.9 : 0.5}
                strokeWidth="2.4"
                strokeDasharray={scanning ? "10 14" : done ? undefined : "6 6"}
                className={scanning ? "jafar-flow-line" : undefined}
              />
            ))}

            {/* Gate -> Selected Abroad servers */}
            {selectedForeignNodes.map(({ s, y }) => (
              <path
                key={`gate-fr-${s.id}`}
                d={`M ${WALL_X + 20 * dir} ${cy} C ${WALL_X + 80 * dir} ${cy}, ${xForeign - 160 * dir} ${y}, ${xForeign - (PILL_W / 2 + 2) * dir} ${y}`}
                fill="none"
                stroke={hasSelectedPairs ? "var(--line-active)" : "var(--line-idle)"}
                strokeOpacity={scanning || done ? 0.9 : 0.5}
                strokeWidth="2.4"
                strokeDasharray={scanning ? "10 14" : done ? undefined : "6 6"}
                className={scanning ? "jafar-flow-line" : undefined}
              />
            ))}
          </>
        )}

        {/* Selected Abroad -> SNI Globe */}
        {selectedForeignNodes.map(({ s, y }) => (
          <path
            key={`fr-sni-${s.id}`}
            d={`M ${xForeign + (PILL_W / 2 + 2) * dir} ${y} C ${xForeign + 140 * dir} ${y}, ${xSni - 75 * dir} ${cy}, ${xSni - 38 * dir} ${cy}`}
            fill="none"
            stroke="var(--line-active)"
            strokeOpacity={scanning || done ? 0.9 : 0.55}
            strokeWidth="2.2"
            strokeDasharray={scanning ? "10 14" : undefined}
            className={scanning ? "jafar-flow-line" : undefined}
          />
        ))}

        {/* Not-connected dashed baseline */}
        {!hasServers && (
          <line
            x1={xIran + 42 * dir}
            y1={cy}
            x2={xForeign - 42 * dir}
            y2={cy}
            stroke="var(--line-idle)"
            strokeWidth="2"
            strokeDasharray="6 6"
          />
        )}

        {/* Solid Full-Height Brick Wall */}
        <SolidBrickWall x={WALL_X} height={H} gateY={cy} gateLit={gateLit} />

        {/* Live Flow Packets during Scanning */}
        {scanning && !prefersReduced && hasSelectedPairs && (
          <g>
            {packetSpecs.map((pkt, idx) => {
              const src = activeIranSources[pkt.srcIdx % activeIranSources.length];
              const fr = selectedForeignNodes[pkt.forIdx % selectedForeignNodes.length];
              const startX = xIran + (PILL_W / 2 + 4) * dir;
              const hitX = WALL_X - 22 * dir;
              const endX = xSni - 38 * dir;

              if (pkt.kind === "fail") {
                return (
                  <g key={`pkt-f-${idx}`}>
                    <motion.circle
                      r={4}
                      fill="var(--fail)"
                      initial={{ cx: startX, cy: src.y, opacity: 0 }}
                      animate={{
                        cx: [startX, hitX, hitX],
                        cy: [src.y, cy, cy],
                        opacity: [0, 1, 0],
                      }}
                      transition={{
                        duration: pkt.dur,
                        delay: pkt.delay,
                        repeat: Infinity,
                        repeatDelay: 0.9,
                        ease: [0.3, 0, 0.8, 0.2],
                      }}
                    />
                    <motion.circle
                      cx={hitX}
                      cy={cy}
                      fill="none"
                      stroke="var(--fail)"
                      strokeWidth="2"
                      initial={{ r: 3, opacity: 0 }}
                      animate={{ r: [3, 18], opacity: [0, 0.9, 0] }}
                      transition={{
                        duration: 0.42,
                        delay: pkt.delay + pkt.dur - 0.14,
                        repeat: Infinity,
                        repeatDelay: 0.9 + pkt.dur - 0.42,
                        ease: "easeOut",
                      }}
                    />
                  </g>
                );
              }

              if (pkt.kind === "warn") {
                return (
                  <motion.circle
                    key={`pkt-w-${idx}`}
                    r={3.8}
                    fill="var(--warn)"
                    initial={{ cx: startX, cy: src.y, opacity: 0 }}
                    animate={{
                      cx: [startX, WALL_X, xForeign, endX],
                      cy: [src.y, cy - 9, cy + 9, fr.y, cy],
                      opacity: [0, 1, 1, 1, 0],
                    }}
                    transition={{
                      duration: pkt.dur,
                      delay: pkt.delay,
                      repeat: Infinity,
                      repeatDelay: 0.6,
                      ease: "easeInOut",
                    }}
                  />
                );
              }

              return (
                <g key={`pkt-g-${idx}`}>
                  <motion.circle
                    r={4}
                    fill="var(--ok)"
                    initial={{ cx: startX, cy: src.y, opacity: 0 }}
                    animate={{
                      cx: [startX, WALL_X, xForeign, endX],
                      cy: [src.y, cy, fr.y, cy],
                      opacity: [0, 1, 1, 0],
                    }}
                    transition={{
                      duration: pkt.dur,
                      delay: pkt.delay,
                      repeat: Infinity,
                      repeatDelay: 0.4,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  />
                  <motion.circle
                    r={2.4}
                    fill="var(--ok)"
                    initial={{ cx: startX, cy: src.y, opacity: 0 }}
                    animate={{
                      cx: [startX, WALL_X, xForeign, endX],
                      cy: [src.y, cy, fr.y, cy],
                      opacity: [0, 0.45, 0.45, 0],
                    }}
                    transition={{
                      duration: pkt.dur,
                      delay: pkt.delay + 0.08,
                      repeat: Infinity,
                      repeatDelay: 0.4,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  />
                </g>
              );
            })}
          </g>
        )}

        {/* Iran Zone Nodes: Your PC (peer) + Iran Servers OR Empty Slot */}
        {!hasServers ? (
          <EmptySlotNode
            x={xIran}
            y={cy}
            label={t("path.addIran")}
            pulseClass="jafar-slot-pulse-1"
            onClick={onAddIran}
          />
        ) : (
          <>
            <LocalPcPeerNode x={xIran} y={pcY} active={localMode} compact={collapsed} />
            {iranServerNodes.map(({ s, y }) => (
              <ServerPillNode
                key={s.id}
                x={xIran}
                y={y}
                server={s}
                selected={selectedIranIds.includes(s.id)}
                compact={collapsed}
                isNew={nxNewNodeIds.includes(s.id)}
                missingAgent={nxMissingAgentIds.includes(s.id)}
                onClick={() =>
                  nxMissingAgentIds.includes(s.id) && onEnableAgent
                    ? onEnableAgent(s)
                    : onToggleIran?.(s.id)
                }
              />
            ))}
            {hiddenIranCount > 0 && (
              <g
                transform={`translate(${xIran}, ${iranYs[iranPeerCount - 1]})`}
                onClick={() => setExpandIran(true)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
              >
                <rect x="-42" y="-16" width="84" height="32" rx="8" fill="var(--raised)" stroke="var(--border)" strokeWidth="1.5" />
                <text x="0" y="5" textAnchor="middle" className="fill-[var(--text)] font-mono text-[12px] font-medium">
                  +{hiddenIranCount}
                </text>
              </g>
            )}
          </>
        )}

        {/* Abroad Zone Nodes: Foreign Servers OR Empty Slot */}
        {!hasServers ? (
          <EmptySlotNode
            x={xForeign}
            y={cy}
            label={t("path.addForeign")}
            pulseClass="jafar-slot-pulse-2"
            onClick={onAddForeign}
          />
        ) : (
          <>
            {foreignServerNodes.map(({ s, y }) => (
              <ServerPillNode
                key={s.id}
                x={xForeign}
                y={y}
                server={s}
                selected={selectedForeignIds.includes(s.id)}
                compact={collapsed}
                isNew={nxNewNodeIds.includes(s.id)}
                missingAgent={nxMissingAgentIds.includes(s.id)}
                onClick={() =>
                  nxMissingAgentIds.includes(s.id) && onEnableAgent
                    ? onEnableAgent(s)
                    : onToggleForeign?.(s.id)
                }
              />
            ))}
            {hiddenForeignCount > 0 && (
              <g
                transform={`translate(${xForeign}, ${foreignYs[foreignYs.length - 1]})`}
                onClick={() => setExpandForeign(true)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
              >
                <rect x="-42" y="-16" width="84" height="32" rx="8" fill="var(--raised)" stroke="var(--border)" strokeWidth="1.5" />
                <text x="0" y="5" textAnchor="middle" className="fill-[var(--text)] font-mono text-[12px] font-medium">
                  +{hiddenForeignCount}
                </text>
              </g>
            )}
          </>
        )}

        {/* SNI Site Globe */}
        <GlobeNode x={xSni} y={cy} active={scanning || done} scale={collapsed ? 0.78 : 1} />
        {!collapsed && (
          <text
            x={xSni}
            y={cy + 58}
            textAnchor="middle"
            style={{ unicodeBidi: "plaintext" }}
            className="fill-[var(--text)] text-[13px] font-medium"
          >
            {t("path.sniSite")}
          </text>
        )}
      </svg>
    </motion.div>
  );
}
