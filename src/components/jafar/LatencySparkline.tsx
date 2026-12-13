import { cn } from "@/lib/utils";

interface LatencySparklineProps {
  values?: number[];
  width?: number;
  height?: number;
  className?: string;
}

/**
 * Minimal oscilloscope-style inline latency sparkline.
 * Strictly LTR even in RTL locales — time always flows left-to-right.
 */
export function LatencySparkline({
  values = [],
  width = 44,
  height = 14,
  className,
}: LatencySparklineProps) {
  if (!values || values.length < 2) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className={cn("shrink-0 text-border", className)}
        aria-hidden="true"
      >
        <line
          x1="1"
          y1={height / 2}
          x2={width - 1}
          y2={height / 2}
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="2 2"
        />
      </svg>
    );
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(max - min, 8);
  const padY = 2;
  const usableH = height - padY * 2;
  const stepX = (width - 2) / (values.length - 1);

  const points = values
    .map((v, idx) => {
      const x = 1 + idx * stepX;
      const norm = (v - min) / range;
      const y = height - padY - norm * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const hasSpike = max - min > 80;
  const strokeColor = hasSpike ? "var(--warn)" : "var(--muted)";

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn("shrink-0", className)}
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}
