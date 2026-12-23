"use client";

import type { ReporterGrowthPoint } from "@/lib/analytics";

const W = 640;
const H = 200;
const PAD = { top: 16, right: 16, bottom: 40, left: 52 };
const INNER_W = W - PAD.left - PAD.right;
const INNER_H = H - PAD.top - PAD.bottom;

function formatUtcDate(epochSecs: number): string {
  const d = new Date(epochSecs * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

function formatUtcFull(epochSecs: number): string {
  return new Date(epochSecs * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/**
 * Step chart of cumulative unique reporters over time. Drawn with the theme's
 * chart tokens so it reads in both light and dark mode, and labelled for
 * assistive technology. The page also lists the points in a table.
 */
export function ReporterGrowthChart({ points }: { points: readonly ReporterGrowthPoint[] }) {
  if (points.length === 0) return null;

  const minT = points[0]!.t;
  const maxT = points[points.length - 1]!.t;
  const maxCount = Math.max(...points.map((p) => p.count), 1);

  const xOf = (t: number) =>
    maxT === minT ? PAD.left + INNER_W / 2 : PAD.left + ((t - minT) / (maxT - minT)) * INNER_W;
  const yOf = (count: number) => PAD.top + INNER_H - (count / maxCount) * INNER_H;

  // Step path: hold each count until the next reporter arrives.
  const segments: string[] = [];
  points.forEach((p, i) => {
    const x = xOf(p.t).toFixed(1);
    const y = yOf(p.count).toFixed(1);
    if (i === 0) {
      segments.push(`M${x},${y}`);
    } else {
      const prevY = yOf(points[i - 1]!.count).toFixed(1);
      segments.push(`L${x},${prevY} L${x},${y}`);
    }
  });
  const pathD = segments.join(" ");

  const yTicks = [0, Math.round(maxCount / 2), maxCount].filter(
    (v, i, arr) => arr.indexOf(v) === i,
  );
  const tickCount = Math.min(points.length, 5);
  const xTickIndices =
    tickCount <= 1
      ? [0]
      : Array.from({ length: tickCount }, (_, i) =>
          Math.round((i / (tickCount - 1)) * (points.length - 1)),
        );

  return (
    <div className="history-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label={`Unique reporters over time: ${points[points.length - 1]!.count} reporters (UTC)`}
      >
        {yTicks.map((count) => {
          const y = yOf(count).toFixed(1);
          return (
            <g key={count}>
              <line
                x1={PAD.left}
                y1={y}
                x2={PAD.left + INNER_W}
                y2={y}
                stroke="var(--chart-grid)"
                strokeWidth="1"
                opacity="0.5"
              />
              <text
                x={PAD.left - 6}
                y={y}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize="11"
                fill="var(--chart-axis)"
              >
                {count}
              </text>
            </g>
          );
        })}

        <path
          d={pathD}
          fill="none"
          stroke="var(--chart-line)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {points.map((p) => (
          <circle
            key={`${p.t}-${p.count}`}
            cx={xOf(p.t).toFixed(1)}
            cy={yOf(p.count).toFixed(1)}
            r="3"
            fill="var(--chart-point)"
          >
            <title>{`${formatUtcFull(p.t)}: ${p.count} reporter${p.count === 1 ? "" : "s"}`}</title>
          </circle>
        ))}

        {xTickIndices.map((idx) => {
          const p = points[idx]!;
          return (
            <text
              key={idx}
              x={xOf(p.t).toFixed(1)}
              y={PAD.top + INNER_H + 16}
              textAnchor="middle"
              fontSize="11"
              fill="var(--chart-axis)"
            >
              {formatUtcDate(p.t)}
            </text>
          );
        })}

        <text
          x={PAD.left + INNER_W}
          y={PAD.top + INNER_H + 32}
          textAnchor="end"
          fontSize="10"
          fill="var(--chart-axis)"
        >
          UTC
        </text>

        <line
          x1={PAD.left}
          y1={PAD.top}
          x2={PAD.left}
          y2={PAD.top + INNER_H}
          stroke="var(--chart-grid)"
          strokeWidth="1"
        />
        <line
          x1={PAD.left}
          y1={PAD.top + INNER_H}
          x2={PAD.left + INNER_W}
          y2={PAD.top + INNER_H}
          stroke="var(--chart-grid)"
          strokeWidth="1"
        />
      </svg>
    </div>
  );
}
