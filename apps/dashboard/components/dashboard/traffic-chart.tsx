"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { AnalyticsRow } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";

const metrics = {
  pageviews: "Pageviews",
  unique_users: "Daily active users (DAU)",
  sessions: "Sessions",
  events: "Events",
};
type Metric = keyof typeof metrics;
const day = 86400000;

// ClickHouse returns local wall-clock buckets for the requested chart timezone.
function dateKey(value: unknown, timezone: string) {
  const raw = String(value);
  if (!/T.*(?:Z|[+-]\d\d:\d\d)$/.test(raw)) return raw.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(raw));
}

export function TrafficChart({ rows, start, end, timezone }: {
  rows: AnalyticsRow[];
  start: string;
  end: string;
  timezone: string;
}) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [metric, setMetric] = useState<Metric>("pageviews");
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  const first = dateKey(`${start}T00:00:00Z`, timezone);
  const last = dateKey(`${end}T23:59:59Z`, timezone);
  const buckets = new Map(rows.map((row) => [dateKey(row.bucket, timezone), row]));
  const data: { date: string; value: number }[] = [];
  for (let time = Date.parse(`${first}T00:00:00Z`); time <= Date.parse(`${last}T00:00:00Z`); time += day) {
    const date = new Date(time).toISOString().slice(0, 10);
    data.push({ date, value: Math.max(0, Number(buckets.get(date)?.[metric] ?? 0)) });
  }
  const peak = Math.max(1, ...data.map((point) => point.value));
  const magnitude = 10 ** Math.floor(Math.log10(peak / 4));
  const top = Math.max(4, Math.ceil(peak / 4 / magnitude) * magnitude * 4);
  const left = 44, right = width - 12, baseline = 224, plotHeight = 188;
  const x = (index: number) => data.length === 1 ? (left + right) / 2 : left + index * (right - left) / Math.max(1, data.length - 1);
  const y = (value: number) => baseline - value / top * plotHeight;
  const points = data.map((point, index) => `${x(index)},${y(point.value)}`).join(" ");
  const selected = active === null ? undefined : data[active];
  const formatDate = (date: string, long = false) => new Intl.DateTimeFormat(undefined, {
    month: long ? "long" : "short", day: "numeric", timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
  const tickCount = width < 450 ? 3 : 6;
  const ticks = Array.from(new Set(Array.from({ length: tickCount }, (_, index) => Math.round(index * (data.length - 1) / (tickCount - 1)))));

  return (
    <Card className="min-w-0 gap-0 py-4 shadow-xs">
      <CardContent className="px-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium">{metrics[metric]} over time</h3>
            <p className="mt-1 min-h-5 text-xs text-muted-foreground" data-chart-detail>
              {selected
                ? `${formatDate(selected.date, true)} · ${selected.value.toLocaleString()} ${metrics[metric].toLowerCase()}`
                : `Daily · ${timezone}`}
            </p>
          </div>
          <select
            aria-label="Chart metric"
            className="h-9 min-w-0 rounded-md border bg-card px-2 text-sm"
            value={metric}
            onChange={(event) => { setMetric(event.target.value as Metric); setActive(null); }}
          >
            {Object.entries(metrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div ref={container} className="relative mt-2 min-w-0" dir="ltr">
          <svg
            viewBox={`0 0 ${width} 264`}
            className="block h-[264px] w-full rounded-sm outline-offset-2"
            role="img"
            tabIndex={data.length && rows.length ? 0 : undefined}
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-help`}
            onPointerMove={(event) => {
              if (!rows.length) return;
              const bounds = event.currentTarget.getBoundingClientRect();
              const position = (event.clientX - bounds.left) * width / bounds.width;
              setActive(Math.max(0, Math.min(data.length - 1, Math.round((position - left) / (right - left) * (data.length - 1)))));
            }}
            onPointerLeave={() => setActive(null)}
            onFocus={() => setActive(data.length - 1)}
            onBlur={() => setActive(null)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              setActive((index) => Math.max(0, Math.min(data.length - 1, (index ?? 0) + (event.key === "ArrowRight" ? 1 : -1))));
            }}
          >
            <title id={`${id}-title`}>{metrics[metric]} over time. Daily values from {start} through {end}.</title>
            <defs>
              <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.16" />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.01" />
              </linearGradient>
            </defs>
            {[0, 1, 2, 3, 4].map((tick) => {
              const value = top * tick / 4;
              return <g key={tick}>
                <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--border)" strokeDasharray={tick ? "3 4" : undefined} />
                <text x={left - 10} y={y(value) + 4} textAnchor="end" fontSize="11" fill="var(--muted-foreground)">{new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value)}</text>
              </g>;
            })}
            {ticks.map((index) => data[index] && <text key={index} x={x(index)} y={baseline + 26} textAnchor={index === 0 ? "start" : index === data.length - 1 ? "end" : "middle"} fontSize="11" fill="var(--muted-foreground)">{formatDate(data[index].date)}</text>)}
            {rows.length > 0 && data.length > 0 && <>
              <polygon points={`${x(0)},${baseline} ${points} ${x(data.length - 1)},${baseline}`} fill={`url(#${id}-fill)`} />
              <polyline points={points} fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              {data.length === 1 && <circle cx={x(0)} cy={y(data[0].value)} r="4" fill="var(--primary)" />}
              {selected && active !== null && <>
                <line x1={x(active)} x2={x(active)} y1="28" y2={baseline} stroke="var(--muted-foreground)" strokeDasharray="3 4" opacity="0.5" />
                <circle cx={x(active)} cy={y(selected.value)} r="5" fill="var(--primary)" stroke="var(--card)" strokeWidth="2" />
              </>}
            </>}
          </svg>
          {!rows.length && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">No activity in this period.</p>}
        </div>
        <p id={`${id}-help`} className="sr-only">Hover to inspect daily values, or focus the chart and use the left and right arrow keys. Exact values are available in the chart data table.</p>
        <details className="mt-1 text-xs">
          <summary className="w-fit cursor-pointer text-muted-foreground">View chart data</summary>
          <div className="mt-3 max-h-60 overflow-auto rounded-md border">
            <table className="w-full text-start tabular-nums">
              <caption className="sr-only">Daily {metrics[metric].toLowerCase()} · {timezone}</caption>
              <thead><tr className="border-b"><th className="p-2 text-start">Date</th><th className="p-2 text-end">{metrics[metric]}</th></tr></thead>
              <tbody>{data.map((point) => <tr key={point.date} className="border-b last:border-0"><td className="p-2">{point.date}</td><td className="p-2 text-end">{point.value.toLocaleString()}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
